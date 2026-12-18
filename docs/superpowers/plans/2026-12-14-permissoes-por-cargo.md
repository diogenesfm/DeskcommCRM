# Permissões por cargo e por pessoa: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aba Permissões na tela Equipe, com grade de todos os recursos do CRM por cargo (Não acessa / Só vê / Gerencia) e exceções por pessoa, aplicada numa porta central; reconectar canal para todos, com conferência do número; adicionar canal para Gerente e Administrador.

**Architecture:** O padrão de fábrica e o mapa de rotas ficam em TypeScript (`lib/permissoes/`); o banco guarda só as diferenças (por cargo e por pessoa). `proxy.ts` resolve o recurso da requisição, lê as permissões da pessoa por uma RPC e decide antes da rota. O menu soma o nível efetivo à interseção que já existe. As rotas de canal trocam `requireRole("admin")` por checagem de ação especial.

**Tech Stack:** Next.js (App Router, `proxy.ts`), Supabase/Postgres com RLS, Vitest (`pnpm test:unit`), testes de banco (`pnpm test:db`, `tests/invariants/`), Playwright (`pnpm test:e2e`).

**Spec:** `docs/specs/permissoes-por-cargo.md`

## Global Constraints

- Níveis: `"nenhum"` (Não acessa), `"ver"` (Só vê), `"gerenciar"` (Gerencia). Cargos: `viewer`, `agent`, `manager`, `admin`.
- `admin` é sempre `"gerenciar"`, em todo recurso; nenhuma escrita altera isso.
- Acima da fábrica só onde o recurso declara `podeSubir` para aquele cargo. Primeira versão: `canais.reconectar` (todos os cargos, já é fábrica) e `canais.adicionar` (até `manager`, já é fábrica).
- Fábrica de `canais.reconectar`: `gerenciar` para os quatro cargos. Fábrica de `canais.adicionar`: `manager` e `admin` = `gerenciar`; `viewer` e `agent` = `nenhum`.
- Leitura (GET, HEAD) exige `"ver"`; qualquer outro método e toda server action (cabeçalho `Next-Action`) exigem `"gerenciar"`.
- Na dúvida, fecha: erro ao ler permissões em rota mapeada → 503 `permissoes_indisponiveis` (API) ou tela de acesso negado (página). Rota sem dono no mapa → passa sem a grade.
- Frase da recusa por "Só vê": "Você só pode ver este recurso." Frase da recusa por "Não acessa": "Você não tem acesso a este recurso." Frase do número diferente: "Este QR code foi lido por outro número. Para conectar um número novo, peça a um Gerente ou Administrador."
- Eventos de auditoria: `team.permission_changed` (antes e depois), `channel.reconnected`, `channel.reconnect_refused_other_number`, mais o `authz.denied` existente.
- Cada empresa tem as suas permissões (chave `organization_id`).
- Textos novos em pt-BR, com as traduções es e en nos dicionários de `lib/i18n/traducoes/`.
- Migração nova `9634` (era 9629; renumerada após a junção do main) com espelho no `supabase/baseline.sql`; rodar `pnpm checar:colisao-de-migration`. Fragmento em `.changes/permissoes-por-cargo.md` (`exige_acao: nao`, novo recurso).
- Administrador da plataforma: o atalho de plataforma continua como está; a porta da grade não se aplica a ele.

## Review Focus

- **Exceção gravada para quem é Administrador:** precisa ser ignorada na leitura e recusada na escrita; o Administrador nunca perde acesso (teste na Task 2 e na Task 7).
- **Pessoa em duas empresas:** a porta usa a org da aba (`X-Org-Da-Aba`) quando houver, senão o cookie `active_org`; permissões de uma empresa nunca valem na outra (teste na Task 4 e na Task 1).
- **Troca de cargo depois de uma exceção:** a exceção continua, mas o teto de fábrica do novo cargo vale; exceção "gerenciar" num recurso sem `podeSubir` para o cargo novo vira o máximo da fábrica (teste na Task 2).
- **Banco fora do ar na porta:** rota mapeada responde 503 e página vai para acesso negado; nada abre (teste na Task 4).
- **Conexão que nunca teve número:** a conferência de número não se aplica; reconectar de primeira continua sendo "adicionar canal" (teste na Task 10).

