/**
 * Quem lê a política sem login (a Meta e o Google analisam o app assim) vê o
 * operador que a INSTALAÇÃO declarou — razão social e CNPJ gravados pelo
 * administrador da plataforma —, nunca dados de uma organização.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const valores: Record<string, string | null> = {};

vi.mock("@/lib/instalacao/config", () => ({
  valorDaInstalacao: vi.fn(async (chave: string) => ({ valor: valores[chave] ?? null })),
}));
vi.mock("@/lib/branding/saida", () => ({
  marcaDaSaida: vi.fn(async () => ({ nome: "Kobogó CRM" })),
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => null),
  orgAtivaSemPortao: vi.fn(async () => null),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(() => {
    throw new Error("sem sessão não lê organização nenhuma");
  }),
}));

import { nomeDoOperador, resolverOperador } from "@/lib/legal/operador";

describe("política sem sessão", () => {
  beforeEach(() => {
    for (const k of Object.keys(valores)) delete valores[k];
  });

  it("nomeia o operador declarado pela instalação, com CNPJ e contato", async () => {
    valores.LGPD_OPERADOR_RAZAO_SOCIAL = "  NOS TECNOLOGIA LTDA ";
    valores.LGPD_OPERADOR_CNPJ = "25.030.364/0001-45";
    valores.LGPD_DPO_EMAIL = "privacidade@exemplo.com.br";

    const op = await resolverOperador();

    expect(op.resolvido).toBe(false);
    expect(op.razaoSocial).toBe("NOS TECNOLOGIA LTDA");
    expect(op.cnpj).toBe("25.030.364/0001-45");
    expect(op.dpoEmail).toBe("privacidade@exemplo.com.br");
    expect(nomeDoOperador(op)).toBe("NOS TECNOLOGIA LTDA");
  });

  it("sem nada declarado, continua o texto genérico", async () => {
    const op = await resolverOperador();

    expect(op.razaoSocial).toBeNull();
    expect(op.cnpj).toBeNull();
    expect(nomeDoOperador(op)).toBe("o operador desta instalação");
  });
});
