# Conversa respondida pelo celular sai da Fila

Pedido do dono em 18/12/2026, com a opção (A) aprovada.

## Problema

Parte do atendimento ainda é feita no celular, fora do CRM. A mensagem enviada pelo celular chega ao CRM e é gravada, mas a conversa continua parecendo sem resposta:

- **Ela fica na Fila.** A Fila é a conversa sem dono e com o automático desligado. Pelo CRM, quem responde primeiro vira dono e a conversa sai da Fila. Pelo celular não há quem assumir. Além disso, a resposta pelo celular pausa a IA, o que leva a conversa para a Fila.
- **Ela sobe em "Esperando há mais tempo".** Depois da resposta, `awaiting_since` volta para o horário da última mensagem do cliente, em vez de ficar vazio. A conversa respondida ainda aparece como "esperando há 2 horas".

## Regra

Uma conversa está **respondida pelo celular** quando a última resposta genuína dada pelo celular tem horário igual ou posterior à última mensagem do cliente.

- Ela sai da aba Fila, do contador da aba e da posição na fila.
- Ela aparece em "Todas" com o selo "Respondida pelo celular".
- Quando o cliente escreve de novo, ela volta para a Fila. A espera passa a contar dessa nova mensagem.
- Status, dono e `awaiting_since` não mudam, e a conversa não é finalizada.

**O que não conta como resposta pelo celular:**
- O eco de um envio do próprio CRM (pelo compositor, pela IA ou por uma regra).
- Os comandos `#on` e `#off`.

## Como foi feito

**Banco (migration 9636):**
- Coluna `conversations.respondida_pelo_celular_em`.
- `fn_marcar_respondida_pelo_celular(conversa, instante)`: só o `service_role` chama, e ela guarda o horário mais novo.
- Campo calculado `respondida_pelo_celular(conversations)`, que o PostgREST expõe.

**Ingestão:** `lib/waha/ingest.ts` chama o carimbo logo depois de `fn_mark_conversation_message` na saída pelo celular. Isso vale só para mensagem que não é eco nem comando. Se o carimbo falhar, um aviso vai para o log e a conversa segue na Fila, como antes.

**Filtro e selo:**
- `soQuemAguardaResposta` (`lib/inbox/respondida-pelo-celular.ts`) é aplicada:
  - na lista da Fila, nas duas portas (`comando` e o legado `assigned_to=unassigned`);
  - no contador da aba e na contagem por setor;
  - em `getQueueStatus`, `getQueuePositions` e `getQueuePosition`.
- No tempo real, a linha sai da Fila aberta quando chega o carimbo.
- Na linha da conversa aparece o selo.
- `respondidaPeloCelular` é o espelho TypeScript da regra do banco. Os dois são casados pelo invariante `tests/invariants/respondida-pelo-celular.test.ts`.

## Fora do escopo

- **Grupos de WhatsApp:** seguem o caminho próprio de ingestão de grupo.
- **Zernio:** a regra é a mesma, mas o canal ainda não carimba. Carimbam o WAHA (número por QR code) e o canal oficial da Meta em Coexistência (`coexistencia-sincronizacao.md`).
- **Painel de operação do dia:** já compara `awaiting_since` com `last_outbound_at`, então já trata a conversa como respondida.
