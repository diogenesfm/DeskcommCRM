---
impacto: capacidade_nova
secao: adicionado
titulo: Avisos à equipe, com anexo, voz e agendamento para várias pessoas
---

A nova tela **Avisos à equipe** (em Configurações › Sua empresa e na busca ⌘K, só para administradores) tem quatro abas:

- **Equipe:** você cadastra quem recebe avisos, com nome, WhatsApp, empresa, função e o apelido usado no Quadro de Metas. Pode pausar ou remover uma pessoa.
- **Novo aviso:** você marca as pessoas (ou "Marcar todos" de uma empresa) e escreve com a formatação do WhatsApp (negrito, itálico, riscado, monoespaçado) e emojis. `{nome}` vira o primeiro nome de cada uma. Dá para anexar imagem, vídeo ou documento, ou gravar uma mensagem de voz, e enviar agora ou agendar com repetição.
- **Avisos:** os avisos criados, com o próximo envio, o que já saiu e o botão para cancelar o que falta.

Cada pessoa recebe a própria mensagem, na própria conversa, com um minuto entre uma e outra, para proteger o número. O anexo passa pelo antivírus. A mensagem agendada também passa a aceitar anexo (migration 9517).

**Gerar com o Claude:** no Novo aviso, o botão **Gerar com o Claude** escreve o rascunho a partir de um pedido curto e do tom escolhido, com a formatação do WhatsApp e `{nome}`. O texto entra para você revisar; nada é enviado sem o seu clique. Usa o modelo e a chave de IA da empresa (ponto "Escrever aviso à equipe" em IA › Provedores), com o custo no registro de IA.

**Relatórios do dia:** na aba **Relatórios**, você escolhe o grupo do WhatsApp em que a equipe manda o relatório de fim de dia, o horário da checagem (20:30 por padrão), os dias e o telefone que recebe o resumo. No horário, o CRM lê os relatórios do grupo (o cabeçalho "Relatório <Nome>" diz de quem é), separa os números com o Claude usando os campos de cada pessoa (modelos prontos para recepção, comercial e marketing), marca "Não veio" para quem não mandou e manda o resumo. "Checar agora" roda na hora. Cada relatório pode ser conferido e corrigido na tela. A ferramenta MCP `crm_list_relatorios_da_equipe` entrega os relatórios no formato do Quadro de Metas (migration 9518).

Para ler o grupo, ligue o recebimento de grupos na conexão do WhatsApp.