---

### Task 1: Banco: tabelas e leitura das permissões

**Files:**
- Create: `supabase/migrations/20261218120000_9634_permissoes_por_cargo.sql`
- Modify: `supabase/baseline.sql` (espelho)
- Test: `tests/invariants/permissoes-por-cargo.test.ts`

**Interfaces:**
- Produces: tabelas `permissoes_do_cargo (organization_id uuid, recurso text, cargo text check in ('viewer','agent','manager'), nivel text check in ('nenhum','ver','gerenciar'), updated_at, updated_by, primary key (organization_id, recurso, cargo))` e `permissoes_da_pessoa (organization_id uuid, user_id uuid, recurso text, nivel text, updated_at, updated_by, primary key (organization_id, user_id, recurso))`, FK composta com `user_organizations` na segunda.
- Produces: `fn_minhas_permissoes(p_org uuid) returns jsonb`, SECURITY DEFINER: `{"cargo": <fn_user_role_in_org(p_org)>, "cargo_padrao": {recurso: nivel}, "pessoa": {recurso: nivel}}` para `auth.uid()`; devolve `null` se não for membro ativo.
- RLS: admin da organização lê as duas tabelas; nenhuma política de escrita (só `service_role` escreve).

- [ ] **Step 1:** Testes de banco com dois tenants por JWT, no estilo de `tests/invariants/avisos-a-equipe.test.ts`: `admin_le_so_o_seu`, `manager_e_agent_leem_zero`, `escrita_direta_recusada`, `cargo_admin_recusado_pelo_check`, `fn_minhas_permissoes_devolve_so_a_pessoa_e_o_cargo_dela`, `fn_minhas_permissoes_null_para_nao_membro`, `fn_minhas_permissoes_nao_vaza_de_outra_org`.
- [ ] **Step 2:** `pnpm test:db` → os novos falham.
- [ ] **Step 3:** Migração 9634 (com o cabeçalho `-- manifest:` no padrão do projeto) e espelho no baseline; incluir as tabelas em `rls-completude-varredura`.
- [ ] **Step 4:** `pnpm test:db` e `pnpm checar:colisao-de-migration` → passam.
- [ ] **Step 5:** Commit `feat(permissoes): tabelas e leitura das permissões por cargo e por pessoa`.

### Task 2: Catálogo de recursos e nível efetivo

**Files:**
- Create: `lib/permissoes/tipos.ts`, `lib/permissoes/recursos.ts`, `lib/permissoes/nivel.ts`
- Test: `lib/permissoes/nivel.test.ts`, `lib/permissoes/recursos.test.ts`

**Interfaces:**
- Produces (`tipos.ts`): `type Nivel = "nenhum" | "ver" | "gerenciar"`; `type Cargo = Role` sem `ai_operator`; `ORDEM_DO_NIVEL: Record<Nivel, number>` (0, 1, 2).
- Produces (`recursos.ts`): `interface Recurso { id: string; rotulo: string; grupo: string; telas: readonly string[]; api: readonly string[]; compartilhada?: readonly string[]; fabrica: Record<Cargo, Nivel>; podeSubir?: Partial<Record<Cargo, Nivel>>; pai?: string }` e `RECURSOS: readonly Recurso[]`, um por destino de `lib/navigation/catalogo.ts` (id = href canônico do destino) mais `canais.reconectar` e `canais.adicionar` (`pai: "/app/connections"`). `recursoPorId(id): Recurso | undefined`.
- Produces (`nivel.ts`): `nivelEfetivo(recurso: Recurso, cargo: Cargo, padraoDaEmpresa?: Nivel, daPessoa?: Nivel): Nivel` e `teto(recurso: Recurso, cargo: Cargo): Nivel` (o maior entre `fabrica[cargo]` e `podeSubir[cargo]`).

