import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useUser: () => ({
    organizations: [{ organization_id: "a", organization_name: "Empresa Um" }],
    is_platform_admin: false,
    support: null,
  }),
  useActiveOrg: () => ({ orgId: "a", name: "Empresa Um" }),
}));
vi.mock("./OrganizationTransitionProvider", () => ({
  useOrganizationTransition: () => ({ begin: vi.fn(), cancel: vi.fn() }),
}));
vi.mock("@/app/actions/shell/setActiveOrg", () => ({ setActiveOrg: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { TenantSwitcher } from "./TenantSwitcher";

it("com uma empresa só, o nome dela fica no topo, sem botão de troca", () => {
  render(<TenantSwitcher />);
  expect(screen.getByTestId("empresa-atual").getAttribute("aria-label")).toBe("Organização: Empresa Um");
  expect(screen.queryByTestId("tenant-switcher")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});
