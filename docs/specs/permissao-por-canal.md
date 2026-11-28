# Permissão por canal e canal privado

Estado: **fatias 1 e 2 entregues** (fork `diogenesfm/DeskcommCRM`, branch `fix/permissao-por-canal`). A fatia 3 (os caminhos que leem como serviço) é a próxima entrega.

## O que se quer

- **Permissão por canal.** Para cada pessoa ou setor, o administrador define, conexão por conexão, quem **vê**, quem **responde** e quem **exporta**.
- **Canal privado.** Só os convidados enxergam a conexão, as conversas e as mensagens dela. O administrador vê tudo, mas cada acesso dele a um canal privado em que não foi convidado fica na auditoria. É o caso do WhatsApp pessoal do dono: ele conecta o número sem que a equipe veja as conversas.

## Princípios

1. **A regra mora no banco.** Política restritiva (`as restrictive`) de RLS. Ela se soma às que já existem sem reescrevê-las, e quem lê com a sessão da pessoa não tem como escapar.
2. **Quem não mexe, não muda.** Uma conexão sem nenhuma permissão cadastrada e não privada continua **aberta**, exatamente como hoje. Atualizar a instalação não esconde nada de ninguém.
3. **Mínimo no núcleo.** Arquivos novos, migration nova e políticas novas. As políticas, funções e telas que já existem não são reescritas: assim o fork continua recebendo as atualizações do projeto original sem conflito.
4. **Recurso escondido responde como inexistente** (404), para não revelar que existe.

## Os três estados de uma conexão

| Estado | Como fica | Quem vê | Quem responde | Quem exporta |
| --- | --- | --- | --- | --- |
| **Aberta** | sem permissão cadastrada e `is_private = false` | como hoje (papel, atribuição, fila e setor) | como hoje | como hoje |
| **Restrita** | ao menos uma permissão cadastrada, `is_private = false` | admin, manager e viewer; o agent só com permissão de ver | admin e manager; o agent só com permissão de responder; o viewer nunca | admin; os outros só com permissão de exportar |
| **Privada** | `is_private = true` | admin (com auditoria quando não é convidado) e quem tem permissão de ver, seja qual for o papel | admin e quem tem permissão de responder | admin e quem tem permissão de exportar |

- As permissões **somam**: basta uma linha, da pessoa ou do setor dela, conceder. Responder e exportar exigem também ver.
- O "setor" é o `attendant_sectors` que já existe (uma pessoa está em no máximo um setor por organização).
- Dentro da conexão que a pessoa pode ver, as regras de sempre continuam valendo (modo de visibilidade, atribuição, participantes, contato pessoal).
- Quem cria uma conexão privada entra como convidado com as três permissões. O acesso do criador não é administrativo e não gera auditoria a cada abertura.
- Só o admin define permissões e marca a conexão como privada. Toda mudança vai para a auditoria.

## Modelo de dados (migration 9515)

- `channel_sessions.is_private boolean not null default false`.
- `channel_session_access`: `organization_id`, `channel_session_id`, `user_id` **ou** `sector_id` (exatamente um), `can_view`, `can_reply`, `can_export`, `created_by`, `created_at`, `updated_at`.
  - FKs compostas com a organização, como no resto do esquema.
  - Uma linha por (conexão, pessoa) e por (conexão, setor).
  - RLS: o admin lê e escreve; os outros membros leem só as linhas deles (a tela de cada pessoa sabe o que ela pode).
- Funções (`stable security definer`, `search_path` blindado, avaliadas **uma vez por consulta**, não por linha):
  - `fn_canais_vedados()`: (organização, conexão) que quem chama **não pode ver**.
  - `fn_canais_sem_resposta()`: as que ele não pode **responder**.
  - `fn_conversas_vedadas()`: os ids das conversas dessas conexões, para as tabelas que só têm `conversation_id`.
  - `fn_acesso_ao_canal(p_org, p_canal)`: `can_view`, `can_reply`, `can_export`, `via_admin` (o admin vendo um privado sem convite), para a aplicação.

## Onde a regra entra

### Fatia 1: o banco (entregue)

- `conversations`: política restritiva de SELECT (`channel_session_id is null` ou fora de `fn_canais_vedados()`). `messages` herda, porque a política dela consulta `conversations`.
- `channel_sessions`: política restritiva de SELECT, e a conexão vedada some da lista.
- Tabelas com `conversation_id` e conteúdo da conversa (notas, rascunhos, rascunhos da IA, participantes, histórico de atribuição, mensagens agendadas, casos, passagens de atendimento etc.) recebem a mesma política restritiva sobre `fn_conversas_vedadas()`.
- `messages`: política restritiva de INSERT. Mensagem de saída numa conexão de `fn_canais_sem_resposta()` é recusada.
- Testes no banco (`tests/db`): cada papel em cada estado de conexão, setor concedendo, privado escondido até do manager, admin vendo, isolamento entre organizações intacto.

### Fatia 2: a aplicação (entregue)

- `sendMessageHandler`: quem não pode responder recebe `403 sem_permissao_de_resposta` antes de tocar o canal (a política do banco é a segunda trava).
- Rotas `GET/PUT /api/v1/channel-sessions/:id/access` (só admin): lê e grava o privado e as permissões, com auditoria (`channel.access_updated`).
- Tela: um bloco **"Quem acessa esta conexão"** no painel da conexão, no mesmo estilo de "Configurar acesso da IA". Interruptor "Conexão privada" e lista de pessoas e setores com Ver, Responder e Exportar.
- O admin abrindo conversa de canal privado sem convite: registro `channel.private_admin_access` na auditoria (uma vez por conversa por hora, para não inundar). A resposta de `GET /api/v1/conversations/:id` traz `acesso_administrativo: true`; o aviso visível na conversa entra na fatia 3.

### Fatia 3: os caminhos que leem como serviço (service role, sem RLS)

São cerca de 960 pontos. Os que mostram conteúdo a uma pessoa precisam filtrar pela regra:

- notificações (push e sino) de mensagem recebida: não avisar quem não vê a conexão;
- tempo real: o `postgres_changes` do Supabase respeita a RLS, mas os canais `broadcast` precisam ser conferidos;
- exportações (CSV, relatórios, pacote LGPD da equipe): exigir `can_export`;
- busca, métricas e painéis por atendente;
- servidor MCP e API por token: o token age como a pessoa dona dele;
- contatos: quem só conversou por conexões vedadas some da lista de quem não as vê.

Cada item ganha teste. A lista completa sai de uma varredura no código e fica neste documento.

## Fora do escopo

- Esconder do admin (para isso já existe o **contato pessoal**, `contacts.is_personal`).
- Permissão por etiqueta, funil ou campo.
