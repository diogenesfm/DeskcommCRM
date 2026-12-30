---
impacto: nada_mudou
secao: corrigido
titulo: "Integração liberada numa conexão privada envia também com a IA em modo de teste"
---

Com "Integrações podem enviar por esta conexão" ligada, o envio do conector do Claude e dos tokens da empresa ainda era barrado quando a IA daquele número estava em modo de teste: a mensagem falhava com "Envio automático bloqueado pelo modo de teste do canal". Agora ela sai. O modo de teste continua segurando a IA, as regras de automação e os módulos, e continua valendo para os tokens nas conexões que não são privadas. Não há migration.
