import { beforeEach, describe, expect, it, vi } from "vitest";

import { configPadrao, type ConfigDoFollowup } from "./config";
import { followupsPorMembro, prepararSequencia, prepararSozinho, SOZINHO_POR_DIA } from "./sequencia-banco";
import { escreverSequencia } from "./sequencia-ia";

vi.mock("./sequencia-ia", () => ({ escreverSequencia: vi.fn() }));
vi.mock("./playbook", () => ({ lerPlaybookAtivo: vi.fn(async () => ({ versao: 7, conteudo: "x" })) }));

type Linha = Record<string, unknown>;
let banco: Record<string, Linha[]>;

/** Um PostgREST de bolso: filtra, ordena o necessário e guarda o que foi inserido. */
function adminFalso() {
  return {
    rpc: async () => ({ data: 0, error: null }),
    from: (tabela: string) => {
      const filtros: ((l: Linha) => boolean)[] = [];
      let novas: Linha[] | null = null;
      const linhas = () => novas ?? (banco[tabela] ?? []).filter((l) => filtros.every((f) => f(l)));
      const resposta = () => ({ data: linhas(), count: linhas().length, error: null });
      const q: Record<string, unknown> = {};
      for (const m of ["select", "order", "limit", "range"]) q[m] = () => q;
      const filtro = (nome: string, teste: (v: unknown, x: never) => boolean) => {
        q[nome] = (c: string, x: never) => (filtros.push((l) => !(c in l) || teste(l[c], x)), q);
      };
      filtro("eq", (v, x) => v === x);
      filtro("is", (v, x) => v === x);
      filtro("neq", (v, x) => v !== x);
      filtro("in", (v, x: unknown[]) => x.includes(v));
      filtro("gte", (v, x: string) => String(v) >= x);
      filtro("lte", (v, x: string) => String(v) <= x);
      // Só o filtro das conexões privadas usa `or` aqui.
      q.or = (texto: string) => (filtros.push((l) => !l.channel_session_id || !texto.includes(String(l.channel_session_id))), q);
      q.insert = (d: Linha | Linha[]) => {
        novas = (Array.isArray(d) ? d : [d]).map((l, i) => ({ id: `novo-${i}`, ...l }));
        (banco[tabela] ??= []).push(...novas);
        return q;
      };
      q.single = async () => ({ data: linhas()[0] ?? null, error: null });
      q.maybeSingle = q.single;
      q.then = (certo: (v: unknown) => unknown) => Promise.resolve(resposta()).then(certo);
      return q;
    },
  } as never;
}

const agora = new Date("2027-01-12T15:00:00Z");
const ha = (h: number) => new Date(agora.getTime() - h * 3_600_000).toISOString();
const contato = { name: "Carlos Silva", display_name: null, is_personal: false, is_blocked: false, is_anonymized: false };
const conversa = (id: string, extra: Linha = {}) => ({ id, contact_id: `ct-${id}`, is_group: false, last_inbound_at: ha(60), last_outbound_at: ha(30), contacts: contato, ...extra });
const deps = () => ({}) as never;
let cfg: ConfigDoFollowup;
const preparar = (id = "a") => prepararSequencia(adminFalso(), cfg, { conversationId: id, userId: "eu", deps, agora });

beforeEach(() => {
  vi.clearAllMocks();
  banco = { conversations: [conversa("a")], organizations: [{ settings: {} }] };
  cfg = { ...configPadrao("org"), sequencia_horas: [24, 48], sequencia_textos: ["Oi, {nome}!", "Tudo certo?"] };
});

describe("prepararSequencia", () => {
  it("com textos fixos: troca o nome, marca os prazos e não chama a IA", async () => {
    const r = await preparar();
    expect(r).toMatchObject({ ok: true, mensagens: [{ ordem: 1, texto: "Oi, Carlos!", vence_em: agora.toISOString() }, { ordem: 2, vence_em: "2027-01-13T15:00:00.000Z" }] });
    expect(escreverSequencia).not.toHaveBeenCalled();
    expect(banco.followup_sequencias![0]).toMatchObject({ origem: "pessoa", escrita: "textos", criada_por: "eu" });
  });

  it("prazo sem texto fica de fora; nenhum texto é recusado", async () => {
    cfg.sequencia_textos = ["", "Tudo certo?"];
    expect(await preparar()).toMatchObject({ ok: true, mensagens: [{ ordem: 1, texto: "Tudo certo?" }] });
    banco.followup_sequencias = [];
    cfg.sequencia_textos = [];
    expect(await preparar()).toEqual({ ok: false, motivo: "sem_textos" });
  });

  it("com a IA: guarda os textos dela e a versão do playbook; recusa não grava nada", async () => {
    cfg.sequencia_com_ia = true;
    banco.messages = [{ body: "fica", revoked_at: null }, { body: "apagada", revoked_at: ha(1) }];
    vi.mocked(escreverSequencia).mockResolvedValueOnce({ ok: false, motivo: "preco" });
    expect(await preparar()).toEqual({ ok: false, motivo: "preco" });
    expect(banco.followup_sequencias ?? []).toEqual([]);
    vi.mocked(escreverSequencia).mockResolvedValueOnce({ ok: true, textos: ["Um, {nome}", "Dois"] });
    expect(await preparar()).toMatchObject({ ok: true, mensagens: [{ texto: "Um, Carlos" }, { texto: "Dois" }] });
    expect(banco.followup_sequencias![0]).toMatchObject({ escrita: "ia", playbook_versao: 7 });
    // A mensagem que o contato apagou não chega ao modelo.
    expect(vi.mocked(escreverSequencia).mock.calls[1]![1].mensagens).toMatchObject([{ body: "fica" }]);
  });

  it("recusa quem não deve receber", async () => {
    const casos: [string, () => void][] = [
      ["cliente_esperando", () => (banco.conversations = [conversa("a", { last_inbound_at: ha(1) })])],
      ["equipe_nao_falou", () => (banco.conversations = [conversa("a", { last_inbound_at: null, last_outbound_at: null })])],
      ["contato_fora", () => (banco.conversations = [conversa("a", { is_group: true })])],
      ["contato_fora", () => (banco.conversations = [conversa("a", { contacts: { ...contato, is_blocked: true } })])],
      ["ja_preparado", () => (banco.followup_sequencias = [{ conversation_id: "a", status: "ativa" }])],
      ["fluxo_automatico", () => (banco.followup_enrollments = [{ contact_id: "ct-a", status: "active" }])],
      ["ja_encerrado", () => (banco.situacoes_dos_contatos = [{ contact_id: "ct-a", situacao: "fechou" }])],
      ["nao_encontrada", () => (banco.conversations = [])],
    ];
    for (const [motivo, arrumar] of casos) {
      banco = { conversations: [conversa("a")], organizations: [{ settings: {} }] };
      arrumar();
      expect(await preparar(), motivo).toEqual({ ok: false, motivo });
    }
  });
});

