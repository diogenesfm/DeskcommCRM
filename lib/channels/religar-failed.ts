/**
 * RELIGAR A SESSÃO QUE O TRANSPORTE DERRUBOU PARA `FAILED` (dez/2026).
 *
 * ─── O defeito ─────────────────────────────────────────────────────────────
 *
 * Em 14/12/2026, à 01:07, o WhatsApp respondeu `stream:error 503` aos dois
 * números de produção ao mesmo tempo. O WAHA tentou reconectar por 15 minutos
 * ("Connection Failure"), desistiu com "Session stuck in STARTING status, force
 * stopping the session" e deixou as sessões em `FAILED`. Nada as religou: o
 * reconciliador só retoma `STOPPED`. Os números ficaram sem receber até o dono
 * clicar em Reconectar às 11:06 e às 11:38 — e o clique bastou, SEM QR code: a
 * credencial estava intacta no volume.
 *
 * ─── A regra ───────────────────────────────────────────────────────────────
 *
 * `FAILED` pode ser duas coisas: queda de rede/servidor (credencial boa, o
 * religar resolve) ou conta deslogada/banida (credencial recusada). A segunda
 * não se distingue pelo status, mas se revela no religar: a sessão volta em
 * `SCAN_QR_CODE` (ou cai de novo), e aí este vigia não insiste.
 *
 * Por isso o religar é o MESMO do botão Reconectar (stop + start, nunca
 * logout), com teto curto e espaçamento crescente — o padrão é esperar
 * 2 minutos, e tentar até 3 vezes com 10, 20 e 40 minutos entre elas (cerca de
 * 1h10 no total). Depois disso, para e deixa o aviso de saúde para o operador.
 * Um banimento temporário não vira definitivo com três tentativas espaçadas; é o
 * que um operador atento faria à mão.
 *
 * O episódio só termina quando a sessão volta a `WORKING`: o contador NÃO é
 * zerado no `STARTING` nem no `FAILED` seguinte, senão o teto não existiria.
 *
 * Desligável por instalação: `WHATSAPP_RELIGAR_FAILED=0`.
 */

export const CHAVE_DO_RELIGAR_FAILED = "vigia_failed";

export const ESPERA_ANTES_DO_PRIMEIRO_MS = 2 * 60_000;
export const INTERVALO_BASE_MS = 10 * 60_000;
export const LIMITE_DE_RELIGAMENTOS = 3;

export interface LimitesDoReligarFailed {
  ligado: boolean;
  esperaMs: number;
  intervaloMs: number;
  limite: number;
}

function inteiroPositivo(bruto: string | undefined, padrao: number): number {
  if (bruto === undefined || bruto.trim() === "") return padrao;
  const n = Number(bruto);
  return Number.isInteger(n) && n > 0 ? n : padrao;
}

export function limitesDoReligarFailed(
  env: Record<string, string | undefined> = process.env,
): LimitesDoReligarFailed {
  const chave = (env["WHATSAPP_RELIGAR_FAILED"] ?? "").trim().toLowerCase();
  return {
    ligado: !["0", "false", "nao", "não", "off"].includes(chave),
    esperaMs: inteiroPositivo(env["WHATSAPP_FAILED_ESPERA_MS"], ESPERA_ANTES_DO_PRIMEIRO_MS),
    intervaloMs: inteiroPositivo(env["WHATSAPP_FAILED_INTERVALO_MS"], INTERVALO_BASE_MS),
    limite: inteiroPositivo(env["WHATSAPP_FAILED_LIMITE"], LIMITE_DE_RELIGAMENTOS),
  };
}

export interface EstadoDoReligarFailed {
  tentativas: number;
  ultimoReligarEm: number | null;
  esgotado: boolean;
}

export const ESTADO_INICIAL_DO_RELIGAR: EstadoDoReligarFailed = {
  tentativas: 0,
  ultimoReligarEm: null,
  esgotado: false,
};

