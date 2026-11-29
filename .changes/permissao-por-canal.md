---
impacto: capacidade_nova
secao: adicionado
titulo: Cada conexão pode definir quem vê, quem responde e quem exporta, e pode ser privada
---

No cartão de cada conexão, em **Conexões**, o administrador tem o botão **Quem acessa esta conexão**. Ali ele marca, pessoa por pessoa ou por setor, quem **vê** as conversas daquela conexão, quem **responde** e quem **exporta**. Com alguém marcado, a conexão fica com acesso restrito: gestores e leitores continuam vendo, e os atendentes só veem se estiverem marcados.

O interruptor **Conexão privada** esconde a conexão de todo mundo que não está marcado, inclusive de gestores e leitores. Serve, por exemplo, para conectar o WhatsApp pessoal do dono sem que a equipe veja as conversas. Os administradores continuam vendo, e cada vez que um administrador não marcado abre uma conversa da conexão privada isso fica registrado na auditoria.

Nada muda para quem não mexer: uma conexão sem ninguém marcado continua aberta para toda a equipe, como antes. A regra vale no banco de dados e chega a todo lugar onde a conversa aparece. Quem não pode ver a conexão também não recebe o aviso de mensagem nova no celular nem dentro do app, e não acha o contato na lista nem na busca de contatos (quando ele só conversou por essa conexão). Exportar uma conversa de conexão restrita ou privada exige a permissão de exportar. As integrações (token de API e MCP) nunca veem nem usam uma conexão privada. Os avisos de mensagem de uma conexão privada vão só a quem foi convidado, inclusive entre os administradores, e o administrador que abre uma conversa privada sem convite vê na própria conversa o selo "Conexão privada · acesso registrado".
