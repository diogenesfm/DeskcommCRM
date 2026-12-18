# Categorias de contato — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Spam, Equipe e parceiros e Fornecedor como categorias do contato, com abas próprias, cor configurável, IA desligada e busca por categoria.

**Architecture:** `contacts.contact_type` ganha `spam` e `equipe`; a conversa guarda uma cópia (`conversations.categoria_do_contato`) mantida por gatilho, e lista, contagens, tempo real e notificação filtram por ela. As regras de categoria moram num módulo só (`lib/contacts/categorias.ts`), usado pela lista, pelas contagens e pela tela.

**Tech Stack:** Next.js (app router), Supabase/PostgREST, Postgres 16, Vitest, Zod, React Query.

**Spec:** `docs/specs/categorias-de-contato.md`

## Global Constraints

- Valores: `cliente | fornecedor | spam | equipe`. Rótulos: "Cliente", "Fornecedor", "Spam", "Equipe e parceiros".
- Cores padrão: spam `#EF4444`, equipe `#3B82F6`, fornecedor `#F59E0B`; guardadas em `organizations.settings.crm.cores_das_categorias`.
- Migration `9631`. Nenhuma tabela nova.
- Qualquer atendente com acesso à conversa marca a categoria; toda troca vai para a auditoria.
- Texto da tela em pt-BR pelo `t()`; o catálogo em inglês sem palavras em português.
- Contato: `rotuloDoContato`/`nomeDoContato` para exibir nome.

## Review Focus

- Contato marcado com várias conversas (abertas e fechadas): todas mudam de aba juntas (teste do gatilho na Tarefa 2).
- Spam que escreve de novo: não volta para a Fila nem notifica (Tarefas 4 e 5).
- Busca por "spam" fora da aba Spam: encontra (Tarefa 4); busca por nome de um contato spam na aba Todas: não encontra (Tarefa 4).
- Conversa de parceiro já assumida: segue em Minhas e Todas (Tarefa 4).
- Contato volta a Cliente: IA volta a valer (Tarefa 5).

---

### Tarefa 1: módulo das categorias

**Files:** Create `lib/contacts/categorias.ts`, `tests/unit/categorias-de-contato.test.ts`. Modify `lib/schemas/contacts.ts` (`CONTACT_TIPOS` passa a reexportar `CATEGORIAS`).

**Produces:**
- `CATEGORIAS = ["cliente","fornecedor","spam","equipe"] as const`; `type Categoria`.
- `CATEGORIAS_DE_PARCEIROS = ["equipe","fornecedor"]`; `CATEGORIAS_FORA_DA_FILA = ["spam","equipe","fornecedor"]`.
- `ROTULO_DA_CATEGORIA: Record<Categoria,string>`, `CORES_PADRAO: Record<Exclude<Categoria,"cliente">,string>`.
- `coresDaOrganizacao(settings: unknown): Record<Exclude<Categoria,"cliente">,string>` (cor inválida → padrão; aceita só `#RRGGBB`).
- `categoriaDoTermo(termo: string): Categoria | null` (sem acento, minúsculo; "spam", "fornecedor(es)", "parceiro(s)", "equipe" → categoria).

- [ ] Testes: cada termo casa a categoria certa e "cliente joão" não casa; cor `red` e `#12` caem no padrão; `#00ff00` passa.
- [ ] Implementar, rodar `pnpm vitest run tests/unit/categorias-de-contato.test.ts`, commit.

### Tarefa 2: banco (migration 9631)

**Files:** Create `supabase/migrations/20261214160000_9631_categorias_de_contato.sql`, `tests/invariants/categorias-de-contato.test.ts`. Modify `supabase/baseline.sql` (apêndice), `supabase/migrations/MANIFEST.md`, `lib/database.types.ts`, `tests/invariants/contato-tipo-coluna.test.ts` (o CHECK novo).

- CHECK `contacts_contact_type_check` com os quatro valores.
- `contacts.usuario_da_equipe_id uuid null references auth.users(id) on delete set null`.
- `conversations.categoria_do_contato text not null default 'cliente'` com o mesmo CHECK; preenchimento pelas conversas existentes.
- Gatilho `after update of contact_type on contacts` → atualiza as conversas do contato (mesma organização); gatilho `before insert on conversations` → copia do contato.
- Índice `(organization_id, categoria_do_contato) where categoria_do_contato <> 'cliente'`.

