-- manifest: **Variação de horário da mensagem agendada.** `mensagens_agendadas.variacao_min` (0 a 60, padrão 0): cada envio sai num minuto sorteado entre o horário marcado e `variacao_min` minutos depois, para o aviso recorrente do número pessoal não sair sempre no mesmo minuto. A régua da série (`inicio_local`) não muda; o sorteio é feito pelo servidor na criação (`app/api/v1/avisos-equipe`) e a cada ocorrência (cron `mensagens-agendadas`, `lib/agendamento-mensagem/variacao.ts`). Linhas antigas ficam com 0 e se comportam como antes. Desenho: docs/specs/avisos-e-relatorios-da-equipe.md, seção 2.1.

alter table public.mensagens_agendadas
  add column if not exists variacao_min smallint not null default 0;

alter table public.mensagens_agendadas drop constraint if exists mensagens_agendadas_variacao_min_check;
alter table public.mensagens_agendadas
  add constraint mensagens_agendadas_variacao_min_check check (variacao_min between 0 and 60);
