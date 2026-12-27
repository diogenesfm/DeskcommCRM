import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { ApiError } from "@/lib/api/types";
import { requireRole } from "@/lib/auth/require-role";
import { encerrarFollowups } from "@/lib/followup-de-anuncios/sequencia-banco";
import { podeAgirNaConversa } from "@/lib/followup-de-anuncios/visibilidade";
import { createAdminClient } from "@/lib/supabase/admin";

import { POST } from "./route";

vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/inbox/assumir-conversa-apos-envio", () => ({ assumirConversaAposEnvio: vi.fn(async () => undefined) }));
vi.mock("@/lib/followup-de-anuncios/config", () => ({ lerConfig: vi.fn(async () => ({ tz: "America/Sao_Paulo" })) }));
vi.mock("@/lib/followup-de-anuncios/visibilidade", () => ({ podeAgirNaConversa: vi.fn() }));
vi.mock("@/lib/followup-de-anuncios/sequencia-banco", () => ({ encerrarFollowups: vi.fn(), relogioDaEmpresa: vi.fn(async () => null) }));

const CONVERSA = "44444444-4444-4444-8444-444444444444";
const UM = "11111111-1111-4111-8111-111111111111";
const DOIS = "22222222-2222-4222-8222-222222222222";
const passado = new Date(Date.now() - 3_600_000).toISOString();

type Msg = { id: string; ordem: number; apos_horas: number; vence_em: string; texto: string; status: string };
let sequencia: { id: string; conversation_id: string; status: string; motivo: string | null; mensagens: Msg[] };
let reservaLivre: boolean;
let reservaCaiu: boolean;
let escritas: { tabela: string; dados: Record<string, unknown> }[];

function adminFalso() {
  return {
    from: (tabela: string) => {
      let dados: Record<string, unknown> | null = null;
      const q: Record<string, unknown> = {};
      for (const m of ["eq", "or", "select"]) q[m] = () => q;
      q.update = (d: Record<string, unknown>) => {
        dados = d;
        escritas.push({ tabela, dados: d });
        return q;
      };
      q.maybeSingle = async () => ({ data: { sequencia }, error: null });
      q.then = (certo: (v: unknown) => unknown) =>
        Promise.resolve({ data: (dados?.status === "enviando" && !reservaLivre) || (reservaCaiu && dados?.status === "enviada" && "texto" in dados) ? [] : [{ id: UM }], error: null }).then(certo);
      return q;
    },
  };
}

const post = (corpo: unknown, id = UM) =>
  POST(new NextRequest("http://x/y", { method: "POST", body: JSON.stringify(corpo), headers: { "Content-Type": "application/json" } }), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  escritas = [];
  reservaLivre = true;
  reservaCaiu = false;
  sequencia = {
    id: "s1",
    conversation_id: CONVERSA,
    status: "ativa",
    motivo: null,
    mensagens: [
      { id: UM, ordem: 1, apos_horas: 24, vence_em: passado, texto: "Oi", status: "pendente" },
      { id: DOIS, ordem: 2, apos_horas: 48, vence_em: passado, texto: "Oi de novo", status: "pendente" },
    ],
  };
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user: { id: "eu" }, org: { orgId: "org", role: "agent" } } as never);
  vi.mocked(createAdminClient).mockReturnValue(adminFalso() as never);
  vi.mocked(podeAgirNaConversa).mockResolvedValue(true);
  vi.mocked(encerrarFollowups).mockResolvedValue(0);
  vi.mocked(sendMessageHandler).mockResolvedValue({ status: "sent", conversation_id: CONVERSA } as never);
});

