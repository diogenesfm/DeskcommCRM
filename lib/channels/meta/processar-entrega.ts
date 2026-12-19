/**
 * O que uma entrega da Meta faz num canal, depois de autenticada.
 *
 * Servem-se dele os dois endereços: o do número (`/webhooks/meta/<token>`) e o do
 * aplicativo (`/webhooks/meta/app`). Quem chama já conferiu a assinatura e já
 * decidiu o canal; aqui a organização vem SEMPRE da sessão, nunca do corpo.
 */
import type { createAdminClient } from "@/lib/supabase/admin";

import { invalidarRetrato } from "@/lib/cron/piso-ocioso";
import { logger } from "@/lib/logger";
import {
  emitirFalhaDeEntrega,
  telefoneDoEmbed,
  type EmbedDoContato,
} from "@/lib/messaging/falha-de-entrega";

import { avisarStatusDoModelo, desfechoDoAviso } from "./aviso-do-modelo";
import { aplicarAccountUpdate } from "./desconexao";
import { guardarParteDoHistorico } from "./historico-fila";
import {
  ingestMetaAppContactSync,
  ingestMetaEcho,
  ingestMetaInbound,
  ingestMetaReaction,
} from "./ingest";
import type { MetaWebhookSession } from "./session";
import { statusUpdate } from "./status-update";
import {
  MOTIVO_CONTATO_ANONIMIZADO,
  MOTIVO_TITULAR_APAGADO,
  perguntarTitularesApagadosNoLote,
  type ApagadosNoLote,
} from "./titular-apagado";
import type { MetaWebhookEvent } from "./webhook";

export interface EntregaProcessada {
  /** Um por evento, para quem depura distinguir sucesso de falha. */
  desfechos: string[];
  /**
   * `false` = não foi gravado algo que a Meta só manda UMA vez (histórico, agenda
   * do celular, desconexão): responda 5xx, e ela reenvia. Refazer é seguro.
   */
  guardado: boolean;
}

