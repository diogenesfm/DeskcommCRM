# Permissões por cargo e por pessoa

Estado: implementado no ramo `feat/permissoes-por-cargo` (14/12/2026), aguardando revisão e publicação. Desenho aprovado em conversa com o dono em 14/12/2026 (opção A). Decisões de implementação: o "Só vê" é uma faixa no topo de qualquer tela em "ver" (as escritas são recusadas pela porta); as ferramentas do MCP não passam pela grade porque o login OAuth do MCP só existe para Administrador.

## Intenção

O dono quer delegar tarefas da operação sem dar a ninguém o poder total de Administrador, e controlar, recurso por recurso do CRM, o que cada cargo (Somente leitura, Atendente, Gerente, Administrador) e cada pessoa pode fazer.

O caso que motivou o pedido: o WhatsApp de um número caiu e um funcionário que não é Administrador (Filipi) precisava reconectá-lo. Hoje reconectar exige Administrador (`app/api/v1/channel-sessions/[id]/reconnect/route.ts`, `requireRole("admin")`), e a tela Conexões só abre para Administrador (`lib/navigation/catalogo.ts`, `minRole: "admin"`).

## Como funciona hoje

- O acesso é decidido só pelo cargo, em quatro níveis (`ROLE_RANK`). A porta das rotas é `requireRole(min, { resource })` em `lib/auth/require-role.ts`, chamada em cerca de 460 pontos. O banco repete a decisão nas políticas RLS, pela função `fn_user_role_in_org`.
- A tela Equipe já tem o ajuste **Interface** por pessoa e por empresa (`docs/interface-por-vinculo.md`). Ele só mostra ou esconde itens do menu e não muda autorização. O menu resolve empresa ∩ vínculo ∩ papel em `lib/navigation/interface.ts`.
- A permissão por conexão (`docs/specs/permissao-por-canal.md`) decide quem vê, responde e exporta cada número, e a conexão privada.

## Regras pedidas pelo dono

1. **Reconectar um número já conectado:** todos os cargos podem, inclusive Somente leitura, nas conexões que a pessoa enxerga (a permissão por conexão e a conexão privada continuam valendo).
2. **Adicionar um canal novo:** só Gerente e Administrador.
3. **Um painel com todos os recursos do CRM**, em que o dono controla o que cada cargo e cada pessoa pode gerenciar ou não.

## Objetivos

- Aba **Permissões** na tela Equipe, só para Administrador, com uma grade de todos os recursos (os destinos de `lib/navigation/catalogo.ts`, cerca de 90, agrupados como no menu) e, por cargo, três níveis: **Não acessa**, **Só vê**, **Gerencia**.
- **Exceções por pessoa**, que valem mais que o padrão do cargo.
- Tirar acesso (abaixo do padrão de fábrica) funciona para qualquer recurso, no servidor, na tela e no menu.
- Dar acesso acima do padrão de fábrica só nos recursos liberados um a um. Na primeira versão: **Reconectar canais** (todos os cargos) e **Adicionar canal** (Gerente).
- Reconexão que confere o número: se o celular que lê o QR code for de outro número, a reconexão é recusada.
- Cada empresa tem as suas permissões (Kobogó e Elementus separadas).
- Toda mudança de permissão e toda reconexão registradas na auditoria.

## Fora do escopo (por ora)

- Cargos personalizados ("Recepção", "Comercial"); é a opção C, que pode vir depois usando esta mesma grade.
- Dar acesso acima do padrão nos demais recursos; cada um entra depois, a pedido do dono, com o seu ajuste no banco.
- Mudar o poder do administrador da plataforma (o atalho de plataforma em `requireRole` continua como está).
- Mudar a permissão por conexão.

## O que seria um fracasso, mesmo funcionando

- **Trancar o Administrador para fora.** A coluna Administrador é fixa em "Gerencia", não editável. A tela Equipe e a aba Permissões nunca podem ser tiradas do Administrador.
- **Abrir algo por engano.** Na dúvida, fecha: recurso não mapeado, leitura da permissão com erro ou método desconhecido decidem pelo nível mais restrito. Subir acima da fábrica só onde o recurso estiver marcado como liberado.
- **Afastar o fork do Deskcomm original.** As mudanças ficam concentradas: um módulo novo (`lib/permissoes/`), um ponto em `proxy.ts`, um ponto na projeção do menu, migrações próprias e as rotas de canal tocadas. Nada de reescrever as 460 chamadas.

## Abordagens consideradas

- **A) Grade completa que tira acesso em tudo e dá acesso a mais recurso por recurso. Escolhida.** Tirar acesso é um filtro a mais numa porta central (`proxy.ts`), que vê toda requisição, e no menu. Dar acesso acima do cargo exige mexer nas políticas do banco de cada tabela, então isso entra aos poucos. Cerca de 2 semanas.
- **B) Grade que dá e tira tudo desde o primeiro dia.** Exige reescrever as políticas RLS de cerca de 140 recursos para consultar a grade. Várias semanas, risco alto de abrir algo, conflitos em toda atualização do original. Descartada.
- **C) Cargos personalizados.** Útil, mas é uma camada por cima da A. Fica para depois.

