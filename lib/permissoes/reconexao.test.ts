import { describe, expect, it } from "vitest";

import { reconexaoPermitida } from "./reconexao";

describe("reconexaoPermitida (revisão I1)", () => {
  it("quem_nao_administra_nao_derruba_numero_funcionando", () => {
    expect(reconexaoPermitida({ cargo: "viewer", status: "WORKING" })).toBe(false);
    expect(reconexaoPermitida({ cargo: "agent", status: "WORKING" })).toBe(false);
    expect(reconexaoPermitida({ cargo: "manager", status: "WORKING" })).toBe(false);
  });

  it("conexao_fora_do_ar_reconecta_por_todos", () => {
    for (const status of ["FAILED", "STOPPED", "SCAN_QR_CODE", "STARTING", null]) {
      expect(reconexaoPermitida({ cargo: "agent", status })).toBe(true);
    }
  });

  it("administrador_reinicia_mesmo_funcionando", () => {
    expect(reconexaoPermitida({ cargo: "admin", status: "WORKING" })).toBe(true);
  });
});
