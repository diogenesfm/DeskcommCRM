---
impacto: capacidade_nova
secao: adicionado
titulo: Cada conexão pode definir quem vê, quem responde e quem exporta, e pode ser privada
---

No cartão de cada conexão, em **Conexões**, o administrador tem o botão **Quem acessa esta conexão**. Ali ele marca, pessoa por pessoa ou por setor, quem **vê** as conversas daquela conexão, quem **responde** e quem **exporta**. Com alguém marcado, a conexão fica com acesso restrito: gestores e leitores continuam vendo, e os atendentes só veem se estiverem marcados.

O interruptor **Conexão privada** esconde a conexão de todo mundo que não está marcado, inclusive de gestores e leitores. Serve, por exemplo, para conectar o WhatsApp pessoal do dono sem que a equipe veja as conversas. Os administradores continuam vendo, e cada vez que um administrador não marcado abre uma conversa da conexão privada isso fica registrado na auditoria.

Nada muda para quem não mexer: uma conexão sem ninguém marcado continua aberta para toda a equipe, como antes. A regra vale no banco de dados, então a conversa escondida também não aparece pela API acessada com a sessão da pessoa. Avisos (notificações), exportações, relatórios e o acesso por token ainda não seguem a regra: isso vem numa próxima entrega.