## Desenho

### A tela

Configurações › Sua empresa › Equipe, nova aba **Permissões** ao lado de Membros e Atendimento. Só Administrador.

```
Permissões                          Somente leitura  Atendente  Gerente   Administrador
Canais
  Conexões                            Só vê           Só vê      Gerencia  Gerencia (fixo)
    Reconectar canais                 ☑               ☑          ☑         ☑ (fixo)
    Adicionar canal                   🔒              🔒         ☑         ☑ (fixo)
  Webhooks                            Não acessa 🔒    ...
Atendimento
  Inbox                               Só vê           Gerencia   Gerencia  Gerencia (fixo)
  ...

Exceções por pessoa                                     [+ Adicionar exceção]
  Filipi (Atendente)    Conexões: Gerencia ✕ não liberado 🔒
  Ana (Gerente)         Desempenho: Não acessa
```

- Cada célula é um seletor com os níveis permitidos naquele recurso para aquele cargo. Níveis acima do padrão de fábrica aparecem com cadeado e a frase "Ainda não liberado para este cargo" quando o recurso não está liberado para subir.
- Um selo marca as células diferentes do padrão de fábrica, e "Voltar ao padrão" desfaz por célula e para a grade inteira.
- A mudança vale na hora (mesmo comportamento da troca de papel em Equipe), com o aviso de quantas pessoas são afetadas.
- Textos em pt-BR, es e en, como o resto do fork.

### O que é um recurso

- **Recurso** = um destino do catálogo de navegação (`lib/navigation/catalogo.ts`), mais **ações especiais** que não são telas: na primeira versão, `canais.reconectar` e `canais.adicionar`.
- O padrão de fábrica de cada recurso por cargo vem do que o sistema já faz: `minRole` do destino decide quem acessa; os `requireRole` das rotas de escrita decidem quem gerencia. Essa tabela de fábrica fica num arquivo único (`lib/permissoes/recursos.ts`), escrito à mão a partir do catálogo e das rotas.
- Cada recurso lista os prefixos de rota da API e os caminhos de tela que ele cobre (`lib/permissoes/rotas.ts`). Um teste falha se existir destino do catálogo sem recurso, ou rota da API nova que não esteja no mapa nem na lista de rotas sem dono (mesmo estilo das cercas do projeto).

### Onde vale

1. **Porta central em `proxy.ts`.** A revisão contou 648 rotas em `app/api`, das quais cerca de metade não chama `requireRole` (usam `orgAtivaDaApi` mais RLS), e cerca de 113 arquivos com server actions. Por isso a regra não fica em `requireRole`: fica num ponto só, em `proxy.ts`, que já vê toda requisição. Um mapa de caminhos (`lib/permissoes/rotas.ts`) liga cada prefixo de rota da API e cada caminho de tela a um recurso **dono**. Leitura (GET, HEAD) exige "Só vê"; o resto exige "Gerencia". Server action é tratada como escrita no recurso da tela onde ela roda. Recusa com 403 `sem_permissao` em JSON (API) ou a tela de acesso negado (página) e grava `authz.denied`. Caminho da API sem dono no mapa passa sem a regra da grade (continua com a checagem de cargo de hoje), e um teste lista esses caminhos para que nenhum fique sem dono por descuido.
2. **Endpoints compartilhados.** Contatos, conversas, membros da equipe, etiquetas e semelhantes são lidos por várias telas (a Inbox lê contatos, a Agenda lê membros). Para esses, marcados como **compartilhados** no mapa, a grade decide a **escrita** pelo recurso dono. A leitura depende do que a rota devolve (`leituraDeCliente` em `lib/permissoes/rotas.ts`): **configuração** (etapas, etiquetas, tipos de agendamento, equipe, contadores) continua legível; **dado de cliente** segue o dono, então "Não acessa" em Contatos, Inbox, Funis, Agenda, Tarefas, Propostas ou Casos fecha também a lista e a busca pela API, em qualquer tela. A **ficha de um** contato ou negócio, aberta pelo id, continua enquanto a pessoa tiver alguma tela que mostre a ficha: com "Não acessa" em Contatos, a Inbox segue mostrando o cliente da conversa. Consequência: a busca de contato dentro de Funis e da Lista de espera também para. *(Regra apertada em 23/12/2026, depois da revisão de segurança; antes toda leitura compartilhada passava.)*
3. **Telas.** O mesmo nível decide a página: "Não acessa" leva à tela de acesso negado. Em "Só vê", a primeira versão esconde os botões de criar, editar e apagar nas telas mais usadas (Inbox, Funis, Contatos, Conexões, Agenda, Tarefas, Equipe); nas demais, o botão aparece e o servidor recusa com a frase "Você só pode ver este recurso." As outras telas são ajustadas depois, aos poucos. *(Decisão do construtor.)*
4. **Integrações.** O servidor MCP com login da pessoa (OAuth) segue a grade dela. Os tokens de API seguem os escopos do próprio token, como hoje: são criados pelo Administrador e não pertencem a um cargo. *(Decisão do construtor.)*
5. **Menu, busca (Ctrl+K), hubs e página inicial.** "Não acessa" entra na interseção de `lib/navigation/interface.ts` (empresa ∩ vínculo ∩ papel ∩ permissão).
6. **Banco.** Para tirar acesso, a porta basta (as políticas atuais continuam e só podem ser mais largas que a grade). Para dar acesso acima da fábrica, o recurso liberado ganha o ajuste no banco que ele precisar. A grade não é conferida no banco: quem fala direto com `/rest/v1` com a própria sessão fica limitado pelo cargo e pelo código de verificação (migrations 9644 e 9645), não pelo "Não acessa".

