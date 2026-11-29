---
impacto: nada_mudou
secao: corrigido
titulo: A mensagem escrita com o WhatsApp desconectado sai quando a conexão volta
---

Quando a conexão do WhatsApp estava fora (desconectada, esperando QR code) e alguém da equipe respondia uma conversa, a mensagem ficava "na fila" e não saía nunca mais, nem depois de a conexão voltar: só as mensagens da IA, das automações e do sistema tinham quem as mandasse de novo. Agora, quando a conexão volta a funcionar, o que a equipe escreveu nas últimas 24 horas sai sozinho, na ordem em que foi escrito, pela mesma bolha (sem duplicar).

Também quando o servidor do WhatsApp (WAHA) está fora do ar e o pedido de envio nem chega até ele, a mensagem passa a ficar na fila e é tentada de novo algumas vezes (30 s, 1 min, 2 min, 4 min), em vez de virar falha na hora. Se a conexão cair no meio do envio, a mensagem continua marcada como falha, como antes: nesse caso não dá para saber se ela chegou ao cliente, e mandar duas vezes é pior que não mandar. Quando as novas tentativas se esgotam, a bolha mostra a falha com o motivo e o botão de reenviar.
