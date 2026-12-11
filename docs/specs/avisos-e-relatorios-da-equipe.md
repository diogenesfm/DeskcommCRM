# Avisos à equipe e relatórios do dia

Estado: **aprovado pelo dono em 02/12/2026**, com o modelo real do relatório, o envio em grupo e a checagem dos dias úteis às 20:30.

## O que se quer

1. **Número pessoal do dono**, conectado ao CRM sem que nenhum funcionário tenha acesso, para mandar avisos às equipes da Kobogó e da Elementus.
2. **Cadastro da equipe**: o dono inclui e remove funcionários e, na hora de enviar, só marca quem recebe.
3. **Aviso agendado**: entregue em dia e hora marcados, com repetição, texto com a formatação do WhatsApp e emojis, imagem, vídeo, documento e mensagem de voz.
4. **Gerar com o Claude**: o rascunho do aviso sai da API da Anthropic, dentro do CRM, em vez de ser copiado do claude.ai.
5. **Relatório do dia**: o funcionário manda o relatório no modelo fixo; o CRM lê, guarda e o **Quadro de Metas Diárias** (artefato do claude.ai) se atualiza sem copiar e colar.

## O que o Deskcomm já tem e será reaproveitado

| Necessidade | O que já existe | Onde |
| --- | --- | --- |
| Ninguém da equipe ver o número | Empresa própria e conexão privada (permissão por canal) | `/admin/tenants/new`, Conexões › Quem acessa esta conexão |
| Agendar com hora e repetição | `mensagens_agendadas` (diária, semanal, quinzenal, mensal, trimestral, semestral, anual, a cada N dias; fuso da empresa; esperar ou cancelar se desconectado) | `app/api/v1/mensagens-agendadas`, `lib/agendamento-mensagem` |
| Enviar imagem, vídeo, documento e voz | `lib/waha/media-send.ts` (`sendImage`, `sendVideo`, `sendFile`, `sendVoice` com conversão para OGG/OPUS). Em produção já há imagem e áudio de saída entregues e lidos | caixa de saída e provedor WAHA |
| Antivírus no anexo | ClamAV em toda mídia que entra no Storage | `docs/specs/antivirus-na-midia.md` |
| Chave da Anthropic | Credenciais de IA por empresa, com orçamento e registro de custo (`llm_calls`) | `/app/ai/credentials`, `lib/ai/budget` |
| Áudio virar texto | Transcrição de áudio | `lib/messaging/media/transcription` |
| O Quadro ler o CRM | Servidor MCP do CRM com OAuth e tokens `mcp:read` | `/api/mcp`, `lib/mcp` |

## O desenho

### 0. Onde mora o número pessoal

Uma **terceira empresa**, "Diógenes – Pessoal", em que só o dono é membro. Nenhum funcionário pertence a ela, então não há tela, rota ou política que o leve até o número. A conexão também é marcada como privada, como segunda trava. Os funcionários das duas empresas recebem as mensagens como de qualquer contato.

### 1. Cadastro da equipe (Configurações › Equipe para avisos)

Tabela nova `equipe_avisos` (com `organization_id` e RLS, como todo o esquema):

| Campo | Exemplo |
| --- | --- |
| nome | Ana Luiza |
| telefone (E.164) | +55 62 9…, conferido e único por empresa |
| empresa (rótulo) | Kobogó ou Elementus |
| função | Secretária, recepcionista e vendedora |
| apelido no Quadro | `ana` (o mesmo `id` do Quadro de Metas) |
| ativo | sim ou não |

- Incluir, editar e **remover** (remover arquiva: os avisos e relatórios antigos continuam com o nome certo).
- O cadastro cria ou liga o contato do CRM; a conversa nasce no primeiro envio.
- Só o admin da empresa vê e altera.

### 2. Novo aviso (Equipe › Avisos)

Uma tela de composição:

- **Destinatários**: lista com caixas de marcar, filtro por empresa e "marcar todos da Kobogó" ou "da Elementus".
- **Texto** com prévia da formatação do WhatsApp (`*negrito*`, `_itálico_`, `~riscado~`, `` ```monoespaçado``` ``, listas e citação) e seletor de emojis. Variável `{nome}` para personalizar.
- **Anexo**: imagem, vídeo ou documento com legenda, ou **mensagem de voz** gravada no navegador ou enviada como arquivo (sai como áudio de voz, não como arquivo).
- **Quando**: agora ou data e hora, com as repetições que o agendamento já tem.
- **Gerar com o Claude** (seção 3).

