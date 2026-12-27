/** O follow-up com sequência na tela: a pessoa lê, ajusta e envia; a configuração mantém prazo e texto juntos. */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { ConfigDaApi } from "@/components/followup-de-anuncios/api";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";

const api = vi.hoisted(() => ({ enviarFollowup: vi.fn(), pularFollowup: vi.fn(), cancelarFollowup: vi.fn(), prepararFollowup: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/components/followup-de-anuncios/api", async (original) => ({ ...(await original<object>()), api }));
vi.mock("sonner", () => ({ toast }));

import { ConfigDaSequencia } from "@/components/followup-de-anuncios/ConfigDaSequencia";
import { BotaoPreparar, MensagemDeHoje } from "@/components/followup-de-anuncios/FollowupPreparado";

const naTela = (ui: React.ReactNode) => render(<IdiomaProvider locale="pt-BR">{ui}</IdiomaProvider>);
const sequencia = { id: "s1", total: 6, mensagem: { id: "m2", ordem: 2, texto: "Oi, Maria" } } as never;

beforeEach(() => {
  vi.clearAllMocks();
  for (const f of Object.values(api)) f.mockResolvedValue({});
});
afterEach(() => cleanup());

it("envia o texto como a pessoa deixou, e só no clique", async () => {
  const aoMudar = vi.fn();
  naTela(<MensagemDeHoje sequencia={sequencia} aoMudar={aoMudar} />);
  fireEvent.change(screen.getByLabelText("Mensagem 2 de 6"), { target: { value: "Oi, Maria! Tudo bem?" } });
  expect(api.enviarFollowup).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
  await waitFor(() => expect(aoMudar).toHaveBeenCalledOnce());
  expect(api.enviarFollowup).toHaveBeenCalledWith("m2", "Oi, Maria! Tudo bem?");
});

it("texto vazio não sai, e pular e cancelar chamam a rota certa", async () => {
  naTela(<MensagemDeHoje sequencia={sequencia} aoMudar={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Mensagem 2 de 6"), { target: { value: "  " } });
  expect(screen.getByRole("button", { name: "Enviar" })).toHaveProperty("disabled", true);
  fireEvent.click(screen.getByRole("button", { name: "Pular esta" }));
  await waitFor(() => expect(api.pularFollowup).toHaveBeenCalledWith("m2"));
  await waitFor(() => expect(screen.getByRole("button", { name: "Cancelar follow-up" })).toHaveProperty("disabled", false));
  fireEvent.click(screen.getByRole("button", { name: "Cancelar follow-up" }));
  await waitFor(() => expect(api.cancelarFollowup).toHaveBeenCalledWith("s1"));
});

it("a recusa ao preparar aparece para a pessoa e a lista não recarrega", async () => {
  api.prepararFollowup.mockRejectedValue(new Error("O cliente está esperando resposta."));
  const aoMudar = vi.fn();
  naTela(<BotaoPreparar conversationId="c1" aoMudar={aoMudar} />);
  fireEvent.click(screen.getByRole("button", { name: "Preparar follow-up" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("O cliente está esperando resposta."));
  expect(aoMudar).not.toHaveBeenCalled();
});

it("tirar um prazo tira o texto dele, e com a IA os textos somem da tela", () => {
  const c = { sequencia_horas: [24, 48, 72], sequencia_textos: ["um", "dois", "três"], sequencia_com_ia: false, preparar_sozinho: false } as ConfigDaApi;
  const setC = vi.fn();
  naTela(<ConfigDaSequencia c={c} setC={setC} />);
  fireEvent.click(screen.getAllByRole("button", { name: "Tirar" })[1]!);
  expect(setC).toHaveBeenCalledWith({ ...c, sequencia_horas: [24, 72], sequencia_textos: ["um", "três"] });
  cleanup();
  naTela(<ConfigDaSequencia c={{ ...c, sequencia_com_ia: true }} setC={setC} />);
  expect(screen.queryByLabelText("Texto da mensagem 1")).toBeNull();
});
