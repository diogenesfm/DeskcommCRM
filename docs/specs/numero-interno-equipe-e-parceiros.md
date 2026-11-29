# Número interno: equipe, parceiros e cobrança do time

Estado: **desenho** (29/11/2026). Implementação depois da instalação no servidor e do teste de 24 horas.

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
- **Sugestão: número da API oficial da Meta**, não por QR code. Disparos para muitos parceiros por um número de QR code correm risco de bloqueio, e a API oficial tem modelos aprovados e entrega garantida.
  - O Deskcomm já tem as duas formas de conexão, então dá para começar por QR code e migrar depois.

### 2. Cobrança do time

O que já existe (tarefa com prazo, lembrete e aviso de atraso no app) ganha o **WhatsApp pelo número interno**:

- **Lembrete antes do prazo e aviso de atraso**, no celular do responsável, pelo número interno.
  - Mesmo padrão do aviso de caso: a organização escolhe o número e liga ou desliga.
  - Cada pessoa escolhe a antecedência, que o Deskcomm já guarda.
- **Escalonamento:** tarefa atrasada há mais de X horas (configurável) avisa também o gestor do setor.
- **Resumo do dia** às 8h para cada pessoa: o que vence hoje e o que está atrasado.
- **Resposta pelo WhatsApp** (fase 2): o funcionário responde "feito" ou "adiar 1 dia", e a tarefa muda no CRM.
  - Só para quem tem o número cadastrado no perfil, e só na conexão interna.
- **Painel do gestor:** tarefas abertas, atrasadas e concluídas no prazo por pessoa e por setor, a partir de "Desempenho" e "Operação", que já existem.

**Quem recebe:** funcionário com login no CRM, com o celular no perfil. Quem não usa o CRM (por exemplo, recepção sem acesso) pode receber como contato do tipo `equipe`, mas aí a tarefa precisa de um "responsável externo". Isso fica para depois, se for necessário.

### 3. Parcerias

- **Funil "Parcerias"** com as etapas Prospecção, Negociação, Ativa, Pausada e Encerrada.
  - Cada parceria é um negócio ligado ao contato (tipo `parceiro`) e, se for o caso, à empresa parceira.
- **Campos da parceria:** tipo, comissão (%), data de início, contrato (anexo), responsável interno e código de indicação.
- **Indicações:** o cliente que chega por um parceiro vira negócio no funil de vendas com a **origem** daquele parceiro. Isso permite contar indicações, vendas e valor por parceiro.
- **Painel por parceiro:** indicações no mês, quantas viraram venda, valor e comissão devida.
  - Se a comissão já é calculada no sistema de parceiros, o CRM só mostra; não calcula duas vezes.
- **Follow-up automático por etapa:** por exemplo, parceria "Ativa" sem indicação há 30 dias gera uma tarefa para o responsável e uma mensagem pelo número interno.

### 4. Integração com o sistema de parceiros

**Do sistema de parceiros para o CRM**, por token de API com escopo restrito:

- **Disparar mensagem** pelo número interno: `POST /api/v1/messages` com `phone_number` e `channel_session_id` do número interno.
  - Isso já existe.
  - Fora da janela de 24 horas, só com modelo aprovado, no caso de API oficial.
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
3. Lembrete e aviso de atraso pelo WhatsApp, escalonamento ao gestor e resumo do dia.
4. Funil de Parcerias, campos, origem das indicações e painel por parceiro.
5. Integração com o sistema de parceiros: token, envio pelo número interno e automações que chamam o sistema de parceiros.
6. Fase 2: resposta "feito/adiar" pelo WhatsApp e responsável externo.

## Perguntas em aberto

1. O programa de parceiros é só da Elementus, só da Kobogó ou das duas (um número interno por empresa)?
2. Todos os funcionários terão login no CRM, ou alguns só recebem pelo WhatsApp?
3. "Cobrança do time" é cobrar **prazos e tarefas**, ou também **metas** (de vendas, de atendimento)?
4. O que o sistema de parceiros precisa disparar? Avisos de comissão, campanhas, lembretes, material de divulgação?
5. A comissão dos parceiros é calculada no sistema de parceiros ou deve passar a ser no CRM?
6. O número interno será por QR code ou pela API oficial da Meta?
