# Conversas diárias e conector por empresa

Aprovado pelo dono em 24/12/2026. Destino: núcleo, como capacidade da organização (`conversas_diarias`), desligada por padrão. Se ninguém ligar, nada muda.

## Por quê

A clínica contava as conversas do dia às 20h por um script que lia o CRM antigo. O número precisa voltar, comparável ao histórico, legível pelo Claude numa chamada só e com uma tela própria. O dono pediu também: saber quais leads são novos de verdade e quando a pessoa troca de número da empresa.

## Fora do escopo

- Contagem automática do Instagram (campo manual por enquanto).
- Reconstruir status, etapa e follow-up de dias passados: o banco não guarda esse estado. O campo fica nulo, nunca zero.

## Abordagens

1. **Função no banco, linha gravada por dia, tarefa agendada (escolhida).** Uma régua só para tarefa, tela e ferramenta; recalcula qualquer dia.
2. Contar ao abrir a tela: sem histórico importado e com custo a cada leitura.
3. Ampliar "Operação do dia": lá a unidade é o cliente que escreveu; aqui é a conversa com qualquer mensagem. Misturar mudaria os números de quem já usa.

## Definições

- **Dia:** 00:00 a 23:59 no fuso da organização.
- **Conversa do dia:** teve mensagem no dia, de qualquer lado. Reação, aviso do sistema e envio que falhou não contam.
- **Fora da conta:** grupos e equipe. Equipe = contato na categoria "Equipe", telefone em `equipe_avisos` (ativo), WhatsApp de usuário da organização ou um dos números da própria empresa.
- **Pessoa:** o telefone, com ou sem o nono dígito; sem telefone, o contato (seguindo a fusão). A mesma pessoa em dois números é uma pessoa e duas conversas.
- **Lead novo:** a primeira mensagem de todas, em qualquer número da empresa, foi dele e caiu no dia; é da categoria "Cliente" e não está na lista de contatos conhecidos.
- **Respondeu ao nosso contato:** primeira mensagem dele no dia, mas nós tínhamos escrito antes. Contado à parte.
- **Já era conhecido:** seria novo, mas o telefone está na lista de contatos conhecidos (base do CRM antigo). Contado à parte.
- **Troca de número:** a mensagem do cliente chegou por um número da empresa diferente do da mensagem anterior dele. Número reconectado é o mesmo número.
- **Aguardando:** o cliente escreveu no dia e nenhuma resposta (pessoa ou IA) saiu depois disso no mesmo dia. Automação não é resposta.
- **Só mensagens nossas:** conversa do dia sem nenhuma mensagem do cliente.
- **Follow-up:** negócio aberto numa etapa escolhida na configuração. Sem etapa escolhida, nulo.
- **Fechado:** negócio ganho no dia (`closed_at`), nas etapas escolhidas ou em todas as de ganho.

## Dados

- `conversas_diarias`: uma linha por organização e dia. Gerente lê; só o servidor escreve.
- `contatos_conhecidos`: só o hash do telefone por organização. Nenhum nome ou número.
- `fn_conversas_do_dia_base` classifica cada conversa; `fn_conversas_do_dia` soma. Só `service_role`.
- `organizations.settings.conversas_diarias`: `ligada`, `hora`, `etapas_followup`, `etapas_fechado`, `caixas`.

## Tarefa

A cada 15 minutos, no relógio de cada organização. Na hora marcada (20h) grava o dia como parcial; depois da meia-noite recalcula e fecha. Dias sem linha nos últimos 7 são preenchidos. Dia importado nunca é recalculado; dia calculado nunca é sobrescrito pela importação.

## Conector por empresa

O Claude não aceita dois conectores com a mesma URL. Cada empresa ganha `/api/mcp/empresa/<slug>`, com documento de descoberta próprio. O consentimento oferece só aquela empresa, e o endereço recusa token de outra. `/api/mcp` não muda.

## Prova

- Banco: classificação, isolamento entre organizações, nono dígito, reconexão, fuso.
- Conector: token de uma empresa recusado no endereço da outra; `/api/mcp` igual.
- Tela (`tests/e2e/conversas-diarias.spec.ts`): `evidence/conversas-diarias/tela-clara.png`, `evidence/conversas-diarias/tela-escura.png` e `evidence/conversas-diarias/celular.png`.
