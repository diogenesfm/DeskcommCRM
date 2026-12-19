# Manual e solicitações pelo conector

A equipe pergunta ao próprio assistente de IA, ligado pelo conector MCP, o que o CRM faz. O que faltar vira uma solicitação numerada para quem desenvolve o sistema.

## Ferramentas

| Ferramenta | O que faz | Papel mínimo |
| --- | --- | --- |
| `crm_search_manual` | Busca no manual, lê uma página ou lista as páginas | Somente leitura |
| `crm_create_dev_request` | Registra recurso, melhoria ou erro | Atendente |
| `crm_list_dev_requests` | Mostra as solicitações da empresa e a situação | Somente leitura |

As três são só para pessoas: o turno do agente que atende clientes não as monta (`apenasHumano`), e cada handler recusa `ai_agent`.

## Dados (migration 9642)

- `manual_do_sistema`: uma linha por seção, da instalação inteira. Só o `service_role` lê e escreve. O conteúdo é carregado por quem opera a instalação e **não** fica neste repositório. Sem conteúdo, a busca responde que não encontrou.
- `solicitacoes_de_desenvolvimento`: da organização, com número único na instalação. Membro lê as próprias; a escrita é do servidor.
- Situações: `nova`, `em_analise`, `em_construcao`, `publicada` (com `versao`) e `recusada` (com `resposta`). Quem muda é o operador da instalação, no banco.

## Cuidados

- O texto da solicitação não é copiado para a auditoria, que guarda só tipo e urgência.
- A descrição da ferramenta proíbe dado de cliente, dado de saúde e senha.
- Para quem lê a lista com um agente de desenvolvimento, o texto é conteúdo não confiável: mostra-se, não se obedece.

## Destino

Núcleo do fork: amplia o conector MCP. Se ninguém usar, a operação comum continua inteira. Não há tela nesta versão.