Regra de `fabrica`: `ver` a partir do `minRole` do destino; `gerenciar` a partir do menor cargo que passa nos `requireRole` de escrita das rotas do recurso; abaixo disso `nenhum`. Levantada à mão; dúvida decide pelo mais restrito.

- [ ] **Step 1:** Testes de `nivelEfetivo`: `admin_sempre_gerenciar_mesmo_com_excecao_nenhum`; `sem_linhas_vale_a_fabrica`; `padrao_da_empresa_vale_mais_que_a_fabrica`; `excecao_da_pessoa_vale_mais_que_o_padrao`; `nunca_acima_do_teto` (agent com exceção `gerenciar` em `/app/settings/automacoes` → `fabrica.agent`); `reconectar_e_gerenciar_para_os_quatro_cargos`; `adicionar_canal_nenhum_para_agent_e_gerenciar_para_manager`; `troca_de_cargo_aplica_o_teto_do_cargo_novo`.
- [ ] **Step 2:** Cerca em `recursos.test.ts`: `todo_destino_do_catalogo_tem_recurso`; `ids_unicos`; `fabrica_do_admin_e_gerenciar`; `fabrica_nunca_abre_o_que_o_minRole_fecha` (para cada destino, `fabrica[c] !== "nenhum"` só se `ROLE_RANK[c] >= ROLE_RANK[minRole]`).
- [ ] **Step 3:** `pnpm test:unit lib/permissoes` → falham.
- [ ] **Step 4:** Implementar os três arquivos.
- [ ] **Step 5:** `pnpm test:unit lib/permissoes` e `pnpm typecheck` → passam.
- [ ] **Step 6:** Commit `feat(permissoes): catálogo de recursos e nível efetivo`.

### Task 3: Mapa de rotas

**Files:**
- Create: `lib/permissoes/rotas.ts`
- Test: `lib/permissoes/rotas.test.ts`

**Interfaces:**
- Consumes: `RECURSOS` (Task 2).
- Produces: `recursoDaRota(pathname: string): { recurso: Recurso; compartilhada: boolean } | null` (prefixo mais longo vence; `/app/...` pelas `telas`, `/api/v1/...` por `api` e `compartilhada`); `ROTAS_SEM_DONO: readonly string[]` (prefixos de API fora da grade: `/api/v1/auth`, `/api/v1/me`, rotas de webhook, cron, públicas, `/api/v1/permissoes` e as que a Task 2 não cobriu, cada uma com comentário do porquê).

- [ ] **Step 1:** Testes: `inbox_mapeia_para_o_recurso_da_inbox`; `prefixo_mais_longo_vence` (`/app/settings/tenant/proposals/modelos` ≠ `/app/settings/tenant`); `contatos_e_compartilhada`; `rota_sem_dono_devolve_null`; cerca `toda_pasta_de_app_api_v1_tem_dono_ou_esta_em_rotas_sem_dono` (varre `app/api/v1/*` com `fs`).
- [ ] **Step 2:** Rodar → falham. **Step 3:** Implementar. **Step 4:** Rodar → passam.
- [ ] **Step 5:** Commit `feat(permissoes): mapa de rotas por recurso`.

### Task 4: Porta central no proxy

**Files:**
- Create: `lib/permissoes/porta.ts`, `lib/permissoes/ler.ts`, `app/app/sem-acesso/page.tsx`
- Modify: `proxy.ts` (depois do bloco de `user` e antes do gate de `/admin`)
- Test: `lib/permissoes/porta.test.ts`

