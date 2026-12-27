/**
 * Busca em mensagens no servidor (docs/specs/busca-em-mensagens.md).
 *
 * `admin` acha os CANDIDATOS (ids, pelo índice); `sessao` lê os textos, e é a
 * RLS dela que decide o que a pessoa vê. Nada do que o admin achou sai daqui
 * sem passar por essa leitura.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { acessoAoCanal } from "@/lib/channels/acesso-ao-canal";
import { idsDosCanaisDesativados } from "@/lib/channels/desativado";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import {
  padroesDaBusca,
  type MensagemEncontrada,
  type ResultadoDaBusca,
} from "@/lib/inbox/busca-em-mensagens";
import { podeVerPessoal } from "@/lib/inbox/pessoal";
import type { Actor } from "@/lib/api/handlers/types";

const LOTE = 100;
/** Teto de lotes: quem vê pouco da empresa não faz a busca varrer o histórico inteiro. */
const MAX_LOTES = 10;

const COLUNAS = `id, conversation_id, sent_at, direction, body,
  conversations:conversation_id!inner (
    contacts:contact_id (name, display_name, phone_number, is_personal, personal_owner_user_id))`;

interface Linha {
  id: string;
  conversation_id: string;
  sent_at: string;
  direction: "inbound" | "outbound";
  body: string | null;
  conversations: {
    contacts: {
      name: string | null;
      display_name: string | null;
      phone_number: string | null;
      is_personal: boolean;
      personal_owner_user_id: string | null;
    } | null;
  };
}

/**
 * As conexões da busca geral: as que a pessoa vê, sem as desativadas e sem a
 * privada que o administrador só alcança pelo cargo. Ler trecho dela seria ler a
 * conversa sem abri-la, e abrir é o que a auditoria registra.
 */
async function canaisDaBuscaGeral(sessao: SupabaseClient, admin: SupabaseClient, organizationId: string) {
  const [{ data, error }, desativados] = await Promise.all([
    admin.from("channel_sessions").select("id").eq("organization_id", organizationId),
    idsDosCanaisDesativados(sessao, organizationId),
  ]);
  if (error) throw new Error(error.message);
  const ids = ((data ?? []) as { id: string }[]).map((c) => c.id).filter((id) => !desativados.includes(id));
  const acessos = await Promise.all(ids.map((id) => acessoAoCanal(sessao, organizationId, id)));
  return ids.filter((_, i) => acessos[i]?.can_view === true && acessos[i]?.via_admin === false);
}

export async function buscarMensagens({
  sessao,
  admin,
  organizationId,
  actor,
  termo,
  conversaId = null,
  limite,
}: {
  sessao: SupabaseClient;
  admin: SupabaseClient;
  organizationId: string;
  actor: Actor;
  termo: string;
  conversaId?: string | null;
  limite: number;
}): Promise<ResultadoDaBusca> {
  const padroes = padroesDaBusca(termo);
  if (!padroes) return { itens: [], tem_mais: false };

  const canais = conversaId ? null : await canaisDaBuscaGeral(sessao, admin, organizationId);
  if (canais?.length === 0) return { itens: [], tem_mais: false };

  const itens: MensagemEncontrada[] = [];
  let antes: { sent_at: string; message_id: string } | null = null;
  for (let lote = 0; lote < MAX_LOTES; lote += 1) {
    const { data, error } = await admin.rpc("fn_mensagens_da_busca", {
      p_org: organizationId,
      p_principal: padroes.principal,
      p_padroes: padroes.padroes,
      p_conversa: conversaId,
      p_canais: canais,
      p_antes: antes?.sent_at ?? null,
      p_antes_id: antes?.message_id ?? null,
      p_limite: LOTE,
    });
    if (error) throw new Error(error.message);
    const candidatos = (data ?? []) as { message_id: string; sent_at: string }[];
    if (candidatos.length === 0) return { itens, tem_mais: false };

    const { data: lidas, error: erroDaLeitura } = await sessao
      .from("messages")
      .select(COLUNAS)
      .eq("organization_id", organizationId)
      .in("id", candidatos.map((c) => c.message_id));
    if (erroDaLeitura) throw new Error(erroDaLeitura.message);
    const porId = new Map(((lidas ?? []) as unknown as Linha[]).map((l) => [l.id, l]));

    for (const { message_id } of candidatos) {
      const linha = porId.get(message_id);
      if (!linha?.body) continue;
      const contato = linha.conversations.contacts;
      if (!podeVerPessoal(actor, contato)) continue;
      if (itens.length === limite) return { itens, tem_mais: true };
      itens.push({
        id: linha.id,
        conversation_id: linha.conversation_id,
        sent_at: linha.sent_at,
        direction: linha.direction,
        body: linha.body,
        contato: nomeDoContato(contato) ?? contato?.phone_number ?? null,
      });
    }
    if (candidatos.length < LOTE) return { itens, tem_mais: false };
    antes = candidatos[candidatos.length - 1]!;
  }
  return { itens, tem_mais: true };
}
