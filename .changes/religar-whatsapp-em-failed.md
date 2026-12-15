---
impacto: nada_mudou
secao: corrigido
titulo: Número que o WhatsApp derrubou volta sozinho
---

Quando o WhatsApp derruba a conexão e o serviço de WhatsApp desiste de reconectar (status "falhou"), o CRM agora faz sozinho o que o botão Reconectar faz, sem QR code: espera 2 minutos e tenta até 3 vezes, com 10, 20 e 40 minutos entre as tentativas. Se o número não voltar, o aviso de conexão continua como antes. Para desligar numa instalação: `WHATSAPP_RELIGAR_FAILED=0`.
