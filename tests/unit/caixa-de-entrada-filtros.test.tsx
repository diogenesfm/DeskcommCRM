/** Os filtros novos da caixa (docs/specs/caixa-de-entrada.md). */
import { cleanup, fireEvent, render, renderHook, act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InboxFilters, type InboxFiltersValue } from "@/components/inbox/InboxFilters";
import type * as CanaisModule from "@/hooks/channels/useChannelSessions";
import { useSelecaoEmLote } from "@/hooks/inbox/useSelecaoEmLote";
import { aplicarSemEtiqueta } from "@/lib/inbox/marcador-da-conversa";
import { inicioDeHoje, soComMensagemDeHoje } from "@/lib/inbox/mensagem-de-hoje";

const h = vi.hoisted(() => ({
  // Referências fixas: vocabulário novo a cada render faria o componente renderizar sem parar.
  vocabulario: { data: ["vip"] },
  vazio: { data: [] as string[] },
  canais: [] as { id: string; display_name: string }[],
  contagens: vi.fn((_org: string | null, _filtros: Record<string, unknown>) => ({ data: { fila: 1 } })),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: { orgId: "org-1", name: "Org", role: "manager", visibility_mode: "all" } }),
}));
vi.mock("@/hooks/channels/useChannelSessions", async (original) => {
  const real = await original<typeof CanaisModule>();
  return { ...real, useChannelSessions: () => ({ data: h.canais }) };
});
vi.mock("@/hooks/inbox/useConversationTags", () => ({ useConversationTagVocabulary: () => h.vocabulario }));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({ useContactTagVocabulary: () => h.vazio }));
vi.mock("@/hooks/inbox/useConversationCounts", () => ({ useConversationCounts: h.contagens }));
vi.mock("@/components/inbox/SeletorDeAtendente", () => ({ SeletorDeAtendente: () => null }));

const VALUE: InboxFiltersValue = { tab: "all", search: "", onlyUnread: false };
const canal = (n: number) => ({ id: `c${n}`, display_name: `Número ${n}` });

beforeEach(() => {
  h.canais = [];
  h.contagens.mockClear();
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});
afterEach(cleanup);

describe("Hoje", () => {
  it("começa à 0h de Brasília, não à 0h de UTC", () => {
    expect(inicioDeHoje(new Date("2026-12-26T02:30:00Z"))).toBe("2026-12-25T03:00:00.000Z");
    expect(inicioDeHoje(new Date("2026-12-26T03:00:00Z"))).toBe("2026-12-26T03:00:00.000Z");
  });
  it("corta pela última mensagem", () => {
    const gte = vi.fn(() => "q");
    expect(soComMensagemDeHoje({ gte }, new Date("2026-12-26T15:00:00Z"))).toBe("q");
    expect(gte).toHaveBeenCalledWith("last_message_at", "2026-12-26T03:00:00.000Z");
  });
  it("o botão liga o filtro e as duas contagens o recebem", () => {
    const onChange = vi.fn();
    const { rerender } = render(<InboxFilters value={VALUE} onChange={onChange} />);
    fireEvent.click(screen.getByTestId("filtro-hoje"));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ onlyHoje: true }));
    h.contagens.mockClear();
    rerender(<InboxFilters value={{ ...VALUE, onlyHoje: true, semEtiqueta: true }} onChange={onChange} />);
    expect(h.contagens.mock.calls.length).toBeGreaterThanOrEqual(2);
    for (const [, filtros] of h.contagens.mock.calls) {
      expect(filtros).toMatchObject({ hoje: true, sem_etiqueta: true });
    }
  });
});

describe("Sem etiqueta", () => {
  it("olha a conversa e o contato, e conversa sem contato conta como sem etiqueta", () => {
    const chamadas: unknown[][] = [];
    const q = {
      eq: (...a: unknown[]) => (chamadas.push(["eq", ...a]), q),
      or: (...a: unknown[]) => (chamadas.push(["or", ...a]), q),
    };
    aplicarSemEtiqueta(q);
    expect(chamadas).toEqual([
      ["eq", "tags", "{}"],
      ["or", 'tags_do_contato.eq."{}",tags_do_contato.is.null'],
    ]);
  });
  it("limpa as etiquetas marcadas, e marcar uma etiqueta a desliga", async () => {
    const user = userEvent.setup({ delay: null });
    const onChange = vi.fn();
    const { rerender } = render(<InboxFilters value={{ ...VALUE, tag: ["vip"] }} onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Filtrar por etiqueta" }));
    await user.click(await screen.findByTestId("filtro-sem-etiqueta"));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ tag: undefined, semEtiqueta: true }));

    rerender(<InboxFilters value={{ ...VALUE, semEtiqueta: true }} onChange={onChange} />);
    await user.click(screen.getByRole("menuitemcheckbox", { name: "vip" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ tag: ["vip"], semEtiqueta: undefined }));
  });
});

describe("troca de número", () => {
  it("2 ou 3 números: botões", () => {
    h.canais = [canal(1), canal(2)];
    const onChange = vi.fn();
    render(<InboxFilters value={{ ...VALUE, channel_session_id: "c1" }} onChange={onChange} />);
    expect(screen.getByRole("button", { name: "Número 1" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Número 2" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ channel_session_id: "c2" }));
    fireEvent.click(screen.getByRole("button", { name: "Todos" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ channel_session_id: undefined }));
  });
  it("4 números, ou filtro num número removido: a lista", () => {
    h.canais = [1, 2, 3, 4].map(canal);
    render(<InboxFilters value={VALUE} onChange={vi.fn()} />);
    expect(screen.queryByTestId("numeros-em-botoes")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Filtrar por número de WhatsApp" })).toBeInTheDocument();
    cleanup();
    h.canais = [canal(1), canal(2)];
    render(<InboxFilters value={{ ...VALUE, channel_session_id: "sumiu" }} onChange={vi.fn()} />);
    expect(screen.queryByTestId("numeros-em-botoes")).toBeNull();
  });
});

describe("seleção só quando pedida", () => {
  it("entra já com a conversa e, ao sair, desmarca tudo", () => {
    const { result } = renderHook(() => useSelecaoEmLote());
    expect(result.current.ativa).toBe(false);
    act(() => result.current.entrar("a"));
    act(() => result.current.alternar("b"));
    expect(result.current.ativa).toBe(true);
    expect(result.current.quantidade).toBe(2);
    act(() => result.current.sair());
    expect(result.current.ativa).toBe(false);
    expect(result.current.quantidade).toBe(0);
  });
});