export async function processarEntregaMeta(
  admin: ReturnType<typeof createAdminClient>,
  sessao: MetaWebhookSession,
  eventos: readonly MetaWebhookEvent[],
  requestId: string,
): Promise<EntregaProcessada> {
  const now = new Date().toISOString();
  /**
   * Desfecho de cada ingestão. Existe porque a versão anterior fazia
   * `await ingestMetaInbound(...)` e DESCARTAVA o retorno: um insert que falhava
   * virava `{"received": 1}` com nada gravado, e "chegou e falhou" ficava
   * indistinguível de "não chegou". Custou uma hora de diagnóstico no lugar errado.
   */
  const desfechos: string[] = [];
  /**
   * A pergunta do apagado a pedido é feita UMA vez por lote, não por contato
   * (`perguntarTitularesApagadosNoLote`, migration 9321). Estados:
   * `undefined` = ainda não perguntou; `null` = perguntou e FALHOU (cada evento
   * cai na pergunta individual da ingestão, que falha fechada sem parar o lote).
   */
  let apagadosDaAgenda: ApagadosNoLote | null | undefined;
  /** Quantos contatos da agenda ficaram de fora por LGPD — vai ao log no fim. */
  let puladosPorTitularApagado = 0;
  let puladosPorContatoAnonimizado = 0;

  let guardado = true;

  for (const e of eventos) {
    // O evento chega carimbado com a WABA; se não for a desta sessão, ignoramos.
    // Confiar no `entry.id` para escolher a org seria aceitar o corpo como fonte.
    if (sessao.wabaId && e.wabaId && e.wabaId !== sessao.wabaId) continue;

    if (e.kind === "inbound_message") {
      // A metade que faltava: mensagem do contato vira linha no inbox, move lead,
      // acorda o agente — e carimba `last_inbound_at`, que é o que ABRE a janela
      // de 24h que o gate da Fase 4 calcula.
      // A organização vem do TOKEN DO PATH, nunca do corpo: é a mesma fonte que
      // decide onde os dois updates abaixo escrevem. Sem ela a ingestão
      // resolvia a sessão só pelo `phone_number_id` do payload — e duas
      // organizações com o mesmo número faziam a mensagem ser descartada para
      // as duas, com 200 na resposta (issue #236).
      const r = await ingestMetaInbound(admin, e, { organizationId: sessao.organizationId });
      desfechos.push(r.status);
      if (r.status === "failed" || r.status === "no_session") {
        // 2xx continua (a Meta re-entregaria em loop), mas a falha NÃO fica muda:
        // vai ao log estruturado e ao corpo da resposta.
        console.error("[meta.ingest] inbound não ingerido", {
          status: r.status,
          reason: r.status === "failed" ? r.reason : undefined,
          external_id: e.externalId,
          phone_number_id: e.phoneNumberId,
        });
      }
      continue;
    }

    if (e.kind === "reaction") {
      // Reação (#2797): linha LIGADA à mensagem alvo, e sem carimbo nenhum —
      // o carimbo abriria a janela de 24h, moveria a ordenação da Inbox e
      // geraria prévia/contador por um gesto que não é mensagem. Quem grava é
      // `ingestMetaReaction`, que também trata a remoção (emoji vazio) e o
      // descarte de reação sem alvo.
      const r = await ingestMetaReaction(admin, e, { organizationId: sessao.organizationId });
      desfechos.push(`reacao:${r.status}`);
      if (r.status === "failed" || r.status === "no_session") {
        logger.error("[meta.ingest] reação não ingerida", {
          request_id: requestId,
          status: r.status,
          reason: r.status === "failed" ? r.reason : undefined,
          external_id: e.externalId,
        });
      }
      continue;
    }

    if (e.kind === "outbound_echo") {
      // Coexistência: resposta dada pelo app WhatsApp Business. Entra na conversa
      // como saída de humano e pausa a IA — ver `ingestMetaEcho`. Mesma política
      // de falha da recebida: 2xx sempre, falha no log e no corpo.
      const r = await ingestMetaEcho(admin, e, { organizationId: sessao.organizationId });
      desfechos.push(`eco:${r.status}`);
      if (r.status === "failed" || r.status === "no_session") {
        logger.error("[meta.ingest] eco do app não ingerido", {
          request_id: requestId,
          status: r.status,
          reason: r.status === "failed" ? r.reason : undefined,
          external_id: e.externalId,
          phone_number_id: e.phoneNumberId,
        });
      }
      continue;
    }

    if (e.kind === "app_contact_sync") {
      // Coexistência: contato criado/editado no ENDEREÇO do app. Entra no CRM com
      // o nome do celular — sem conversa, sem mensagem e sem tocar na IA, porque
      // nada foi trocado (ver `ingestMetaAppContactSync`). Ao contrário das outras
      // duas, a falha vira 5xx: a agenda inteira só vem uma vez por conexão.
      // A pergunta do titular apagado a pedido é do LOTE: uma consulta para
      // todos os contatos desta entrega, feita na primeira vez que um deles
      // aparece. Se ela falhar (`null`), cada evento cai na pergunta individual
      // da ingestão — falha fechada, e o lote continua.
      if (apagadosDaAgenda === undefined) {
        const lote = await perguntarTitularesApagadosNoLote(
          admin,
          sessao.organizationId,
          eventos.filter((x) => x.kind === "app_contact_sync").map((x) => x.phone),
        );
        apagadosDaAgenda = lote.erro ? null : lote.apagados;
        if (lote.erro) {
          logger.error("[meta.ingest] a pergunta do titular apagado no lote falhou", {
            request_id: requestId,
            erro: lote.erro,
            contatos_no_lote: eventos.filter((x) => x.kind === "app_contact_sync").length,
          });
        }
      }
      const r = await ingestMetaAppContactSync(
        admin,
        e,
        { organizationId: sessao.organizationId },
        apagadosDaAgenda ?? undefined,
      );
      desfechos.push(`contato:${r.status}`);
      if (r.status === "ignored" && r.reason === MOTIVO_TITULAR_APAGADO) {
        puladosPorTitularApagado += 1;
      }
      if (r.status === "ignored" && r.reason === MOTIVO_CONTATO_ANONIMIZADO) {
        puladosPorContatoAnonimizado += 1;
      }
      if (r.status === "failed") guardado = false;
      if (r.status === "failed" || r.status === "no_session") {
        logger.error("[meta.ingest] contato do app não sincronizado", {
          request_id: requestId,
          status: r.status,
          reason: r.status === "failed" ? r.reason : undefined,
          phone_number_id: e.phoneNumberId,
        });
      }
      continue;
    }

    if (e.kind === "history") {
      // Só guarda: uma parte pode ter milhares de mensagens, e quem grava é o
      // cron (`historico-fila.ts`). O número conferido evita que o histórico de
      // um número irmão da mesma conta caia neste canal.
      if (sessao.phoneNumberId && e.phoneNumberId && e.phoneNumberId !== sessao.phoneNumberId) {
        desfechos.push("historico:outro_numero");
        continue;
      }
      const ok = await guardarParteDoHistorico(admin, sessao, e);
      if (ok) invalidarRetrato();
      else guardado = false;
      desfechos.push(ok ? "historico:guardado" : "historico:falhou");
      continue;
    }

    if (e.kind === "account_update") {
      const r = await aplicarAccountUpdate(admin, sessao, e);
      if (r === "falhou") guardado = false;
      desfechos.push(`conta:${r}`);
      continue;
    }

    if (e.kind === "template_status") {
      // A revisão da plataforma decide DEPOIS da criação: sem este update o
      // espelho ficava em PENDING até alguém clicar em Sincronizar.
      const { data: espelhados, error: erroDoEspelho } = await admin
        .from("meta_templates")
        .update({ status: e.event, rejected_reason: e.reason, updated_at: now })
        .eq("organization_id", sessao.organizationId)
        .eq("waba_id", e.wabaId)
        .eq("name", e.templateName)
        .eq("language", e.templateLanguage)
        .select("id");

      // ── O empurrão para olhar (#3635, fatia 3) ─────────────────────────
      //
      // O espelho atualizado é o que a tela mostra; ninguém abre a tela de
      // modelos por acaso. O aviso é o que faz o operador saber que a Meta
      // mexeu no modelo ANTES de a campanha falhar.
      //
      // DEPOIS do update, nunca antes: aviso que chega com o espelho velho
      // contradiz a tela que ele manda abrir. E `avisarStatusDoModelo` não
      // lança — falha dela não pode virar 5xx (a Meta re-entregaria o mesmo
      // evento para sempre) nem desfazer o espelho já gravado.
      //
      // E só quando o update CASOU linha: update de zero linhas volta sem erro,
      // e o aviso de um modelo que este CRM não espelha mandaria abrir uma
      // lista onde ele não aparece.
      let desfecho = "modelo_nao_atualizado";
      if (!erroDoEspelho && (espelhados?.length ?? 0) > 0) {
        desfecho = desfechoDoAviso(
          await avisarStatusDoModelo(
            admin,
            { organizationId: sessao.organizationId, channelSessionId: sessao.id },
            e,
          ),
        );
      }
      desfechos.push(desfecho);
    } else if (e.status === "failed") {
      // A recusa da plataforma chega DEPOIS do 200 (131047 fora da janela,
      // 131026 número não registrado, 132015 template pausado). O evento inteiro
      // vira colunas como no ramo de baixo — e a falha emite `message.failed`
      // para quem integra (#1614), que até aqui não tinha gatilho nenhum.
      //
      // `.neq("status", "failed")` é o "uma vez": a Meta reentrega o mesmo
      // status enquanto não recebe 2xx, e cada reentegra seria mais um aviso
      // para o sistema do integrador sobre a MESMA falha. Só a primeira
      // atualiza uma linha, e só a primeira devolve linha — `linha` é o gatilho
      // da emissão, então 0 linhas = 0 eventos.
      const { data: linha } = await admin
        .from("messages")
        .update(statusUpdate(e, now))
        .eq("organization_id", sessao.organizationId)
        .eq("external_id", e.externalId)
        .neq("status", "failed")
        .select(
          "id, conversation_id, contact_id, sent_via, error_code, error_message, contacts:contact_id(phone_number)",
        )
        .maybeSingle();
      if (linha) {
        const falha = linha as {
          id: string;
          conversation_id: string | null;
          contact_id: string | null;
          sent_via: string | null;
          error_code: string | null;
          error_message: string | null;
          // FK de N para 1: o PostgREST devolve OBJETO em tempo de execução,
          // embora a tipagem gerada diga lista. `telefoneDoEmbed` aceita os dois.
          contacts: EmbedDoContato;
        };
        await emitirFalhaDeEntrega(admin, {
          organizationId: sessao.organizationId,
          source: "meta-status-webhook",
          requestId,
          falha: {
            message_id: falha.id,
            conversation_id: falha.conversation_id,
            contact_id: falha.contact_id,
            contact: telefoneDoEmbed(falha.contacts),
            sent_via: falha.sent_via,
            erro: { codigo: falha.error_code ?? "", titulo: falha.error_message },
          },
        });
      }
    } else {
      // O evento inteiro vira colunas, não só `status`: quando a Meta ACEITA o
      // template e reprova a entrega depois, o motivo só existe aqui. Ver
      // `lib/channels/meta/status-update.ts`.
      //
      // O `delivered_at` como está no banco é lido ANTES: a hora da entrega é
      // de uma vez só e o `read` chega depois do `delivered` — sem olhar a
      // linha, ele reescrevia o instante em que a mensagem tocou o aparelho
      // (#4316). Mesma guarda do `carimbarUmaVez` do canal não-oficial. O
      // `read_at` vem junto pela mesma razão: webhook reentregue não pode
      // mover a hora em que o cliente abriu a mensagem.
      const { data: carimbos } = await admin
        .from("messages")
        .select("delivered_at, read_at")
        .eq("organization_id", sessao.organizationId)
        .eq("external_id", e.externalId)
        .maybeSingle();
      await admin
        .from("messages")
        .update(statusUpdate(e, now, carimbos ?? {}))
        .eq("organization_id", sessao.organizationId)
        .eq("external_id", e.externalId);
    }
  }

  // O que ficou de fora por LGPD NÃO pode sumir em silêncio: a rota responde 200
  // e `outcomes` só diz `contato:ignored`. O contador diz QUANTOS (nunca o
  // telefone: PII não vai para o log), e só aparece quando houve pulo.
  if (puladosPorTitularApagado > 0 || puladosPorContatoAnonimizado > 0) {
    logger.info("[meta.ingest] contatos da agenda não sincronizados por LGPD", {
      request_id: requestId,
      organization_id: sessao.organizationId,
      pulados_por_titular_apagado: puladosPorTitularApagado,
      pulados_por_contato_anonimizado: puladosPorContatoAnonimizado,
    });
  }

  return { desfechos, guardado };
}
