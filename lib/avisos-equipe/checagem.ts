/**
 * A checagem dos relatórios do dia (docs/specs/avisos-e-relatorios-da-equipe.md, seção 4.1).
 *
 * 1. Lê as mensagens recentes dos grupos escolhidos e transforma em relatório
 *    as que têm o cabeçalho "Relatório <Nome>" de alguém do cadastro.
 * 2. Quem tem campos de relatório no cadastro, está ativo e não mandou o relatório do dia fica `ausente`, "Não veio".
 * 3. Agenda para agora o resumo ao telefone escolhido, pelo caminho de sempre
 *    das mensagens agendadas (caixa de saída, ritmo do canal, auditoria).
 *
 * Rodar de novo não duplica: a chave é pessoa + dia, e a mensagem já lida é pulada.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type pg from "pg";
import type { LlmEdgeConfig } from "@/lib/agent-engine/edge/llm/run-model-call";
import { samePhone } from "@/lib/channels/phone-variants";
import { logger } from "@/lib/logger";
import { lerRemetenteDeGrupo } from "@/lib/messaging/remetente-de-grupo";
import { openSharedContactConversation } from "@/lib/messaging/open-shared-contact-conversation";
import {
  camposDoRelatorioSchema,
  dataLocal,
  horaEDiaLocal,
  inicioDaLeitura,
  lerRelatorioComClaude,
  mandaRelatorio,
  relatoriosDasMensagens,
  textoDoResumo,
  type LeituraDoRelatorio,
} from "@/lib/avisos-equipe/relatorio-do-dia";

export interface ConfigDosRelatorios {
  organization_id: string;
  ativo: boolean;
  grupos: string[];
  horario: string;
  dias: number[];
  tz: string;
  telefone_do_resumo: string | null;
  configurado_por: string | null;
  ultima_checagem: string | null;
}

export interface ResultadoDaChecagem {
  data: string;
  lidos: number;
  aConferir: number;
  ausentes: number;
  resumoAgendado: boolean;
}

/** É hora de checar? Dia escolhido, horário já passou e ainda não checou hoje. */
export function horaDeChecar(cfg: Pick<ConfigDosRelatorios, "ativo" | "horario" | "dias" | "tz" | "ultima_checagem">, agora: Date): boolean {
  if (!cfg.ativo) return false;
  const { hora, diaDaSemana } = horaEDiaLocal(agora, cfg.tz);
  if (!cfg.dias.includes(diaDaSemana)) return false;
  if (hora < cfg.horario) return false;
  return cfg.ultima_checagem !== dataLocal(agora, cfg.tz);
}

interface Membro {
  id: string;
  nome: string;
  apelido: string | null;
  telefone: string;
  campos_do_relatorio: unknown;
}

interface Mensagem {
  id: string;
  body: string | null;
  created_at: string;
  metadata: unknown;
}

