-- manifest: **Integrações leem a conexão privada que o admin liberar.** `channel_sessions.integracoes_leem` (falso por padrão): a conexão privada continua escondida de token, MCP e módulos, e só a que o admin marcar passa a ser LISTADA, contada e lida por eles. Enviar por conexão privada segue recusado às integrações. Não muda o que as pessoas da equipe veem. Escrita só de admin (política de UPDATE da tabela). Gates: lib/channels/acesso-ao-canal.test.ts. Desenho: docs/specs/permissao-por-canal.md.

alter table public.channel_sessions
  add column if not exists integracoes_leem boolean not null default false;
comment on column public.channel_sessions.integracoes_leem is
  'Conexão privada que o admin liberou para LEITURA de integrações (token, MCP, módulos; migration 9640). Falso por padrão. Não libera envio. Ver docs/specs/permissao-por-canal.md.';

notify pgrst, 'reload schema';
