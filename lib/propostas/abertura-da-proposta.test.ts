import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { abrirProposta, EVENTO_PROPOSTA_ABERTA, KIND_PROPOSTA_VISUALIZADA } from "./abertura-da-proposta";
import { hashDoToken } from "./link-rastreado";

type Linha = Record<string, unknown>;

/**
 * Banco em memória com o pedaço do PostgREST que a abertura usa: select com
 * filtros eq/gte/in, contagem `head`, limit, maybeSingle e insert.
 */
function bancoFalso(inicial: Record<string, Linha[]>) {
  const tabelas: Record<string, Linha[]> = structuredClone(inicial);
  const cliente = {
    tabelas,
    from(tabela: string) {
      tabelas[tabela] ??= [];
      const filtros: Array<(l: Linha) => boolean> = [];
      let contar = false;
      let teto = Infinity;
      const linhas = () => tabelas[tabela]!.filter((l) => filtros.every((f) => f(l))).slice(0, teto);
      const q = {
        select(_c?: string, opcoes?: { count?: string; head?: boolean }) {
          contar = Boolean(opcoes?.head);
          return q;
        },
        eq(c: string, v: unknown) { filtros.push((l) => l[c] === v); return q; },
        gte(c: string, v: string) { filtros.push((l) => String(l[c]) >= v); return q; },
        in(c: string, v: unknown[]) { filtros.push((l) => v.includes(l[c])); return q; },
        order() { return q; },
        limit(n: number) { teto = n; return q; },
        async maybeSingle() { return { data: linhas()[0] ?? null, error: null }; },
        async insert(nova: Linha) {
          tabelas[tabela]!.push({ id: `${tabela}-${tabelas[tabela]!.length + 1}`, ...nova });
          return { error: null };
        },
        then(resolver: (v: unknown) => unknown) {
          const r = linhas();
          return Promise.resolve(contar ? { count: r.length, error: null } : { data: r, error: null }).then(resolver);
        },
      };
      return q;
    },
  };
  return cliente;
}

const TOKEN = `prp_${"b".repeat(43)}`;
const ORG = "org-a";

function cenario(status = "enviada") {
  return bancoFalso({
    crm_proposal_links: [{ proposal_id: "prop-1", organization_id: ORG, token_hash: hashDoToken(TOKEN) }],
    crm_proposals: [{
      id: "prop-1", organization_id: ORG, status, pdf_path: "org-a/prop-1.pdf",
      numero: 12, ano: 2026, titulo: "Instalação", lead_id: "lead-1", contact_id: "contato-1",
    }],
    crm_leads: [{ id: "lead-1", organization_id: ORG, owner_user_id: "vendedor-1" }],
    contacts: [{ id: "contato-1", organization_id: ORG, name: "Maria Souza", display_name: null }],
    organizations: [{ id: ORG, locale: "pt-BR" }],
    crm_proposal_views: [],
    crm_lead_activities: [],
    event_log: [],
    agent_inbox_items: [],
  });
}

const abrir = (db: ReturnType<typeof bancoFalso>, visitante: string | null, quando: string) =>
  abrirProposta(db as unknown as SupabaseClient, TOKEN, visitante, new Date(quando));

describe("abertura do link rastreado da proposta", () => {
  it("token desconhecido não encontra nada e não grava nada", async () => {
    const db = cenario();
    const r = await abrirProposta(db as unknown as SupabaseClient, `prp_${"z".repeat(43)}`, "v1");
    expect(r.estado).toBe("nao_encontrada");
    expect(db.tabelas.crm_proposal_views).toHaveLength(0);
  });

  it("a primeira abertura grava a linha do tempo e publica o evento das automações", async () => {
    const db = cenario();
    const r = await abrir(db, "v1", "2026-12-17T12:00:00Z");
    expect(r.estado).toBe("disponivel");
    expect(db.tabelas.crm_proposal_views).toHaveLength(1);
    expect(db.tabelas.crm_lead_activities).toHaveLength(1);
    expect(db.tabelas.crm_lead_activities![0]).toMatchObject({ type: "proposal_viewed", lead_id: "lead-1" });
    expect(db.tabelas.event_log).toHaveLength(1);
    expect(db.tabelas.event_log![0]).toMatchObject({
      event_type: EVENTO_PROPOSTA_ABERTA, entity_kind: "crm_lead", entity_id: "lead-1", organization_id: ORG,
    });
    expect(db.tabelas.agent_inbox_items).toHaveLength(0);
  });

  it("a mesma pessoa reabrindo em 30 minutos conta uma vez só", async () => {
    const db = cenario();
    await abrir(db, "v1", "2026-12-17T12:00:00Z");
    await abrir(db, "v1", "2026-12-17T12:10:00Z");
    expect(db.tabelas.crm_proposal_views).toHaveLength(1);
  });

  it("robô (sem visitante) recebe a proposta e não conta", async () => {
    const db = cenario();
    const r = await abrir(db, null, "2026-12-17T12:00:00Z");
    expect(r.estado).toBe("disponivel");
    expect(db.tabelas.crm_proposal_views).toHaveLength(0);
  });

  it("a terceira abertura em 48 horas avisa só o dono do negócio, uma vez", async () => {
    const db = cenario();
    await abrir(db, "v1", "2026-12-17T08:00:00Z");
    await abrir(db, "v1", "2026-12-17T12:00:00Z");
    await abrir(db, "v2", "2026-12-17T18:00:00Z");
    expect(db.tabelas.agent_inbox_items).toHaveLength(1);
    expect(db.tabelas.agent_inbox_items![0]).toMatchObject({
      kind: KIND_PROPOSTA_VISUALIZADA,
      para_user_id: "vendedor-1",
      ref_kind: "proposal",
      ref_id: "prop-1",
      organization_id: ORG,
    });
    expect(String(db.tabelas.agent_inbox_items![0]!.title)).toContain("Maria Souza");
    expect(String(db.tabelas.agent_inbox_items![0]!.title)).toContain("0012/2026");
    // A quarta não abre outro aviso, e o evento das automações saiu só na primeira.
    await abrir(db, "v3", "2026-12-17T20:00:00Z");
    expect(db.tabelas.agent_inbox_items).toHaveLength(1);
    expect(db.tabelas.event_log).toHaveLength(1);
  });

  it("três aberturas espalhadas por mais de 48 horas não avisam", async () => {
    const db = cenario();
    await abrir(db, "v1", "2026-12-10T08:00:00Z");
    await abrir(db, "v1", "2026-12-13T08:00:00Z");
    await abrir(db, "v1", "2026-12-17T08:00:00Z");
    expect(db.tabelas.crm_proposal_views).toHaveLength(3);
    expect(db.tabelas.agent_inbox_items).toHaveLength(0);
  });

  it("proposta substituída não abre o PDF e não conta", async () => {
    const db = cenario("substituida");
    const r = await abrir(db, "v1", "2026-12-17T12:00:00Z");
    expect(r.estado).toBe("indisponivel");
    expect(db.tabelas.crm_proposal_views).toHaveLength(0);
  });
});
