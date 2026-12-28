# Lista de programas

**Problema.** O atendente não sabe, na hora, se a empresa instala um programa, em qual versão e por quanto. O pedido do que falta se perde na conversa.

**Tela** `/app/programas`, grupo CRM, sem item no menu lateral (teto de 15) e com entrada na busca do topo. Função `programas` do módulo Assistência Técnica: desligada, some e o servidor recusa.

- **Lista:** programa, versões, Windows ou Mac, licença, site do instalador, requisitos, se instala remoto, valor e observações. O valor é texto: há preço por versão. Atendente consulta; gestor importa, cria, corrige e exclui.
- **Importar:** colar da planilha ou escolher um CSV. O que já está na lista (mesmo programa e mesmas versões) não muda, para não desfazer correção feita na tela. Site só entra com endereço `http` ou `https`.
- **Na conversa:** menu "Mais ações" › Procurar programa. Achou: prepara a mensagem com versão e valor. Não achou: Solicitar programa.
- **Solicitar:** pede versão, sistema, uso, licença, até quando o cliente precisa e até quando responder a ele. Cria a tarefa "Solicitação de programa: X" ligada ao cliente, para quem recebe as solicitações, e prepara a mensagem que pergunta só o que falta. Sem responsável escolhido, ou se ele saiu da equipe, a tarefa fica com quem pediu.
- **Pedido repetido** do mesmo programa soma na solicitação aberta. O mesmo cliente não soma duas vezes.
- **Responder** (gestor): Conseguimos põe o programa na lista; Não conseguimos guarda motivo e alternativa. As tarefas da solicitação são concluídas e quem pediu recebe a tarefa de responder ao cliente. A mensagem sai pronta em Procurar programa, na conversa.
- **IA:** `crm_search_programs` consulta a lista. O retorno manda não prometer o que não está nela.

Nada é enviado sem a pessoa clicar em Enviar.

**Dados** (migration 9657). `programas`, `programa_solicitacoes`, `programa_pedidos`, `programas_config`: só o servidor lê e escreve. A tela Solicitações não mostra o nome do cliente: quem o atende o vê na conversa. Anonimizar o contato apaga o "para que usa" do pedido; a cópia do titular leva os pedidos dele.

**Fora desta entrega:** leitura direta do Google Planilhas e aviso automático ao cliente.
