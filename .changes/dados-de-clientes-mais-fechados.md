---
impacto: exige_acao
secao: corrigido
titulo: Dados de clientes mais fechados
---
- **Código de verificação vale para tudo.** Quem cadastrou o aplicativo de verificação e ainda não digitou o código não lê nem grava contatos, conversas, agenda e negócios, nem pela tela, nem direto no banco. Quem não cadastrou o aplicativo não nota diferença.
- **"Somente leitura" só lê.** O cargo não consegue mais criar, alterar ou apagar contatos, mensagens e histórico falando direto com o banco.
- **Exportações da LGPD** só são lidas pelo Administrador da empresa.
- **"Não acessa" bloqueia também a leitura.** Quem está com "Não acessa" em Contatos, Inbox, Funis, Agenda, Tarefas, Propostas ou Casos não lista mais esses dados por nenhum caminho da API. A ficha do cliente da conversa continua aparecendo na Inbox. A busca de contato dentro de Funis e da Lista de espera também para para essa pessoa: se ela precisa buscar, deixe Contatos em "Só vê".
- **Tokens de quem sai são cancelados** junto com o acesso, e token novo sem prazo informado vale 365 dias. Os tokens que já existem não mudam.

## Requer atenção

Antes de atualizar, veja em Configurações → Tokens de API se alguma integração usa token criado por alguém que vai sair da equipe, e crie outro no nome de quem fica.
