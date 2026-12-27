# Saldo dos provedores de IA

Aprovado pelo dono em 24/12/2026.

## Para que serve

Ver no CRM quanto há de saldo em cada provedor de IA, quanto foi gasto e quantos dias ainda dura, sem abrir o site de cada um. O caso que se quer evitar é o crédito acabar sem ninguém ver e a leitura de imagens parar.

## Decisões do dono

- O saldo de cada provedor aparece dentro do CRM, com o gasto e os dias restantes (24/12/2026).
- Cada empresa paga pela própria conta no provedor, então tem o próprio saldo e não vê o das outras (24/12/2026).

## Caminhos avaliados

1. **Saldo informado pelo administrador, com desconto automático do gasto** (proposto; o dono não pediu mudança). Funciona com Google e Anthropic, que não informam o saldo pela chave. O número é uma estimativa.
2. **Chave de administrador da Anthropic.** Mostra o gasto real, mas não o saldo; exige guardar uma chave com mais poder e não resolve o Google. Descartado.

## A tela

Fica no topo de **Agente de IA › Uso**, com um cartão por provedor que tenha chave ativa na empresa. O cartão mostra:

- saldo restante, com a marca "estimado";
- gasto desde o último saldo informado;
- ritmo por dia e quantos dias dura;
- botões **Registrar recarga** e **Corrigir saldo** (só administrador).

Sem saldo informado, o cartão mostra só o gasto dos últimos 30 dias e o botão **Informar saldo atual**.

Abaixo, um quadro **Gasto por tipo de uso** (auditoria, leitura de imagem, transcrição, respostas do agente), com chamadas, tokens e custo, por provedor e modelo, seguindo o filtro de datas da tela. Atende o contador da auditoria pedido em 21/12/2026.

Logo abaixo, **Gasto da auditoria por atendente**: chamadas, tokens e custo por pessoa auditada, só para gerente ou acima. A chamada da auditoria grava o contato da conversa, e cada auditoria fica com a última chamada do mesmo contato antes dela. O gasto anterior a esse registro, e o das avaliações que falharam, aparece como "Sem atendente identificado" e não é rateado. As sugestões de melhoria da semana são da empresa toda e ficam só no quadro por tipo de uso.

## Regras

- **Saldo** = último saldo informado + recargas depois dele − custo das chamadas depois dele (`llm_calls.cost_cents`, por empresa e provedor).
- **Informar** ou **corrigir** o saldo recomeça a conta a partir daquele momento. **Recarga** soma ao que há.
- **Dias restantes** = saldo ÷ gasto médio por dia dos últimos 7 dias. Com menos de 7 dias de uso, divide pelos dias que existem. Sem gasto no período, mostra "sem gasto recente", não um número.
- **Aviso:** cartão amarelo com 7 dias ou menos; vermelho com saldo zerado ou quando o provedor já recusou por falta de crédito (sinal que o CRM já tem). O cartão não bloqueia a IA: é só informação.
- **Faixa do administrador:** com 7 dias ou menos, ou sem saldo, uma faixa no alto de todas as telas diz o provedor e os dias, com atalho para Uso de IA. Só administrador vê. O provedor que já recusou por crédito não se repete ali: a faixa de saldo insuficiente fala dele.
- **Saldo estimado abaixo de zero** aparece como zero, com o pedido para corrigir.
- **Chamada sem custo conhecido:** o cartão diz quantas ficaram fora da conta.
- **Saldo lido no provedor (OpenRouter e DeepSeek):** quando a chave permite, o cartão mostra o saldo da própria conta, lido no máximo a cada 5 minutos, e some com os botões de registro. Sem permissão (conta de empresa do OpenRouter pede chave de administração), sem resposta em 4 segundos, com duas chaves ativas do mesmo provedor, com endereço próprio ou com saldo da DeepSeek em yuan, volta para o saldo informado à mão.
- **Moeda:** o CRM calcula em dólar. Quem paga em real digita o valor em R$ e a cotação; o CRM guarda os dois e converte.
- **Duas chaves do mesmo provedor na empresa** contam como um saldo só, porque a chamada não grava qual chave usou.
- O histórico de uso fica 400 dias. Saldo informado há mais de 365 dias pede correção.

## Permissão e segurança

- Só administrador informa, corrige e registra recarga; quem já vê a tela Uso vê o saldo.
- Tabela nova por empresa, com RLS, e só acréscimo: um erro se conserta com uma correção, sem apagar. Cada registro guarda quem fez e quando, e entra na auditoria.
- Nenhuma chave nova é pedida.

## Fora desta entrega

- ElevenLabs (conta por caracteres), Jev e assinatura do ChatGPT: não têm saldo em dólar.
- Saldo somado entre empresas.
- Aviso por WhatsApp ou e-mail.

## Como saber que ficou pronto

1. Informar US$ 10,00, usar a IA e ver o saldo cair pelo custo exato da chamada.
2. Recarga de US$ 5,00 soma; correção para US$ 7,00 recomeça a conta em 7,00.
3. Uma empresa não vê nem altera o saldo de outra, nem direto pelo banco.
4. Quem não é administrador recebe recusa do servidor ao tentar registrar.
5. Valor em real com cotação é convertido certo.
6. Dias restantes conferem à mão com 0, 3 e 7 dias de uso.
7. O quadro por tipo de uso bate com o custo total do mesmo período.