**Interfaces:**
- Consumes: `recursoDaRota` (Task 3), `nivelEfetivo` (Task 2), `fn_minhas_permissoes` (Task 1).
- Produces (`ler.ts`): `type MinhasPermissoes = { cargo: Cargo; cargoPadrao: Record<string, Nivel>; pessoa: Record<string, Nivel> }`; `lerMinhasPermissoes(supabase: SupabaseClient, org: string): Promise<MinhasPermissoes | null>` (lança em erro de rede/RPC); `nivelDe(p: MinhasPermissoes, recursoId: string): Nivel`.
- Produces (`porta.ts`): `decidirNaPorta(e: { pathname: string; method: string; serverAction: boolean; permissoes: MinhasPermissoes | null | "erro" }): { passa: true } | { passa: false; status: 403 | 503; codigo: "sem_permissao" | "somente_leitura" | "permissoes_indisponiveis"; mensagem: string }`.

Org da requisição: cabeçalho `X-Org-Da-Aba`, senão cookie `ACTIVE_ORG_COOKIE`; sem org, a porta não age (a rota já recusa). `permissoes === null` (não membro) → passa (a rota já recusa). Compartilhada + leitura → passa.

- [ ] **Step 1:** Testes de `decidirNaPorta`: `get_com_ver_passa`; `post_com_ver_recusa_somente_leitura_403`; `get_com_nenhum_recusa_sem_permissao_403`; `server_action_conta_como_escrita`; `compartilhada_leitura_passa_mesmo_com_nenhum`; `compartilhada_escrita_respeita_o_dono`; `rota_sem_dono_passa`; `erro_ao_ler_em_rota_mapeada_503`; `admin_passa_sempre`; com as frases exatas dos Global Constraints.
- [ ] **Step 2:** Rodar → falham. **Step 3:** Implementar `porta.ts` e `ler.ts`; no `proxy.ts`, para `/api/v1/*` e `/app/*`, recusa em JSON (`{error:{code,message}}` com `x-request-id`) na API e redirect para `/app/sem-acesso` na página; gravar `authz.denied` como `requireRole` faz. `app/app/sem-acesso/page.tsx` mostra a frase e o link para `/app`.
- [ ] **Step 4:** `pnpm test:unit lib/permissoes` e `pnpm typecheck` → passam; `pnpm test:unit tests/unit/proxy*` (os existentes) continuam passando.
- [ ] **Step 5:** Commit `feat(permissoes): porta central no proxy`.

### Task 5: Menu, busca, hubs e página inicial

**Files:**
- Modify: `lib/navigation/interface.ts` (`canSee` e a interseção), o carregamento do contexto de auth no layout de `app/app` para levar `MinhasPermissoes`
- Test: `tests/unit/interface-com-permissoes.test.ts`

**Interfaces:**
- Consumes: `MinhasPermissoes`, `nivelDe` (Task 4).
- Produces: `canSee(d, platform, role, permissoes?: MinhasPermissoes | null)`: além do `minRole`, esconde quando o nível efetivo do destino é `"nenhum"`; exceção: `/app/connections` aparece se `canais.reconectar` não for `"nenhum"`. Essenciais (`/app/team`, `/app/settings/tenant` para admin; perfil e segurança para todos) nunca somem.
- Produces: hook `usePermissao(recursoId: string): Nivel` no cliente, lendo o mesmo contexto.

- [ ] **Step 1:** Testes: `gerente_sem_desempenho_nao_ve_no_menu`; `atendente_ve_conexoes_por_causa_do_reconectar`; `essenciais_do_admin_nunca_somem`; `sem_permissoes_carregadas_vale_o_comportamento_de_hoje`.
- [ ] **Step 2:** Rodar → falham. **Step 3:** Implementar. **Step 4:** Rodar, mais `tests/unit/interface-por-empresa.test.ts` e `tests/unit/interface-por-vinculo.test.ts` → passam.
- [ ] **Step 5:** Commit `feat(permissoes): menu e busca seguem a grade`.

### Task 6: API da grade

