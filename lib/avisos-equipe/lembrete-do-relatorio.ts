/**
 * O lembrete de quem ainda não mandou o relatório do dia, antes da checagem
 * (docs/specs/avisos-de-pendencia.md). Reconhece o relatório pelo cabeçalho,
 * sem usar IA: ler os números continua sendo trabalho da checagem.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ConfigDosRelatorios } from "@/lib/avisos-equipe/checagem";
import { agendarParaAEquipe } from "@/lib/avisos-equipe/enviar-a-equipe";
import { textoDoLembrete } from "@/lib/avisos-equipe/pendencias";
import { dataLocal, mandaRelatorio, relatoriosDasMensagens } from "@/lib/avisos-equipe/relatorio-do-dia";
import { logger } from "@/lib/logger";

export interface ConfigDoLembrete extends ConfigDosRelatorios {
  lembrete_horario: string | null;
  ultimo_lembrete: string | null;
}

interface Membro {
  id: string;
  nome: string;
  apelido: string | null;
  telefone: string;
  campos_do_relatorio: unknown;
}

export async function lembrarRelatorios(
  admin: SupabaseClient,
  cfg: ConfigDoLembrete,
  agora: Date = new Date(),
  sortear: () => number = Math.random,
): Promise<{ lembrados: number; falhas: number }> {
  const org = cfg.organization_id;
  const hoje = dataLocal(agora, cfg.tz);
  const resultado = { lembrados: 0, falhas: 0 };

  // Sem grupo escolhido não há como saber quem mandou, e sem quem assine a mensagem não sai.
  if (!cfg.grupos.length || !cfg.configurado_por) return resultado;

  // Marca o dia antes de enviar: duas rodadas ao mesmo tempo não lembram duas vezes.
  const { data: marcado, error: erroDaMarca } = await admin
    .from("relatorios_da_equipe_config")
    .update({ ultimo_lembrete: hoje })
    .eq("organization_id", org)
    .or(`ultimo_lembrete.is.null,ultimo_lembrete.lt.${hoje}`)
    .select("organization_id");
  if (erroDaMarca) throw new Error(`lembrete: ${erroDaMarca.message}`);
  if (!marcado?.length) return resultado;

  const [equipe, mensagens, gravados] = await Promise.all([
    admin
      .from("equipe_avisos")
      .select("id, nome, apelido, telefone, campos_do_relatorio")
      .eq("organization_id", org)
      .eq("ativo", true)
      .is("arquivado_em", null),
    admin
      .from("messages")
      .select("id, body, created_at")
      .eq("organization_id", org)
      .in("conversation_id", cfg.grupos)
      .eq("direction", "inbound")
      .ilike("body", "%relat%")
      .gte("created_at", new Date(agora.getTime() - 24 * 3_600_000).toISOString())
      .order("created_at", { ascending: true })
      .limit(500),
    admin.from("relatorios_da_equipe").select("membro_id").eq("organization_id", org).eq("data", hoje).eq("ausente", false),
  ]);
  for (const r of [equipe, mensagens, gravados]) if (r.error) throw new Error(`lembrete: ${r.error.message}`);

  const membros = (equipe.data ?? []) as Membro[];
  const mandaram = new Set((gravados.data ?? []).map((r) => (r as { membro_id: string }).membro_id));
  for (const r of relatoriosDasMensagens((mensagens.data ?? []) as { id: string; body: string | null; created_at: string }[], membros, cfg.tz)) {
    if (r.data === hoje) mandaram.add(r.membro.id);
  }

  let atraso = 0;
  for (const membro of membros.filter((m) => mandaRelatorio(m) && !mandaram.has(m.id))) {
    try {
      const mensagem = await agendarParaAEquipe(admin, {
        organizationId: org,
        membro,
        channelSessionId: null,
        titulo: "Lembrete do relatório",
        texto: textoDoLembrete(membro.nome, cfg.horario),
        quando: new Date(agora.getTime() + atraso),
        tz: cfg.tz,
        assinadoPor: cfg.configurado_por,
      });
      await admin.from("avisos_de_pendencia_envios").upsert(
        { organization_id: org, membro_id: membro.id, tipo: "relatorio", chave: hoje, mensagem_agendada_id: mensagem },
        { onConflict: "organization_id,membro_id,tipo,chave", ignoreDuplicates: true },
      );
      resultado.lembrados++;
      atraso += 20_000 + Math.floor(sortear() * 60_000);
    } catch (err) {
      resultado.falhas++;
      logger.error("[relatorios-da-equipe] lembrete não agendado", { org, erro: err instanceof Error ? err.message : String(err) });
    }
  }
  return resultado;
}
