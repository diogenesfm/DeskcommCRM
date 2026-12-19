# Tela "Mensagens agendadas"

Aprovada pelo dono em 18/12/2026.

## Para quê

Ver, num lugar só, o que está programado para sair pelo WhatsApp, e corrigir ou cancelar sem caçar a conversa de cada cliente. Antes, a lista geral só existia dentro do popup de uma conversa ("Exibir todos"), sem filtro e sem ações.

## O que faz

- Endereço `/app/mensagens-agendadas`, a partir do Atendente.
- Abre nas **agendadas**, a próxima a sair primeiro. As outras situações vêm da mais recente para a mais antiga.
- Filtros: situação (agendadas, enviadas, com falha, canceladas, todas), período, canal e quem agendou.
- Cada linha mostra cliente, texto, data e hora, canal, quem agendou, repetição, anexo, situação e, quando houver, o motivo.
- Nas agendadas: editar (o mesmo formulário da conversa) e cancelar, com confirmação.
- "Abrir conversa" leva à conversa do cliente.

## Regras

- **Quem vê o quê:** a mesma da conversa. A leitura é pela sessão, e a RLS de `mensagens_agendadas` só entrega envios de conversas que a pessoa enxerga. Os filtros só estreitam essa lista.
- **Enviadas** inclui o que está na fila do canal. **Com falha** inclui a mensagem que foi entregue ao envio e falhou depois, porque é o status da mensagem que diz se saiu.
- **Permissões:** a tela é um recurso próprio da grade. As rotas continuam sendo da Inbox, que também agenda pela conversa: editar e cancelar aqui pedem "Gerencia" nos dois, e os botões somem para quem não tem.
- **Sem migration:** só leitura nova sobre a tabela que já existe.

## Onde fica no menu

O menu lateral está no teto de 15 itens (`tests/unit/interface-por-empresa.test.ts`): um a mais faz o menu rolar em 1280x900. A tela entra no hub "Ver tudo em CRM", na busca (⌘K) e por um atalho no popup da conversa.

## Abordagens consideradas

- **Tela própria reaproveitando rota e formulário (escolhida).** Uma régua só de visibilidade e de validação.
- **Só pôr filtros no popup.** Mais barato, mas continuaria escondido dentro de uma conversa.

## Fora deste recorte

- Histórico de cada ocorrência de uma série em andamento: segue no "Relatório" da conversa.
- Retornos automáticos (Follow-ups › Fila) e Avisos à equipe: têm tela própria.
- Criar agendamento pela tela: continua nascendo na conversa do cliente.

## Como foi conferido

`tests/e2e/mensagens-agendadas-tela.spec.ts`, contra o banco local: filtros, visibilidade pela conversa, edição, cancelamento e "Só vê". Imagens: `evidence/mensagens-agendadas/tela.png` e `evidence/mensagens-agendadas/celular.png`.
