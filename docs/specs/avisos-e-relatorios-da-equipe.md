# Avisos à equipe e relatórios do dia

Estado: **desenho, aguardando aprovação do dono** (02/12/2026). Ainda sem código.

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

**Proteção do número**: os envios de um lote saem espaçados (de 20 a 60 segundos, aleatório) e o texto personalizado com `{nome}` evita mensagens idênticas em sequência. O limite diário do canal continua valendo.

Mudança no agendamento atual: hoje ele guarda só texto (`body`, até 4.096 caracteres). Ganha um anexo opcional (`midia_path`, `midia_tipo`, `midia_legenda`, `como_voz`), guardado no Storage depois do antivírus e enviado por `media-send.ts` na hora marcada.

### 3. Gerar com o Claude

- O dono cadastra a chave da Anthropic (criada em console.anthropic.com) em **IA › Credenciais**, na empresa Pessoal. A chave fica cifrada; nunca aparece de novo na tela.
- No Novo aviso, o botão **Gerar com o Claude** abre um campo "o que você quer dizer" e opções de tom. O CRM manda ao modelo o pedido, o nome e a função de cada destinatário e, se o dono marcar, as metas da pessoa.
- O resultado entra **como rascunho editável**. Nada é agendado sem o clique do dono.
- Modelo padrão: Claude Sonnet 5.5 (`claude-sonnet-5-5`), trocável na tela. O custo de cada geração fica no registro de IA da empresa e respeita o orçamento mensal configurado.

### 4. Relatório do dia

- O funcionário cadastrado manda o relatório **no modelo fixo** para o número pessoal.
- O CRM reconhece a mensagem pelo **cabeçalho do modelo** e pelo telefone cadastrado. Mensagem fora do modelo fica só na conversa, como hoje.
- A leitura é **determinística** (rótulo: número, linha por linha). Só quando um campo não bate, o Claude tenta extrair; o resultado fica como "a conferir".
- Tabela nova `relatorios_da_equipe`: empresa, membro, data, contadores (`jsonb` com as mesmas chaves do Quadro: `prospects`, `leadsQual`, `leadsTotal`, `followups`, `agHoje`, `atendidos`, `faltas`, `agAmanha`, `ponto`), observação, mensagem de origem e situação (`lido`, `a_conferir`, `corrigido`).
- O mesmo funcionário mandando de novo no mesmo dia **substitui** o anterior (vale o último), com histórico.
- Resposta automática opcional ao funcionário: "✅ Relatório de 02/12 recebido".
- Tela **Equipe › Relatórios** para o dono conferir e corrigir.

### 5. O Quadro de Metas se atualiza

O Quadro é um artefato do claude.ai que guarda os dados dentro da própria página. O claude.ai não oferece endereço para um sistema de fora gravar nele, então **o CRM não empurra os dados: o Quadro busca**.

- O CRM ganha a ferramenta MCP `crm_list_relatorios_da_equipe` (somente leitura, por período e por pessoa).
- O dono adiciona o CRM como conector no claude.ai (Configurações › Conectores › `https://crm.kobogo.com.br/api/mcp`).
- O Quadro, que já usa conector MCP para a planilha de vendas, ganha **Buscar relatórios do CRM**: ao abrir e pelo botão, ele traz os relatórios novos, junta pela chave pessoa + data e grava a página.
- Resultado: o funcionário manda o relatório pelo WhatsApp, e na próxima vez que o Quadro é aberto os números já estão lá.

## Fora do escopo agora

- Escalonamento de atraso e cobrança automática do time (está no desenho do número interno, `numero-interno-equipe-e-parceiros.md`).
- API oficial da Meta para o número pessoal.

## Ordem sugerida (cada fatia é um PR, com testes e versão própria)

1. Equipe para avisos + Novo aviso com destinatários, anexo, voz e agendamento em lote.
2. Gerar com o Claude.
3. Relatório do dia (leitura, tabela, tela de conferência) + ferramenta MCP.
4. Botão no Quadro de Metas (alteração no artefato, feita fora do CRM).

## Perguntas ao dono

1. O texto exato do modelo fixo do relatório (um exemplo real, sem dados sensíveis).
2. Os contadores do modelo são os mesmos para todos, ou cada função tem os seus?
