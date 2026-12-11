# Follow-up de anúncios e auditoria do atendimento

Pedido do dono em 02/12/2026: ter no CRM uma versão do acompanhamento que a agência de Google Ads da Clínica Elementus faz em outra plataforma. São quem precisa de retorno, em que situação cada contato está, para onde vão os contatos e o que melhorar no atendimento. O registro da referência fica fora do repositório.

Destino: **núcleo**. Se nenhuma organização configurar nada, a tela só lê conversas e contatos que já existem. A leitura automática só grava a situação do contato e não mexe no funil enquanto `mover_no_funil` estiver desligado. A auditoria fica desligada de fábrica.

## 1. Tela "Follow-up" (`/app/followup-de-anuncios`, gestor e admin)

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

Nada é enviado sozinho.

### Aba Situações
Mostra as colunas Em andamento, Orçamento enviado, Agendou, Fechou, Não fechou e Só pediu informação, com o período (30 ou 90 dias, ou um intervalo) e o canal.
- A coluna Orçamento enviado soma o valor em aberto.
- O cartão mostra o orçamento lido, a data da consulta e quando agendou.
- A situação muda pelo seletor do cartão. Em Fechou, pede o valor. Em Não fechou, pede o motivo da perda.

### Aba Relatório
- Contatos recebidos, vendas, taxa e receita por dia, semana ou mês e por canal. O período incompleto leva "*".
- **Para onde vão os contatos**: Sem retorno (a equipe falou por último e o cliente não voltou), Em andamento, Orçamento enviado, Agendou, Fechou, Só pediu informação, Conversa abandonada (o cliente falou por último e ficou mais de 24 horas sem resposta) e Não fechou.

### Aba Auditoria (pacote 2)
- A nota de cada atendimento auditado, de 0 a 10, com o tempo da primeira resposta, os achados e a próxima mensagem sugerida.
- As sugestões de melhoria do período, que podem ser marcadas como feitas ou descartadas.
- O botão "Auditar agora", só para admin.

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

## 4. Segurança
- Toda rota confere sessão e papel (`manager`, e `admin` para configurar e auditar) e filtra `organization_id` vindo da sessão.
- As tabelas têm RLS de leitura para gestor e admin da organização. A escrita é só do servidor.
- Auditoria registrada: `followup.situacao_marcada`, `followup.config_updated`, `followup.auditoria_rodada` e `followup.sugestao_atualizada`.
- O conteúdo do cliente é escapado pelo React e nunca vira instrução para o modelo.
