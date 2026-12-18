/**
 * Faixa "Só vê" (docs/specs/permissoes-por-cargo.md): quem está numa tela com
 * "Só vê" na grade fica sabendo antes de tentar escrever (o servidor recusa).
 */
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({
  caminho: "/app/inbox",
  ctx: null as unknown,
}));

vi.mock("next/navigation", () => ({ usePathname: () => estado.caminho }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuthOpcional: () => estado.ctx }));

import { AvisoSomenteLeitura } from "./AvisoSomenteLeitura";

const comPessoa = (pessoa: Record<string, string>) => ({
  user: { is_platform_admin: false, support: null },
  activeOrg: { orgId: "org-1", role: "agent", permissoes: { cargo: "agent", cargoPadrao: {}, pessoa } },
});

beforeEach(() => {
  estado.caminho = "/app/inbox";
  estado.ctx = comPessoa({});
});

describe("AvisoSomenteLeitura", () => {
  it("aparece_na_tela_so_ve", () => {
    estado.ctx = comPessoa({ "/app/inbox": "ver" });
    render(<AvisoSomenteLeitura />);
    expect(screen.getByRole("status")).toHaveTextContent("Você só pode ver este recurso.");
  });

  it("some_quando_gerencia", () => {
    render(<AvisoSomenteLeitura />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("vale_para_subcaminho_da_tela", () => {
    estado.caminho = "/app/kanban/123";
    estado.ctx = comPessoa({ "/app/kanban": "ver" });
    render(<AvisoSomenteLeitura />);
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("nao_aparece_em_rota_sem_dono_nem_sem_permissoes_carregadas", () => {
    estado.caminho = "/app/settings/profile";
    estado.ctx = comPessoa({ "/app/settings/profile": "ver" });
    render(<AvisoSomenteLeitura />);
    expect(screen.queryByRole("status")).toBeNull();
    estado.caminho = "/app/inbox";
    estado.ctx = { user: { is_platform_admin: false, support: null }, activeOrg: { orgId: "org-1", role: "agent" } };
    render(<AvisoSomenteLeitura />);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
