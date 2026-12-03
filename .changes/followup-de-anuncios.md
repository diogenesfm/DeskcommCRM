---
impacto: capacidade_nova
secao: adicionado
titulo: Follow-up de anúncios, situação de cada contato e auditoria do atendimento
---

A nova tela **Follow-up** (no menu Atendimento, para gestores e administradores) mostra quem veio de anúncio do Google, da Meta ou do site e precisa de retorno. Ela tem cinco abas:

- **Follow-up:** separa quem precisa de retorno em três grupos.
  - **Responder agora:** o cliente escreveu por último.
  - **Retornar hoje:** a conversa foi adiada para hoje.
  - **Retomar o contato:** a equipe respondeu e o cliente sumiu.

  Cada cartão traz a última mensagem de cada lado, a origem e um texto sugerido para retomar. Os botões abrem a conversa e copiam a sugestão. Nada é enviado sozinho.
- **Situações:** mostra cada contato numa coluna: Em andamento, Orçamento enviado, Agendou, Fechou, Não fechou ou Só pediu informação. A coluna de orçamentos soma o valor em aberto. Fechou pede o valor, e Não fechou pede o motivo.
- **Relatório:** mostra contatos recebidos, vendas, taxa e receita por dia, semana ou mês e por canal. Também mostra para onde foram os contatos.
- **Auditoria:** uma vez por semana, ou pelo botão "Auditar agora", o Claude dá nota de 0 a 10 a até 40 atendimentos, com os achados e a próxima mensagem sugerida. Depois, escreve de 3 a 5 sugestões de melhoria para a equipe. Nome e telefone do cliente não vão para a IA. Ela usa a chave da Anthropic de IA › Provedores, nos pontos "Auditar o atendimento" e "Sugerir melhorias ao atendimento".
- **Configurar:** define os prazos da lista, o texto de retomada, a leitura automática, a ligação com o funil e o dia da auditoria.

**Leitura automática:** o CRM lê as mensagens da equipe e muda a situação sozinho.
- Uma mensagem com "R$" vira Orçamento enviado.
- "Agendado" com data e hora vira Agendou.
- "Pagamento confirmado" vira Fechou.

A marcação feita à mão sempre vale. Com **Levar a situação ao negócio no funil** ligado, Agendou move o negócio para a etapa Agendado, Fechou ganha o negócio com o valor e Não fechou o perde. Por esse caminho, as regras de Configurações › Conversões mandam o agendamento e a compra ao Google Ads e à Meta (migration 9520).
