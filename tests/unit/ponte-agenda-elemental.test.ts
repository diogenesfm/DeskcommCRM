/**
 * A PONTE DE AGENDA COM O ELEMENTAL CLINIC, pela rota.
 *
 * Aqui se prova a porta (quem entra), a leitura (o que sai e o que não sai) e a
 * tradução (contato, repetição, organização). A regra de horário é dos handlers
 * da agenda, dublados aqui, e está provada em `pessoa-marca-fora-da-grade.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";
import { isPublicPath } from "@/lib/auth/public-paths";

import { cadeiasForaDaOrganizacao, criarClienteAdminFalso } from "./helpers/cliente-admin-falso";

const deps = vi.hoisted(() => ({
  role: vi.fn(),
  support: vi.fn(),
  sessao: vi.fn(),
  admin: vi.fn(),
  rate: vi.fn(),
  validar: vi.fn(),
  rotulos: vi.fn(),
  marcar: vi.fn(),
  alterar: vi.fn(),
  cancelar: vi.fn(),
  criarContato: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(), isServiceRoleConfigured: () => true }));
vi.mock("@/lib/supabase/server", () => ({ createClient: deps.sessao }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.admin }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: deps.rate }));
vi.mock("@/lib/mcp/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/mcp/auth")>("@/lib/mcp/auth")),
  validateBearerToken: deps.validar,
}));
vi.mock("@/lib/agenda/rotulos-dos-responsaveis", () => ({ rotulosDosResponsaveisDaAgenda: deps.rotulos }));
vi.mock("@/app/api/v1/agenda/agendamentos/_handler", () => ({
  marcarAgendamentoHandler: deps.marcar,
  alterarAgendamentoHandler: deps.alterar,
  cancelarAgendamentoHandler: deps.cancelar,
}));
vi.mock("@/app/api/v1/contacts/_handler", () => ({ createContactHandler: deps.criarContato }));

import { GET, POST } from "@/app/api/v1/integrations/elemental-clinic/agenda/route";

const CAMINHO = "/api/v1/integrations/elemental-clinic/agenda";
const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OUTRA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DONO = "11111111-1111-4111-8111-111111111111";
const EX_MEMBRO = "22222222-2222-4222-8222-222222222222";
const TIPO = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const CONTATO = "d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4";
const NOVO_CONTATO = "e5e5e5e5-e5e5-4e5e-8e5e-e5e5e5e5e5e5";
const id = (n: number) => `c3c3c3c3-c3c3-4c3c-8c3c-00000000000${n}`;
const CHAVE = "99999999-9999-4999-8999-999999999999";

type Linha = Record<string, unknown>;
const compromisso = (n: number, extra: Linha = {}): Linha => ({
  id: id(n), organization_id: ORG, revision: 1, status: "confirmed", service_block: false, authority: "local",
  starts_at: `2027-01-0${n}T13:00:00+00:00`, ends_at: `2027-01-0${n}T14:00:00+00:00`, time_zone: "America/Sao_Paulo",
  event_type_id: TIPO, owner_user_id: DONO, contact_id: CONTATO, updated_at: `2026-12-0${n}T10:00:00.123456+00:00`,
  cancellation_reason: null, notes: "SEGREDO CLINICO", title: "Título interno", ...extra,
});

let falso: ReturnType<typeof criarClienteAdminFalso>;
let token: { escopos: string[]; tipo: string };

function montar(compromissos: Linha[]) {
  falso = criarClienteAdminFalso({
    orgDona: ORG,
    linhas: {
      calendar_appointments: compromissos,
      calendar_event_types: [
        { id: TIPO, organization_id: ORG, name: "Consulta", duration_minutes: 60, is_active: true, service_enabled: false, external_provider: null, reminder_enabled: true, requires_confirmation: false },
        { id: id(8), organization_id: ORG, name: "Serviço próprio", duration_minutes: 60, is_active: true, service_enabled: true, external_provider: null, reminder_enabled: false, requires_confirmation: false },
        { id: id(9), organization_id: OUTRA, name: "De outra empresa", duration_minutes: 60, is_active: true, service_enabled: false, external_provider: null, reminder_enabled: false, requires_confirmation: false },
      ],
      user_organizations: [
        { user_id: DONO, organization_id: ORG, revoked_at: null, created_at: "2026-01-01" },
        { user_id: EX_MEMBRO, organization_id: ORG, revoked_at: "2026-02-01", created_at: "2026-01-02" },
      ],
      contacts: [
        { id: CONTATO, organization_id: ORG, name: "Paciente Fictício", display_name: null, phone_number: "+5571999990001", is_merged_into: null, email: "x@exemplo.test" },
      ],
      contact_phones: [],
    },
  });
  deps.admin.mockReturnValue(falso.cliente);
}

const pedir = (metodo: "GET" | "POST", consulta = "", corpo?: unknown, cab: Record<string, string> = { authorization: "Bearer dsk_ficticio" }) => {
  const req = new NextRequest(`http://localhost${CAMINHO}${consulta}`, {
    method: metodo,
    headers: { "content-type": "application/json", ...cab },
    ...(corpo === undefined ? {} : { body: typeof corpo === "string" ? corpo : JSON.stringify(corpo) }),
  });
  return metodo === "GET" ? GET(req) : POST(req);
};
const dados = async (r: Response) => ((await r.json()) as { data: Record<string, never> }).data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const MARCAR = {
  acao: "marcar", event_type_id: TIPO, owner_user_id: DONO, starts_at: "2027-01-05T13:00:00.000Z", duration_minutes: 60,
  contato: { nome: "Paciente Fictício", telefone: "+5571999990001" },
};

beforeEach(() => {
  vi.clearAllMocks();
  token = { escopos: ["agenda:sync"], tipo: "api_token" };
  montar([]);
  deps.support.mockResolvedValue(null);
  deps.rate.mockResolvedValue({ allowed: true });
  deps.sessao.mockRejectedValue(new Error("o ramo do token não abre sessão"));
  deps.rotulos.mockImplementation(async (ids: string[]) => new Map(ids.map((i) => [i, { display_label: `Pessoa ${i.slice(0, 2)}` }])));
  deps.validar.mockImplementation(async () => ({
    organizationId: ORG, apiTokenId: "tok-1", role: "agent", scopes: token.escopos,
    actor: { type: token.tipo, id: "tok-1", role: "agent" }, createdByUserId: DONO,
  }));
  deps.marcar.mockImplementation(async () => {
    falso.linhas.calendar_appointments!.push(compromisso(5));
    return { id: id(5), status: "confirmed" };
  });
  deps.alterar.mockResolvedValue({});
  deps.cancelar.mockResolvedValue({ ja_estava: true });
  deps.criarContato.mockResolvedValue({ contact: { id: NOVO_CONTATO } });
});

describe("quem entra", () => {
  it("o proxy deixa o token passar até a rota", () => {
    expect(isPublicPath(CAMINHO)).toBe(true);
    expect(isPublicPath(`${CAMINHO}/x`)).toBe(false);
  });

  it("sem o escopo agenda:sync responde 403, mesmo com mcp:write", async () => {
    token.escopos = ["mcp:read", "mcp:write"];
    expect((await pedir("GET", "?parte=catalogo")).status).toBe(403);
    expect((await pedir("POST", "", MARCAR)).status).toBe(403);
    expect(deps.marcar).not.toHaveBeenCalled();
  });

  it("sessão de navegador é recusada", async () => {
    deps.role.mockResolvedValue({ ok: true, user: { id: DONO, idioma: "pt-BR" }, org: { orgId: ORG, role: "admin" } });
    deps.sessao.mockResolvedValue(falso.cliente);
    const r = await pedir("POST", "", MARCAR, {});
    expect([401, 403]).toContain(r.status);
    expect(deps.marcar).not.toHaveBeenCalled();
  });

  it("passou do limite: 429 com Retry-After", async () => {
    deps.rate.mockResolvedValue({ allowed: false });
    const r = await pedir("GET", "?parte=catalogo");
    expect(r.status).toBe(429);
    expect(r.headers.get("Retry-After")).toBeTruthy();
  });
});

describe("leitura", () => {
  it("catálogo: só tipos que aceitam espelho e pessoas ativas da organização", async () => {
    const d = await dados(await pedir("GET", "?parte=catalogo"));
    expect(d.tipos).toEqual([{ id: TIPO, nome: "Consulta", duracao_min: 60, lembrete_ligado: true, precisa_confirmar: false }]);
    expect(d.pessoas).toEqual([{ id: DONO, nome: "Pessoa 11" }]);
    expect(cadeiasForaDaOrganizacao(falso.cadeias, ORG)).toEqual([]);
  });

  it("pagina em ordem, sem pular nem repetir, e não vaza observação, título ou e-mail", async () => {
    montar([compromisso(1), compromisso(2), compromisso(3), compromisso(4, { service_block: true }), compromisso(5, { authority: "externa" }), compromisso(6, { organization_id: OUTRA })]);
    const p1 = await pedir("GET", "?limite=2");
    const texto = await p1.clone().text();
    expect(texto).not.toMatch(/SEGREDO|Título interno|exemplo\.test/);
    const d1 = await dados(p1);
    expect(d1.compromissos.map((c: Linha) => c.id)).toEqual([id(1), id(2)]);
    expect(d1.tem_mais).toBe(true);
    expect(d1.compromissos[0].contato).toEqual({ id: CONTATO, nome: "Paciente Fictício", telefone: "+5571999990001" });
    const q = new URLSearchParams({ limite: "2", ...d1.cursor });
    // O dublê registra o `or` sem aplicá-lo: aqui se confere a expressão, igual à
    // do cursor de `lib/agenda/consulta.ts`.
    await pedir("GET", `?${q}`);
    const instante = "2026-12-02T10:00:00.123456+00:00";
    expect(d1.cursor).toEqual({ desde: instante, depois_de: id(2) });
    expect(JSON.stringify(falso.cadeias.map((c) => c.filtros))).toContain(
      `updated_at.gt.${instante},and(updated_at.eq.${instante},id.gt.${id(2)})`,
    );
    expect(cadeiasForaDaOrganizacao(falso.cadeias, ORG)).toEqual([]);
  });

  it("a data de corte vale na leitura por cursor e não na releitura por id", async () => {
    montar([compromisso(1), compromisso(3)]);
    const corte = `a_partir_de=${encodeURIComponent("2027-01-02T00:00:00Z")}`;
    expect((await dados(await pedir("GET", `?${corte}`))).compromissos.map((c: Linha) => c.id)).toEqual([id(3)]);
    expect((await dados(await pedir("GET", `?${corte}&ids=${id(1)}`))).compromissos.map((c: Linha) => c.id)).toEqual([id(1)]);
  });

  it("cursor ou id malformado responde 422", async () => {
    expect((await pedir("GET", "?desde=ontem")).status).toBe(422);
    expect((await pedir("GET", "?ids=1,2")).status).toBe(422);
    expect((await pedir("GET", `?desde=2026-12-01T00:00:00Z&depois_de=x),id.gt.0`)).status).toBe(422);
  });
});

describe("escrita", () => {
  it("marca com o contato achado pelo telefone, como espelho e com a chave de idempotência", async () => {
    const r = await pedir("POST", "", MARCAR, { authorization: "Bearer dsk_ficticio", "Idempotency-Key": CHAVE });
    expect(r.status).toBe(201);
    expect((await dados(r)).compromisso.id).toBe(id(5));
    const [, ctx, input] = deps.marcar.mock.calls[0]!;
    expect(ctx).toMatchObject({ organization_id: ORG, espelhoDeAgenda: true, idempotencyKey: CHAVE });
    expect(input).toEqual({ event_type_id: TIPO, owner_user_id: DONO, contact_id: CONTATO, starts_at: MARCAR.starts_at, duration_minutes: 60 });
    expect(deps.criarContato).not.toHaveBeenCalled();
  });

  it("telefone desconhecido cria o contato pela porta de integração, sem abrir conversa", async () => {
    await pedir("POST", "", { ...MARCAR, contato: { nome: "Outro Fictício", telefone: "+5571988887777" } });
    expect(deps.criarContato.mock.calls[0]![2]).toEqual({ name: "Outro Fictício", phone_number: "+5571988887777", source: "elemental_clinic" });
    expect(deps.criarContato.mock.calls[0]![4]).toEqual({ porta: "integracao" });
    expect(deps.marcar.mock.calls[0]![2]).toMatchObject({ contact_id: NOVO_CONTATO });
  });

  it("contato criado por outro caminho no meio: usa o que o conflito aponta", async () => {
    deps.criarContato.mockRejectedValue(new ApiError(409, "contact_exists", { contact_id: CONTATO }, "r"));
    expect((await pedir("POST", "", { ...MARCAR, contato: { nome: "Outro", telefone: "+5571988887777" } })).status).toBe(201);
    expect(deps.marcar.mock.calls[0]![2]).toMatchObject({ contact_id: CONTATO });
  });

  it("o mesmo compromisso já existe: devolve o que está lá e não marca outro", async () => {
    montar([compromisso(5, { starts_at: MARCAR.starts_at })]);
    const r = await pedir("POST", "", MARCAR);
    expect(r.status).toBe(200);
    expect(await dados(r)).toMatchObject({ ja_existia: true, compromisso: { id: id(5) } });
    expect(deps.marcar).not.toHaveBeenCalled();
  });

  it("responsável que saiu da equipe é recusado antes de criar contato", async () => {
    const r = await pedir("POST", "", { ...MARCAR, owner_user_id: EX_MEMBRO, contato: { nome: "Outro", telefone: "+5571988887777" } });
    expect(r.status).toBe(422);
    expect(deps.criarContato).not.toHaveBeenCalled();
    expect(deps.marcar).not.toHaveBeenCalled();
  });

  it("tipo que exige confirmação: confirma quando o EC diz que está confirmado", async () => {
    deps.marcar.mockImplementation(async () => {
      falso.linhas.calendar_appointments!.push(compromisso(5, { status: "pending" }));
      return { id: id(5), status: "pending" };
    });
    await pedir("POST", "", { ...MARCAR, confirmado: true });
    expect(deps.alterar.mock.calls[0]![2]).toEqual({ id: id(5), status: "confirmed" });
  });

  it("altera e cancela com a revisão, e repassa a recusa do handler", async () => {
    montar([compromisso(5)]);
    await pedir("POST", "", { acao: "alterar", id: id(5), revision: 3, starts_at: MARCAR.starts_at });
    expect(deps.alterar.mock.calls[0]![2]).toMatchObject({ id: id(5), revision: 3, starts_at: MARCAR.starts_at });
    const c = await pedir("POST", "", { acao: "cancelar", id: id(5), revision: 4, motivo: "Cancelado no Elemental Clinic" });
    expect(await dados(c)).toMatchObject({ ja_existia: true });
    expect(deps.cancelar.mock.calls[0]![2]).toEqual({ id: id(5), revision: 4, reason: "Cancelado no Elemental Clinic" });

    deps.alterar.mockRejectedValue(new ApiError(422, "agenda_horario_indisponivel", undefined, "r", "Ocupado."));
    const r = await pedir("POST", "", { acao: "alterar", id: id(5), starts_at: MARCAR.starts_at });
    expect(r.status).toBe(422);
    expect(await r.text()).toContain("agenda_horario_indisponivel");
  });

  it("corpo grande, quebrado, sem campo ou com chave inválida não chega ao handler", async () => {
    expect((await pedir("POST", "", "x".repeat(17_000))).status).toBe(413);
    expect((await pedir("POST", "", "{")).status).toBe(400);
    expect((await pedir("POST", "", { acao: "apagar", id: id(5) })).status).toBe(422);
    expect((await pedir("POST", "", MARCAR, { authorization: "Bearer dsk_ficticio", "Idempotency-Key": "abc" })).status).toBe(422);
    expect(deps.marcar).not.toHaveBeenCalled();
  });
});
