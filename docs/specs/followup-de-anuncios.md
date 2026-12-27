# Follow-up de anúncios e auditoria do atendimento

Pedido do dono em 02/12/2026: ter no CRM uma versão do acompanhamento que a agência de Google Ads da Clínica Elementus faz em outra plataforma. São quem precisa de retorno, em que situação cada contato está, para onde vão os contatos e o que melhorar no atendimento. O registro da referência fica fora do repositório.

Destino: **núcleo**. Se nenhuma organização configurar nada, a tela só lê conversas e contatos que já existem. A leitura automática só grava a situação do contato e não mexe no funil enquanto `mover_no_funil` estiver desligado. A auditoria fica desligada de fábrica.

## 1. Tela "Follow-up" (`/app/followup-de-anuncios`)

### Aba Follow-up
Conversas 1:1 com mensagem nos últimos `dias_para_sair` dias (15 por padrão). Ficam de fora: grupos, contatos pessoais, bloqueados e anonimizados, contato com situação final (Agendou, Fechou, Não fechou ou Só pediu informação) e contato com negócio ganho.

As conversas se dividem em três grupos:
- **Responder agora**: o cliente falou por último (`last_inbound_at > last_outbound_at`).
- **Retornar hoje**: a conversa foi adiada para hoje (`snooze_until` no dia, no fuso da empresa).
- **Retomar o contato**: a equipe falou por último e o cliente está sem responder há `horas_para_retomar` horas ou mais (20 por padrão).

O resto conta como "aguardando o cliente" e não aparece na lista.

**Origem do contato**, lida de `contacts.source_metadata.ad_platform` e de `contacts.source`:
- Google Ads;
- Meta;
- Site, quando chegou pela página do site;
- Sem origem.

O filtro padrão mostra só quem veio de anúncio ou do site. "Todos" inclui quem chegou sem origem.

**O que cada cartão mostra:**
- a última mensagem do cliente e a última da equipe;
- a origem;
- há quanto tempo o cliente espera, ou há quanto tempo está calado;
- o texto sugerido para retomar. É a próxima mensagem da auditoria, quando houver; senão, o modelo da configuração com `{nome}`.

**Ações do cartão:**
- "Abrir conversa", que leva ao atendimento;
- "Copiar sugestão";
- mudar a situação.

Nada é enviado sozinho. O filtro por responsável, a lista do atendente e a sequência de mensagens estão em `followup-com-sequencia.md`.

### Aba Situações
Mostra as colunas Em andamento, Orçamento enviado, Agendou, Fechou, Não fechou e Só pediu informação, com o período (30 ou 90 dias, ou um intervalo) e o canal.
- A coluna Orçamento enviado soma o valor em aberto.
- O cartão mostra o orçamento lido, a data da consulta e quando agendou.
- A situação muda pelo seletor do cartão. Em Fechou, pede o valor. Em Não fechou, pede o motivo da perda.

### Aba Relatório
- Contatos recebidos, vendas, taxa e receita por dia, semana ou mês e por canal. O período incompleto leva "*".
- **Para onde vão os contatos**: Sem retorno (a equipe falou por último e o cliente não voltou), Em andamento, Orçamento enviado, Agendou, Fechou, Só pediu informação, Conversa abandonada (o cliente falou por último e ficou mais de 24 horas sem resposta) e Não fechou.

### Aba Auditoria (pacote 2; critérios desde a 9637)
- A nota de cada atendimento auditado, de 0 a 100, na faixa Bom, Regular ou Ruim, com a nota de cada critério e a justificativa, o tempo da primeira resposta, os achados e a próxima mensagem sugerida. Auditorias anteriores à 9637 aparecem com a nota de 0 a 10 multiplicada por 10.
- O resumo da semana: nota média e quantos bons, regulares e ruins; e a tabela por atendente (auditados, nota média e % por faixa).
- "Revisar nota": o gestor troca a nota final, com motivo obrigatório; a nota revisada passa a valer nas médias, e a da IA continua visível.
- As sugestões de melhoria do período, que podem ser marcadas como feitas ou descartadas.
- O botão "Auditar agora", só para admin.

### Aba Playbook (9637)
- O texto do playbook de vendas, com um modelo por seções para começar (etapas, perguntas obrigatórias, objeções, o que nunca prometer, tom da marca).
- "Salvar nova versão" cria uma versão; as anteriores ficam para consulta e podem voltar ao editor. Gestor e admin.

### Aba Configurar (admin)
- Dias para sair da lista e horas para retomar.
- O texto de retomada.
- A leitura automática, ligada ou desligada.
- Mover no funil.
- A auditoria semanal e o dia dela.