describe("POST da mensagem do follow-up", () => {
  it("envia o texto ajustado como a pessoa, com o id da mensagem, e empurra a próxima", async () => {
    const r = await post({ acao: "enviar", texto: "Oi, ajustado" });
    expect(r.status).toBe(200);
    const [, ctx, corpo] = vi.mocked(sendMessageHandler).mock.calls[0]!;
    expect(ctx).toMatchObject({ actor: { type: "user", id: "eu" }, internalMessageId: UM });
    expect(corpo).toMatchObject({ conversation_id: CONVERSA, type: "text", body: "Oi, ajustado" });
    expect(escritas.map((e) => e.dados.status)).toEqual(["enviando", "enviada", undefined]);
    const proxima = Date.parse(String(escritas[2]!.dados.vence_em));
    expect(proxima - Date.now()).toBeGreaterThan(23 * 3_600_000);
  });

  it("outro envio em andamento não vira segunda mensagem", async () => {
    reservaLivre = false;
    expect((await post({ acao: "enviar", texto: "Oi" })).status).toBe(409);
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("cliente respondeu depois que a lista abriu: não envia", async () => {
    vi.mocked(encerrarFollowups).mockImplementation(async () => {
      sequencia = { ...sequencia, status: "cancelada", motivo: "cliente_respondeu", mensagens: sequencia.mensagens.map((m) => ({ ...m, status: "cancelada" })) };
      return 1;
    });
    const r = await post({ acao: "enviar", texto: "Oi" });
    expect(r.status).toBe(409);
    expect(JSON.stringify(await r.json())).toContain("O cliente respondeu");
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("conversa que a pessoa não pode abrir responde como inexistente", async () => {
    vi.mocked(podeAgirNaConversa).mockResolvedValue(false);
    expect((await post({ acao: "enviar", texto: "Oi" })).status).toBe(404);
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("sem permissão de responder pela conexão, não envia nem pula", async () => {
    vi.mocked(podeAgirNaConversa).mockRejectedValue(new ApiError(403, "sem_permissao_de_resposta", undefined, "r", "Sem permissão."));
    expect((await post({ acao: "pular" })).status).toBe(403);
    expect((await post({ acao: "enviar", texto: "Oi" })).status).toBe(403);
    expect(escritas).toEqual([]);
  });

  it("contato anonimizado durante o envio: registra que saiu, sem regravar o texto", async () => {
    reservaCaiu = true;
    vi.mocked(sendMessageHandler).mockResolvedValue({ id: UM, conversation_id: CONVERSA, status: "sent" } as never);
    expect((await post({ acao: "enviar", texto: "Oi, Maria" })).status).toBe(200);
    const registro = escritas.filter((e) => e.dados.status === "enviada").at(-1)!;
    expect(registro.dados).toMatchObject({ enviada_por: "eu" });
    expect(registro.dados).not.toHaveProperty("texto");
  });

  it("envio que falhou volta para a fila com outro id e o texto ajustado", async () => {
    vi.mocked(sendMessageHandler).mockResolvedValue({ status: "failed", conversation_id: CONVERSA } as never);
    expect((await post({ acao: "enviar", texto: "Novo" })).status).toBe(422);
    const volta = escritas.at(-1)!.dados;
    expect(volta).toMatchObject({ status: "pendente", texto: "Novo" });
    expect(volta.id).not.toBe(UM);
  });

  it("recusa do envio devolve a mensagem e a explicação", async () => {
    vi.mocked(sendMessageHandler).mockRejectedValue(new ApiError(403, "forbidden", undefined, "r", "Contato bloqueado."));
    expect((await post({ acao: "enviar", texto: "Oi" })).status).toBe(403);
    expect(escritas.at(-1)!.dados).toEqual({ status: "pendente" });
  });

  it("não pula a ordem, e pular a última conclui a sequência", async () => {
    expect((await post({ acao: "pular" }, DOIS)).status).toBe(409);
    sequencia.mensagens[0]!.status = "enviada";
    expect((await post({ acao: "pular" }, DOIS)).status).toBe(200);
    expect(escritas.map((e) => e.dados.status)).toEqual(["pulada", "concluida"]);
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });
});
