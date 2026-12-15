# Categorias de contato: Spam, Equipe e parceiros, Fornecedores

Pedido do dono em 14/12/2026. Primeiro recurso da fase 3.

## Por que

Nem todo contato que escreve no WhatsApp é lead ou paciente. Spam, colaboradores,
prestadores e fornecedores hoje disputam a Fila com clientes, aparecem em
"esperando há mais tempo", geram notificação e podem receber resposta da IA. A
equipe precisa separar esses contatos com um clique e reconhecê-los de relance.

## O que muda para quem usa

- **Quatro categorias:** Cliente (padrão: leads e pacientes), **Spam**, **Equipe e
  parceiros** e **Fornecedor**.
- **Quem marca:** qualquer atendente (decisão do dono), pelo menu da conversa e pela
  ficha do contato. Toda troca fica na auditoria e na linha do tempo do contato.
- **Cor:** cada categoria (menos Cliente) tem uma etiqueta colorida na lista de
  conversas, no cabeçalho da conversa e na ficha. O administrador escolhe as cores em
  Configurações › Sua empresa; cada empresa tem as suas. Há cores padrão.
- **IA:** nunca responde a um contato de Spam, Equipe e parceiros ou Fornecedor. Vale
  enquanto o contato estiver na categoria: voltando a Cliente, a IA volta a seguir as
  regras de sempre. Nenhuma outra marca do contato é alterada.
- **Spam:**
  - aparece só na aba nova **Spam** (fora de Fila, Minhas, Todas, Automático e da busca
    das outras abas);
  - não gera notificação nem som, não conta como pendente, não entra em "esperando há
    mais tempo", não entra no rodízio;
  - na aba Spam e no menu da conversa: **"É fornecedor"** (vira Fornecedor e passa para
    a aba Parceiros) e **"Não é spam"** (volta a Cliente e à Fila).
- **Equipe e parceiros, e Fornecedor:**
  - conversa sem dono vai para a aba nova **Parceiros**, em vez da Fila;
  - fora de "esperando há mais tempo" e do rodízio (o fornecedor já saía do rodízio);
  - assumida por alguém, aparece em Minhas e Todas como qualquer conversa.
  - Equipe e parceiros pode, opcionalmente, apontar para um usuário da equipe do CRM.
    O vínculo só identifica; não muda permissão nenhuma.
- **Busca:** filtro "Categoria" nos filtros da caixa de entrada; digitar o nome da
  categoria ("spam", "fornecedor", "parceiro", "equipe") na busca também encontra.
- **Números das abas (todas):** fica visível só o número de **não lidas** da aba. O
  total aparece ao parar o cursor sobre a aba (dica).

## Como é construído

### Abordagens consideradas

1. **Coluna copiada na conversa, mantida por gatilho (escolhida).**
   `conversations.categoria_do_contato` recebe a categoria do contato ao nascer a
   conversa e é atualizada por gatilho quando `contacts.contact_type` muda. A lista, as
   contagens, o tempo real e a ordem da fila filtram por uma coluna indexada da própria
   conversa. Custo: um gatilho a manter em sincronia, coberto por teste de banco.
2. **Lista de ids de contato, como a aba Pessoal.** Reaproveita um padrão existente, mas
   a lista é cortada em 500 ids e no tamanho da URL; spam cresce sem limite e ficaria
   vazando para a Fila.
3. **Junção com `contacts` em toda consulta.** Sem dado duplicado, mas cada consulta da
   caixa (lista, contagens, busca, tempo real) passa a depender de uma junção, e o evento
   de tempo real da conversa não traz o contato.

### Peças

- **Migration 9631:** amplia o CHECK de `contacts.contact_type` para
  `cliente | fornecedor | spam | equipe`; coluna `contacts.usuario_da_equipe_id`
  (opcional, referência a usuário da mesma organização); coluna
  `conversations.categoria_do_contato` (not null, padrão `cliente`) com preenchimento
  das existentes, gatilhos em `contacts` (update de `contact_type`) e `conversations`
  (insert), e índice parcial por organização onde a categoria não é `cliente`. Espelhada
  no `baseline.sql`. Sem tabela nova (as cores ficam em
  `organizations.settings.crm.cores_das_categorias`).
- **API:** `PATCH /api/v1/contacts/:id` já aceita `contact_type`; o enum ganha os dois
  valores. Rota nova `POST /api/v1/conversations/:id/categoria` para o menu da conversa
  (atendente com acesso à conversa), com auditoria. Lista e contagens ganham as abas
  `spam` e `parceiros`, o filtro `categoria` e a exclusão nas demais abas. Rota de
  configuração das cores para admin.
- **IA:** o portão de envio (`before-send.ts`) passa a parar quando
  `contact_type <> 'cliente'`.
- **Rodízio:** `lib/routing/worker.ts` pula spam e equipe como já pula fornecedor.
- **Notificações:** a notificação de mensagem recebida e o som ignoram conversa de spam.
- **Tela:** abas Spam e Parceiros, etiqueta colorida, itens no menu da conversa, filtro
  de categoria, contador de não lidas com total na dica, tela de cores.
- **MCP:** `crm_update_contact` aceita os novos valores.

## Fora do escopo

- O menu do botão direito na lista de conversas (segundo recurso, PR próprio).
- Bloquear o contato no WhatsApp ou denunciar spam ao WhatsApp.
- Regras automáticas de categoria (por exemplo, marcar spam por palavra).

## Testes

- Banco: CHECK, gatilhos (contato muda → conversas mudam; conversa nova nasce com a
  categoria), índice, RLS sem tabela nova.
- Unidade/rota: cada aba lista e conta o que deve; spam fora da busca de outras abas;
  "É fornecedor" e "Não é spam"; portão da IA para cada categoria; rodízio.
- Tela: abas, etiqueta, dica com total, menu.
