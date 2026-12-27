# Avisos de pendência à equipe

Estado: **aprovado pelo dono em 26/12/2026**. Primeira de duas entregas (a segunda é o follow-up por funcionário). Migration 9651.

## O que faz

| Aviso | Quando | Para quem |
| --- | --- | --- |
| Clientes sem resposta | a espera passa da meta, em horário comercial | quem cuida da conversa |
| Pendências do dia | nos primeiros 30 minutos do expediente | quem tem cliente esperando desde antes ou tarefa atrasada |
| Resumo do gestor | 12h e 17h, dentro do expediente | gestores, se houver espera acima de 1 hora |
| Lembrete do relatório | no horário escolhido, antes da checagem | quem ainda não mandou o relatório do dia |

**Quem cuida:** responsável marcado na conversa → pessoas ligadas à conexão (`equipe_conexoes`) → gestores. O aviso não atribui conversa nem muda quem pode ver.

## Regras

- Desligado por padrão. Só contam esperas iniciadas depois de ligar (`ligado_em`).
- Uma mensagem por pessoa, agrupada; no máximo uma a cada 30 minutos e 8 por dia. Cada espera é avisada uma vez a cada pessoa.
- O texto leva só o primeiro nome (apenas letras), o tempo e o link. O texto do cliente é lido para reconhecer "ok, obrigado" e nunca é enviado nem gravado no registro.
- Mensagem falhada não conta como resposta. Resposta pelo celular conta.
- Ficam de fora: grupo, conversa encerrada ou adiada, contato pessoal, bloqueado ou anonimizado, contato que não é cliente e a própria equipe.
- Sem horário comercial preenchido, nada sai e a tela diz isso.

## Envio

O envio usa a fila das mensagens agendadas, com `se_desconectado = 'cancelar'`: aviso atrasado não serve. Entre uma pessoa e outra passam de 20 a 80 segundos. O contato de quem recebe fica como "sempre atendimento humano" (`ai_opt_out`), para o agente de IA não responder ao funcionário. Quem usa o mesmo número que envia não recebe e a tela pede outro número.

Só aparece para escolha a conexão que manda texto livre a qualquer hora; na API oficial isso exigiria modelo aprovado.

A reserva em `avisos_de_pendencia_envios` é gravada antes do envio, com chave única: duas rodadas juntas não repetem aviso. O registro é apagado depois de 90 dias.

## Onde está

- Regras: `lib/avisos-equipe/pendencias.ts`. Rotina: `lib/avisos-equipe/pendencias-rotina.ts`, chamada por `app/api/v1/cron/avisos-de-pendencia` a cada 5 minutos.
- Lembrete: `lib/avisos-equipe/lembrete-do-relatorio.ts`, no cron dos relatórios.
- Tela: `components/avisos-equipe/PendenciasDaEquipe.tsx`. Rota: `app/api/v1/avisos-de-pendencia` (só admin).
