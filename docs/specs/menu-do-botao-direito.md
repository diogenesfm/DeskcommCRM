# Menu do botão direito na lista de conversas

Pedido do dono (15/12/2026): clicar com o botão direito numa conversa da lista abre um menu com as opções do WhatsApp Web e, abaixo, as opções que já estão no "⋯" do cabeçalho. Desenho aprovado em 15/12/2026.

## Por quê

Hoje toda ação na conversa exige abri-la e achar o "⋯". O WhatsApp Web ensinou a equipe a agir direto na lista; o CRM deve responder ao mesmo gesto.

## Como abre

- Clique direito na linha da lista. No toque, pressionar e segurar (500 ms) abre o mesmo menu.
- O menu nasce no ponto do clique; Esc ou clique fora fecha. O clique normal continua abrindo a conversa.
- Linha sem permissão de agir (`podeAgirNaLinha` falso) não abre menu: o navegador mostra o dele.

## Itens, na ordem do WhatsApp

1. **Arquivar conversa** — a mesma ação do "⋯" (`PATCH status=archived`), com a mesma confirmação. Some em conversa já arquivada.
2. **Silenciar notificações** (submenu: 8 horas, 1 semana, Sempre) ou **Reativar notificações**. Vale só para quem silenciou: não toca som, não mostra aviso nem push para essa pessoa. A conversa ganha um sino cortado na lista. Contadores não mudam.
3. **Fixar no topo / Desafixar** — já existe (`/fixar`), da organização.
4. **Marcar como não lida** — já existe (`/mark-unread`).
5. **Adicionar aos favoritos / Remover dos favoritos** — por pessoa. Estrela na linha e botão novo **Favoritas** na barra de filtros.
6. **Etiquetas** (submenu; até 26/12/2026 "Adicionar à lista", ver `caixa-de-entrada.md`) — as etiquetas da conversa (`conversations.tags`, as que sincronizam com o WhatsApp). Marca/desmarca uma etiqueta do vocabulário; o limite de 20 etiquetas vale.
7. **Fechar conversa** — só na conversa aberta: fecha o painel. Não encerra o atendimento.
8. **Limpar conversa** — gerente e administrador. Oculta no CRM, para toda a equipe, as mensagens **recebidas** que existem agora (a regra do "Ocultar no CRM" por mensagem: só recebidas, não apagadas). Não apaga nada no WhatsApp nem no banco. Pede confirmação. **Desfazer limpeza** aparece enquanto houver limpeza feita e restaura só o que a limpeza ocultou.
9. **Sair do grupo** — só em grupo de WhatsApp (WAHA), gerente e administrador. Pede confirmação e sai de verdade do grupo no WhatsApp. Auditado. A conversa fica no CRM com o histórico.

Depois de um separador, as opções do "⋯" que não dependem de diálogo da conversa aberta: Ver contato, as de `AcoesExtrasDaConversa` (grupo de gestão, categoria do contato, "Assinar como…"; sem repetir não lida e fixar) e **Mais ações…**, que abre a conversa e o "⋯" dela. Assim as ações com diálogo (tarefa, reserva, convite, mover para fila, adiar, pausar, IA com o dono, pessoal, exportar, sincronizar) continuam com uma regra só, a do cabeçalho.

## Dados

- Tabela nova `conversa_do_usuario` (migration 9632): `organization_id`, `conversation_id`, `user_id`, `silenciada_ate` (`infinity` = sempre), `favorita_em`. Chave (conversation_id, user_id). Leitura pela sessão só da própria linha; escrita pelo `service_role` nas rotas.
- Limpeza: cada mensagem ocultada pela limpeza recebe `metadata.crm_hidden_at`, `crm_hidden_by` e `crm_hidden_pela_limpeza = true`; a conversa recebe `metadata.crm_limpa_em`. Desfazer remove as três chaves só onde `crm_hidden_pela_limpeza` é verdadeiro e apaga `crm_limpa_em`.
- A lista (`GET /api/v1/conversations`) devolve, para quem pede, `silenciada_ate` e `favorita` em cada conversa, e aceita `favoritas=true`.

## Rotas novas (todas com `requireSupportWrite`, visibilidade pela sessão e auditoria)

- `POST /api/v1/conversations/[id]/silenciar` `{ duracao: "8h" | "1semana" | "sempre" | null }` — agente.
- `POST /api/v1/conversations/[id]/favorita` `{ favorita: boolean }` — agente.
- `POST /api/v1/conversations/[id]/limpar` `{ desfazer?: boolean }` — gerente.
- `POST /api/v1/conversations/[id]/sair-do-grupo` — gerente; só grupo em canal WAHA; chama `POST /api/{sessão}/groups/{grupo}/leave`.

## Avisos

`usuarioRecebeAviso` continua decidindo; a rota `aviso-de-mensagem` e o push (`enviarPushAQuemVeAConversa`) tiram quem silenciou a conversa e o silêncio ainda vale.

## Fora do escopo

Silenciar não mexe em contadores nem no celular; favoritos não sincronizam com o WhatsApp; "Limpar" não oculta as mensagens enviadas (regra existente do ocultar).
