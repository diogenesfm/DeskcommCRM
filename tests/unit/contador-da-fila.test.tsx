/** O número vermelho ao lado de "Inbox" no menu: o total de MENSAGENS não lidas. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const contagem: { mensagens_nao_lidas?: { total: number; grupos: number } } = {};
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ activeOrg: { orgId: "org-1" } }) }));
vi.mock("@/hooks/inbox/useConversationCounts", () => ({
  useConversationCounts: () => ({ data: { ...contagem, fila: 151, unassigned: 151, mine: 0, all: 0 } }),
}));

import { somarNaoLidas } from "@/app/api/v1/conversations/counts/route";
import { ContadorDaFila } from "@/components/shell/ContadorDaFila";
import { sidebarGroups } from "@/lib/navigation/registry";

describe("contador de mensagens não lidas no menu", () => {
  beforeEach(cleanup);

  it("mostra mensagens por ler, e não conversas da Fila; a dica separa os grupos", () => {
    contagem.mensagens_nao_lidas = { total: 1009, grupos: 852 };
    render(<ContadorDaFila compacto={false} />);
    const selo = screen.getByTestId("contador-da-fila");
    expect(selo.textContent).toBe("1.009");
    expect(selo.getAttribute("title")).toContain("157 em conversas, 852 em grupos");
  });

  it("tudo lido, ou cache antigo sem o campo: não desenha nada", () => {
    contagem.mensagens_nao_lidas = { total: 0, grupos: 0 };
    expect(render(<ContadorDaFila compacto={false} />).container.innerHTML).toBe("");
    delete contagem.mensagens_nao_lidas;
    expect(render(<ContadorDaFila compacto={false} />).container.innerHTML).toBe("");
  });

  it("a soma é de mensagens, com os grupos à parte", () => {
    expect(
      somarNaoLidas([
        { is_group: false, unread_count_for_assignee: 2 },
        { is_group: true, unread_count_for_assignee: 40 },
        { is_group: false, unread_count_for_assignee: null },
      ]),
    ).toEqual({ total: 42, grupos: 40 });
    expect(somarNaoLidas(null)).toEqual({ total: 0, grupos: 0 });
  });

  it("Inbox está no menu com o contador declarado", () => {
    const atendimento = sidebarGroups(true, null).find((g) => g.group.id === "atendimento");
    expect(atendimento?.items.find((i) => i.href === "/app/inbox")?.contador).toBe("fila");
  });
});
