# Menu do botão direito — plano

**Spec:** `docs/specs/menu-do-botao-direito.md`. Execução: na própria sessão, tarefa por tarefa, com teste antes do código.

## Restrições globais
- Toda string de `t()` ganha a versão em espanhol em `lib/i18n/dicionario.ts` (e em inglês em `lib/i18n/traducoes/en.json`).
- Ação nova de auditoria entra em `AUDIT_ACTIONS` (`lib/audit/actions.ts`).
- Migration 9632 espelhada no fim de `supabase/baseline.sql`; tipos em `lib/database.types.ts`.
- Sem classe `rounded` solta; sem `style=` inline.

## Tarefas
1. **Migration 9632 + tipos** — `conversa_do_usuario` com RLS de leitura da própria linha. Teste: invariantes de banco (`bash scripts/test-db.sh` com o filtro do catálogo).
2. **Regras puras** — `lib/inbox/conversa-do-usuario.ts`: `silenciadaAte(duracao, agora)` (8h, 7 dias, `infinity`, null) e `estaSilenciada(silenciada_ate, agora)`. Teste unitário.
3. **Rotas silenciar e favorita** — com testes de rota (422, 404, grava, audita).
4. **Limpar conversa** — rota com `desfazer`; teste: só recebidas e não apagadas, marca `crm_hidden_pela_limpeza`, desfazer só as marcadas, 403 para agente.
5. **Sair do grupo** — `WahaClient.sairDoGrupo(sessao, grupo)` + rota; testes: 403 agente, 422 não-grupo/não-WAHA, chamada ao WAHA, auditoria.
6. **Lista e avisos** — a lista devolve `silenciada_ate`/`favorita` e filtra `favoritas=true`; `aviso-de-mensagem` e push tiram quem silenciou. Testes do handler e da rota de aviso.
7. **Interface** — `MenuDaConversaNaLista` (âncora no ponto do clique, toque longo), ícones de sino cortado e estrela, botão "Favoritas", "Mais ações…" abrindo o "⋯" do cabeçalho. Testes de componente.
8. **Fechamento** — `.changes/menu-do-botao-direito.md`, cercas do CI (i18n, peso das ferramentas, rotas com contato), `tsc`, eslint e a suíte tocada.
