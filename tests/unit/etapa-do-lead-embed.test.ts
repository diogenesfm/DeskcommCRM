import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from "@/lib/supabase/admin";
import { checkG4Stage } from "@/lib/ai/handoff/triggers";
import { depsDosEventosSupabase } from "@/lib/integracoes/parceiros/eventos.handler";

/**
 * A ligação `crm_leads` → `crm_stages` é a FK COMPOSTA
 * `crm_leads_stage_id_fkey` (organization_id, pipeline_id, stage_id). O PostgREST
 * só resolve o atalho por coluna (`crm_stages:stage_id(...)`) em FK de UMA
 * coluna; na composta ele responde 400 PGRST200 ("Could not find a
 * relationship between 'crm_leads' and 'stage_id'"). Em produção isso prendeu
 * os avisos de etapa do Programa de Parceiros desde 15/12/2026 e deixou
 * `checkG4Stage` sempre falso. A forma certa nomeia a FK:
 * `crm_stages!crm_leads_stage_id_fkey(...)`.
 */

const RAIZ = join(__dirname, "..", "..");
const ATALHO_PROIBIDO = /crm_stages:stage_id\(/;

function arquivosTs(dir: string): string[] {
  const saida: string[] = [];
  for (const nome of readdirSync(dir)) {
    if (nome === "node_modules" || nome.startsWith(".")) continue;
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) saida.push(...arquivosTs(caminho));
    else if (/\.tsx?$/.test(nome) && !/\.test\.tsx?$/.test(nome)) saida.push(caminho);
  }
  return saida;
}

/** Cliente falso que guarda o texto do `.select(...)` de `crm_leads`. */
function clienteQueGuardaOSelect(resposta: unknown) {
  const selects: string[] = [];
  const consulta = {
    select(texto: string) {
      selects.push(texto);
      return consulta;
    },
    eq() {
      return consulta;
    },
    async maybeSingle() {
      return { data: resposta, error: null };
    },
  };
  const cliente = { from: vi.fn(() => consulta) };
  return { cliente, selects };
}

describe("etapa do lead: embed pela FK composta", () => {
  it("nenhum código de produção usa o atalho crm_stages:stage_id(...)", () => {
    const culpados = [...arquivosTs(join(RAIZ, "lib")), ...arquivosTs(join(RAIZ, "app"))]
      .filter((arquivo) => ATALHO_PROIBIDO.test(readFileSync(arquivo, "utf8")))
      .map((arquivo) => relative(RAIZ, arquivo));
    expect(culpados).toEqual([]);
  });

  it("parceiros: lerLead pede a etapa pela FK nomeada e devolve o nome", async () => {
    const { cliente, selects } = clienteQueGuardaOSelect({
      contact_id: "c1",
      title: "Lead",
      value_cents: 100,
      lost_reason: null,
      crm_stages: { name: "Atendimento novo", is_won: false, is_lost: false },
    });
    const deps = depsDosEventosSupabase(cliente as never, { organizationId: "org" } as never);

    const lead = await deps.lerLead("lead-1");

    expect(selects[0]).toContain("crm_stages!crm_leads_stage_id_fkey(");
    expect(lead?.nomeDaEtapa).toBe("Atendimento novo");
  });

  it("passagem para humano: checkG4Stage pede a etapa pela FK nomeada", async () => {
    const { cliente, selects } = clienteQueGuardaOSelect({
      id: "lead-1",
      stage_id: "s1",
      organization_id: "org",
      crm_stages: { requires_human: true, organization_id: "org" },
    });
    vi.mocked(createAdminClient).mockReturnValue(cliente as never);

    const exige = await checkG4Stage("lead-1", "org");

    expect(selects[0]).toContain("crm_stages!crm_leads_stage_id_fkey(");
    expect(exige).toBe(true);
  });
});
