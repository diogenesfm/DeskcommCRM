# Separação entre empresas

Uma instalação pode ter várias empresas (organizações). O banco já isola os dados por
`organization_id`. Esta spec cobre o que o isolamento não pega: a pessoa certa agindo na empresa
errada, e o texto de uma empresa colado na outra.

## O que protege

1. **Termos de outras empresas.** Em Configurações › Organização, o administrador lista nomes que
   não podem aparecer nos textos da empresa (`settings.crm.termos_de_outras_empresas`).
   O gatilho `trg_texto_de_outra_empresa` (migration 9655) recusa a gravação de resposta rápida,
   modelo de campanha e de proposta, playbook, texto de agente, material de conhecimento, memória,
   skill e fluxo que cite um termo (SQLSTATE `OE001`, resposta 422 `texto_de_outra_empresa`).
   PDF e site são conferidos no indexador. Texto já salvo só é conferido quando for editado.
   Lista vazia não bloqueia nada. A mensagem escrita por uma pessoa nunca é bloqueada.
2. **Resposta da IA.** O portão `outra_empresa` (posição 6.97 da cadeia de envio) barra a resposta
   que cita um termo e pede outra; na segunda vez abre um caso e chama a equipe. Se a leitura da
   lista falhar, o envio segue e o aviso fica no registro.
3. **Aba de outra empresa.** Toda gravação feita pelo navegador leva a empresa da aba
   (`X-Org-Da-Aba`), inclusive importação, envio de arquivo e server action. `portaDaAba`, no
   `proxy.ts`, recusa com 409 `org_divergente` quando a sessão está em outra empresa.
4. **Conta externa em uma empresa só.** Conta ou perfil de rede social e conta de anúncios já
   usados por outra empresa são recusados ao conectar. Desconectar não apaga no provedor a conta
   que outra empresa usa. A mensagem não diz qual é a outra empresa.
5. **Arquivo com dono.** O CSV exportado leva a coluna `empresa_do_crm` e o nome da empresa no
   arquivo. A importação recusa o arquivo de outra empresa; apagar a coluna libera.
6. **Nome à vista.** O nome da empresa aparece no topo mesmo para quem só tem uma, e nas janelas de
   importar e exportar.

## Exportação de contatos

A janela Exportar oferece todos, o que está filtrado, ou a escolha por categoria, etiqueta, origem,
conexão, responsável e bloqueio, em CSV ou vCard, com a contagem antes de baixar. Contatos pessoais
ficam de fora de "todos". Papel mínimo: gerente. O teto por arquivo é 10.000.

A lista de contatos e a ferramenta `crm_search_contacts` também filtram por categoria.
