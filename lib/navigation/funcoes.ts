/**
 * AS FUNÇÕES QUE MORAM DENTRO DAS TELAS, para a busca do topo (⌘K).
 *
 * `NAV_CATALOG` conhece telas. Quem digita «bloquear número» ou «assinatura» procura
 * uma FUNÇÃO, e ela não tem endereço próprio: vive num menu ou num quadro de uma
 * tela. Aqui cada função diz o nome, o caminho em uma linha e a tela que a guarda.
 *
 * `tela` é o destino do catálogo que decide quem vê: some junto com ela, pelo papel,
 * pela permissão ou pelo módulo. `href` só quando há endereço mais exato (uma aba).
 * `termos` são as outras palavras com que as pessoas chamam a mesma coisa.
 *
 * Função nova: acrescente uma linha. O que não estiver aqui ainda aparece pelo manual.
 */
export interface FuncaoDoSistema {
  nome: string;
  onde: string;
  tela: string;
  href?: string;
  termos?: string;
}

export const GRUPO_DAS_FUNCOES = { id: "funcoes", label: "Funções" } as const;
export const GRUPO_DO_MANUAL = { id: "manual", label: "Manual" } as const;

export const FUNCOES: readonly FuncaoDoSistema[] = [
  // Lista de conversas
  { nome: "Buscar conversa ou mensagem", onde: "Inbox: campo de busca acima da lista. Acha contatos e mensagens de qualquer data.", tela: "/app/inbox", termos: "procurar pesquisar achar texto histórico" },
  { nome: "Filtrar conversas de hoje", onde: "Inbox: botão de filtros, opção Hoje.", tela: "/app/inbox", termos: "filtro dia data" },
  { nome: "Filtrar por etiqueta ou sem etiqueta", onde: "Inbox: botão de filtros, Etiquetas.", tela: "/app/inbox", termos: "tag filtro" },
  { nome: "Esperando há mais tempo", onde: "Inbox: ordem da lista, nas abas Fila e Todas.", tela: "/app/inbox", termos: "ordenar ordem atraso demora sem resposta" },
  { nome: "Personalizar abas", onde: "Inbox: menu das abas. Cada pessoa escolhe quais aparecem.", tela: "/app/inbox", termos: "esconder mostrar aba" },
  { nome: "Selecionar várias conversas", onde: "Inbox: botão direito na conversa, Selecionar. Depois arquive, transfira ou mude a categoria de todas.", tela: "/app/inbox", termos: "lote massa vários múltiplas" },
  { nome: "Favoritar conversa", onde: "Inbox: botão direito na conversa, Adicionar aos favoritos.", tela: "/app/inbox", termos: "fixar estrela favorito" },
  { nome: "Marcar como não lida", onde: "Inbox: botão direito na conversa.", tela: "/app/inbox", termos: "lida" },
  { nome: "Categoria do contato", onde: "Inbox: botão direito na conversa. Cliente, Fornecedor, Spam ou Equipe e parceiros.", tela: "/app/inbox", termos: "fornecedor parceiro tipo spam" },
  { nome: "Bloquear número", onde: "Inbox: menu da conversa, Bloquear número. As mensagens ficam guardadas em Spam, sem aviso.", tela: "/app/inbox", termos: "contato banir silenciar desbloquear" },
  { nome: "Arquivar ou fechar conversa", onde: "Inbox: menu da conversa ou botão direito na lista.", tela: "/app/inbox", termos: "encerrar finalizar resolver resolvidos" },
  // Conversa
  { nome: "Buscar dentro da conversa", onde: "Inbox: lupa no topo da conversa, com prévia e salto até a mensagem.", tela: "/app/inbox", termos: "procurar pesquisar" },
  { nome: "Agendar mensagem", onde: "Inbox: na conversa, opção de agendar ao lado do campo de texto.", tela: "/app/inbox", termos: "programar data horário envio futuro repetir" },
  { nome: "Transferir conversa", onde: "Inbox: menu da conversa, escolher outro responsável.", tela: "/app/inbox", termos: "passar atribuir responsável colega assumir" },
  { nome: "Criar tarefa da conversa", onde: "Inbox: menu da conversa, Criar tarefa, com prazo e responsável.", tela: "/app/inbox", termos: "lembrete todoist atividade" },
  { nome: "Nota interna", onde: "Inbox: na conversa, recado que só a equipe vê.", tela: "/app/inbox", termos: "anotação observação recado comentário" },
  { nome: "Pausar a IA na conversa", onde: "Inbox: menu da conversa. A pessoa assume e o robô para.", tela: "/app/inbox", termos: "robô desligar automático devolver" },
  { nome: "Responder, encaminhar ou reagir a uma mensagem", onde: "Inbox: botão direito na mensagem.", tela: "/app/inbox", termos: "citar emoji reação copiar" },
  { nome: "Favoritar mensagem", onde: "Inbox: botão direito na mensagem, Favoritar mensagem.", tela: "/app/inbox", termos: "estrela salvar guardar" },
  { nome: "Resposta ao status do WhatsApp", onde: "Inbox: a mensagem mostra a miniatura e a legenda do status que o cliente respondeu.", tela: "/app/inbox", termos: "stories story publicação" },
  { nome: "Chave Pix", onde: "Inbox: na conversa, enviar a chave Pix da empresa.", tela: "/app/inbox", termos: "pagamento cobrar receber" },
  { nome: "Enviar áudio", onde: "Inbox: microfone no campo de mensagem.", tela: "/app/inbox", termos: "voz gravar" },
  { nome: "Sincronizar mensagens com o WhatsApp", onde: "Inbox: menu da conversa. Traz mensagens que faltaram.", tela: "/app/inbox", termos: "histórico atualizar faltando sumiu" },
  { nome: "Etapa do funil pela conversa", onde: "Inbox: ficha ao lado da conversa, mudar a etapa do negócio.", tela: "/app/inbox", termos: "mover lead pipeline" },
  // Contatos e vendas
  { nome: "Juntar contatos duplicados", onde: "Contatos: Duplicados.", tela: "/app/contacts", termos: "mesclar repetido unir" },
  { nome: "Exportar contatos", onde: "Contatos: exportar a lista em planilha.", tela: "/app/contacts", termos: "baixar excel csv planilha" },
  { nome: "Importar contatos de planilha", onde: "Contatos: importar planilha ou agenda do celular.", tela: "/app/contacts", termos: "subir excel csv vcf" },
  { nome: "Criar negócio", onde: "Funis: abra o funil e crie um negócio na etapa.", tela: "/app/kanban", termos: "lead oportunidade venda novo" },
  { nome: "Marcar venda como ganha ou perdida", onde: "Funis: abra o negócio e escolha ganho ou perdido, com o motivo.", tela: "/app/kanban", termos: "fechar motivo desqualificado perda ganho" },
  { nome: "Marcar agendamento", onde: "Agenda: clique no horário livre.", tela: "/app/agenda", termos: "compromisso consulta visita remarcar cancelar" },
  { nome: "Etapa nova no funil", onde: "Etapas do funil: criar, renomear e ordenar.", tela: "/app/settings/tenant/pipelines", termos: "coluna kanban" },
  { nome: "Renovação de antivírus", onde: "Renovações: licenças vencidas e a vencer, com a mensagem pronta para enviar.", tela: "/app/renovacoes", termos: "licença vencimento kaspersky assinatura cobrar" },
  { nome: "Importar planilha de licenças", onde: "Renovações: Importar planilha. As chaves de licença não são lidas.", tela: "/app/renovacoes", termos: "antivírus vendas excel" },
  { nome: "Procurar programa na conversa", onde: "Inbox: menu Mais ações da conversa, Procurar programa. Mostra versões e valor e prepara a mensagem.", tela: "/app/programas", termos: "instalação software autocad licença solicitar pedir" },
  { nome: "Solicitações de programa", onde: "Programas: aba Solicitações. O que os clientes pediram e ainda não está na lista.", tela: "/app/programas", termos: "pedido falta conseguimos instalar software" },
  // Follow-up
  { nome: "Preparar follow-up com 6 mensagens", onde: "Follow-up: botão Preparar follow-up no cartão do contato. Você confere e envia.", tela: "/app/followup-de-anuncios", termos: "sequência retomada cadência" },
  { nome: "Clientes sem resposta", onde: "Follow-up: grupo Responder agora.", tela: "/app/followup-de-anuncios", termos: "pendentes aguardando atrasados esperando" },
  { nome: "Situação do contato", onde: "Follow-up: aba Situações, do gestor.", tela: "/app/followup-de-anuncios", termos: "fechou não fechou orçamento" },
  // Equipe e avisos
  { nome: "Convidar pessoa para a equipe", onde: "Equipe: Convidar. A pessoa recebe o convite por e-mail.", tela: "/app/team", termos: "usuário funcionário novo acesso cadastrar" },
  { nome: "Permissões por cargo e por pessoa", onde: "Equipe: permissões. O que cada cargo ou pessoa vê e altera.", tela: "/app/team", termos: "acesso liberar restringir papel administrador atendente gestor" },
  { nome: "Plantão e capacidade de atendimento", onde: "Equipe: aba Atendimento.", tela: "/app/team", href: "/app/team?aba=atendimento", termos: "carga disponível horário" },
  { nome: "Avisos de pendência no WhatsApp da equipe", onde: "Avisos à equipe: aba Pendências. Quem recebe e quais avisos valem.", tela: "/app/avisos-equipe", termos: "sem resposta lembrete funcionário notificação" },
  { nome: "Relatório do dia da equipe", onde: "Avisos à equipe: aba Relatórios.", tela: "/app/avisos-equipe", termos: "cobrança relatório diário" },
  // Atendimento
  { nome: "Horário comercial e meta de resposta", onde: "Distribuição de atendimento: horário da empresa e tempo máximo para responder.", tela: "/app/settings/atendimento", termos: "expediente funcionamento sla minutos" },
  { nome: "Recesso e férias coletivas", onde: "Distribuição de atendimento: horário comercial, Adicionar período fechado.", tela: "/app/settings/atendimento", termos: "feriado fechado folga" },
  { nome: "Distribuir clientes entre atendentes", onde: "Distribuição de atendimento: quem recebe o cliente novo.", tela: "/app/settings/atendimento", termos: "rodízio leads fila automático" },
  { nome: "Assinatura nas mensagens", onde: "Distribuição de atendimento: assinar com o nome do atendente.", tela: "/app/settings/atendimento", termos: "assinar como nome" },
  // Conexões
  { nome: "Conectar WhatsApp por QR code", onde: "Conexões: conectar ou reconectar um número.", tela: "/app/connections", termos: "reconectar caiu desconectado número celular" },
  { nome: "Cor e logo do número", onde: "Conexões: botão Aparência no cartão do número.", tela: "/app/connections", termos: "aparência identificar" },
  { nome: "Quem acessa esta conexão", onde: "Conexões: no cartão do número. Também deixa a conexão privada.", tela: "/app/connections", termos: "privado pessoal permissão esconder canal" },
  { nome: "Grupos do WhatsApp", onde: "Conexões: no cartão do número, receber ou não os grupos.", tela: "/app/connections", termos: "grupo" },
  { nome: "Instagram e Messenger", onde: "Conexões: aba das redes sociais.", tela: "/app/connections", href: "/app/connections?aba=sociais", termos: "facebook direct redes sociais" },
  { nome: "WhatsApp oficial da Meta", onde: "Conexões: aba do canal oficial.", tela: "/app/connections", href: "/app/connections?aba=oficial", termos: "api cloud coexistência" },
  // IA e análise
  { nome: "Saldo dos provedores de IA", onde: "Uso de IA: quanto há, quanto foi gasto e por quantos dias dura.", tela: "/app/ai/usage", termos: "crédito recarga dinheiro token custo" },
  { nome: "Chave de IA", onde: "Credenciais: cadastrar a chave da Anthropic, Gemini, OpenAI e outras.", tela: "/app/ai/credentials", termos: "api key google claude gpt" },
  { nome: "Auditoria do atendimento", onde: "Follow-up: aba Auditoria. Nota por critério e por atendente.", tela: "/app/followup-de-anuncios", termos: "qualidade nota avaliação score ia" },
  { nome: "Playbook de atendimento", onde: "Follow-up: aba Playbook. O roteiro que a auditoria e a IA seguem.", tela: "/app/followup-de-anuncios", termos: "script roteiro processo venda" },
  { nome: "Gasto da auditoria por atendente", onde: "Uso de IA: quadro abaixo de Gasto por tipo de uso.", tela: "/app/ai/usage", termos: "custo tokens consumo auditoria" },
  { nome: "Tempo de resposta", onde: "Desempenho: painel Atendimento, por pessoa e por canal.", tela: "/app/metrics", termos: "demora sla kpi indicador métricas" },
  { nome: "Motivos de perda", onde: "Desempenho: Perdas e previsão.", tela: "/app/metrics", termos: "desqualificado não fechou kpi" },
  // Automação, integração e conta
  { nome: "Criar automação", onde: "Webhooks: aba Automações. Regras do tipo quando acontecer, faça.", tela: "/app/webhooks", href: "/app/webhooks?aba=automacoes", termos: "regra gatilho automático" },
  { nome: "Links rastreáveis", onde: "Conversões: aba Links rastreáveis. Um link de WhatsApp por parceiro, site ou campanha, com cliques e conversas.", tela: "/app/settings/conversoes", href: "/app/settings/conversoes?aba=links", termos: "parceiro indicação rastrear trackeamento origem utm campanha captura de leads" },
  { nome: "Histórico de conversões enviadas", onde: "Conversões: aba Histórico de envios. As vendas devolvidas ao anúncio.", tela: "/app/settings/conversoes", href: "/app/settings/conversoes?aba=historico", termos: "meta google anúncio pixel" },
  { nome: "Modelos aprovados pela Meta", onde: "Conexões: aba do canal oficial, Templates.", tela: "/app/connections", href: "/app/connections?aba=oficial&sub=templates", termos: "template hsm mensagem oficial" },
  { nome: "Conector do Claude", onde: "API Tokens: criar a chave e ligar o Claude ao CRM.", tela: "/app/settings/api-tokens", termos: "mcp ia exportar integração" },
  { nome: "Verificação em duas etapas", onde: "Segurança: ativar o código no login.", tela: "/app/settings/security", termos: "2fa mfa autenticador senha" },
  { nome: "Trocar senha", onde: "Segurança: senha da sua conta.", tela: "/app/settings/security", termos: "mudar alterar login" },
  { nome: "Sua foto e seu nome", onde: "Perfil: nome, foto, idioma e fuso.", tela: "/app/settings/profile", termos: "avatar imagem língua" },
  { nome: "Som das mensagens", onde: "Notificações: ligar, desligar e trocar o som.", tela: "/app/settings/notifications", termos: "alerta sonoro barulho silenciar aviso" },
  { nome: "Usar como aplicativo", onde: "App no celular: instalar o CRM na tela inicial.", tela: "/app/settings/aplicativo", termos: "pwa instalar atalho ícone android iphone" },
  { nome: "Menu e módulos da empresa", onde: "Organização: o que aparece no menu lateral.", tela: "/app/settings/tenant", termos: "esconder mostrar interface" },
  { nome: "Tema claro ou escuro", onde: "Aparência: cores da tela.", tela: "/app/settings/aparencia", termos: "dark mode noite cor" },
  { nome: "Apagar dados de um cliente", onde: "LGPD: pedidos de cópia e de exclusão.", tela: "/app/lgpd/requests", termos: "excluir anonimizar privacidade" },
];

/** As funções das telas que a pessoa alcança. Tela escondida leva a função junto. */
export function funcoesVisiveis(telasVisiveis: ReadonlySet<string>): FuncaoDoSistema[] {
  return FUNCOES.filter((f) => telasVisiveis.has(f.tela));
}
