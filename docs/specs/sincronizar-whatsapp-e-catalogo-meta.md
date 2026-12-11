# Sincronizar com o WhatsApp e catálogo do WhatsApp Business

Migration `9629`. Pedido do dono em 02/12/2026: um botão para sincronizar uma conversa, um para todas, o status (lida, não lida, marcada como não lida, etiquetas) e a ligação com o catálogo do WhatsApp Business.

## O que o servidor do canal permite

Valores medidos no WAHA 2026.7.2, motor NOWEB, com "Guardar o histórico" ligado.

| Pedido | Celular → CRM | CRM → celular |
|---|---|---|
| Mensagens antigas | Sim (`chats/{id}/messages`) | Não se aplica |
| Etiquetas | Sim: `labels`, `labels/chats/{id}`, `labels/{id}/chats` e os eventos `label.chat.added` e `label.chat.deleted` | Possível (`PUT labels/chats/{id}`), mas não foi feito, por decisão |
| Lida e não lida | **Não**: o NOWEB apaga `unreadCount` de toda resposta | Sim: `sendSeen` e `chats/{id}/unread` |
| Catálogo de produtos | Não existe no WAHA | Não existe no WAHA |

## O que foi feito

### Conversa (menu ⋯)

**Sincronizar com o WhatsApp** chama `POST /api/v1/conversations/[id]/sincronizar-whatsapp`:
- relê as etiquetas do chat;
- cria uma importação do histórico só daquele chat, com `importacoes_de_historico.chat_id` e janela de 365 dias;
- anda essa importação por até 20 s e deixa o resto para o cron `historico-import`.

As regras da importação são as do número inteiro:
- não dispara IA nem automação;
- reconhece a mensagem que já existe pelo `external_id`, sem duplicar;
- não importa grupo.

**Marcar como não lida** chama `POST /api/v1/conversations/[id]/mark-unread`. No CRM, `unread_count_for_assignee` passa a pelo menos 1. No celular, a chamada é `chats/{id}/unread`.

**Marcar como lida** (`mark-read`): quando havia mensagem não lida, também manda o visto ao celular. Grupo nunca recebe visto.

### Conexão

**Sincronizar todas** chama `POST /api/v1/channel-sessions/[id]/sincronizar-etiquetas`, que lê as etiquetas de todo o número. Depois, a tela abre a prévia da importação do histórico do número, que o administrador confirma (o teto de custo continua).

### Etiquetas

`conversations.etiquetas_do_whatsapp` guarda o que veio do celular na última leitura. A troca é:

```
tags − etiquetas antigas do celular + etiquetas atuais do celular
```

Assim, etiqueta criada no CRM nunca é apagada pela sincronização. A comparação não diferencia maiúsculas.

### Catálogo

O formato `meta` em `catalog_feed_sources` usa `meta_catalog_id` e o token cifrado com AES-GCM.
- `lib/channels/catalogo-da-meta.ts` lê a Graph API (`/{catalog_id}/products`, com paginação) e traduz cada item para o registro do feed. O resto (plano, aplicação, fotos, desativação e cron a cada 2 h) é o feed que já existia.
- Catálogo vazio é tratado como recusa, para não desativar o catálogo inteiro.
- O token vai no cabeçalho, nunca na URL.

**Envio ao cliente:** o agente de IA já apresenta os produtos do catálogo com fotos, texto e preço (`apresentacao`). A mensagem nativa de produto, com carrinho, só existe na API oficial da Meta (Cloud API) e ficou fora.

## Como obter o ID e o token

1. No Gerenciador de Comércio, abra o catálogo ligado ao WhatsApp Business e copie o ID que aparece em Configurações.
2. No Gerenciador de Negócios, vá em Usuários do sistema, crie um usuário (ou use um existente) e atribua a ele o catálogo.
3. Gere um token com a permissão `catalog_management`.
4. Em **Produtos › Catálogo por feed**, escolha "Catálogo do WhatsApp Business (Meta)", cole o ID e o token, clique em **Conferir** e depois em **Sincronizar**.

## Implantação

O WAHA precisa ser recriado para assinar os eventos de etiqueta novos (`WHATSAPP_HOOK_EVENTS`). A sessão e o acervo ficam no volume e devem continuar conectados. Mesmo assim, confira o status `WORKING` depois de recriar o WAHA.