export async function checarRelatorios(
  admin: SupabaseClient,
  cfg: ConfigDosRelatorios,
  ia: { pool: pg.Pool; llm: LlmEdgeConfig },
  agora: Date = new Date(),
): Promise<ResultadoDaChecagem> {
  const org = cfg.organization_id;
  const hoje = dataLocal(agora, cfg.tz);
  const resultado: ResultadoDaChecagem = { data: hoje, lidos: 0, aConferir: 0, ausentes: 0, resumoAgendado: false };

  const { data: membrosLidos, error: erroMembros } = await admin
    .from("equipe_avisos")
    .select("id, nome, apelido, telefone, campos_do_relatorio")
    .eq("organization_id", org)
    .eq("ativo", true)
    .is("arquivado_em", null);
  if (erroMembros) throw new Error(`equipe: ${erroMembros.message}`);
  const membros = (membrosLidos ?? []) as Membro[];

  // 1. As mensagens dos grupos, ainda não lidas.
  if (cfg.grupos.length) {
    const { data: msgs, error } = await admin
      .from("messages")
      .select("id, body, created_at, metadata")
      .eq("organization_id", org)
      .in("conversation_id", cfg.grupos)
      .eq("direction", "inbound")
      .ilike("body", "%relat%")
      .gte("created_at", inicioDaLeitura(cfg.ultima_checagem, agora).toISOString())
      // As mais novas primeiro: se passar do teto, o que fica de fora é o antigo.
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) throw new Error(`mensagens: ${error.message}`);
    const encontrados = relatoriosDasMensagens(((msgs ?? []) as Mensagem[]).reverse(), membros, cfg.tz);
    const { data: jaLidas } = encontrados.length
      ? await admin.from("relatorios_da_equipe").select("message_id").eq("organization_id", org).in("message_id", encontrados.map((r) => r.msg.id))
      : { data: [] };
    const lidas = new Set((jaLidas ?? []).map((r) => (r as { message_id: string }).message_id));
    const novos = encontrados.filter((r) => !lidas.has(r.msg.id));

    const gravar = async ({ msg, membro, texto, data, aviso: avisoDaData }: (typeof novos)[number]): Promise<void> => {
      const remetente = lerRemetenteDeGrupo(msg.metadata);
      const outroNumero = remetente?.phone && !samePhone(remetente.phone, membro.telefone);
      const avisos = [avisoDaData, outroNumero ? "Enviado por outro número no grupo. Conferir." : null].filter(Boolean);

      const campos = camposDoRelatorioSchema.safeParse(membro.campos_do_relatorio);
      let leitura: LeituraDoRelatorio | null = null;
      try {
        leitura = await lerRelatorioComClaude({ texto, campos: campos.success ? campos.data : [], pool: ia.pool, cfg: ia.llm, tenantId: org });
      } catch (err) {
        logger.error("[relatorios-da-equipe] leitura falhou", { org, mensagem: msg.id, erro: err instanceof Error ? err.message : String(err) });
      }
      const aConferir = !leitura || avisos.length > 0;
      const { error: erroGravar } = await admin.from("relatorios_da_equipe").upsert(
        {
          organization_id: org,
          membro_id: membro.id,
          data,
          c: leitura?.c ?? {},
          checklist: leitura?.checklist ?? [],
          obs: leitura?.obs ?? null,
          ausente: false,
          nota: null,
          aviso: avisos.length ? avisos.join(" ") : leitura ? null : "Não consegui ler os números. Conferir.",
          situacao: aConferir ? "a_conferir" : "lido",
          message_id: msg.id,
          texto,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "organization_id,membro_id,data" },
      );
      if (erroGravar) {
        logger.error("[relatorios-da-equipe] relatório não gravado", { org, erro: erroGravar.message });
        return;
      }
      resultado.lidos++;
      if (aConferir) resultado.aConferir++;
    };
    // De cinco em cinco: a primeira checagem lê semanas de relatórios de uma vez.
    for (let i = 0; i < novos.length; i += 5) await Promise.all(novos.slice(i, i + 5).map(gravar));
  }

  // 2. Quem não mandou o de hoje fica "Não veio" (sem apagar um relatório que chegue depois).
  const { data: deHoje } = await admin
    .from("relatorios_da_equipe")
    .select("membro_id, situacao, ausente")
    .eq("organization_id", org)
    .eq("data", hoje);
  const comRelatorio = new Map((deHoje ?? []).map((r) => [(r as { membro_id: string }).membro_id, r as { situacao: string; ausente: boolean }]));
  const faltaram = membros.filter((m) => mandaRelatorio(m) && !comRelatorio.has(m.id));
  if (faltaram.length) {
    await admin.from("relatorios_da_equipe").upsert(
      faltaram.map((m) => ({ organization_id: org, membro_id: m.id, data: hoje, ausente: true, nota: "Não veio", situacao: "ausente" })),
      { onConflict: "organization_id,membro_id,data", ignoreDuplicates: true },
    );
    resultado.ausentes = faltaram.length;
  }

  // 3. O resumo ao dono, pela fila das mensagens agendadas.
  if (cfg.telefone_do_resumo && cfg.configurado_por) {
    const nome = (id: string) => membros.find((m) => m.id === id)?.nome.split(/\s+/)[0] ?? "?";
    const enviaram = [...comRelatorio.entries()].filter(([, r]) => !r.ausente).map(([id]) => nome(id));
    const aConferir = [...comRelatorio.entries()].filter(([, r]) => r.situacao === "a_conferir").map(([id]) => nome(id));
    const texto = textoDoResumo({ data: hoje, enviaram, faltaram: faltaram.map((m) => m.nome.split(/\s+/)[0] ?? m.nome), aConferir });
    try {
      const conversa = await openSharedContactConversation(admin, org, { phone_number: cfg.telefone_do_resumo, name: "Resumo dos relatórios", phone_whatsapp: "sim" });
      const { data: c } = await admin.from("conversations").select("channel_session_id").eq("organization_id", org).eq("id", conversa.conversation_id).single();
      if (c?.channel_session_id) {
        const { hora } = horaEDiaLocal(agora, cfg.tz);
        const { error } = await admin.from("mensagens_agendadas").insert({
          organization_id: org,
          conversation_id: conversa.conversation_id,
          contact_id: conversa.contact_id,
          channel_session_id: c.channel_session_id,
          title: "Resumo dos relatórios",
          body: texto,
          scheduled_at: agora.toISOString(),
          inicio_local: `${hoje}T${hora}`,
          tz: cfg.tz,
          created_by_user_id: cfg.configurado_por,
        });
        resultado.resumoAgendado = !error;
        if (error) logger.error("[relatorios-da-equipe] resumo não agendado", { org, erro: error.message });
      }
    } catch (err) {
      logger.error("[relatorios-da-equipe] resumo sem conversa", { org, erro: err instanceof Error ? err.message : String(err) });
    }
  }

  await admin
    .from("relatorios_da_equipe_config")
    .update({ ultima_checagem: hoje, updated_at: new Date().toISOString() })
    .eq("organization_id", org);
  return resultado;
}