- [ ] Testes de banco: CHECK aceita `spam`/`equipe` e recusa `x`; contato vira spam → as duas conversas dele viram spam; conversa nova de contato equipe nasce `equipe`; volta a cliente → conversas voltam.
- [ ] Rodar `pnpm test:db -- categorias-de-contato contato-tipo-coluna`, commit.

### Tarefa 3: marcar a categoria (API)

**Files:** Create `app/api/v1/conversations/[id]/categoria/route.ts` + `route.test.ts`. Modify o PATCH de contato (auditoria da troca de `contact_type`), `lib/mcp/tools/contacts.ts` (enum).

- `POST /api/v1/conversations/:id/categoria` corpo `{ categoria: Categoria }`: sessão, organização, acesso à conversa (mesma régua das ações da conversa); grava `contacts.contact_type` do contato da conversa; auditoria `contato.categoria_alterada` com antes/depois; responde `{ contact_id, categoria }`.
- [ ] Testes: atendente marca spam → 200 e auditoria; categoria inválida → 400; conversa de outra organização → 404.
- [ ] Implementar, rodar os testes, commit.

### Tarefa 4: lista, abas e contagens

**Files:** Modify `lib/schemas/messaging.ts` (param `categoria`: lista de `Categoria | "parceiros"`), `app/api/v1/conversations/_handler.ts`, `app/api/v1/conversations/counts/route.ts`, `hooks/inbox/useConversationsRealtime.ts` (campo novo), `SELECT_COLS`. Create `lib/inbox/categoria-na-lista.ts` + teste.

**Produces:** `aplicarCategoria(query, { categorias?: Categoria[]; fila: boolean; termo?: string })`:
- com `categorias` → `in(categoria_do_contato, categorias)`;
- sem `categorias`: exclui `spam` (a não ser que o termo case spam); na Fila exclui também `equipe` e `fornecedor`.
- Busca: termo que casa categoria entra no `or` como `categoria_do_contato.eq.X`.
- Contagens: `spam` (todas as conversas spam não arquivadas) e `parceiros` (mesmo predicado da Fila com `in(equipe,fornecedor)`); Fila e demais usam `aplicarCategoria`.

- [ ] Testes: cada regra acima, mais os casos da Revisão.
- [ ] Implementar, rodar os testes do inbox existentes (`fila-tem-uma-definicao-so`, `gov-5b-inbox-scope-counts`), commit.

### Tarefa 5: IA, rodízio e notificação

**Files:** Modify `lib/agent-engine/guardrails/before-send.ts` (`or contact_type <> 'cliente'` no `stopped`), `lib/routing/worker.ts` (pula as três), a notificação de mensagem recebida no navegador (ignora `categoria_do_contato = 'spam'`).

- [ ] Testes: cada categoria para a IA e cliente não; rodízio pula spam e equipe; spam não notifica.
- [ ] Implementar, rodar, commit.

### Tarefa 6: tela

**Files:** Modify `components/inbox/InboxFilters.tsx` (abas `spam` e `parceiros`, ícones, badge de não lidas com total no `title`, filtro Categoria), `components/inbox/InboxLayout.tsx` (`tabToFilter`), `components/inbox/ConversationListItem.tsx` e `ConversationHeader.tsx` (etiqueta colorida; submenu "Categoria"; botões "É fornecedor"/"Não é spam" quando spam), `components/contacts/EditContactDialog.tsx` (select com as quatro), a tela de Sua empresa (cores, só admin), `lib/i18n/dicionario.ts`. Create `components/contacts/EtiquetaDaCategoria.tsx`, `hooks/contacts/useMarcarCategoria.ts`.

- Badge das abas: segunda chamada a `useConversationCounts` com `unread: true`; o número visível é o de não lidas, o `title` diz "N conversas no total".
- Sem `style=`: a cor entra por variável CSS num elemento só (`EtiquetaDaCategoria`), seguindo o padrão das filas coloridas do fork.

- [ ] Testes de componente: etiqueta mostra a cor da organização; aba mostra não lidas e total no `title`; menu chama a rota.
- [ ] Implementar, rodar, commit.

### Tarefa 7: catracas e PR

- [ ] `pnpm typecheck`, `pnpm lint`, testes unitários do inbox, `UPDATE_CONTRATO=1` se o contrato só ganhou acréscimos, catálogo em inglês, `.changes/` conforme o fork.
- [ ] Push da branch, PR em `diogenesfm/DeskcommCRM`, esperar o CI verde.
