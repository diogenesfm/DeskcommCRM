/**
 * FORMULÁRIO DE AGENDAMENTO: atalhos de data e hora e barra de formatação.
 *
 * Mede pela tela, como a pessoa usa: abre "Adicionar", clica nos atalhos e
 * confere o que caiu nos campos `date`/`time`; seleciona texto, clica em
 * Negrito e numera linhas, e confere o texto que vai para o corpo da mensagem
 * (as marcas do WhatsApp, não HTML). O corpo enviado ao servidor também é
 * medido: a formatação chega como texto.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const post = vi.fn(async (..._args: unknown[]) => ({}));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(async () => ({ data: [] })),
    post: (...args: unknown[]) => post(...args),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

import { MensagensAgendadasBotao } from "./MensagensAgendadas";

function abrirFormulario() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MensagensAgendadasBotao conversationId="c-1" aberto onAbertoChange={() => {}} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Adicionar/ }));
}

const campo = (id: string) => document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement;

describe("atalhos de data e hora no agendamento", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 8, 14, 30, 0)); // 08/12/2026 14:30 local
  });
  afterEach(() => vi.useRealTimers());

  it("agendamento novo já vem com hoje e daqui 5 minutos", () => {
    abrirFormulario();
    expect([campo("ag-data").value, campo("ag-hora").value]).toEqual(["2026-12-08", "14:35"]);
  });

  it("Amanhã, Próxima segunda e Próxima semana preenchem a data e mantêm a hora", () => {
    abrirFormulario();
    fireEvent.change(campo("ag-hora"), { target: { value: "10:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Amanhã" }));
    expect(campo("ag-data").value).toBe("2026-12-09");
    fireEvent.click(screen.getByRole("button", { name: "Próxima segunda" }));
    expect(campo("ag-data").value).toBe("2026-12-14");
    fireEvent.click(screen.getByRole("button", { name: "Próxima semana" }));
    expect(campo("ag-data").value).toBe("2026-12-15");
    expect(campo("ag-hora").value).toBe("10:00");
  });

  it("Daqui 15min, 30min, 1h, Amanhã às 9h e Próximo dia útil às 9h preenchem data e hora", () => {
    abrirFormulario();
    fireEvent.click(screen.getByRole("button", { name: "Daqui 15min" }));
    expect([campo("ag-data").value, campo("ag-hora").value]).toEqual(["2026-12-08", "14:45"]);
    fireEvent.click(screen.getByRole("button", { name: "Daqui 30min" }));
    expect([campo("ag-data").value, campo("ag-hora").value]).toEqual(["2026-12-08", "15:00"]);
    fireEvent.click(screen.getByRole("button", { name: "Daqui 1h" }));
    expect([campo("ag-data").value, campo("ag-hora").value]).toEqual(["2026-12-08", "15:30"]);
    fireEvent.click(screen.getByRole("button", { name: "Amanhã às 9h" }));
    expect([campo("ag-data").value, campo("ag-hora").value]).toEqual(["2026-12-09", "09:00"]);
    fireEvent.click(screen.getByRole("button", { name: "Próximo dia útil às 9h" }));
    expect([campo("ag-data").value, campo("ag-hora").value]).toEqual(["2026-12-09", "09:00"]);
  });
});

describe("barra de formatação do agendamento", () => {
  beforeEach(() => {
    post.mockClear();
    // A barra devolve o foco no próximo quadro; no teste, já.
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("negrito envolve a seleção com asteriscos e Ctrl+I põe itálico", () => {
    abrirFormulario();
    const texto = campo("ag-texto") as HTMLTextAreaElement;
    fireEvent.change(texto, { target: { value: "Olá mundo" } });
    texto.setSelectionRange(4, 9);
    fireEvent.click(screen.getByRole("button", { name: "Negrito (Ctrl+B)" }));
    expect(texto.value).toBe("Olá *mundo*");

    texto.setSelectionRange(0, 3);
    fireEvent.keyDown(texto, { key: "i", ctrlKey: true });
    expect(texto.value).toBe("_Olá_ *mundo*");
  });

  it("lista numerada numera cada linha, e o texto formatado é o que vai ao servidor", async () => {
    abrirFormulario();
    const texto = campo("ag-texto") as HTMLTextAreaElement;
    fireEvent.change(texto, { target: { value: "pão\nleite" } });
    texto.setSelectionRange(0, texto.value.length);
    fireEvent.click(screen.getByRole("button", { name: "Lista numerada" }));
    expect(texto.value).toBe("1. pão\n2. leite");

    fireEvent.change(campo("ag-data"), { target: { value: "2099-01-01" } });
    fireEvent.change(campo("ag-hora"), { target: { value: "09:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar" }));
    await vi.waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]![1]).toMatchObject({ body: "1. pão\n2. leite", inicio_local: "2099-01-01T09:00" });
  });

  it("não oferece sublinhado: o WhatsApp não tem", () => {
    abrirFormulario();
    expect(screen.queryByRole("button", { name: /Sublinhado/i })).toBeNull();
    expect(screen.getByRole("toolbar", { name: "Formatação da mensagem" })).toBeTruthy();
  });
});

describe("anexos no agendamento", () => {
  const subida = vi.fn(async (_url: string, opcoes: { body: FormData }) => {
    const arquivo = opcoes.body.get("file") as File;
    return Response.json({ data: { path: `org/avisos/${arquivo.name}`, tipo: arquivo.type.startsWith("audio") ? "audio" : "image", mime: arquivo.type, nome: arquivo.name, tamanho: 3 } });
  });
  const arquivo = (nome: string, type = "image/png") => new File(["abc"], nome, { type });
  const escolher = (...files: File[]) => fireEvent.change(screen.getByTestId("ag-arquivo"), { target: { files } });
  const criar = () => fireEvent.click(screen.getByRole("button", { name: "Criar" }));

  beforeEach(() => {
    post.mockClear();
    subida.mockClear();
    vi.stubGlobal("fetch", subida);
    abrirFormulario();
    fireEvent.click(screen.getByRole("button", { name: "Próxima semana" }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("vários de uma vez, na ordem; tira um e agenda os outros, mesmo sem texto", async () => {
    escolher(arquivo("a.png"), arquivo("b.png"), arquivo("c.png"));
    await vi.waitFor(() => expect(screen.getAllByTestId("ag-anexo")).toHaveLength(3));
    fireEvent.click(screen.getByRole("button", { name: "Remover anexo: b.png" }));
    criar();
    await vi.waitFor(() => expect(post).toHaveBeenCalledOnce());
    const corpo = post.mock.calls[0]![1] as { body: string; midias: Array<{ nome: string }> };
    expect(corpo.midias.map((m) => m.nome)).toEqual(["a.png", "c.png"]);
  });

  it("passa de 10: sobem só os que cabem e o botão fecha", async () => {
    escolher(...Array.from({ length: 12 }, (_, i) => arquivo(`${i}.png`)));
    await vi.waitFor(() => expect(screen.getAllByTestId("ag-anexo")).toHaveLength(10));
    expect(subida).toHaveBeenCalledTimes(10);
    expect((screen.getByTestId("ag-anexar") as HTMLButtonElement).disabled).toBe(true);
  });
});
