import { describe, expect, it } from "vitest";

import { ESPERA_DA_NOVA_TENTATIVA_MS, MAX_NOVAS_TENTATIVAS, tratamentoDaFalha } from "./nova-tentativa";

const falha = (error_code: string | null, error_message = "", metadata: unknown = {}, external_id: string | null = null) => ({
  error_code, error_message, metadata, external_id,
});

describe("o que fazer com a mensagem agendada que falhou", () => {
  it("são 2 novas tentativas, com 3 minutos entre elas", () => {
    expect([MAX_NOVAS_TENTATIVAS, ESPERA_DA_NOVA_TENTATIVA_MS]).toEqual([2, 180_000]);
  });

  it.each([
    ["o canal respondeu erro", falha("canal_error", "500: erro", { falha_de_envio: { natureza: "transitoria", status_http: 500 } })],
    ["o pedido nem chegou ao canal", falha("canal_error", "fetch failed", { falha_de_envio: { natureza: "transitoria", nao_chegou: true } })],
    ["o WhatsApp devolveu erro no aviso de entrega", falha("ack_error", "Pode ser que ela tenha chegado")],
    ["o arquivo não pôde ser preparado", falha("storage_sign_failed", "storage_sign_failed: x")],
    ["o canal recusou", falha("outro_error", "send_failed: 400")],
    ["o canal aceitou e depois avisou que não entregou", falha("outro_error", "undelivered", {}, "id-do-canal")],
  ])("tenta de novo: %s", (_n, m) => expect(tratamentoDaFalha(m)).toBe("tentar"));

  it.each([
    ["o CRM desistiu de esperar a confirmação", falha("send_timeout", "")],
    ["o canal não respondeu a tempo", falha("canal_error", "canal_timeout: não respondeu em 15000ms")],
    ["a ligação caiu no meio", falha("canal_error", "fetch failed")],
    ["a ligação foi cortada", falha("canal_error", "read ECONNRESET")],
    ["quem respondeu foi o intermediário, não o canal", falha("canal_error", "canal_502")],
    ["o canal estourou o tempo", falha("canal_error", "canal_504")],
    ["erro que o CRM não conhece", falha("erro_no_envio", "Não foi possível enviar.")],
  ])("⭐ não manda de novo quando pode já ter chegado: %s", (_n, m) => expect(tratamentoDaFalha(m)).toBe("pode_ter_chegado"));

  it.each(["channel_archived", "channel_disabled", "missing_phone_number", "131026", "131047", "131049", "numero_sem_whatsapp", "pre_go_live"])(
    "insistir não adianta: %s",
    (codigo) => expect(tratamentoDaFalha(falha(codigo))).toBe("nao_adianta"),
  );
});
