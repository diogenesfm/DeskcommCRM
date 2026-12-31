/**
 * AVISA QUEM AGENDOU que a mensagem não foi entregue: um item na Central, com o
 * botão que abre a conversa, e um push no aparelho da pessoa.
 *
 * O texto não leva nome nem telefone do cliente: quem precisa do dado abre a
 * conversa, com a permissão que tem. Sem quem agendou (saiu da equipe), o aviso é
 * da empresa inteira, senão ninguém o leria.
 *
 * Nunca lança: devolve `false` se o aviso não pôde ser gravado. O push é
 * complemento, e a falha dele só vai ao log.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { REFERENCIAS_DE_AVISO } from "@/lib/ai/inbox-destino";
import { traduzir } from "@/lib/i18n/dicionario";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { idiomaDoAviso, preencher } from "@/lib/i18n/idioma-do-aviso";
import type { Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { enviarPushAoUsuario } from "@/lib/notifications/web_push";

export type MotivoDoAviso = "esgotou" | "pode_ter_chegado" | "nao_adianta" | "numero_desconectado" | "sem_acesso";

const TITULO = "Mensagem agendada não entregue";
const CORPO: Record<MotivoDoAviso, string> = {
  esgotou:
    "A mensagem agendada para {quando} não foi entregue, nem nas 2 novas tentativas. Abra a conversa para ver o motivo e reenviar.",
  pode_ter_chegado:
    "A mensagem agendada para {quando} não teve a entrega confirmada. Ela pode ter chegado, por isso não foi enviada de novo. Confira na conversa antes de reenviar.",
  nao_adianta:
    "A mensagem agendada para {quando} não foi entregue, e tentar de novo não resolveria. Abra a conversa para ver o motivo.",
  numero_desconectado: "A mensagem agendada para {quando} não foi enviada: o número estava desconectado na hora.",
  sem_acesso:
    "A mensagem agendada para {quando} não foi enviada: quem agendou não pode mais responder por este número.",
};

/** "31/12 às 14:30", no fuso do agendamento. Fuso ilegível não derruba o aviso. */
function dataEHora(iso: string, tz: string | null, idioma: Idioma): string {
  const formatar = (timeZone: string) => {
    const partes = new Intl.DateTimeFormat(tagDeIdioma(idioma), {
      timeZone,
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(iso));
    const p = (tipo: string) => partes.find((x) => x.type === tipo)?.value ?? "";
    return `${p("day")}/${p("month")}${idioma === "pt-BR" ? " às" : ","} ${p("hour")}:${p("minute")}`;
  };
  try {
    return formatar(tz || "UTC");
  } catch {
    return formatar("UTC");
  }
}

export interface AgendadaNaoEntregue {
  organizationId: string;
  conversationId: string;
  autorId: string | null;
  previstaPara: string;
  tz: string | null;
  motivo: MotivoDoAviso;
}

export async function avisarAgendadaNaoEntregue(admin: SupabaseClient, a: AgendadaNaoEntregue): Promise<boolean> {
  try {
    return await avisar(admin, a);
  } catch (err) {
    logger.error("[mensagens-agendadas] aviso de falha lançou", { erro: err instanceof Error ? err.message : String(err) });
    return false;
  }
}

async function avisar(admin: SupabaseClient, a: AgendadaNaoEntregue): Promise<boolean> {
  let para: string | null = null;
  if (a.autorId) {
    const { data, error } = await admin
      .from("user_organizations")
      .select("user_id")
      .eq("organization_id", a.organizationId)
      .eq("user_id", a.autorId)
      .is("revoked_at", null)
      .maybeSingle();
    if (error) return false;
    para = data ? a.autorId : null;
  }
  const idioma = await idiomaDoAviso(admin, a.organizationId);
  const title = traduzir(TITULO, idioma);
  const body = preencher(traduzir(CORPO[a.motivo], idioma), { quando: dataEHora(a.previstaPara, a.tz, idioma) });
  const { error } = await admin.from("agent_inbox_items").insert({
    organization_id: a.organizationId,
    para_user_id: para,
    kind: "other",
    severity: "warn",
    title,
    body,
    ref_kind: "conversation",
    ref_id: a.conversationId,
  });
  if (error) {
    logger.error("[mensagens-agendadas] aviso de falha não gravado", { conversa: a.conversationId, erro: error.message });
    return false;
  }
  if (para) {
    try {
      await enviarPushAoUsuario(a.organizationId, para, {
        title,
        body,
        corpoSemPrevia: body,
        tag: `agendada:${a.conversationId}`,
        href: REFERENCIAS_DE_AVISO.conversation.href(a.conversationId),
      });
    } catch (err) {
      logger.warn("[mensagens-agendadas] push da falha não saiu", { erro: err instanceof Error ? err.message : String(err) });
    }
  }
  return true;
}
