// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const patch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ apiClient: { patch } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import type { HorarioComercial } from "@/lib/horario-comercial/horario";
import { HorarioComercialForm } from "./_horarioComercial";

const DIA = { abre: "09:00", fecha: "18:00" };
const INICIAL: HorarioComercial = {
  dias: [null, DIA, DIA, DIA, DIA, DIA, null],
  fecha_em_feriado: true,
  meta_minutos: 15,
};

afterEach(() => {
  cleanup();
  patch.mockReset();
});

describe("recesso no horário comercial", () => {
  it("só salva o período com as duas datas em ordem", async () => {
    patch.mockResolvedValue({});
    render(<HorarioComercialForm inicial={INICIAL} idioma="pt-BR" podeMudar />);
    const salvar = screen.getByRole("button", { name: "Salvar horário" }) as HTMLButtonElement;
    fireEvent.click(screen.getByRole("button", { name: "Adicionar período fechado" }));
    expect(salvar.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Período fechado 1: primeiro dia"), { target: { value: "2026-12-24" } });
    fireEvent.change(screen.getByLabelText("Período fechado 1: último dia"), { target: { value: "2026-12-01" } });
    expect(salvar.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Período fechado 1: último dia"), { target: { value: "2027-01-03" } });
    expect(salvar.disabled).toBe(false);
    fireEvent.click(salvar);
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch.mock.calls[0]?.[1]).toEqual({ ...INICIAL, periodos_fechados: [{ de: "2026-12-24", ate: "2027-01-03" }] });
  });

  it("mostra o período salvo, e quem não administra não o remove", () => {
    const inicial = { ...INICIAL, periodos_fechados: [{ de: "2026-12-24", ate: "2027-01-03" }] };
    render(<HorarioComercialForm inicial={inicial} idioma="pt-BR" podeMudar={false} />);
    expect((screen.getByLabelText("Período fechado 1: primeiro dia") as HTMLInputElement).value).toBe("2026-12-24");
    expect(screen.queryByRole("button", { name: /Remover/ })).toBeNull();
  });
});
