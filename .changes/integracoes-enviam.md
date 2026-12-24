---
impacto: capacidade_nova
secao: adicionado
titulo: O administrador pode deixar integrações enviarem por uma conexão privada
---

Em "Quem acessa esta conexão", a conexão privada que já libera a leitura ganhou uma segunda chave: "Integrações podem enviar por esta conexão". Ligada, o conector do Claude e os tokens da empresa com permissão de escrita enviam por aquele número. Vem desligada, e desligar a leitura desliga o envio. Sem a chave, a recusa agora explica o motivo em vez de dizer que a conversa não existe. Há uma migration nova (9649).
