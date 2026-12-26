import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { DocumentCard } from "./DocumentCard";

/** O PDF sobre a conversa (docs/specs/acoes-da-mensagem.md). */
const criar = vi.fn((_b: Blob) => "blob:pdf");
const soltar = vi.fn();
const buscar = vi.fn();

const leitor = (tem: boolean) =>
  Object.defineProperty(navigator, "pdfViewerEnabled", { configurable: true, value: tem });

beforeEach(() => {
  leitor(true);
  criar.mockClear();
  soltar.mockClear();
  buscar.mockReset().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) });
  vi.stubGlobal("fetch", buscar);
  URL.createObjectURL = criar as typeof URL.createObjectURL;
  URL.revokeObjectURL = soltar;
});
afterEach(() => vi.unstubAllGlobals());

const montar = (mime = "application/pdf") =>
  render(<DocumentCard messageId="m5" mime={mime} sizeBytes={10} storagePath="o/c/m5" fileName="contrato" isOutbound={false} />);
const cartao = () => screen.getAllByRole("link")[0]!;

it("abre o PDF na conversa, sempre com o tipo PDF, e solta o endereço ao fechar", async () => {
  montar();
  expect(fireEvent.click(cartao())).toBe(false);
  await waitFor(() => expect(document.querySelector("iframe")).toHaveAttribute("src", "blob:pdf"));
  expect(buscar.mock.calls[0]?.[0]).toBe("/api/v1/messages/m5/media");
  expect(criar.mock.calls[0]?.[0].type).toBe("application/pdf");
  expect(screen.getByRole("link", { name: "Abrir em outra aba" })).toHaveAttribute("href", "/api/v1/messages/m5/media");
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() => expect(soltar).toHaveBeenCalledWith("blob:pdf"));
});

it("falhou: diz o que fazer, sem moldura vazia", async () => {
  buscar.mockResolvedValue({ ok: false, status: 404 });
  montar();
  fireEvent.click(cartao());
  expect(await screen.findByRole("alert")).toHaveTextContent("Abra em outra aba ou baixe");
  expect(document.querySelector("iframe")).toBeNull();
});

it("Ctrl+clique, navegador sem leitor e outros documentos seguem como link", () => {
  const { unmount } = montar();
  expect(fireEvent.click(cartao(), { ctrlKey: true })).toBe(true);
  leitor(false);
  expect(fireEvent.click(cartao())).toBe(true);
  unmount();
  leitor(true);
  montar("application/zip");
  expect(fireEvent.click(cartao())).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
});