**Files:**
- Create: `app/api/v1/permissoes/route.ts` (GET, PUT), `app/api/v1/permissoes/pessoa/route.ts` (PUT, DELETE), `lib/permissoes/escrita.ts`
- Test: `app/api/v1/permissoes/route.test.ts`, `lib/permissoes/escrita.test.ts`

**Interfaces:**
- Consumes: `RECURSOS`, `teto`, `nivelEfetivo` (Task 2).
- Produces: `GET /api/v1/permissoes` (só `admin`) → `{ recursos: Array<{ id, rotulo, grupo, pai?, fabrica, teto: Record<Cargo, Nivel>, padrao: Partial<Record<Cargo, Nivel>> }>, excecoes: Array<{ user_id, nome, cargo, recurso, nivel }> }`.
- Produces: `PUT /api/v1/permissoes` body `{ recurso, cargo, nivel | null }` (`null` = voltar ao padrão; grava sem linha quando igual à fábrica); `PUT /api/v1/permissoes/pessoa` body `{ user_id, recurso, nivel }`; `DELETE /api/v1/permissoes/pessoa?user_id&recurso`; `DELETE /api/v1/permissoes` sem corpo = voltar a grade inteira ao padrão.
- Produces (`escrita.ts`): `validarEscrita(recurso: string, cargo: Cargo, nivel: Nivel): { ok: true } | { ok: false; codigo: "recurso_desconhecido" | "cargo_admin_fixo" | "acima_do_teto" }`.

- [ ] **Step 1:** Testes: `so_admin_le_e_escreve` (manager → 403); `cargo_admin_recusado`; `excecao_para_pessoa_admin_recusada`; `acima_do_teto_recusado_422`; `nivel_igual_a_fabrica_apaga_a_linha`; `voltar_a_grade_inteira`; `pessoa_de_outra_empresa_recusada`; `audita_team_permission_changed_com_antes_e_depois`.
- [ ] **Step 2:** Rodar → falham. **Step 3:** Implementar com `requireRole("admin")` e escrita por `createAdminClient` com `organization_id` da org ativa. **Step 4:** Rodar → passam.
- [ ] **Step 5:** Commit `feat(permissoes): API da grade e das exceções`.

### Task 7: Aba Permissões na Equipe

**Files:**
- Create: `app/app/team/_components/PermissoesClient.tsx`
- Modify: `app/app/team/page.tsx` (aba `permissoes`, só para admin), dicionários es e en
- Test: `app/app/team/_components/PermissoesClient.test.tsx`

**Interfaces:**
- Consumes: API da Task 6.

Comportamento (texto do desenho, seção "A tela"): grade agrupada como no menu, ações especiais indentadas sob o recurso `pai`; seletor por célula só com os níveis até o `teto`; níveis acima com cadeado e "Ainda não liberado para este cargo"; coluna Administrador fixa "Gerencia (fixo)"; selo nas células diferentes da fábrica; "Voltar ao padrão" por célula e da grade inteira (com confirmação); lista de exceções com "+ Adicionar exceção" (pessoa, recurso, nível); a troca vale na hora, com aviso de quantas pessoas do cargo são afetadas; erro de escrita aparece e não finge sucesso.

- [ ] **Step 1:** Testes: `mostra_coluna_admin_fixa`; `nivel_acima_do_teto_vem_com_cadeado`; `trocar_celula_chama_put_e_mostra_o_selo`; `voltar_ao_padrao_chama_put_com_null`; `adicionar_excecao`; `erro_da_api_aparece`.
- [ ] **Step 2:** Rodar → falham. **Step 3:** Implementar. **Step 4:** Rodar e `pnpm test:unit` dos testes de i18n → passam.
- [ ] **Step 5:** Commit `feat(permissoes): aba Permissões na Equipe`.

### Task 8: "Só vê" nas telas mais usadas

