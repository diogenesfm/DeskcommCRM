# Caixa de entrada: filtros, ordem, seleção e etiquetas

Pedido do dono (planilha "Melhorias CRM", grupo 1). Desenho aprovado em 26/12/2026 com três acréscimos dele: "Tag" passa a se chamar "Etiqueta" no sistema, etiqueta pelo botão direito e filtro para achar etiquetas.

## O que muda

1. **Hoje** — botão ao lado de "Não lidos": só as conversas com mensagem recebida ou enviada desde a 0h de Brasília. O começo do dia é calculado no servidor (`lib/inbox/mensagem-de-hoje.ts`). Combina com as abas e os outros filtros.
2. **Etiquetas no filtro** — o seletor "Todas as etiquetas" tem busca, E/OU e a opção **Sem etiqueta**: nem a conversa nem o contato têm etiqueta (`aplicarSemEtiqueta`). Escolher "Sem etiqueta" limpa as etiquetas marcadas, e vice-versa.
3. **Etiquetas pelo botão direito** — o submenu "Etiquetas" (antes "Adicionar à lista") busca, marca, desmarca e cria etiqueta da conversa sem abri-la. O que foi digitado e já existe usa a grafia existente. Limite de 20 por conversa.
4. **Esperando há mais tempo, em Todas** — só quem aguarda resposta, com ou sem responsável, da espera mais antiga para a mais nova, sem grupos (salvo com o filtro Grupos) e sem conversa fechada ou arquivada. A linha mostra há quanto tempo espera. "Mais recentes" é o padrão. A escolha fica no aparelho, separada da escolha da Fila. As fixadas não passam na frente nessa ordem.
5. **Seleção só quando pedida** — a caixinha sai da lista. Entra por "Selecionar" no botão direito (toque longo no celular) ou "Selecionar conversas" no menu das abas. Nesse modo, tocar na linha marca em vez de abrir. Sai em "Concluir" ou depois da ação em lote.
6. **Número por botões** com 2 ou 3 números; com 4 ou mais, ou filtrando um número removido, continua a lista.
7. **Tag → Etiqueta** em todos os textos em português, com as traduções e as lições do curso. Continuam `tag`/`tags`: parâmetros da API, colunas do banco, a coluna do CSV e o endereço `/app/settings/tags`.

## Contadores

Os números das abas acompanham "Hoje" e "Sem etiqueta" (mesma régua da lista, `counts/route.ts`). A ordem "Esperando há mais tempo" não muda o número de Todas: ela é uma forma de ver a aba, e "Limpar filtros" volta para "Mais recentes".

## Tempo real

- "Sem etiqueta": a mudança chega sem as etiquetas do contato, então a lista pergunta de novo ao servidor.
- "Esperando há mais tempo": conversa respondida ou encerrada sai na hora.

Sem migration.
