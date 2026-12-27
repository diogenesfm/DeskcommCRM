# Renovações

**Problema.** As vendas de licenças (antivírus) moram em uma planilha. Ninguém é lembrado do vencimento, e a planilha guarda a chave de licença de cada cliente.

**Tela** `/app/renovacoes`, a partir do gestor, no grupo CRM, sem item no menu lateral (teto de 15) e com entrada na busca do topo.

- **Importar:** colar da planilha ou escolher um CSV. A leitura é no navegador. Só as colunas conhecidas são lidas; a chave de licença nunca sai do computador, e o que parecer chave em outra coluna vira `[chave removida]` no navegador e no servidor. Importar de novo não duplica. Linhas de mês e vazias são ignoradas; as com problema aparecem com o motivo.
- **Vencimento:** a coluna "Vence em" manda. Sem ela, o prazo escrito no produto ("2 anos", "18 meses"). Sem nenhum, um ano, marcado "a conferir".
- **Contato:** ligado pelo telefone (com ou sem o nono dígito) e, sem ele, pelo e-mail exato. Nunca pelo nome. Dado repetido em dois contatos não liga a nenhum.
- **Lista:** vencidas, 30, 60 e 90 dias, sem telefone, prazo a conferir, encerradas. Quem comprou de novo a partir de 90 dias antes do vencimento sai da cobrança sozinho.
- **Preparar mensagem:** abre a conversa com o convite no campo de texto (`conversation_drafts`). Nada é enviado sem a pessoa clicar em Enviar, e a situação "Avisado" é marcada por ela.

**Dados.** `renovacoes` (migration 9653): só o servidor lê e escreve; as rotas exigem gestor, e excluir exige administrador. Anonimizar o contato apaga nome, telefone, e-mail, equipamento e observação, também das vendas ainda sem contato ligado. A cópia do titular leva as compras ligadas ao contato dele.

**Fora desta entrega:** aviso automático do vencimento, envio em massa e leitura direta do Google Planilhas.
