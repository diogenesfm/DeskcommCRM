# Coexistência: sincronizar contatos e histórico, janela da Meta e desconexão

Aprovado pelo dono em 18/12/2026, com a opção de trazer contatos **e** histórico.

## Problema

A conexão em Coexistência (mesmo número no celular e na API oficial) já existia, mas faltavam quatro coisas:

- **Ninguém pedia a sincronização.** A Meta só envia contatos e histórico se o CRM pedir, em até 24 horas depois da conexão, e cada pedido vale uma única vez. Sem ele, o passado se perde.
- **A janela da Meta estava na versão 3**, desligada em 15/10/2026.
- **A resposta dada pelo celular não tirava a conversa da Fila** no canal oficial, só no canal por QR code.
- **A tela seguia mostrando o número como conectado** depois que a Meta o desconectava.

## O endereço fixo do aplicativo

A Meta só deixa assinar `history` com um endereço já verificado. O endereço do canal (`/webhooks/meta/<token>`) só nasce depois da conexão. Além disso, `account_update` e `message_template_status_update` vão sempre para o endereço do aplicativo, nunca para o do número.

Por isso existe `/api/v1/webhooks/meta/app`:

- fica no ar antes da primeira conexão e aparece em `/admin/meta`;
- GET responde ao desafio com o verify token da instalação;
- POST confere a assinatura com o segredo do aplicativo, acha os canais ativos pelo WABA de cada `entry` e processa a entrega para cada um. WABA desconhecido responde 200 e não grava conteúdo.

As duas rotas usam o mesmo processamento (`lib/channels/meta/processar-entrega.ts`).

## Pedido de sincronização

`POST {graph}/{phone_number_id}/smb_app_data`, primeiro `smb_app_state_sync` (contatos) e depois `history`.

- Só é feito com o endereço do canal registrado na Meta. Sem isso, o histórico iria para outro lugar e não daria para pedir de novo.
- Falha nos contatos não impede o pedido do histórico. Nenhuma das duas desfaz a conexão.
- `POST /api/v1/channels/official/sincronizar` pede de novo só o que não foi aceito. A tela mostra o botão quando há o que repetir.

## Histórico

1. O webhook grava cada parte em `webhook_events_log` (`event_type` `meta_historico` ou `meta_historico_midia`, `status = 'received'`) **antes** de responder. Se não conseguir gravar, responde 5xx e a Meta reenvia.
2. O cron `historico-import` esvazia essa fila, do mais antigo para o mais novo, dentro de um orçamento de tempo. O que não couber fica para a próxima volta.
3. Depois de gravada, a parte vira `processed` e o conteúdo é apagado da fila. Depois de 10 tentativas e de 48 horas, vira `dead` e a Central avisa. A poda do arquivo de webhooks não apaga o conteúdo de parte que ainda espera.

Regras de cada mensagem importada:

- Leva `metadata.historico_importado`. Não entra na Fila, não aciona a IA, não gera notificação e não reabre conversa.
- A mesma mensagem não é gravada duas vezes (`external_id`).
- Contato apagado a pedido (LGPD) não volta. Se a consulta falhar, nada é gravado.
- Números internos de aviso são ignorados.
- Reação, edição e mensagem apagada não viram mensagem.
- A mídia vem em outra entrega e só para os últimos 14 dias. Até chegar, a mensagem aparece sem o arquivo.

Se o dono do número recusar o compartilhamento, a tela diz isso.

## O estado na tela

Fica em `channel_sessions.metadata.meta_sincronizacao`: quando cada parte foi pedida, se foi aceita, o progresso informado pela Meta e quantas mensagens entraram. A escrita é atômica, porque as partes chegam ao mesmo tempo. Uma conexão nova começa do zero quando a Meta aceita o pedido. O andamento é gravado uma vez por volta do cron: cada escrita no canal revisa as conversas dele e derruba as sugestões de resposta abertas. "Concluído" exige progresso 100 e fila vazia.

## Janela da Meta

- A versão fica fixada em v4, com os parâmetros de Coexistência documentados.
- A volta também é aceita no formato v5 (`messaging_account_ids`). Com mais de uma conta, a tela mostra erro em vez de escolher.

## Resposta pelo celular

O eco de uma mensagem enviada pelo aplicativo carimba a conversa com `fn_marcar_respondida_pelo_celular`, como no canal por QR code (ver `respondida-pelo-celular.md`).

## Desconexão

`account_update` com `PARTNER_REMOVED` ou `ACCOUNT_OFFBOARDED` marca o canal como `FAILED`, guarda o motivo e cria o aviso na Central. A tela explica e oferece conectar de novo. `ACCOUNT_RECONNECTED` ou uma conexão nova limpa tudo. O cron de saúde não sobrescreve essa marca. Aviso mais velho que a conexão atual é ignorado, porque a Meta reentrega por dias.

Histórico, agenda e desconexão que não puderem ser gravados respondem 5xx, e a Meta reenvia.

## Limites

- Grupos não vêm. O histórico cobre até 6 meses.
- A conexão pode derrubar os aparelhos vinculados, inclusive a sessão por QR code do mesmo número.
- Um número que já estava por QR code passa a ter uma segunda conversa por contato, com o histórico oficial.
- A agenda é gravada dentro do próprio webhook. Agendas muito grandes podem precisar de reenvio da Meta.
- A Meta não permite conferir por API quais campos estão assinados. Isso é feito no painel dela.

## Banco

Nenhuma migration.
