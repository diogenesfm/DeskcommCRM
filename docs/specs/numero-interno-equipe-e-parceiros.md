# Número interno: equipe, parceiros e cobrança do time

Estado: **desenho, com as respostas do dono de 29/11/2026**. Implementação depois da instalação no servidor e do teste de 24 horas. Duas perguntas seguem em aberto (fim do documento).

## O que se quer

1. **Um número de WhatsApp exclusivo para comunicação interna**, com parceiros e funcionários, separado do número de atendimento a clientes.
2. **Cobrança do time:** o CRM lembra e cobra prazos e tarefas de cada pessoa pelo WhatsApp, e avisa o gestor quando algo atrasa.
3. **Acompanhamento das parcerias:** cada parceria tem situação, histórico, indicações e resultados.
4. **Integração com o sistema de parceiros**, que já existe e passa a disparar mensagens pelo CRM.

## O que o Deskcomm já tem e será reaproveitado

| Necessidade | Já existe | Onde |
| --- | --- | --- |
| Número separado, invisível para quem não deve ver | **Permissão por canal e conexão privada** (correção 2) | Conexões › Quem acessa esta conexão |
| Tarefa com responsável, prazo, recorrência e lembrete | Tarefas: lembrete antes do prazo e aviso de atraso (push e Central) | `lib/tarefas`, cron `task-reminder` |
| Mandar aviso à equipe pelo WhatsApp, por um número escolhido | Aviso de caso, de passagem, de agendamento e de proposta "pelo número X para os telefones Y" | `lib/escalacao/aviso-ao-suporte`, `config_aviso_de_caso` |
| Acompanhar parcerias por etapa | Funis (kanban), campos personalizados, follow-up por etapa, Radar | Funis, Radar |
| Disparo para muitos contatos com modelo aprovado e ritmo seguro | Campanhas, modelos, anti-banimento | Campanhas |
| Outro sistema mandar mensagem e criar registros | API REST e MCP por token (`dsk_…`), envio por telefone escolhendo o número de saída (`channel_session_id`) | Configurações › Tokens de API |
| Avisar o outro sistema quando algo acontece | Automação com a ação "chamar webhook" (`call_webhook`): POST para uma URL quando o evento acontece | Webhooks › Automações |
| Tipo do contato | `contacts.contact_type` (`cliente`, `fornecedor`) | ficha do contato |

## O desenho

### 1. O número interno

- Uma **conexão própria** por empresa, chamada "Interno — equipe e parceiros".
  - Se o programa de parceiros for só da Elementus, só ela tem a conexão.
- Conexão **restrita**: só admin e gestores veem as conversas; cada parceiro ou funcionário fala com quem cuida dele (correção 2).
- **IA pausada** nessa conexão, e "conversas novas criam negócio" **desligado**: conversa interna não vira negócio de cliente.
- **Dois tipos novos de contato:** `parceiro` e `equipe`, ao lado de `cliente` e `fornecedor`.
  - Assim relatórios de vendas, campanhas de clientes e o Radar comercial não misturam essas conversas.
  - O tipo também separa as listas na tela de contatos.
- **Decidido: número da API oficial da Meta** (o dono está configurando a conta da Meta em outro projeto). Disparos para muitos parceiros por um número de QR code correriam risco de bloqueio, e a API oficial tem modelos aprovados e entrega garantida.
  - Fora da janela de 24 horas, toda mensagem iniciada pela empresa sai por **modelo aprovado**. Os modelos necessários estão na seção 5.

### 2. Cobrança do time

**O que o dono pediu (29/11/2026):** enviar as atividades a executar no dia, cobrar todo dia as atividades repetitivas e receber as respostas da equipe sobre relatórios e outras funções.

As tarefas do Deskcomm já têm responsável, prazo, recorrência e lembrete no app. Elas ganham o **WhatsApp pelo número interno**:

- **Agenda do dia**, de manhã (hora configurável), para cada pessoa: as atividades do dia, as **atividades repetitivas** (tarefas recorrentes, que o Deskcomm já gera sozinho) e o que está atrasado.
- **Cobrança ao longo do dia:** lembrete antes do prazo e aviso de atraso, no celular do responsável.
  - Mesmo padrão do aviso de caso: a organização escolhe o número e liga ou desliga.
  - Cada pessoa escolhe a antecedência, que o Deskcomm já guarda.
- **Respostas pelo WhatsApp** (parte central, não mais fase 2): a pessoa responde pela própria conversa, e a resposta fica registrada na tarefa.
  - Comandos curtos: "feito", "adiar 1 dia", "não consigo, motivo: …".
  - **Relatórios e outras funções:** quando a tarefa pede um relatório (por exemplo, "fechamento do caixa", "fotos da limpeza", "relatório do dia"), a pessoa manda o texto, a foto ou o arquivo como resposta, e isso fica anexado à tarefa e visível para o gestor.
  - A tarefa fica "aguardando resposta" até chegar a resposta. Sem resposta no prazo, a cobrança segue a regra de escalonamento.
  - Só para quem tem o número cadastrado, e só na conexão interna. O antivírus (correção 3) examina todo anexo recebido.
