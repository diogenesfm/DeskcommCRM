/**
 * A janela "Aparência" no card de cada número em Conexões
 * (docs/specs/cor-e-logo-do-canal.md): cor em #RRGGBB ou nenhuma, e logo
 * PNG/JPG enviado, trocado ou removido.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./encaixar-logo", () => ({
  encaixarLogo: vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" })),
}));

import { AparenciaDoCanal } from "./AparenciaDoCanal";

const CANAL = "22222222-2222-4222-8222-222222222222";
const fetchMock = vi.fn();
const onSaved = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  onSaved.mockReset();
  fetchMock.mockImplementation(() =>
    Promise.resolve(new Response(JSON.stringify({ data: {} }), { status: 200 })),
  );
  vi.stubGlobal("fetch", fetchMock);
});

function abrir(props: { cor?: string | null; logoCaminho?: string | null } = {}) {
  render(
    <AparenciaDoCanal
      channelId={CANAL}
      cor={props.cor ?? null}
      logoCaminho={props.logoCaminho ?? null}
      onSaved={onSaved}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Aparência" }));
}

function chamada(i = 0): { url: string; metodo: string; corpo: unknown } {
  const [url, init] = fetchMock.mock.calls[i] as [string, RequestInit | undefined];
  return { url: String(url), metodo: init?.method ?? "GET", corpo: init?.body };
}

describe("AparenciaDoCanal", () => {
  it("salva a cor digitada no canal", async () => {
    abrir();
    fireEvent.change(screen.getByLabelText("Cor em hexadecimal"), { target: { value: "#12AB34" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar cor" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const { url, metodo, corpo } = chamada();
    expect(url).toContain(`/api/v1/channel-sessions/${CANAL}/aparencia`);
    expect(metodo).toBe("PATCH");
    expect(JSON.parse(String(corpo))).toEqual({ cor: "#12ab34" });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("cor fora de #RRGGBB não deixa salvar", () => {
    abrir();
    fireEvent.change(screen.getByLabelText("Cor em hexadecimal"), { target: { value: "vermelho" } });
    expect(screen.getByRole("button", { name: "Salvar cor" })).toBeDisabled();
  });

  it("Sem cor volta ao visual de sempre", async () => {
    abrir({ cor: "#123456" });
    fireEvent.click(screen.getByRole("button", { name: "Sem cor" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(String(chamada().corpo))).toEqual({ cor: null });
  });

  it("envia o logo escolhido para a rota do canal", async () => {
    abrir();
    const arquivo = new File([new Uint8Array([0x89, 0x50])], "logo.png", { type: "image/png" });
    fireEvent.change(screen.getByTestId("entrada-do-logo-do-canal"), { target: { files: [arquivo] } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const { url, metodo, corpo } = chamada();
    expect(url).toBe(`/api/v1/channel-sessions/${CANAL}/logo`);
    expect(metodo).toBe("POST");
    expect(corpo).toBeInstanceOf(FormData);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("sem logo, não há o botão Remover logo", async () => {
    abrir();
    expect(screen.queryByRole("button", { name: "Remover logo" })).toBeNull();
  });

  it("com logo: Remover logo chama DELETE", async () => {
    abrir({ logoCaminho: "11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.png" });
    fireEvent.click(screen.getByRole("button", { name: "Remover logo" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const { url, metodo } = chamada();
    expect(url).toBe(`/api/v1/channel-sessions/${CANAL}/logo`);
    expect(metodo).toBe("DELETE");
  });
});
