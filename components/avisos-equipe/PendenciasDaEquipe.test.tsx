// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PendenciasDaEquipe } from "./PendenciasDaEquipe";
import { api, type PainelDePendencias } from "./api";

const painel = (extra: Partial<PainelDePendencias> = {}): PainelDePendencias => ({
  config: { ativo: false, channel_session_id: "canal", sem_resposta: true, abertura: true, resumo_do_gestor: true },
  meta_minutos: 15,
  canais: [{ id: "canal", nome: "Anywhere", conectada: true, envia: true }],
  usuarios: [{ id: "u-ana", nome: "Ana Souza" }],
  membros: [{ id: "ana", nome: "Ana", telefone: "+5562981890001", user_id: null, gestor: false, recebe_pendencias: false, conexoes: ["canal", "arquivada"] }],
  envios: [],
  ...extra,
});

beforeEach(() => {
  vi.spyOn(api, "salvarPendencias").mockResolvedValue({ salvo: true });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("PendenciasDaEquipe", () => {
  it("liga, marca quem recebe e salva sem a conexão que não existe mais", async () => {
    vi.spyOn(api, "pendencias").mockResolvedValue(painel());
    render(<PendenciasDaEquipe aoIrParaEquipe={() => {}} />);
    fireEvent.click(await screen.findByLabelText("Avisar a equipe das pendências pelo WhatsApp"));
    expect(screen.getByText("Ninguém está marcado para receber: nenhum aviso vai sair.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Recebe avisos"));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(api.salvarPendencias).toHaveBeenCalled());
    expect(vi.mocked(api.salvarPendencias).mock.calls[0]![0]).toMatchObject({
      ativo: true,
      channel_session_id: "canal",
      membros: [{ id: "ana", recebe_pendencias: true, conexoes: ["canal"] }],
    });
  });

  it("sem horário comercial, diz que nada sai e aponta onde preencher", async () => {
    vi.spyOn(api, "pendencias").mockResolvedValue(painel({ meta_minutos: null }));
    render(<PendenciasDaEquipe aoIrParaEquipe={() => {}} />);
    const link = await screen.findByRole("link", { name: "Preencher em Configurações › Atendimento" });
    expect(link.getAttribute("href")).toBe("/app/settings/atendimento");
  });

  it("sem equipe cadastrada, leva para a aba Equipe", async () => {
    const ir = vi.fn();
    vi.spyOn(api, "pendencias").mockResolvedValue(painel({ membros: [] }));
    render(<PendenciasDaEquipe aoIrParaEquipe={ir} />);
    fireEvent.click(await screen.findByRole("button", { name: "Ir para Equipe" }));
    expect(ir).toHaveBeenCalled();
  });
});
