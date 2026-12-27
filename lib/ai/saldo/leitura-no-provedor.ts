/**
 * O SALDO LIDO NA CONTA DO PROVEDOR — só para quem informa o saldo pela chave.
 *
 *   OpenRouter  GET /credits       comprado − usado, em dólar. Conta de empresa só
 *               responde a chave de administração; as outras recebem 403.
 *               https://openrouter.ai/docs/api/api-reference/credits/get-credits
 *   DeepSeek    GET /user/balance  um saldo por moeda (USD ou CNY).
 *               https://api-docs.deepseek.com/api/get-user-balance
 *
 * O `limit_remaining` de `/key` do OpenRouter NÃO serve de queda: é o teto daquela
 * chave, não o dinheiro da conta.
 *
 * Só servidor. Nunca lança: sem leitura, a tela segue com o saldo informado à mão.
 * A chave vai só no cabeçalho, para o endereço do próprio provedor, e nem ela nem
 * a mensagem do erro entram no log.
 */
import { z } from "zod";

import { DEEPSEEK_ENDPOINT, OPENROUTER_ENDPOINT } from "@/lib/agent-engine/edge/llm/providers";
import { byteaToBuffer, decryptKey } from "@/lib/crypto/aes_gcm";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

const PRAZO_MS = 4_000;
/** A tela e a faixa perguntam a toda hora; o provedor é consultado no máximo a cada 5 minutos. */
const VALIDADE_MS = 5 * 60_000;

const creditosDoOpenRouter = z.object({
  data: z.object({ total_credits: z.number(), total_usage: z.number() }),
});
const saldoDaDeepSeek = z.object({
  balance_infos: z.array(
    z.object({ currency: z.string(), total_balance: z.string().regex(/^-?\d+(\.\d+)?$/).transform(Number) }),
  ),
});

interface Leitor {
  url: string;
  /** Dólares na conta, ou nulo quando a resposta não diz isso. */
  emDolares: (corpo: unknown) => number | null;
}

const LEITORES: Record<string, Leitor> = {
  openrouter: {
    url: `${OPENROUTER_ENDPOINT.replace(/\/+$/, "")}/credits`,
    emDolares: (corpo) => {
      const r = creditosDoOpenRouter.safeParse(corpo);
      return r.success ? r.data.data.total_credits - r.data.data.total_usage : null;
    },
  },
  deepseek: {
    url: `${DEEPSEEK_ENDPOINT}/user/balance`,
    emDolares: (corpo) => {
      const r = saldoDaDeepSeek.safeParse(corpo);
      if (!r.success) return null;
      // Dinheiro em outra moeda não tem cotação aqui: mostrar só o dólar diria
      // "sem saldo" para uma conta que tem.
      if (r.data.balance_infos.some((b) => b.currency !== "USD" && b.total_balance > 0)) return null;
      return r.data.balance_infos.find((b) => b.currency === "USD")?.total_balance ?? null;
    },
  },
};

interface Credencial {
  id: string;
  provider: string;
  base_url: string | null;
  updated_at: string;
  api_key_encrypted: unknown;
  api_key_iv: unknown;
  api_key_tag: unknown;
}

const guardadas = new Map<string, { ate: number; cents: number | null }>();

/** Só para teste. */
export function limparLeiturasGuardadas(): void {
  guardadas.clear();
}

async function ler(c: Credencial, leitor: Leitor): Promise<number | null> {
  try {
    const chave = decryptKey({
      ciphertext: byteaToBuffer(c.api_key_encrypted),
      iv: byteaToBuffer(c.api_key_iv),
      tag: byteaToBuffer(c.api_key_tag),
    });
    const resposta = await fetch(leitor.url, {
      headers: { Authorization: `Bearer ${chave}`, Accept: "application/json" },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(PRAZO_MS),
    });
    const dolares = resposta.ok ? leitor.emDolares(await resposta.json()) : null;
    if (dolares === null) {
      logger.warn("ai_saldo.provedor_sem_leitura", { provider: c.provider, status: resposta.status });
      return null;
    }
    return Math.max(0, Math.round(dolares * 1_000_000) / 10_000);
  } catch (err) {
    logger.warn("ai_saldo.provedor_sem_leitura", {
      provider: c.provider,
      erro: err instanceof Error ? err.name : "desconhecido",
    });
    return null;
  }
}

/**
 * Provedor → centavos de dólar na conta. Quem não aparece no mapa não foi lido.
 * `orgId` vem da sessão ou do token, nunca do corpo.
 */
export async function saldosLidosNoProvedor(orgId: string): Promise<Map<string, number>> {
  const lidos = new Map<string, number>();
  try {
    const { data, error } = await createAdminClient()
      .from("ai_provider_credentials")
      .select("id, provider, base_url, updated_at, api_key_encrypted, api_key_iv, api_key_tag")
      .eq("organization_id", orgId)
      .eq("is_active", true)
      .in("provider", Object.keys(LEITORES));
    if (error) {
      logger.warn("ai_saldo.chaves_nao_lidas", { organization_id: orgId });
      return lidos;
    }
    const credenciais = (data ?? []) as Credencial[];
    const agora = Date.now();
    for (const [k, v] of guardadas) if (v.ate <= agora) guardadas.delete(k);

    await Promise.all(
      credenciais.map(async (c) => {
        const leitor = LEITORES[c.provider];
        // Duas chaves podem ser de duas contas, e a tela mostra um saldo só. Com
        // endereço próprio, a chave não é do provedor: não pode ir para ele.
        if (!leitor || c.base_url || credenciais.filter((o) => o.provider === c.provider).length > 1) return;
        const k = `${orgId}:${c.id}:${c.updated_at}`;
        const guardada = guardadas.get(k);
        const cents = guardada ? guardada.cents : await ler(c, leitor);
        if (!guardada) guardadas.set(k, { ate: agora + VALIDADE_MS, cents });
        if (cents !== null) lidos.set(c.provider, cents);
      }),
    );
  } catch (err) {
    logger.warn("ai_saldo.provedor_sem_leitura", { erro: err instanceof Error ? err.name : "desconhecido" });
  }
  return lidos;
}