O nível efetivo é: Administrador = Gerencia sempre; senão, exceção da pessoa se houver; senão, padrão da empresa para o cargo se houver; senão, fábrica. Nunca acima da fábrica em recurso não liberado para subir. Lido uma vez por requisição, com o cache curto que o projeto já usa.

### Reconectar e adicionar canal

- **Reconectar** (rotas de reconectar, QR code e código de pareamento de conexão existente): passa a exigir `canais.reconectar` em vez de Administrador, mais a permissão de ver aquela conexão (`fn_acesso_ao_canal`). Quem tem só "Reconectar" vê a tela Conexões com os cartões das conexões que enxerga e apenas o botão de reconectar e o QR code; criar, apagar, renomear e configurar continuam escondidos e recusados.
- **Ações especiais valem por conta própria:** "Reconectar" marcado abre a tela Conexões no modo só-reconectar mesmo que Conexões esteja em "Não acessa". Como o dono quer reconexão para todos, esse é o caso comum. *(Decisão do construtor.)*
- **Confere o número** (WAHA, o provedor em uso; outro provedor entra quando for usado): quando a sessão volta a `WORKING`, se o número (`me.id`) for diferente do `phone_number` gravado na conexão, o CRM faz logout dessa nova ligação (a sessão antiga já tinha caído, então nada se perde), a conexão fica como desconectada, igual a antes da tentativa, e a pessoa vê "Este QR code foi lido por outro número. Para conectar um número novo, peça a um Gerente ou Administrador." Conexão que nunca teve número fica fora desta regra (é conexão nova).
- **Adicionar canal** (criar conexão, gerar o primeiro QR): Gerente e Administrador por padrão, liberado para subir só até Gerente.
- Auditoria: `channel.reconnected` com quem, qual conexão e o resultado; `channel.reconnect_refused_other_number` quando o número diverge.

### Banco

- `permissoes_do_cargo (organization_id, recurso, cargo, nivel)`: só as diferenças em relação à fábrica.
- `permissoes_da_pessoa (organization_id, user_id, recurso, nivel)`: exceções.
- RLS: Administrador da organização lê; escrita só por função do servidor que confere Administrador, recusa a coluna Administrador e recusa nível acima da fábrica em recurso não liberado. Migração com o espelho no `baseline.sql` e as cercas de RLS de sempre.
- Auditoria `team.permission_changed`, com antes e depois.

## Deixado para quem constrói

- A tabela de fábrica recurso por recurso, levantada do catálogo e das rotas.
- Como a porta em `proxy.ts` lê o nível efetivo com cache curto sem atrasar a navegação.
- Quais telas já escondem botões por cargo e quais precisam do ajuste para "Só vê".
- O caminho exato da conferência de número no WAHA (evento de sessão `WORKING` com `me.id`).

## Como sabemos que funcionou

- Aceite com navegador, nas duas empresas: Atendente reconecta pelo QR do mesmo número; QR lido por outro número é recusado; Atendente não vê "Adicionar canal"; Gerente adiciona canal.
- Tirar "Desempenho" de um Gerente esconde o menu, bloqueia a tela e a API (403), e "Voltar ao padrão" devolve.
- Exceção por pessoa vale mais que o cargo.
- Administrador não consegue tirar acesso de si nem da coluna Administrador.
- Testes de banco da RLS das tabelas novas, testes unitários da resolução do nível efetivo e a cerca de recursos mapeados.

## Documentação

Ao publicar: nota no manual do cofre (grupo 9, "Permissões por cargo e por pessoa"), etapa no registro de implementação e atualização das notas Conexões e Equipe.

## Evidência do aceite de ponta a ponta

Capturas do `tests/e2e/permissoes-por-cargo.spec.ts` (14/12/2026, banco local):

- `evidence/permissoes-por-cargo/atendente-reconecta.png`: o Atendente reconecta com o mesmo número.
- `evidence/permissoes-por-cargo/outro-numero-recusado.png`: outro número é recusado, com o aviso na tela.
- `evidence/permissoes-por-cargo/gerente-adiciona.png`: o Gerente vê "Conectar novo WhatsApp".
- `evidence/permissoes-por-cargo/grade-desempenho-gerente.png`: Desempenho em "Não acessa" para o Gerente.
- `evidence/permissoes-por-cargo/excecao-da-pessoa.png`: a exceção da pessoa vence o cargo.
