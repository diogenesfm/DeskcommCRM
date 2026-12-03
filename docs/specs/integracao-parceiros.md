# Integração com o Programa de Parceiros (Clínica Elementus)

O sistema de Parceiros da Clínica Elementus (outro projeto, com Supabase próprio) e o CRM conversam em três pontos. Tudo fica desligado até as variáveis de ambiente serem preenchidas.

## Variáveis de ambiente

| Nome | Para quê |
|---|---|
| `PARCEIROS_TOKEN` | Segredo que o Parceiros manda em `Authorization: Bearer`. Mínimo de 32 caracteres. |
| `PARCEIROS_ORGANIZATION_ID` | UUID da organização da Elementus no CRM. Nunca vem do corpo do pedido. |
| `PARCEIROS_CHANNEL_SESSION_ID` | UUID da conexão de WhatsApp do programa (número 5562999993599). |
| `CRM_TOKEN_PARCEIROS` | Segredo que o CRM manda no cabeçalho `x-token-crm` ao avisar o Parceiros. |
| `PARCEIROS_EVENTOS_URL` | Endereço da função `crm-eventos` do Parceiros (precisa ser https). |

Os valores ficam só no `.env` da instalação. O `.env.example` traz os nomes, vazios.

## A. Pedido de envio de WhatsApp (Parceiros → CRM)

`POST /api/v1/integrations/parceiros/whatsapp`, com `Authorization: Bearer <PARCEIROS_TOKEN>`.

Corpo:

```json
{
  "id": "uuid do pedido",
  "telefone": "62999990000",
  "texto": "mensagem pronta",
  "modelo": "nome do modelo (opcional)",
  "parametros": [],
  "origem": "lembrete_voucher"
}
```

`origem` aceita: `lembrete_voucher`, `circulo_boas_vindas`, `circulo_amigo_agendou`, `circulo_amigo_veio`, `circulo_beneficio_vencendo`, `circulo_novo_nivel`, `convite_profissional`.

Respostas:

| Código | Corpo | Quando |
|---|---|---|
| 200 | `{"status":"enviado","mensagem_id"}` | Saiu pelo WhatsApp. |
| 200 | `{"status":"na_fila","mensagem_id"}` | Guardado: fora das 8h às 21h (Brasília), limite do número, conexão fora ou falha passageira. O CRM manda sozinho depois. |
| 400 | `{"erro":"pedido_invalido","detalhes"}` | Corpo fora do formato. |
| 401 | `{"erro":"nao_autorizado"}` | Token ausente ou errado. |
| 409 | `{"erro":"id_repetido"}` | O mesmo `id` já foi recebido. Nunca gera segunda mensagem. |
| 422 | `{"motivo":"sem_whatsapp" \| "optout" \| "numero_invalido"}` | Recusa definitiva. `optout` = contato bloqueado no CRM. |
| 429 | `{"erro":"muitas_tentativas"}` | Dez falhas de autenticação por minuto do mesmo IP. |
| 503 | `{"erro":"indisponivel"}` ou `{"erro":"integracao_desligada"}` | Temporário. Nada foi guardado; o Parceiros pode repetir o mesmo `id`. |

Decisões:

- A reserva do `id` é um INSERT único em `parceiros_whatsapp_pedidos`, feito antes do envio.
- O limite diário e o intervalo do número são os do próprio CRM (`segurarEnvioPorToken`). Quando eles seguram, o pedido vai para a fila do CRM (`event_log`, evento `parceiros.whatsapp_na_fila`) e a resposta é `na_fila`. Um 429 faria o Parceiros reenviar o mesmo `id` e receber 409, e a mensagem se perderia.
- Se a mensagem nasceu no CRM e o transporte falhou, ela não é reenviada sozinha (pode ter saído). Fica na conversa marcada como falha; o pedido fica `falhou`.
- O contato recebe a etiqueta "Programa de Parceiros".

## B. Código de indicação na primeira mensagem

Na primeira mensagem de um contato que chega pelo número do programa, o CRM procura um código e grava em `contacts.custom_fields`:

- `parceiros_codigo`: o código, em maiúsculas.
- `parceiros_codigo_tipo`: `voucher` (`VCH-XXXXXX`), `paciente` (`PAC-XXXXX`) ou `parceiro` (`AAA-000`).

O primeiro código vence; um código já gravado não é trocado.

## C. Avisos de etapa (CRM → Parceiros)

`POST <PARCEIROS_EVENTOS_URL>` com o cabeçalho `x-token-crm: <CRM_TOKEN_PARCEIROS>`.

| Tipo | Origem no CRM |
|---|---|
| `contato` | `lead.created` |
| `agendou` | `appointment.created`, ou o card entrou numa etapa cujo nome tem "agend" |
| `compareceu` | `appointment.completed`, ou etapa "compareceu", "realizada" ou "atendido" |
| `fechou` | `lead.won` (leva `valor` em reais e `procedimento`) |
| `perdido` | `lead.lost` (leva `motivo`) |

Corpo: `evento_id`, `tipo`, `telefone` (DDD + número, sem 55), `nome` (só o primeiro), `codigo`, `data` (ISO com `-03:00`).

Regras:

- Só sai aviso de contato do programa: com `parceiros_codigo` ou com a etiqueta. Os demais leads da clínica nunca saem do CRM. Contato anonimizado também não sai.
- Um aviso de cada tipo por contato (`parceiros_eventos`, único por contato e tipo). O corpo é gravado na primeira vez; toda nova tentativa manda o mesmo corpo com o mesmo `evento_id`.
- 2xx: entregue. 404: o Parceiros não conhece a indicação, para de tentar. Qualquer outra resposta: nova tentativa em 1, 2, 4, 8… minutos (teto de 6 horas), até 15 tentativas.

LGPD: o procedimento vai ao Parceiros, que não o repassa ao indicador. O nome que o Parceiros mostra ao indicador depende da autorização registrada do lado dele.

## Tabelas

`parceiros_whatsapp_pedidos` e `parceiros_eventos` (migração 9519). Leitura só para administradores da organização; escrita só pelo servidor (service role).
