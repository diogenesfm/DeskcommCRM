import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const acao = vi.hoisted(() => vi.fn());
vi.mock("@/app/actions/settings/updateModuloDaEmpresa", () => ({ updateModuloDaEmpresa: acao }));

import { resolverNegocio } from "@/lib/instalacao/modulos-de-negocio";

import { ModulosDeNegocio } from "./_modulos-de-negocio";

const abrir = (...ligados: string[]) =>
  render(<ModulosDeNegocio empresaId="org-1" inicial={resolverNegocio(ligados.map((modulo) => ({ modulo, estado: "ligado" })))} />);
const chave = (name: string) => screen.getByRole("switch", { name });

beforeEach(() => {
  acao.mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ModulosDeNegocio", () => {
  it("começa desligado, com as funções travadas, e liga na hora", async () => {
    abrir();
    expect(chave("Assistência Técnica")).not.toBeChecked();
    expect(chave("Renovações")).toBeDisabled();
    fireEvent.click(chave("Assistência Técnica"));
    await waitFor(() => expect(acao).toHaveBeenCalledWith({ organizationId: "org-1", modulo: "assistencia_tecnica", estado: "ligado" }));
    await waitFor(() => expect(chave("Renovações")).toBeEnabled());
  });

  it("desligar a agenda pede confirmação, e cancelar não grava", async () => {
    abrir("gestao_clinica");
    fireEvent.click(chave("Gestão de Clínica"));
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
    expect(acao).not.toHaveBeenCalled();
    fireEvent.click(chave("Agenda com o Elemental Clinic"));
    fireEvent.click(await screen.findByRole("button", { name: "Desligar" }));
    await waitFor(() => expect(acao).toHaveBeenCalledWith({ organizationId: "org-1", modulo: "agenda_da_clinica", estado: "desligado" }));
  });

  it("gravação recusada volta o interruptor e avisa", async () => {
    acao.mockResolvedValue({ ok: false, error: "write_failed" });
    abrir("assistencia_tecnica");
    fireEvent.click(chave("Renovações"));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(chave("Renovações")).toBeChecked();
  });
});