- **Escalonamento:** tarefa atrasada ou sem resposta há mais de X horas (configurável) avisa também o gestor do setor.
- **Painel do gestor:** por pessoa e por setor, tarefas do dia, concluídas no prazo, atrasadas, sem resposta e os relatórios recebidos. Parte de "Desempenho" e "Operação", que já existem.
- **Modelos da Meta para a cobrança** (categoria utilidade): agenda do dia, lembrete de prazo, aviso de atraso e pedido de relatório. A janela de 24 horas se renova a cada resposta da pessoa, mas a primeira mensagem do dia quase sempre precisa de modelo.

**Quem recebe:** funcionário com login no CRM, com o celular no perfil. Quem não usa o CRM (por exemplo, recepção sem acesso) pode receber como contato do tipo `equipe`, mas aí a tarefa precisa de um "responsável externo". Isso fica para depois, se for necessário.

### 3. Parcerias

- **Funil "Parcerias"** com as etapas Prospecção, Negociação, Ativa, Pausada e Encerrada.
  - Cada parceria é um negócio ligado ao contato (tipo `parceiro`) e, se for o caso, à empresa parceira.
- **Campos da parceria:** tipo, comissão (%), data de início, contrato (anexo), responsável interno e código de indicação.
- **Indicações:** o cliente que chega por um parceiro vira negócio no funil de vendas com a **origem** daquele parceiro. Isso permite contar indicações, vendas e valor por parceiro.
- **Painel por parceiro:** indicações no mês, quantas viraram venda e valor.
  - **Comissão:** calculada no **sistema de parceiros** (decidido em 29/11/2026). O CRM não calcula. Ele recebe o aviso de pagamento para disparar a mensagem e pode mostrar o valor informado.
- **Follow-up automático por etapa:** por exemplo, parceria "Ativa" sem indicação há 30 dias gera uma tarefa para o responsável e uma mensagem pelo número interno.

### 4. Integração com o sistema de parceiros

**Do sistema de parceiros para o CRM**, por token de API com escopo restrito:

- **Disparar mensagem** pelo número interno: `POST /api/v1/messages` com `phone_number` e `channel_session_id` do número interno.
  - Isso já existe.
  - Fora da janela de 24 horas, só com modelo aprovado (API oficial).
- **O que ele vai disparar** (decidido em 29/11/2026):
  - **avisos de campanha nova** e **promoções** (modelos de marketing da Meta);
  - **pagamento de comissão** (modelo de utilidade, com valor e período).
  - Para avisos a muitos parceiros de uma vez, o caminho certo é a **campanha** do Deskcomm, que já respeita o ritmo do canal e o descadastro. O sistema de parceiros cria a campanha ou manda a lista, em vez de chamar o envio um a um.
- **Criar ou atualizar** o contato do parceiro e o negócio da parceria.
- **Registrar uma indicação**, que cria o negócio no funil de vendas com a origem do parceiro.

**Do CRM para o sistema de parceiros**, por automações com a ação "chamar webhook": parceiro respondeu, indicação virou venda, parceria mudou de etapa.

**Regra de segurança:** o token da integração não vê conexão privada (correção 2), e cada disparo passa pelo ritmo seguro do canal.

## Endereço

`crm.clinicaelementus.com` será o endereço do CRM. Hoje esse endereço serve, por engano, parte do sistema de parceiros na VPS. Antes da instalação:

- mover o sistema de parceiros para um endereço próprio (sugestão: `parceiros.clinicaelementus.com`);
- liberar `crm.clinicaelementus.com` para o CRM.

Isso exige acesso à VPS e ao DNS do domínio.

## Ordem sugerida

1. Instalar o CRM no KVM 2 em `crm.clinicaelementus.com` e fazer o teste de 24 horas com o número de atendimento.
2. Conectar o número interno como conexão restrita, com os tipos de contato `parceiro` e `equipe`.
3. Cobrança do time: agenda do dia, atividades repetitivas, lembrete e atraso, respostas e relatórios pelo WhatsApp, escalonamento e painel do gestor.
4. Funil de Parcerias, campos, origem das indicações e painel por parceiro.
5. Integração com o sistema de parceiros: token, disparos (campanhas, promoções, comissão) pelo número interno e automações que chamam o sistema de parceiros.
6. Se for preciso: "responsável externo" para quem não tem login no CRM.

## Respostas do dono (29/11/2026)

- **Cobrança do time:** mandar as atividades a executar no dia, cobrar diariamente as atividades repetitivas e receber as respostas da equipe sobre relatórios e outras funções.
- **O que o sistema de parceiros dispara:** avisos de campanhas novas, promoções e pagamentos de comissão.
- **Comissão:** calculada no sistema de parceiros.
- **Número interno:** API oficial da Meta (configuração em andamento em outro projeto).

## Perguntas em aberto

1. O programa de parceiros e o número interno são só da Elementus, só da Kobogó ou das duas (um número interno por empresa)?
2. Todos os funcionários terão login no CRM, ou alguns só recebem e respondem pelo WhatsApp?
