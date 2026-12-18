---
impacto: capacidade_nova
secao: adicionado
titulo: Permissões por cargo e por pessoa, e reconexão de canais para todos
---

A tela Equipe ganha a aba Permissões, só para o Administrador: uma grade com cada recurso do CRM e o que Somente leitura, Atendente e Gerente podem fazer nele (Não acessa, Só vê ou Gerencia), mais exceções por pessoa. A grade só tira acesso; subir acima do padrão de cada cargo fica travado com cadeado. O Administrador sempre gerencia tudo. A troca vale na hora: o menu esconde o que a pessoa não acessa, a tela e a API recusam, e quem só vê recebe a faixa "Você só pode ver este recurso.". Reconectar um canal que caiu passa a valer para todos os cargos, pelo QR code ou pelo código de pareamento, e só pelo mesmo número de antes: QR lido por outro número é desfeito com aviso. Adicionar canal novo vale para Gerente e Administrador. Empresa que não mexer na grade continua como antes, com essas duas mudanças em Conexões. Nada a fazer na atualização além de aplicar as migrations 9634 e 9635.