Cada destinatário recebe a **própria** mensagem agendada, na própria conversa, pelo caminho que já existe (caixa de saída, ritmo do canal, auditoria). Um aviso para dez pessoas vira dez agendamentos ligados por um `lote_id`, para listar, editar ou cancelar o lote inteiro.

**Proteção do número**: os envios de um lote saem espaçados (um minuto entre cada pessoa, em todas as repetições) e o texto personalizado com `{nome}` evita mensagens idênticas em sequência. O limite diário do canal continua valendo.

Mudança no agendamento atual: hoje ele guarda só texto (`body`, até 4.096 caracteres). Ganha um anexo opcional (`midia_path`, `midia_tipo`, `midia_legenda`, `como_voz`), guardado no Storage depois do antivírus e enviado por `media-send.ts` na hora marcada.

### 2.1 Risco de bloqueio e variação de horário (08/12/2026)

O número pessoal entra por QR code, fora da API oficial da Meta. O dono pediu rotinas semanais e mensais em pouco volume, em horários diferentes, só para o time, e um aviso na tela quando o agendamento aumentar o risco de bloqueio.

- **Painel de risco** no Novo aviso (`lib/avisos-equipe/risco.ts`, `components/avisos-equipe/RiscoDoAviso.tsx`): baixo, atenção ou alto, com o motivo de cada alerta.
  - Mais de 10 pessoas no mesmo aviso pede atenção; mais de 20 é risco alto.
  - Mesmo texto para várias pessoas sem `{nome}`.
  - Link no texto (alto quando vai para mais de 10 pessoas).
  - Fora das 8h às 21h.
  - Repetição diária para mais de 5 pessoas.
  - Repetição sem variação de horário.
  - O mesmo arquivo para mais de 10 pessoas.
  - Volume do dia: o que a empresa já tem agendado para aquela data (`GET /api/v1/avisos-equipe/volume`) mais este aviso; acima de 30 pede atenção, acima de 60 é alto.
  - O painel não bloqueia nada. Com risco alto, a tela pede uma confirmação antes de agendar.
- **Variação de horário** (`mensagens_agendadas.variacao_min`, migration 9626): cada envio sai num minuto sorteado entre o horário marcado e até 5, 10, 20 ou 30 minutos depois (padrão 10 na tela). O sorteio é feito na criação e a cada ocorrência da série, pelo cron; a régua da série não muda, então a variação não se acumula.
- **Espaço sorteado entre pessoas:** de 1 a 3 minutos (antes, 1 minuto fixo), para o lote não sair num ritmo de robô.

### 3. Gerar com o Claude

- O dono cadastra a chave da Anthropic (criada em console.anthropic.com) em **IA › Credenciais**, na empresa Pessoal. A chave fica cifrada; nunca aparece de novo na tela.
- No Novo aviso, o botão **Gerar com o Claude** abre um campo "o que você quer dizer" e opções de tom. O CRM manda ao modelo o pedido, o nome e a função de cada destinatário e, se o dono marcar, as metas da pessoa.
- O resultado entra **como rascunho editável**. Nada é agendado sem o clique do dono.
- Modelo padrão: Claude Sonnet 5.5 (`claude-sonnet-5-5`), trocável na tela. O custo de cada geração fica no registro de IA da empresa e respeita o orçamento mensal configurado.

### 4. Relatório do dia (chega num grupo)

Os funcionários mandam o relatório **num grupo do WhatsApp** de que o número pessoal participa. Exemplo real (Filipi, 30/11):

```
📊 Relatório Filipi referentes aos dias – 30/11
 💵 Vendas (R$/nº):  3.012,30  / 3 venda
🎯 Prospects: 30/30
🧾 Orçamentos: Apresentados 0 / 0 fechados
💉 Procedimentos realizados: 1(anamnese e termo 100%: ✅)
📞 Acompanhamentos 72h: 0 de 0
💰 Pagamentos pendentes: 0
⚠️ Observações: 0
* Mensagem de bom dia: ✅
* ⁠Temperatura frigobar: ❌
…
```

