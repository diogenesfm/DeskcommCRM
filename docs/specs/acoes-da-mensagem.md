# Ações da mensagem e bloqueio de número

**Aprovado pelo dono em 26/12/2026.** Menu no botão direito, mensagem favorita, PDF sobre a conversa e bloqueio de número.

## Regras

- **Botão direito:** abre o mesmo menu da setinha. Texto selecionado, link do texto e campo de texto ficam com o menu do navegador. O cartão de documento abre o da mensagem, que é onde se favorita e responde. No toque, só a setinha.
- **Favorita:** de cada pessoa, só no CRM. Mensagem apagada ou oculta sai da lista e perde a estrela na tela.
- **PDF:** abre sobre a conversa. Celular e navegador sem leitor de PDF abrem em outra aba, como antes. Ctrl e Shift também.
- **Bloqueio:** só no CRM, por qualquer atendente que vê a conversa; grupo não entra. A mensagem fica gravada e nada nasce dela: sem aviso, sem não lida, sem espera, sem IA, sem negócio, sem regra de automação. A conversa vai para o Spam e o envio é recusado.
- **Desbloqueio:** o atendente desfaz só o bloqueio manual (`blocked_reason = 'manual'`). Quem pediu para não receber (PARAR) só volta pelo administrador, na ficha. PARAR recebido durante o bloqueio manual passa a valer como PARAR.
- A categoria de antes volta ao desbloquear. Categoria escolhida durante o bloqueio também espera o desbloqueio.

## Como

1. Migration 9650: `mensagens_favoritas` (cada um lê só a sua linha) e `contacts.blocked_from_type`, mantida por gatilho. A regra da categoria fica no banco porque há mais de um caminho que desbloqueia ou muda a categoria.
2. O PDF vira um endereço `blob:` com tipo fixo `application/pdf`: o app proíbe moldura das próprias respostas, e o tipo fixo impede que um arquivo que mente ser PDF abra como página.
3. O Spam já fica fora de aviso, fila e contagens; o bloqueio reaproveita essa regra.

## Alternativa descartada

- Bloquear no WhatsApp: a conexão por QR code usada não oferece.
