# Follow-up por responsável e com sequência de mensagens

Pedido do dono, aprovado em 26/12/2026. Complementa `docs/specs/followup-de-anuncios.md` e `docs/specs/avisos-de-pendencia.md`. Migration 9652.

Destino: **núcleo**. A escrita pela IA e o "preparar sozinho" nascem desligados. Sem configuração, a tela funciona como antes, com o filtro por responsável.

## 1. Quem cuida da conversa
A mesma ordem dos avisos de pendência: o responsável marcado na conversa; sem ele, as pessoas ligadas à conexão em Avisos à equipe › Pendências; sem ninguém, os gestores. Não atribui a conversa nem muda quem a vê.

- **Gestor e admin** veem todos, com o filtro "Responsável" e a contagem por pessoa.
- **Atendente** abre a tela e vê só a lista dele, entre as conversas que já pode abrir no atendimento (RLS, pelo client da sessão). 
- **Todos**: conversa de conexão a que a pessoa não tem acesso não aparece, nem para o gestor. Preparar, enviar, pular e cancelar exigem a permissão de responder pela conexão. Mensagem apagada no WhatsApp não aparece no cartão nem vai para a IA.
- **Outras abas**: Situações, Relatório, Auditoria, Playbook e Configurar continuam do gestor e do admin, na tela e nas rotas.

## 2. A sequência
O botão **Preparar follow-up** cria até 6 mensagens de uma vez. Cada uma aparece no grupo **Enviar hoje** no dia em que vence. A pessoa lê, ajusta e clica em **Enviar**. **Nada é enviado sozinho e não há envio em lote.**

- **Prazos** (`sequencia_horas`): contam da última fala da equipe. Se o cliente já está calado há mais que o primeiro prazo, a primeira vence agora e as outras mantêm a distância. Prazo fora do horário comercial passa para a abertura seguinte. Enviar atrasado empurra as próximas.
- **Texto**: os textos fixos da configuração, ou a IA ("Preparar a sequência de follow-up" em IA › Provedores), com o playbook e a conversa como dado, sem nome nem telefone. Preço, desconto, parcela ou link que não esteja no playbook nem no que a equipe escreveu faz a escrita ser recusada; o que o cliente escreveu não conta como fonte.
- **Encerramento** (`fn_encerrar_followups`): cliente respondeu, venda, agendamento, desfecho marcado, contato bloqueado ou pessoal, ou entrada em um fluxo automático. Roda de hora em hora, ao abrir a lista e logo antes de cada envio.
- **Envio**: o da caixa de entrada, como a pessoa logada. Valem a permissão da conexão, o bloqueio e a janela do canal. A mensagem é reservada antes (`enviando`), e o id dela é o da linha em `messages`: dois cliques são um envio só.

## 3. Preparar sozinho
Desligado de fábrica. De hora em hora, dentro do horário comercial, prepara para quem está em Orçamento enviado e calado há mais que o primeiro prazo: até 20 por dia em cada empresa, uma vez por silêncio. Conversa de conexão privada fica de fora: nela, só quem tem acesso prepara, pelo botão. O envio continua manual.

## 4. Resumo da manhã
O aviso de abertura (`avisos-de-pendencia.md`) passa a dizer quantos follow-ups a pessoa tem para enviar hoje, com o link da tela.

## 5. Dados
`followup_sequencias` e `followup_sequencia_mensagens` são lidas e escritas só pelo servidor. A exportação do titular inclui as mensagens preparadas para ele. Anonimizar o contato troca os textos por `[redigido]` e cancela o que falta. A auditoria registra quem preparou, enviou, pulou e cancelou, nunca o texto.
