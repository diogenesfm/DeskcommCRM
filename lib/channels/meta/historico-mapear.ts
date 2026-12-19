/**
 * Lê uma parte do histórico da coexistência (campo `history`) — módulo puro.
 *
 * Formato: referência da Meta, webhooks/reference/history. Duas entregas chegam
 * pelo mesmo campo: as conversas (`history[].threads[].messages[]`) e, depois, os
 * arquivos dos últimos 14 dias (`messages[]`, com o mesmo `wamid`).
 *
 * Nada aqui inventa conteúdo: a Meta omite o arquivo (`media_placeholder`) e a
 * linha guarda só essa marca; mensagem sem data fica de fora, em vez de 1970.
 */
import { nomeDeArquivoLimpo } from "@/lib/messaging/media/nome-de-arquivo";

import { samePhone } from "../phone-variants";
import { parseMetaInboundContact } from "./contact-card";
import { noVocabularioDoCrm, objetoSimples, str, textoDoClique } from "./webhook";

/** O dono do número não quis compartilhar o histórico. */
const CODIGO_DA_RECUSA = 2593109;

/** Não são mensagem nova: alteram uma que talvez nem exista aqui. */
const FORA = new Set(["reaction", "revoke", "edit"]);

const STATUS: ReadonlyMap<string, string> = new Map([
  ["READ", "read"],
  ["PLAYED", "read"],
  ["DELIVERED", "delivered"],
  ["ERROR", "failed"],
]);

/** `metadata.media_status` da mensagem cujo arquivo a Meta não mandou. */
export const MIDIA_NAO_ENVIADA = "nao_enviada";

export interface MensagemDoHistorico {
  externalId: string;
  /** `true` = enviada pela empresa. */
  saida: boolean;
  type: string;
  body: string | null;
  sentAt: string;
  status: string;
  media: { id: string; mime: string | null } | null;
  metadata: Record<string, unknown>;
}

export interface ConversaDoHistorico {
  /** Telefone do cliente, só dígitos. */
  telefone: string;
  mensagens: MensagemDoHistorico[];
}

export interface ParteDoHistorico {
  recusado: boolean;
  progresso: number | null;
  fase: number | null;
  conversas: ConversaDoHistorico[];
  /** Arquivos de mensagens que vieram (ou virão) numa entrega de conversas. */
  midias: MensagemDoHistorico[];
  ignoradas: number;
}

function digitos(v: unknown): string {
  // Só telefone: a Meta também usa ids com letras (`US.1349…`), e os dígitos
  // deles virariam o número de outra pessoa.
  return typeof v === "string" && /^\+?[\d\s().-]+$/.test(v.trim()) ? v.replace(/\D/g, "") : "";
}

function mesmoNumero(a: string, b: string): boolean {
  return a !== "" && b !== "" && samePhone(a, b);
}

function lista(v: unknown): Record<string, unknown>[] {
  if (!Array.isArray(v)) return [];
  return v.map(objetoSimples).filter((x): x is Record<string, unknown> => x !== null);
}

function lerMensagem(raw: Record<string, unknown>, saida: boolean): MensagemDoHistorico | null {
  const externalId = str(raw.id);
  const tipo = str(raw.type) ?? "unknown";
  const segundos = Number(raw.timestamp);
  if (!externalId || FORA.has(tipo) || !Number.isFinite(segundos) || segundos <= 0) return null;

  const base = {
    externalId,
    saida,
    sentAt: new Date(segundos * 1000).toISOString(),
    status: saida ? (STATUS.get(str(objetoSimples(raw.history_context)?.status) ?? "") ?? "sent") : "delivered",
  };
  if (tipo === "media_placeholder") {
    return {
      ...base,
      type: "document",
      body: null,
      media: null,
      metadata: { raw_type: tipo, media_status: MIDIA_NAO_ENVIADA },
    };
  }

  const clique = tipo === "button" || tipo === "interactive";
  const corpo = tipo === "contacts" || clique ? null : objetoSimples(raw[tipo]);
  const cartao = tipo === "contacts" ? parseMetaInboundContact(raw) : null;
  const { tipoCrm, rawType } = noVocabularioDoCrm(tipo);
  const idDaMidia = str(corpo?.id);
  const arquivo = nomeDeArquivoLimpo(str(corpo?.filename));
  return {
    ...base,
    type: tipoCrm,
    body: clique
      ? textoDoClique(raw, tipo)
      : tipoCrm === "text"
        ? str(objetoSimples(raw.text)?.body)
        : (cartao?.name ?? str(corpo?.caption)),
    media: idDaMidia ? { id: idDaMidia, mime: str(corpo?.mime_type) } : null,
    metadata: {
      ...(idDaMidia ? { meta_media_id: idDaMidia, voice: corpo?.voice === true } : {}),
      ...(arquivo ? { media_filename: arquivo } : {}),
      ...(cartao ? { shared_contact: cartao } : {}),
      ...(rawType ? { raw_type: rawType } : {}),
    },
  };
}

export function lerParteDoHistorico(valor: Record<string, unknown>): ParteDoHistorico {
  const proprio = digitos(objetoSimples(valor.metadata)?.display_phone_number);
  const parte: ParteDoHistorico = {
    recusado: false,
    progresso: null,
    fase: null,
    conversas: [],
    midias: [],
    ignoradas: 0,
  };

  for (const raw of lista(valor.messages)) {
    const m = lerMensagem(raw, mesmoNumero(digitos(raw.from), proprio));
    if (m?.media) parte.midias.push(m);
    else parte.ignoradas += 1;
  }

  for (const bloco of lista(valor.history)) {
    if (lista(bloco.errors).some((e) => e.code === CODIGO_DA_RECUSA)) parte.recusado = true;
    const meta = objetoSimples(bloco.metadata);
    if (typeof meta?.progress === "number") {
      parte.progresso = Math.max(parte.progresso ?? 0, Math.min(100, meta.progress));
    }
    if (typeof meta?.phase === "number") parte.fase = meta.phase;

    for (const thread of lista(bloco.threads)) {
      const mensagens = lista(thread.messages);
      const telefone =
        digitos(thread.id) ||
        digitos(objetoSimples(thread.context)?.wa_id) ||
        mensagens.map((m) => digitos(m.from)).find((f) => f && !mesmoNumero(f, proprio)) ||
        "";
      // Sem telefone não há contato; o próprio número é a conversa "comigo mesmo".
      if (!telefone || mesmoNumero(telefone, proprio)) {
        parte.ignoradas += mensagens.length;
        continue;
      }
      const lidas: MensagemDoHistorico[] = [];
      for (const raw of mensagens) {
        const de = digitos(raw.from);
        const m = lerMensagem(raw, mesmoNumero(de, proprio) || (de !== "" && !mesmoNumero(de, telefone)));
        if (m) lidas.push(m);
        else parte.ignoradas += 1;
      }
      if (lidas.length > 0) parte.conversas.push({ telefone, mensagens: lidas });
    }
  }
  return parte;
}