- **Grupos ligados só na conexão pessoal.** O Deskcomm já recebe grupos por conexão (`definirRecebimentoDeGrupos`); o remetente de cada mensagem fica em `messages.metadata.group_sender` (nome, telefone ou lid).
- **Grupo dos relatórios**: o dono escolhe, em Equipe › Relatórios, quais grupos são lidos.
- **Quem é o autor**: o nome do cabeçalho ("Relatório **Filipi**") casado com o cadastro da equipe, conferido com o remetente do grupo. Divergência vira "a conferir".
- **Data**: a do cabeçalho ("30/11"); sem data, a do envio. Data estranha (ex.: dia já lançado) ganha `aviso`, como o Quadro já faz.
- **Campos diferentes por função.** Cada pessoa do cadastro tem a sua **ficha de campos**, as mesmas chaves que o Quadro usa: Ana (`prospects`, `leadsQual`, `leadsTotal`, `followups`, `agHoje`, `atendidos`, `faltas`, `agAmanha`, `ponto`), Filipi (`vendasValor`, `vendasN`, `apresentados`, `fechados`, `procedimentos`, `anamnese`, `acompFeitos`, `acompTotal`, `pagN`, `pagValor`…), Marcos (`leadsTrafego`, `investido`, `stories`, `reels`, `antesDepois`, `drive`, `insumos`…). A lista de verificação (✅/❌) entra como `checklist` e as observações como `obs`.
- **Leitura pelo Claude** com a ficha da pessoa e saída em JSON validado (campo que não bate vira `null`, nunca um número inventado). O texto do funcionário é tratado como dado, nunca como instrução.
- Tabela nova `relatorios_da_equipe`: empresa, membro, data, `c` (contadores na forma do Quadro), `checklist`, `obs`, `ausente`, `nota`, `aviso`, mensagem de origem e situação (`lido`, `a_conferir`, `corrigido`). Uma linha por pessoa e dia; reenvio no mesmo dia substitui, com histórico.
- Tela **Equipe › Relatórios** para conferir e corrigir.

### 4.1 Checagem automática: dias úteis às 20:30

Rotina do CRM (cron, fuso America/Sao_Paulo, segunda a sexta, fora de feriado cadastrado):

1. Lê as mensagens do dia nos grupos escolhidos e extrai os relatórios que ainda não foram lidos.
2. Quem está ativo no cadastro e não mandou fica com `ausente: true`, `nota: "Não veio"` (o mesmo formato do Quadro).
3. Manda ao dono, no WhatsApp pessoal, o resumo: quem mandou, quem faltou e o que ficou "a conferir".

A rotina pode rodar de novo sem duplicar (chave pessoa + dia).

### 5. O Quadro de Metas se atualiza

O Quadro é um artefato do claude.ai que guarda os dados dentro da própria página. O claude.ai não oferece endereço para um sistema de fora gravar nele, então **o CRM não empurra os dados: o Quadro busca**.

- O CRM ganha a ferramenta MCP `crm_list_relatorios_da_equipe` (somente leitura), que devolve os relatórios **na forma exata do Quadro** (`{pid, data, c, obs, ausente, nota, aviso}`).
- O dono adiciona o CRM como conector no claude.ai (Configurações › Conectores › `https://crm.kobogo.com.br/api/mcp`), com o nome **CRM**.
- O Quadro, que já usa conector MCP para a planilha de vendas, ganha **Buscar do CRM**: roda ao abrir e pelo botão, junta pela chave pessoa + data (entra o que falta e atualiza o que veio do CRM; o que foi lançado ou corrigido à mão no Quadro não é tocado) e avisa para clicar em **Salvar quadros**. O claude.ai não deixa a página se gravar sozinha ao abrir, sem um clique de quem edita.
- O conector precisa se chamar exatamente **CRM** no claude.ai, e a conta que autoriza precisa ser administradora da empresa onde estão a equipe e os relatórios (a ferramenta exige admin).

## Fora do escopo agora

- Escalonamento de atraso e cobrança automática do time (está no desenho do número interno, `numero-interno-equipe-e-parceiros.md`).
- API oficial da Meta para o número pessoal.

## Ordem sugerida (cada fatia é um PR, com testes e versão própria)

1. Equipe para avisos + Novo aviso com destinatários, anexo, voz e agendamento em lote.
2. Gerar com o Claude.
3. Relatório do dia (grupo, leitura pelo Claude, tabela, tela de conferência, checagem das 20:30) + ferramenta MCP.
4. Botão no Quadro de Metas (alteração no artefato, feita fora do CRM).
