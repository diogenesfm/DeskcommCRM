/**
 * A montagem do tema "Elemental Clinic" no menu lateral: um módulo aberto por
 * vez, contador visível no módulo fechado e recolher no pé. E o contrário:
 * sem o tema, o menu é o de fábrica.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { Sidebar } from "@/components/shell/Sidebar";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";
import { TEMPLATE_ELEMENTAL } from "@/lib/aparencia/montagem";
import { ProvedorDoTemplateDaCasca } from "@/hooks/aparencia/useTemplateDaCasca";

const rota = vi.hoisted(() => ({ atual: "/app/inbox" }));
const authRef: { user: Pick<AuthUser, "is_platform_admin">; activeOrg: ActiveOrg | null } = {
  user: { is_platform_admin: false },
  activeOrg: null,
};

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => authRef,
  usePermission: () => false,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: vi.fn() }),
  usePathname: () => rota.atual,
}));
vi.mock("@/components/connections/ConnectionHealthDot", () => ({
  ConnectionHealthDot: () => null,
}));
// Os contadores leem pelo React Query; aqui não há provider, e o NÚMERO não é
// o objeto destes casos (mora em contador-de-casos/contador-da-fila.test.tsx).
// O dublê desenha um marcador vazio: o que se mede aqui é ONDE o Sidebar o põe.
vi.mock("@/components/shell/ContadorDeCasos", () => ({
  ContadorDeCasos: ({ compacto }: { compacto: boolean }) => (
    <span data-testid="marcador-casos" data-compacto={String(compacto)} />
  ),
}));
vi.mock("@/components/shell/ContadorDaFila", () => ({
  ContadorDaFila: ({ compacto }: { compacto: boolean }) => (
    <span data-testid="marcador-fila" data-compacto={String(compacto)} />
  ),
}));
vi.mock("@/components/shell/ContadorDeTarefas", () => ({
  ContadorDeTarefas: ({ compacto }: { compacto: boolean }) => (
    <span data-testid="marcador-tarefas" data-compacto={String(compacto)} />
  ),
}));
vi.mock("@/app/actions/shell/toggleSidebar", () => ({
  toggleSidebar: vi.fn(),
}));
// Busca a versão via react-query; sem QueryClientProvider ele lança, e o
// rodapé de versão não é o que estes testes examinam.
vi.mock("@/components/shell/VersionFooter", () => ({
  VersionFooter: () => null,
}));

function comoPapel(role: ActiveOrg["role"]) {
  authRef.user = { is_platform_admin: false };
  authRef.activeOrg = { orgId: "org-1", name: "Org", role };
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  rota.atual = "/app/inbox";
});

function menu(collapsed = false) {
  comoPapel("admin");
  return render(
    <ProvedorDoTemplateDaCasca template={TEMPLATE_ELEMENTAL}>
      <Sidebar collapsed={collapsed} />
    </ProvedorDoTemplateDaCasca>,
  );
}
const abertos = () =>
  screen
    .getAllByRole("button")
    .filter((b) => b.getAttribute("aria-expanded") === "true")
    .map((b) => b.querySelector("span")?.textContent ?? b.textContent);

describe("Sidebar com o tema Elemental Clinic", () => {
  it("abre só o módulo da tela atual", () => {
    menu();
    expect(abertos()).toEqual(["Atendimento"]);
    expect(screen.getByRole("link", { name: /Inbox/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Contatos/ })).toBeNull();
  });

  it("clicar em outro módulo mostra os itens dele e fecha o anterior; clicar de novo fecha", () => {
    menu();
    fireEvent.click(screen.getByRole("button", { name: /^CRM/ }));
    expect(abertos()).toEqual(["CRM"]);
    expect(screen.getByRole("link", { name: /Contatos/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^CRM/ }));
    expect(abertos()).toEqual([]);
  });

  it("ao mudar de tela, volta a abrir o módulo dela", () => {
    const { rerender } = menu();
    fireEvent.click(screen.getByRole("button", { name: /^CRM/ }));
    rota.atual = "/app/ai/agents";
    rerender(
      <ProvedorDoTemplateDaCasca template={TEMPLATE_ELEMENTAL}>
        <Sidebar collapsed={false} />
      </ProvedorDoTemplateDaCasca>,
    );
    expect(abertos()).toEqual(["Agente de IA"]);
  });

  it("tela fora do menu: nenhum módulo aberto, todos alcançáveis", () => {
    rota.atual = "/app/perfil";
    menu();
    expect(abertos()).toEqual([]);
    expect(screen.getAllByRole("heading")).toHaveLength(5);
  });

  it("o contador aparece uma vez: no módulo fechado ou no item do módulo aberto", () => {
    menu();
    const crm = screen.getByRole("button", { name: /^CRM/ });
    expect(within(crm).getByTestId("marcador-tarefas")).toBeTruthy();
    expect(screen.getAllByTestId("marcador-fila")).toHaveLength(1);
    fireEvent.click(crm);
    expect(screen.getAllByTestId("marcador-tarefas")).toHaveLength(1);
    expect(within(crm).queryByTestId("marcador-tarefas")).toBeNull();
  });

  it("recolher fica no pé, com rótulo, e recolhido todos os itens continuam lá", () => {
    menu();
    expect(screen.getByRole("button", { name: "Recolher sidebar" }).textContent).toContain("Recolher menu");
    cleanup();
    menu(true);
    expect(screen.getByRole("link", { name: /Contatos/ })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Expandir sidebar" })).toHaveLength(1);
  });

  it("a prévia manda: o atributo do marcador vence o salvo, sem recarregar", async () => {
    const marcador = document.createElement("div");
    marcador.setAttribute("data-marca-org", "");
    document.body.append(marcador);
    menu();
    expect(abertos()).toHaveLength(5);
    await act(async () => {
      marcador.setAttribute("data-aparencia", TEMPLATE_ELEMENTAL);
      await Promise.resolve();
    });
    expect(abertos()).toEqual(["Atendimento"]);
  });
});