describe("prepararSozinho", () => {
  const sozinho = () => prepararSozinho(adminFalso(), cfg, deps, agora);
  const orcamentos = (...ids: string[]) => (banco.situacoes_dos_contatos = ids.map((id) => ({ contact_id: `ct-${id}`, situacao: "orcamento_enviado" })));

  it("só quem recebeu orçamento e está calado há mais que o primeiro prazo, sem repetir", async () => {
    banco.conversations = [conversa("a"), conversa("b"), conversa("c", { last_outbound_at: ha(2) }), conversa("d", { last_inbound_at: ha(25) }), conversa("e")];
    orcamentos("a", "c", "d", "e");
    banco.followup_sequencias = [{ conversation_id: "e", status: "cancelada", origem: "pessoa", created_at: ha(20) }];
    expect(await sozinho()).toEqual({ preparados: 1, falhas: 0 });
    expect(banco.followup_sequencias!.filter((s) => s.origem === "sozinho").map((s) => s.conversation_id)).toEqual(["a"]);
  });

  it("conversa de conexão privada fica de fora", async () => {
    banco.channel_sessions = [{ id: "privada", is_private: true, integracoes_leem: false }, { id: "comum", is_private: false, integracoes_leem: true }];
    banco.conversations = [conversa("a", { channel_session_id: "privada" }), conversa("b", { channel_session_id: "comum" })];
    orcamentos("a", "b");
    expect(await sozinho()).toEqual({ preparados: 1, falhas: 0 });
    expect(banco.followup_sequencias!.map((s) => s.conversation_id)).toEqual(["b"]);
  });

  it("para no limite do dia e fora do horário comercial", async () => {
    orcamentos("a");
    banco.followup_sequencias = Array.from({ length: SOZINHO_POR_DIA }, (_, i) => ({ conversation_id: `x${i}`, origem: "sozinho", status: "ativa", created_at: ha(1) }));
    expect(await sozinho()).toEqual({ preparados: 0, falhas: 0 });
    banco.followup_sequencias = [];
    banco.organizations = [{ settings: { horario_comercial: { dias: [null, null, null, null, null, null, { abre: "09:00", fecha: "12:00" }], fecha_em_feriado: true, meta_minutos: 15 } } }];
    expect(await sozinho()).toEqual({ preparados: 0, falhas: 0 });
  });

  it("guarda a recusa da IA para não chamar de novo a cada hora", async () => {
    orcamentos("a");
    cfg.sequencia_com_ia = true;
    vi.mocked(escreverSequencia).mockResolvedValue({ ok: false, motivo: "link" });
    expect(await sozinho()).toEqual({ preparados: 0, falhas: 1 });
    expect(banco.followup_sequencias).toMatchObject([{ status: "cancelada", motivo: "escrita_recusada" }]);
    (banco.followup_sequencias![0] as Linha).created_at = agora.toISOString();
    await sozinho();
    expect(escreverSequencia).toHaveBeenCalledTimes(1);
  });
});

it("followupsPorMembro conta só o que vence até a hora dada, para quem responde pela conversa", async () => {
  const msg = (vence_em: string) => [{ id: "m", ordem: 1, apos_horas: 24, vence_em, texto: "x", status: "pendente" }];
  banco.conversations = [conversa("a", { assigned_to_user_id: null, channel_session_id: "canal" }), conversa("b", { assigned_to_user_id: null, channel_session_id: "canal" })];
  banco.followup_sequencias = [
    { id: "s1", conversation_id: "a", status: "ativa", mensagens: msg(ha(1)) },
    { id: "s2", conversation_id: "b", status: "ativa", mensagens: msg(ha(-48)) },
  ];
  const ana = { id: "ana", nome: "Ana", telefone: "+55", user_id: null, gestor: false, recebe_pendencias: true, conexoes: ["canal"] };
  const gil = { ...ana, id: "gil", gestor: true, conexoes: [] };
  expect([...(await followupsPorMembro(adminFalso(), "org", [ana, gil], agora.getTime()))]).toEqual([["ana", 1]]);
});
