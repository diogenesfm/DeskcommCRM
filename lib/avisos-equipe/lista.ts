/**
 * Os lotes de aviso à equipe para a tela: um resumo por `lote_id`, montado em
 * memória a partir das linhas de `mensagens_agendadas` (só as que têm lote).
 * O texto vem da PRIMEIRA linha do lote, já personalizada para aquela pessoa:
 * a tela mostra como exemplo, sem tentar reconstruir o `{nome}`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";

export interface ResumoDoLote {
  lote_id: string;
  criado_em: string;
  proximo_envio: string | null;
  recorrencia: string;
  texto: string;
  midia_tipo: string | null;
  como_voz: boolean;
  total: number;
  agendadas: number;
  encaminhadas: number;
  falhas: number;
  canceladas: number;
  destinatarios: { agendamento_id: string; contact_id: string; nome: string | null; status: string; scheduled_at: string }[];
}

interface Linha {
  id: string;
  lote_id: string;
  contact_id: string;
  body: string;
  status: string;
  scheduled_at: string;
  recorrencia: string;
  midia_tipo: string | null;
  como_voz: boolean;
  created_at: string;
  contato: { name: string | null; display_name: string | null } | null;
}

export async function listarLotes(
  admin: SupabaseClient,
  organizationId: string,
  limiteDeLinhas = 1000,
): Promise<{ lotes: ResumoDoLote[]; erro: boolean }> {
  const { data, error } = await admin
    .from("mensagens_agendadas")
    .select("id, lote_id, contact_id, body, status, scheduled_at, recorrencia, midia_tipo, como_voz, created_at, contato:contact_id(name, display_name)")
    .eq("organization_id", organizationId)
    .not("lote_id", "is", null)
    .order("created_at", { ascending: false })
    .order("scheduled_at", { ascending: true })
    .limit(limiteDeLinhas);
  if (error) return { lotes: [], erro: true };

  const porLote = new Map<string, ResumoDoLote>();
  for (const l of (data ?? []) as unknown as Linha[]) {
    let r = porLote.get(l.lote_id);
    if (!r) {
      r = {
        lote_id: l.lote_id,
        criado_em: l.created_at,
        proximo_envio: null,
        recorrencia: l.recorrencia,
        texto: l.body,
        midia_tipo: l.midia_tipo,
        como_voz: l.como_voz,
        total: 0,
        agendadas: 0,
        encaminhadas: 0,
        falhas: 0,
        canceladas: 0,
        destinatarios: [],
      };
      porLote.set(l.lote_id, r);
    }
    r.total++;
    if (l.status === "agendada") {
      r.agendadas++;
      if (!r.proximo_envio || l.scheduled_at < r.proximo_envio) r.proximo_envio = l.scheduled_at;
    } else if (l.status === "encaminhada") r.encaminhadas++;
    else if (l.status === "falhou") r.falhas++;
    else if (l.status === "cancelada") r.canceladas++;
    r.destinatarios.push({
      agendamento_id: l.id,
      contact_id: l.contact_id,
      nome: nomeDoContato(l.contato),
      status: l.status,
      scheduled_at: l.scheduled_at,
    });
  }
  return { lotes: [...porLote.values()], erro: false };
}
