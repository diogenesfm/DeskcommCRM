import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://crm.exemplo.com.br" } }));

import { legendaComLinkRastreado, textoDaLegenda } from "./legenda-com-link";
import { FORMATO_DO_TOKEN, hashDoToken } from "./link-rastreado";

function adminFalso(erro: { message: string } | null = null) {
  const gravado: Array<{ linha: Record<string, unknown>; opcoes: unknown }> = [];
  const admin = {
    from: (tabela: string) => {
      expect(tabela).toBe("crm_proposal_links");
      return {
        upsert: async (linha: Record<string, unknown>, opcoes: unknown) => {
          gravado.push({ linha, opcoes });
          return { error: erro };
        },
      };
    },
  };
  return { admin: admin as unknown as SupabaseClient, gravado };
}

describe("legenda da proposta com o link rastreado", () => {
  it("leva o número da proposta e o link, em português e em espanhol", () => {
    expect(textoDaLegenda(7, 2026, "https://x/p/prp_a", "pt-BR"))
      .toBe("Proposta 0007/2026. Se preferir, abra também por este link: https://x/p/prp_a");
    expect(textoDaLegenda(7, 2026, "https://x/p/prp_a", "es")).toContain("Propuesta 0007/2026");
  });

  it("grava só o hash, uma linha por proposta, e devolve o link que abre", async () => {
    const { admin, gravado } = adminFalso();
    const legenda = await legendaComLinkRastreado(admin, { orgId: "org-a", propostaId: "prop-1", numero: 3, ano: 2026 });
    const token = legenda!.match(/\/p\/(prp_[A-Za-z0-9_-]+)/)![1]!;
    expect(token).toMatch(FORMATO_DO_TOKEN);
    expect(legenda).toContain("https://crm.exemplo.com.br/p/");
    expect(gravado).toHaveLength(1);
    expect(gravado[0]!.linha).toMatchObject({ proposal_id: "prop-1", organization_id: "org-a", token_hash: hashDoToken(token) });
    expect(JSON.stringify(gravado[0]!.linha)).not.toContain(token);
    expect(gravado[0]!.opcoes).toEqual({ onConflict: "proposal_id" });
  });

  it("o reenvio troca o token: o link anterior deixa de abrir", async () => {
    const { admin, gravado } = adminFalso();
    await legendaComLinkRastreado(admin, { orgId: "org-a", propostaId: "prop-1", numero: 3, ano: 2026 });
    await legendaComLinkRastreado(admin, { orgId: "org-a", propostaId: "prop-1", numero: 3, ano: 2026 });
    expect(gravado[0]!.linha.token_hash).not.toBe(gravado[1]!.linha.token_hash);
  });

  it("se o link não for gravado, a proposta sai sem legenda (o envio não para)", async () => {
    const { admin } = adminFalso({ message: "falhou" });
    expect(await legendaComLinkRastreado(admin, { orgId: "org-a", propostaId: "prop-1", numero: 3, ano: 2026 })).toBeNull();
  });
});
