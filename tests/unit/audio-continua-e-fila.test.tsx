import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AudioPlayer } from "@/components/inbox/media/AudioPlayer";
import { BarraDeAudio, proximoAudio } from "@/components/inbox/media/BarraDeAudio";
import * as tocador from "@/lib/inbox/tocador-de-audio";
import type { Message } from "@/lib/types/messaging";

const msg = (id: string, type: string, minuto: number) =>
  ({
    id, type, conversation_id: "c1", media_mime: "audio/mpeg", revoked_at: null,
    sent_at: `2026-12-18T10:${String(minuto).padStart(2, "0")}:00Z`, created_at: "2026-12-18T10:00:00Z",
  }) as unknown as Message;
// O cache guarda a página mais nova primeiro.
const FIO = { pages: [{ data: [msg("a3", "audio", 5)] }, { data: [msg("a1", "audio", 1), msg("r", "reaction", 2), msg("a2", "audio", 3), msg("t", "text", 4)] }], pageParams: [] };

/** O elemento do tocador nunca entra na página: guardo o que ele tocou. */
let tocou: Array<{ src: string; el: HTMLMediaElement }> = [];

beforeEach(() => {
  tocou = [];
  window.localStorage.clear();
  tocador.definirSequencia(true);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    if (this.getAttribute("src")) tocou.push({ src: this.getAttribute("src")!, el: this });
    return Promise.resolve();
  });
  // O jsdom responde "" (não toca nada), e o tocador iria buscar a cópia convertida.
  vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("maybe");
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  act(() => tocador.parar());
  vi.restoreAllMocks();
});

function Tela({ aberta, abrir = () => {} }: { aberta: "c1" | "c2"; abrir?: (id: string) => void }) {
  return (
    <>
      <BarraDeAudio conversaAberta={aberta === "c1" ? { id: "c1", nome: "Ana" } : { id: "c2", nome: "Beto" }} onAbrirConversa={abrir} />
      {aberta === "c1" ? <AudioPlayer messageId="a1" conversationId="c1" isOutbound={false} mime="audio/mpeg" /> : null}
    </>
  );
}

function montar(abrir?: (id: string) => void) {
  const qc = new QueryClient();
  qc.setQueryData(["messages", "c1"], FIO);
  const el = (aberta: "c1" | "c2") => (
    <QueryClientProvider client={qc}>
      <Tela aberta={aberta} abrir={abrir} />
    </QueryClientProvider>
  );
  const tela = render(el("c1"));
  return { ...tela, ir: (aberta: "c1" | "c2") => tela.rerender(el(aberta)) };
}

describe("o áudio continua ao trocar de conversa", () => {
  it("mostra a barra na outra conversa, e o clique volta para a do áudio", async () => {
    const abrir = vi.fn();
    const { ir } = montar(abrir);
    fireEvent.click(screen.getByRole("button", { name: "Reproduzir áudio" }));
    await screen.findByRole("button", { name: "Pausar áudio" });
    expect(screen.queryByTestId("barra-de-audio")).toBeNull();

    ir("c2");
    expect(screen.getByTestId("barra-de-audio")).toBeTruthy();
    expect(tocou.at(-1)!.src).toContain("a1");
    expect(tocou.at(-1)!.el.isConnected).toBe(false);
    fireEvent.click(screen.getByText("Ana"));
    expect(abrir).toHaveBeenCalledWith("c1");

    // De volta, o balão controla o mesmo áudio e a barra some.
    ir("c1");
    expect(screen.queryByTestId("barra-de-audio")).toBeNull();
    expect(screen.getByRole("button", { name: "Pausar áudio" })).toBeTruthy();
  });

  it("áudio parado não vira barra, e fechar a barra para o áudio", async () => {
    const { ir } = montar();
    ir("c2");
    expect(screen.queryByTestId("barra-de-audio")).toBeNull();
    ir("c1");
    fireEvent.click(screen.getByRole("button", { name: "Reproduzir áudio" }));
    await screen.findByRole("button", { name: "Pausar áudio" });
    ir("c2");
    fireEvent.click(screen.getByRole("button", { name: "Fechar áudio" }));
    expect(screen.queryByTestId("barra-de-audio")).toBeNull();
    expect(tocador.lerEstado()).toBeNull();
  });
});

describe("a sequência de áudios", () => {
  it("o próximo é o áudio seguinte; outra mensagem no meio encerra", () => {
    const todas = FIO.pages.flatMap((p) => p.data);
    expect(proximoAudio(todas, "a1")?.id).toBe("a2");
    expect(proximoAudio(todas, "a2")).toBeNull();
    expect(proximoAudio(todas, "a3")).toBeNull();
  });

  it("ao terminar, o seguinte toca sozinho", async () => {
    const { container } = montar();
    fireEvent.click(screen.getByRole("button", { name: "Reproduzir áudio" }));
    await screen.findByRole("button", { name: "Pausar áudio" });
    fireEvent.ended(container.querySelector("audio")!);
    await waitFor(() => expect(tocou.at(-1)!.src).toContain("a2"));
    expect(tocador.lerEstado()?.id).toBe("a2");
    fireEvent.ended(tocou.at(-1)!.el);
    expect(tocador.lerEstado()).toBeNull();
  });

  it("desligada, para no primeiro", async () => {
    act(() => tocador.definirSequencia(false));
    const { container } = montar();
    fireEvent.click(screen.getByRole("button", { name: "Reproduzir áudio" }));
    await screen.findByRole("button", { name: "Pausar áudio" });
    fireEvent.ended(container.querySelector("audio")!);
    expect(tocador.lerEstado()).toBeNull();
  });
});