export function lerEstadoDoReligar(metadata: unknown): EstadoDoReligarFailed {
  if (metadata === null || typeof metadata !== "object") return { ...ESTADO_INICIAL_DO_RELIGAR };
  const cru = (metadata as Record<string, unknown>)[CHAVE_DO_RELIGAR_FAILED];
  if (cru === null || typeof cru !== "object") return { ...ESTADO_INICIAL_DO_RELIGAR };
  const bruto = cru as Record<string, unknown>;
  const tentativas = Number(bruto["tentativas"]);
  const ultimo = bruto["ultimo_religar_em"];
  const ultimoMs = typeof ultimo === "string" ? Date.parse(ultimo) : Number(ultimo);
  return {
    tentativas: Number.isInteger(tentativas) && tentativas > 0 ? tentativas : 0,
    ultimoReligarEm: Number.isFinite(ultimoMs) && ultimo !== null ? ultimoMs : null,
    esgotado: bruto["esgotado"] === true,
  };
}

export function temEstadoDoReligar(metadata: unknown): boolean {
  return (
    metadata !== null &&
    typeof metadata === "object" &&
    Object.prototype.hasOwnProperty.call(metadata, CHAVE_DO_RELIGAR_FAILED)
  );
}

export function estadoDoReligarParaMetadata(estado: EstadoDoReligarFailed): Record<string, unknown> {
  return {
    tentativas: estado.tentativas,
    esgotado: estado.esgotado,
    ultimo_religar_em: estado.ultimoReligarEm === null ? null : new Date(estado.ultimoReligarEm).toISOString(),
  };
}

/** Espera antes da tentativa N+1: dobra a cada tentativa (10, 20, 40 min no padrão). */
export function esperaDepoisDe(tentativas: number, intervaloMs: number): number {
  return intervaloMs * 2 ** Math.max(0, tentativas - 1);
}

export type DecisaoDoReligarFailed =
  | {
      acao: "aguardar";
      motivo: "fora_do_failed" | "desligado" | "canal_desativado" | "sem_relogio" | "espera" | "intervalo" | "esgotado";
    }
  | { acao: "religar"; tentativas: number }
  | { acao: "esgotado"; tentativas: number; avisarAgora: boolean };

export interface EntradaDoReligarFailed {
  status: string;
  /** Há quanto tempo o espelho está em `FAILED`; `null` quando o espelho ainda não está. */
  msNoStatus: number | null;
  estado: EstadoDoReligarFailed;
  agoraMs: number;
  /** O canal foi desativado em Conexões: quem desligou não quer que volte sozinho. */
  canalDesativado?: boolean;
  limites?: LimitesDoReligarFailed;
}

export function decidirReligarFailed(entrada: EntradaDoReligarFailed): DecisaoDoReligarFailed {
  const limites = entrada.limites ?? limitesDoReligarFailed();
  if ((entrada.status ?? "").toUpperCase() !== "FAILED") return { acao: "aguardar", motivo: "fora_do_failed" };
  if (!limites.ligado) return { acao: "aguardar", motivo: "desligado" };
  if (entrada.canalDesativado) return { acao: "aguardar", motivo: "canal_desativado" };
  const { estado } = entrada;
  if (estado.tentativas >= limites.limite) {
    // A última tentativa também merece a sua janela antes de declarar o fim:
    // ela pode estar subindo agora.
    const desde = estado.ultimoReligarEm === null ? null : entrada.agoraMs - estado.ultimoReligarEm;
    if (desde !== null && desde < esperaDepoisDe(estado.tentativas, limites.intervaloMs)) {
      return { acao: "aguardar", motivo: "intervalo" };
    }
    if (estado.esgotado) return { acao: "aguardar", motivo: "esgotado" };
    return { acao: "esgotado", tentativas: estado.tentativas, avisarAgora: true };
  }
  if (estado.ultimoReligarEm === null) {
    if (entrada.msNoStatus === null) return { acao: "aguardar", motivo: "sem_relogio" };
    if (entrada.msNoStatus < limites.esperaMs) return { acao: "aguardar", motivo: "espera" };
    return { acao: "religar", tentativas: 1 };
  }
  const desde = entrada.agoraMs - estado.ultimoReligarEm;
  if (desde < esperaDepoisDe(estado.tentativas, limites.intervaloMs)) return { acao: "aguardar", motivo: "intervalo" };
  return { acao: "religar", tentativas: estado.tentativas + 1 };
}