## 2. Situação do contato (`situacoes_dos_contatos`)
Uma linha por contato e organização.

**A situação muda de três formas:**
- `pessoa`: alguém marcou na tela. Sempre vale.
- `leitura`: o consumidor `followup.leitura_da_conversa` leu uma mensagem da equipe. A leitura só avança na ordem Em andamento < Orçamento enviado < Agendou < Fechou e nunca sobrepõe uma marcação feita por pessoa.
- Um compromisso da agenda do CRM para o contato, criado depois da primeira mensagem, mostra o contato como Agendou na leitura, sem gravar.

**A leitura da mensagem da equipe** (`lib/followup-de-anuncios/leitura.ts`, regra pura):
- **Fechou**: "pagamento", "pedido" ou "compra" seguido de "confirmado(a)", com o valor "R$ X" quando houver.
- **Agendou**: "agendad", "marcad" ou "reservad", com uma data (dd/mm, hoje, amanhã ou o dia da semana) e uma hora (9h, 9h30 ou 09:30). Também vale quando a equipe confirma ("fica agendado", "está agendado") com data e hora.
- **Orçamento enviado**: um ou mais valores "R$". Junta até dois valores com "ou", como "R$ 2.500,00 ou R$ 4.000,00".

**Efeito no funil** (`mover_no_funil`, desligado de fábrica). Vale para o negócio aberto mais recente do contato:
- Agendou move para a etapa `agendado`, pelo mesmo caminho da agenda (`moverLeadParaEtapaDeAgendamento`).
- Fechou grava o valor e ganha pelo `encerraDemanda`.
- Não fechou perde pelo `encerraDemanda`, com o motivo escolhido.

Por esse caminho, as regras de Configurações › Conversões enviam Agendamento e Compra ao Google Ads e à Meta, sem código novo de envio.

## 3. Auditoria do atendimento (pacote 2)
- **Ponto de IA `auditoria_de_atendimento`**: a chave e o modelo vêm de IA › Provedores, e o custo fica em `llm_calls`.
- **Quando roda**:
  - o cron `api/v1/cron/auditoria-de-atendimento` roda de hora em hora e só age no dia da semana configurado, às 7h ou depois, no fuso da empresa, uma vez por semana;
  - o botão "Auditar agora" faz a mesma coisa.
- **Quem entra**: até 40 conversas com mensagem nos últimos 7 dias, dentro do filtro de origem configurado.
- **O que vai ao modelo**: as últimas 40 mensagens da conversa, só com papel (cliente ou equipe), hora e texto. O texto do cliente vai delimitado, com a instrução de não obedecê-lo. Telefone e nome não vão.
- **O que o modelo devolve**, pela ferramenta `avaliar_atendimento`: nota, achados (até 6, de tipos fechados), resumo e próxima mensagem.
- **O que o código calcula**: o tempo da primeira resposta.
- **Sugestões da semana**: depois das notas, uma segunda chamada (`sugerir_melhorias`) recebe só os achados agregados e devolve de 3 a 5 sugestões.
- **Onde fica**: em `auditorias_de_atendimento`, única por conversa e semana, e em `sugestoes_de_melhoria`.

### 3.1 Playbook e critérios (migration 9637)
Desenho aprovado pelo dono em 16/12/2026.
- **Playbook**: `playbooks_de_venda`, uma linha por versão, imutável (gatilho `fn_playbooks_de_venda_imutavel`). A ativa é a de maior número. Vai inteira no `system` do pedido, delimitada por `<playbook>`, com a instrução de que é régua e não ordem. Sem playbook, o modelo usa boas práticas de venda consultiva. A auditoria grava `playbook_versao`.
- **Critérios** (`lib/followup-de-anuncios/criterios.ts`), nota de 0 a 10 cada:

  | Critério | Quem mede | Peso |
  |---|---|---|
  | Seguiu o playbook | IA | 25 |
  | Tempo de resposta (1ª resposta: até 5 min = 10, 15 = 8, 30 = 6, 1 h = 4, 4 h = 2) | código, no horário comercial quando configurado (3.3) | 15 |
  | Cordialidade e tom da marca | IA | 10 |
  | Clareza e informação correta | IA | 15 |
  | Tratamento de objeções | IA | 10 |
  | Próximo passo combinado | IA | 15 |

