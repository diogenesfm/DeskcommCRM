-- manifest: **Integrações enviam pela conexão privada que o admin liberar.** `channel_sessions.integracoes_enviam` (falso por padrão): token, MCP e módulos só enviam pela conexão privada em que o admin ligou a leitura E o envio. As demais seguem recusadas. Não muda o que as pessoas da equipe veem ou respondem. Escrita só de admin (política de UPDATE da tabela). Gates: lib/channels/acesso-ao-canal.test.ts e tests/invariants/permissao-por-canal.test.ts. Desenho: docs/specs/permissao-por-canal.md.

alter table public.channel_sessions
  add column if not exists integracoes_enviam boolean not null default false;
comment on column public.channel_sessions.integracoes_enviam is
  'Conexão privada pela qual o admin deixou as integrações (token, MCP, módulos) ENVIAREM (migration 9649). Falso por padrão, e só vale com integracoes_leem ligada. Ver docs/specs/permissao-por-canal.md.';

notify pgrst, 'reload schema';