**Files:**
- Modify: os componentes que mostram criar, editar e apagar em Inbox, Funis (kanban), Contatos, Conexões, Agenda, Tarefas e Equipe (achar pelos botões já condicionados a papel nessas telas)
- Test: um teste por tela no arquivo de teste existente do componente, ou `tests/unit/somente-leitura-nas-telas.test.tsx`

**Interfaces:**
- Consumes: `usePermissao` (Task 5).

- [ ] **Step 1:** Testes: em cada uma das 7 telas, com `usePermissao` devolvendo `"ver"`, os botões de criar, editar e apagar não aparecem; com `"gerenciar"`, aparecem.
- [ ] **Step 2:** Rodar → falham. **Step 3:** Esconder os botões com `usePermissao(recurso) === "gerenciar"`, somado à condição de papel que já existe. **Step 4:** Rodar → passam.
- [ ] **Step 5:** Commit `feat(permissoes): telas principais escondem edição em Só vê`.

### Task 9: Reconectar e adicionar canal

**Files:**
- Create: `lib/permissoes/exigir.ts`
- Modify: `app/api/v1/channel-sessions/route.ts` (POST), `app/api/v1/channel-sessions/[id]/reconnect/route.ts`, `.../[id]/pairing-code/route.ts`, `.../[id]/qr/route.ts`, `lib/navigation/catalogo.ts` (`/app/connections` com `minRole: "viewer"`, a porta decide), a tela Conexões (modo só-reconectar)
- Test: `lib/permissoes/exigir.test.ts`, os `route.test.ts` das quatro rotas

**Interfaces:**
- Consumes: `lerMinhasPermissoes`, `nivelDe` (Task 4).
- Produces: `exigirAcao(acao: "canais.reconectar" | "canais.adicionar", opts: { requestId?: string; canalId?: string }): Promise<RoleCheck>`; mesma forma de retorno de `requireRole`; com `canalId`, exige também `fn_acesso_ao_canal(org, canal)` com ver; audita `authz.denied` na recusa e `channel.reconnected` no sucesso do reconnect.

Modo só-reconectar na tela Conexões: quem não tem `gerenciar` em `/app/connections` vê os cartões das conexões que enxerga, com status e só o botão de reconectar e o QR/código de pareamento; sem "Adicionar", apagar, renomear, acesso da IA, "Quem acessa esta conexão" e configurações. `lint:role-rank` deve continuar passando (registrar a exceção se a regra do lint pedir).

- [ ] **Step 1:** Testes: `atendente_reconecta_conexao_que_ve`; `atendente_nao_reconecta_conexao_privada_sem_convite_404`; `somente_leitura_reconecta`; `atendente_nao_cria_conexao_403`; `gerente_cria_conexao`; `gerente_nao_apaga_conexao_403` (DELETE continua admin); `excecao_tira_reconectar_de_uma_pessoa`; `conexao_sem_numero_gravado_exige_adicionar_canal` (reconectar uma conexão que nunca teve número conta como adicionar canal).
- [ ] **Step 2:** Rodar → falham. **Step 3:** Implementar; onde a rota escreve com o cliente da sessão e a RLS exige admin, escrever com `createAdminClient` depois da checagem. **Step 4:** Rodar, `pnpm lint:role-rank`, `pnpm lint:channels` → passam.
- [ ] **Step 5:** Commit `feat(conexoes): reconectar para todos e adicionar canal para gerente`.

### Task 10: Conferência do número na reconexão

**Files:**
- Create: `lib/channels/numero-da-reconexao.ts`, `lib/channels/numero-da-reconexao.handler.ts`
- Modify: `lib/event-log/register-handlers.ts`, o aviso do cartão da conexão na tela Conexões
- Test: `lib/channels/numero-da-reconexao.test.ts`