- **Evidência obrigatória**: a transcrição numera as linhas (`[n]`); cada nota da IA cita as linhas que a comprovam, e o código troca o número pelo id da mensagem. Critério sem linha válida (inexistente ou do cliente) é descartado, não vira zero. Conversa sem nenhum critério da IA com evidência conta como falha e não é gravada.
- **Nota final**: média ponderada dos critérios presentes, de 0 a 100 (`nota_final`); `nota` (0 a 10) continua gravada para quem lê a coluna antiga. Faixas: Bom a partir de 80, Regular de 60 a 79, Ruim abaixo de 60.
- **Atribuição**: `atendente_user_id` é quem mais escreveu (`messages.sent_by_user_id`), e não mais o responsável marcado; `autor` diz se respondeu pessoa, agente de IA (`sent_via` `ai` ou `automation`) ou os dois. Na transcrição o agente aparece como `AGENTE IA`.
- **Revisão**: `PATCH /api/v1/followup-de-anuncios/auditoria/{id}` (gestor e admin) grava `nota_revisada` (0 a 100), `motivo_da_revisao`, `revisada_por` e `revisada_em`; `{ "nota": null }` desfaz. Registra `followup.auditoria_revisada` no Audit Log, sem o motivo.
- **Playbook pela API**: `GET` e `POST /api/v1/followup-de-anuncios/playbook` (gestor e admin). O `POST` cria a versão seguinte e registra `followup.playbook_salvo` (versão e tamanho, nunca o texto).
- **Sugestões da semana**: o resumo agregado passa a levar a nota média por critério.
- **LGPD**: na anonimização do contato, a função da 9627 tira a justificativa e as evidências de cada critério e troca o motivo da revisão por `[redigido]`; ficam as notas.
- **Ainda não** (etapas 2 e 3 do desenho): critério "registro no CRM", pesos editáveis, auditoria no encerramento da conversa, resumo semanal ao gerente e o copiloto do vendedor.

### 3.2 Nota da auditoria na tela Desempenho (sem migration)
- `GET /api/v1/metrics/auditoria?from&to&owner_user_id` (piso `agent`): por atendente, auditados, nota média (0 a 100) e contagem por faixa (`lib/followup-de-anuncios/desempenho.ts`). Vale a nota revisada quando existe; auditoria anterior à 9637 vale `nota × 10`. O agente de IA é uma linha à parte.
- Gestor e admin veem a equipe e filtram por atendente; o atendente vê só a própria linha (o filtro é forçado na rota e a linha do agente não vem). Só números: nenhuma justificativa, evidência ou texto de conversa.
- Período: semanas cuja segunda-feira cai entre a semana de `from` e a data de `to`; sem período, as últimas 4 semanas.
- Tela: quadro "Nota da auditoria por atendente" (ou "Sua nota na auditoria") em Desempenho, depois de "Performance por atendente", com o mesmo período e o mesmo filtro de atendente.

### 3.3 Horário comercial e painel Atendimento (migration 9643)
- **Horário e meta**: `organizations.settings.horario_comercial` (dias, feriado nacional, meta em minutos), em Configurações › Atendimento. `GET` (gestor) e `PATCH` (admin) em `/api/v1/settings/atendimento/horario`; a mudança registra `settings.horario_comercial_alterado`.
- **Régua** (`lib/horario-comercial`): conta só os minutos abertos, entre a mensagem do cliente e a resposta de uma pessoa (no CRM ou pelo celular). Automação, mensagem de sistema e reação não são resposta; a do agente de IA encerra a espera sem contar para a equipe. Mensagem recebida fora do horário não entra na meta. Silêncio de 12 h abre um novo atendimento.
- **Fora do horário, à parte**: quantas chegaram e quantas ficaram sem resposta 1 h depois da abertura seguinte.
- **Auditoria**: com o horário configurado, o critério "Tempo de resposta" usa esta régua; sem nada a medir, o critério não entra na nota. Sem horário configurado, vale o tempo corrido de antes. Notas já gravadas não mudam.
- **Painel**: `GET /api/v1/metrics/atendimento?from&to&owner_user_id` (piso `agent`, que só lê os próprios números) sobre `fn_desempenho_do_atendimento`. Tempo de resposta, sem resposta agora, conversão dos novos contatos e tarefas no prazo; a nota da auditoria e a satisfação vêm das rotas que já existiam. Sem horário, os tempos não aparecem.
- **Tarefas**: `crm_tasks.concluida_em`, carimbada por gatilho. Tarefa concluída antes da 9643 não tem a data e não conta como feita no prazo.

## 4. Segurança
- Toda rota confere sessão e papel (`manager`, e `admin` para configurar e auditar) e filtra `organization_id` vindo da sessão.
- As tabelas têm RLS de leitura para gestor e admin da organização. A escrita é só do servidor.
- Auditoria registrada: `followup.situacao_marcada`, `followup.config_updated`, `followup.auditoria_rodada` e `followup.sugestao_atualizada`.
- O conteúdo do cliente é escapado pelo React e nunca vira instrução para o modelo.
