# Ponte de agenda com o Elemental Clinic

O Elemental Clinic (EC) é o sistema da clínica. Esta ponte mantém a agenda dos dois lados igual. **Só o EC chama o CRM**: a cada poucos segundos ele lê o que mudou aqui e escreve o que mudou lá. O CRM não chama o EC e não guarda credencial dele.

## Acesso

`Authorization: Bearer dsk_…`, chave criada em Configurações › Tokens de API.

| Permissão da chave | Para quê |
|---|---|
| `agenda:sync` | Tudo desta rota. |
| `agenda:attendance` | Registrar "Realizado" e "Não compareceu". Sem ela, só isso responde 403. |

A organização vem da linha do token. Sessão de navegador, agente de IA e módulo recebem 403. Limite: 30 leituras e 30 escritas por minuto por chave (429 com `Retry-After`).

## Leitura: `GET /api/v1/integrations/elemental-clinic/agenda`

| Parâmetro | Efeito |
|---|---|
| `parte=catalogo` | `{organizacao, tipos, pessoas}` para montar o de-para. Serviços com programação própria e tipos de sistema externo ficam fora. |
| `desde`, `depois_de` | Cursor `(updated_at, id)`. Só `desde`: inclui o próprio instante. |
| `a_partir_de` | Só compromissos que começam a partir dali. |
| `limite` | 1 a 200 (padrão 100). |
| `ids` | Até 50 ids. Ignora cursor e corte. |

Resposta: `{organizacao, compromissos: [...], cursor: {desde, depois_de} | null, tem_mais}`. Cada compromisso traz `id, revision, status, starts_at, ends_at, time_zone, event_type_id, owner_user_id, contact_id, updated_at, cancellation_reason` e `contato: {id, nome, telefone}`. Observação, título e e-mail não saem. `organizacao` permite ao EC perceber que a chave passou a ser de outra empresa e parar.

Uma transação demorada pode gravar com `updated_at` anterior ao cursor já lido. Quem lê deve recuar o cursor alguns minutos e ignorar o que já conhece pela `revision`.

## Escrita: `POST` na mesma rota

| `acao` | Campos |
|---|---|
| `marcar` | `event_type_id, owner_user_id, starts_at, duration_minutes, confirmado, contato {id?, nome, telefone?}`. Aceita `Idempotency-Key` (UUID). |
| `alterar` | `id, revision?` e `starts_at`, `duration_minutes` ou `status` (`confirmed`, `completed`, `no_show`). |
| `cancelar` | `id, revision?, motivo`. |

Resposta: `{compromisso, ja_existia}`, com o compromisso relido do banco.

### Bloqueios: `acao: "ocupar"`

`{owner_user_id, de, ate, faixas: [{inicio, fim}]}` descreve **tudo** o que ocupa a agenda daquela pessoa de `de` a `ate` (dias locais, até 31) sem ser compromisso espelhado: fora do expediente, pausa, folga, feriado, bloqueio e pedido online ainda não aceito. Até 400 faixas; corpo de até 64 KB. Lista vazia limpa o período. Resposta: `{ocupados}`.

As faixas viram "Dias fora da rotina" (`calendar_availability_exceptions`) com o motivo fixo "Bloqueado no Elemental Clinic", e a busca de horários livres deixa de oferecê-las. Motivo e título não atravessam. Só linhas com esse motivo são alteradas ou apagadas. O caminho é de mão única: um dia fechado no CRM não vai para o EC.

A pessoa ainda precisa ter jornada no CRM: sem ela o motor não oferece horário nenhum. Como o EC fecha o que não atende, a jornada daqui pode ser a mais larga da clínica. O EC cobre o mês atual e os dois seguintes.

## Decisões

1. **Mesmos handlers da tela.** Nada de regra de agenda própria.
2. **Fora da grade pode, em cima de outro não.** O horário já foi combinado no EC, então a jornada daqui não o recusa. A ocupação real (outro compromisso ou Google Agenda) recusa com `agenda_horario_indisponivel`, e o EC mostra a pendência.
3. **Sem gatilho de automação.** `ctx.espelhoDeAgenda` impede `emit_event` da agenda, para o cliente não ser avisado duas vezes. Etapa do negócio, linha do tempo e auditoria seguem iguais.
4. **O contato** é o já ligado, o do mesmo telefone (com ou sem o nono dígito) ou um novo, com `source = "elemental_clinic"` e sem abrir conversa.
5. **Compromisso repetido.** Mesmo contato, mesma pessoa e mesma hora devolve o que já existe (`ja_existia: true`).
6. **Cancelado não reabre.** Desfazer o cancelamento no EC marca um compromisso novo aqui.
7. **Sem migration.** O cursor usa colunas que já existem, e o bloqueio se reconhece pelo texto do motivo.
8. **Na dúvida, fechado.** Ao trocar bloqueios, grava os novos antes de apagar os antigos.