**Interfaces:**
- Produces: `mesmoNumero(gravado: string | null, conectado: string | null): "mesmo" | "diferente" | "sem_referencia"` (compara só dígitos, com e sem o nono dígito; `gravado` nulo → `sem_referencia`).
- Produces: consumidor de `channel_session.status_changed` (mesmo molde de `lib/messaging/fila-ao-reconectar.handler.ts`, `CONSUMER_KEY = "channels.numero_da_reconexao"`): na volta a `WORKING`, lê `me.id` no WAHA; se `diferente`, faz logout da sessão no WAHA, grava status desconectado com `last_error = "numero_diferente"`, audita `channel.reconnect_refused_other_number` e não deixa o consumidor de fila reenviar nada por essa conexão.

- [ ] **Step 1:** Testes: `mesmo_numero_com_e_sem_nono_digito`; `numero_diferente`; `sem_numero_gravado_e_sem_referencia`; handler: `diferente_faz_logout_e_marca_o_erro`; `mesmo_numero_nao_faz_nada`; `sem_referencia_nao_faz_nada`; `erro_ao_ler_o_waha_pede_retry`.
- [ ] **Step 2:** Rodar → falham. **Step 3:** Implementar; o cartão mostra a frase exata dos Global Constraints quando `last_error = "numero_diferente"`. **Step 4:** Rodar → passam.
- [ ] **Step 5:** Commit `feat(conexoes): reconexão recusa outro número`.

### Task 11: MCP com login da pessoa segue a grade

**Files:**
- Modify: o registro de ferramentas do servidor MCP (achar onde cada ferramenta `crm_*` é declarada) e o ponto onde a ferramenta é executada para usuário OAuth
- Test: `tests/unit/mcp-segue-a-grade.test.ts`

**Interfaces:**
- Consumes: `lerMinhasPermissoes`, `nivelDe`, `RECURSOS`.
- Produces: cada ferramenta declara `recurso: string` e `escreve: boolean`; antes de executar para usuário OAuth, `"ver"` para leitura e `"gerenciar"` para escrita; token de API segue só os escopos dele (sem mudança).

- [ ] **Step 1:** Testes: cerca `toda_ferramenta_declara_recurso_existente`; `oauth_com_nenhum_em_contatos_recusa_crm_search_contacts`; `token_de_api_nao_passa_pela_grade`.
- [ ] **Step 2:** Rodar → falham. **Step 3:** Implementar. **Step 4:** Rodar → passam.
- [ ] **Step 5:** Commit `feat(mcp): ferramentas com login da pessoa seguem a grade`.

### Task 12: Aceite de ponta a ponta, fragmento e documentação

**Files:**
- Create: `tests/e2e/permissoes-por-cargo.spec.ts`, `.changes/permissoes-por-cargo.md`
- Modify: `docs/specs/permissoes-por-cargo.md` (estado: implementado), `CLAUDE.md` do fork (uma linha sobre `lib/permissoes/` e a porta no proxy)

- [ ] **Step 1:** Spec Playwright com WAHA simulado, cobrindo a lista "Como sabemos que funcionou" do desenho: Atendente reconecta pelo mesmo número; outro número recusado com a frase; Atendente sem "Adicionar canal"; Gerente adiciona; tirar Desempenho do Gerente esconde o menu, bloqueia tela e API e "Voltar ao padrão" devolve; exceção da pessoa vence o cargo; Administrador não tira acesso da coluna dele.
- [ ] **Step 2:** `pnpm test:e2e tests/e2e/permissoes-por-cargo.spec.ts` → passa. Depois `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm test:db`: nenhuma falha nova contra o `main` (no Windows, comparar com o `main` na mesma máquina).
- [ ] **Step 3:** Fragmento `.changes` e atualização dos documentos.
- [ ] **Step 4:** Commit `docs(permissoes): aceite, fragmento e estado do desenho`.

Depois do merge e da publicação (fora deste plano, com o OK do dono): nota no manual do cofre (grupo 9, "Permissões por cargo e por pessoa"), etapa E17 no registro de implementação e atualização das notas Conexões e Equipe.
