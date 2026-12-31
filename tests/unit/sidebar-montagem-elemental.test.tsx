/**
 * A montagem do tema "Elemental Clinic" no menu lateral: todos os módulos
 * abertos como nos outros temas, o da tela atual em destaque, contador visível
 * no módulo fechado e recolher no pé. E o contrário:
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
  window.localStorage.clear();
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

const destacados = () =>
  [...document.querySelectorAll('[data-casca-modulo="atual"]')].map((b) => b.querySelector("span")?.textContent);

describe("Sidebar com o tema Elemental Clinic", () => {
  it("todos os módulos abertos, com as mesmas opções de quem não usa o tema", () => {
    const opcoes = () => screen.getAllByRole("link").map((l) => l.getAttribute("href"));
    comoPapel("admin");
    render(<Sidebar collapsed={false} />);
    const deFabrica = opcoes();
    cleanup();
    for (const caminho of ["/app/inbox", "/app/settings/aparencia"]) {
      rota.atual = caminho;
      menu();
      expect(abertos()).toHaveLength(5);
      expect(opcoes()).toEqual(deFabrica);
      cleanup();
    }
  });

  it("clicar fecha só aquele módulo, e a escolha fica guardada", () => {
    menu();
    fireEvent.click(screen.getByRole("button", { name: /^CRM/ }));
    expect(abertos()).toHaveLength(4);
    expect(screen.queryByRole("link", { name: /Contatos/ })).toBeNull();
    cleanup();
    menu();
    expect(abertos()).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: /^CRM/ }));
    expect(screen.getByRole("link", { name: /Contatos/ })).toBeTruthy();
  });

  it("o módulo da tela atual é o destacado, e acompanha a mudança de tela", () => {
    const { rerender } = menu();
    expect(destacados()).toEqual(["Atendimento"]);
    rota.atual = "/app/ai/agents";
    rerender(
      <ProvedorDoTemplateDaCasca template={TEMPLATE_ELEMENTAL}>
        <Sidebar collapsed={false} />
      </ProvedorDoTemplateDaCasca>,
    );
    expect(destacados()).toEqual(["Agente de IA"]);
  });

  it("o contador aparece uma vez: no módulo fechado ou no item do módulo aberto", () => {
    menu();
    const crm = screen.getByRole("button", { name: /^CRM/ });
    fireEvent.click(crm);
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
    expect(destacados()).toEqual([]);
    await act(async () => {
      marcador.setAttribute("data-aparencia", TEMPLATE_ELEMENTAL);
      await Promise.resolve();
    });
    expect(abertos()).toHaveLength(5);
    expect(destacados()).toEqual(["Atendimento"]);
  });
});
