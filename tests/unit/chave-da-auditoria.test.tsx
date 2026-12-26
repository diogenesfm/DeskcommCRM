/**
 * A chave "Auditoria semanal" na aba Auditoria do follow-up.
 *
 * A auditoria já podia ser ligada e desligada em Configurar, mas quem abre a
 * aba Auditoria não a encontrava. A chave da aba grava a MESMA configuração
 * (PUT /followup-de-anuncios/config, só admin): muda só `auditoria_ativa` e
 * devolve o resto como estava. Quem não é admin vê a situação, sem mexer.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import type { ConfigDaApi } from "@/components/followup-de-anuncios/api";

const salvarConfig = vi.hoisted(() => vi.fn());
vi.mock("@/components/followup-de-anuncios/api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  api: { salvarConfig },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ChaveDaAuditoria } from "@/components/followup-de-anuncios/ChaveDaAuditoria";

const CONFIG: ConfigDaApi = {
  organization_id: "org",
  dias_para_sair: 15,
  horas_para_retomar: 20,
  texto_de_retomada: "Oi {nome}",
  leitura_automatica: true,
  mover_no_funil: false,
  auditoria_ativa: true,
  auditoria_dia: 3,
  auditoria_origens: "todos",
  ultima_auditoria: "2026-12-21",
  tz: "America/Sao_Paulo",
  sequencia_horas: [24, 48],
  sequencia_textos: ["Oi, {nome}!"],
  sequencia_com_ia: false,
  preparar_sozinho: false,
  pode_editar: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  salvarConfig.mockResolvedValue({ salvo: true });
});
afterEach(() => cleanup());

function mostrar(config: ConfigDaApi, aoSalvar = vi.fn()) {
  render(
    <IdiomaProvider locale="pt-BR">
      <ChaveDaAuditoria config={config} aoSalvar={aoSalvar} />
    </IdiomaProvider>,
  );
  return aoSalvar;
}

it("o admin desliga a auditoria semanal e o resto da configuração vai como estava", async () => {
  const aoSalvar = mostrar(CONFIG);

  fireEvent.click(screen.getByRole("switch", { name: "Auditoria semanal" }));

  await waitFor(() => expect(aoSalvar).toHaveBeenCalledWith({ ...CONFIG, auditoria_ativa: false }));
  expect(salvarConfig).toHaveBeenCalledWith({
    dias_para_sair: 15,
    horas_para_retomar: 20,
    texto_de_retomada: "Oi {nome}",
    leitura_automatica: true,
    mover_no_funil: false,
    auditoria_ativa: false,
    auditoria_dia: 3,
    auditoria_origens: "todos",
    sequencia_horas: [24, 48],
    sequencia_textos: ["Oi, {nome}!", ""],
    sequencia_com_ia: false,
    preparar_sozinho: false,
  });
});

it("quando o servidor recusa, a chave volta ao que era", async () => {
  salvarConfig.mockRejectedValueOnce(new Error("Sem permissão."));
  const aoSalvar = mostrar(CONFIG);

  fireEvent.click(screen.getByRole("switch", { name: "Auditoria semanal" }));

  await waitFor(() => expect(salvarConfig).toHaveBeenCalled());
  expect(aoSalvar).not.toHaveBeenCalled();
  expect(screen.getByRole("switch", { name: "Auditoria semanal" })).toHaveAttribute("aria-checked", "true");
});

it("quem não é admin vê a situação e não consegue mexer", () => {
  mostrar({ ...CONFIG, auditoria_ativa: false, pode_editar: false });

  const chave = screen.getByRole("switch", { name: "Auditoria semanal" });
  expect(chave).toBeDisabled();
  expect(chave).toHaveAttribute("aria-checked", "false");
  expect(screen.getByText("Só o administrador liga ou desliga a auditoria.")).toBeInTheDocument();
});
