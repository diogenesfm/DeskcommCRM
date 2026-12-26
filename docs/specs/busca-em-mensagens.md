# Busca em mensagens

**Aprovado pelo dono em 26/12/2026.** Dois lugares, uma rota: a busca da lista passa a achar mensagens de qualquer data (contatos primeiro), e a busca da conversa procura na conversa inteira, com prévia, contador e salto.

## Regras

- Todas as palavras precisam aparecer, em qualquer ordem, sem diferenciar acento nem maiúscula. Piso: `PISO_DA_BUSCA`, na maior palavra.
- Ficam de fora: apagada, ocultada no CRM, reação, conexão desativada e contato pessoal de outra pessoa.
- Conexão privada: só para quem foi convidado. O administrador sem convite não recebe esses trechos na busca geral; abrindo a conversa, a busca dela funciona e o acesso já é auditado.
- Só para pessoa com sessão. IA e integração não usam esta rota.

## Como

1. `fn_mensagens_da_busca` (migration 9649) devolve só ids, do mais novo para o mais antigo, pelo índice de trigrama em `lower(f_unaccent(body))`. **Só o service role executa:** aberta à sessão, ela diria se uma palavra existe em conversa que a pessoa não vê.
2. A rota `GET /api/v1/messages/busca` lê esses ids com a sessão da pessoa. A busca geral já pede só as conexões que a pessoa vê, e a RLS decide o que volta. Se ela corta muito, a rota pede o lote seguinte, até o teto.
3. O salto reaproveita o "ir até a citada" do fio: pagina para trás até achar, com teto maior (a maior conversa medida tem 2.172 mensagens).

## Alternativas descartadas

- Coluna gerada, como em `contacts`: reescreve a tabela e carrega o texto duas vezes. O índice de expressão faz o mesmo.
- Função `security definer` com a regra de acesso dentro: duplicaria a política das conversas.
