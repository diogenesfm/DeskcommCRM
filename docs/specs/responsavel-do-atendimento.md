# Responsável pelo atendimento: quem responde primeiro assume

Decisão do dono em 16/12/2026.

## Por quê

O atendente só via os atendimentos dele e os que ainda não tinham dono (`visibility_mode = own_and_unassigned`, o padrão). Se outra pessoa assumia um atendimento, ele sumia da tela dos colegas. Isso travava o atendimento no horário de almoço. O dono quer outra regra:

- todos veem, respondem e acompanham qualquer atendimento;
- o responsável é só uma marcação, que diz quem cuida até finalizar;
- quando o cliente volta a escrever, a primeira pessoa que responder passa a ser a responsável.

## O que já existe e só se configura

- **Visibilidade:** "todos veem tudo" (`visibility_mode = all`), em Configurações → Atendimento. O dono troca nas duas empresas.
- **Responder num atendimento de outra pessoa:** o servidor já não barra por responsável. A trava `interface_settings.bloquearAteAssumir` está desligada nas duas empresas.
- **Reabertura sem dono:** quando o cliente escreve num atendimento encerrado, ele volta sem dono e entra na fila (`fn_service_inbound` e `fn_service_stamp_status`), desde que `conversation_stays_with_attendant` esteja desligado.

## O que muda no código

1. **Ajuste novo, `routing.primeira_resposta_assume`** (booleano, desligado por padrão):
   - Ligado: o primeiro envio humano pelo Inbox num atendimento sem dono o assume, pelo mesmo caminho do botão Assumir (`fn_conversation_assign`, com auditoria e linha do tempo).
   - Diferença para "a conversa fica com quem atendeu": esse ajuste também devolve o atendimento reaberto ao último atendente. O dono não quer isso.
   - O mesmo helper atende o envio e o encaminhamento (`assumirConversaAposEnvio`): assume quando qualquer um dos dois ajustes está ligado.
   - Tela: Configurações → Atendimento, logo acima de "A conversa fica com quem atendeu".
   - Entra também no catálogo de recursos opcionais.
2. **Nome do responsável em toda linha da lista que tem dono humano.** A única exceção é a aba "Minhas", em que todas as linhas são da própria pessoa. Antes, o selo só aparecia quando a página tinha mais de um dono.

## Decisão do executor (o dono pode corrigir)

- **Ao finalizar, o nome continua no atendimento encerrado** como quem cuidou até a finalização. Ele some quando o cliente volta a escrever: o atendimento reabre sem dono e o primeiro que responder assume.
- **Por quê:**
  - o efeito que o dono pediu (não ficar preso a quem atendeu antes) já acontece na reabertura;
  - limpar o nome no fechamento apagaria da aba "Fechadas" quem finalizou cada atendimento, que é uma informação que o dono disse querer.
- **Se o dono quiser o nome removido na hora do fechamento:** é uma mudança pequena no gatilho `fn_service_stamp_status`, guardada por um ajuste da empresa.

## Fora do escopo

Transferência entre atendentes, distribuição automática e cor e logo por canal. A cor e a logo por canal ficam num PR separado.
