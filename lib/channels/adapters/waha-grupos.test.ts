import type { WahaClient } from "@/lib/waha/client";
import type * as WahaClientModule from "@/lib/waha/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const listarGrupos = vi.fn();
const definirRecebimentoDeGrupos = vi.fn();
const sairDoGrupo = vi.fn();
vi.mock("@/lib/waha/client", async () => {
  const actual = await vi.importActual<typeof WahaClientModule>("@/lib/waha/client");
  return {
    ...actual,
    getWahaClient: () => ({ listarGrupos, definirRecebimentoDeGrupos, sairDoGrupo } as Partial<WahaClient>),
  };
});

import { wahaAdapter } from "./waha";

beforeEach(() => {
  listarGrupos.mockReset();
  definirRecebimentoDeGrupos.mockReset();
  sairDoGrupo.mockReset();
});

describe("adapter: grupos", () => {
  it("lista grupos pela sessão", async () => {
    listarGrupos.mockResolvedValue([{ chatId: "1@g.us", subject: "A" }]);
    await expect(wahaAdapter.listGroups!({ sessionRef: "s1" })).resolves.toEqual([
      { chatId: "1@g.us", subject: "A" },
    ]);
    expect(listarGrupos).toHaveBeenCalledWith("s1");
  });

  it("repassa a pós-condição do liga/desliga", async () => {
    definirRecebimentoDeGrupos.mockResolvedValue(false);
    await expect(wahaAdapter.setGroupIntake!({ sessionRef: "s1", receive: true })).resolves.toBe(false);
    expect(definirRecebimentoDeGrupos).toHaveBeenCalledWith("s1", true);
  });

  it("sai do grupo pela sessão e repassa a recusa", async () => {
    sairDoGrupo.mockResolvedValue(undefined);
    await expect(wahaAdapter.leaveGroup!({ sessionRef: "s1", groupChatId: "1@g.us" })).resolves.toBeUndefined();
    expect(sairDoGrupo).toHaveBeenCalledWith("s1", "1@g.us");
    sairDoGrupo.mockRejectedValue(new Error("recusou"));
    await expect(wahaAdapter.leaveGroup!({ sessionRef: "s1", groupChatId: "1@g.us" })).rejects.toThrow("recusou");
  });
});
