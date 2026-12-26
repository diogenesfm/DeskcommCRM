import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { lembrarRelatorios } from "@/lib/avisos-equipe/lembrete-do-relatorio";
import { createAdminClient } from "@/lib/supabase/admin";

import { GET } from "./route";

vi.mock("@/lib/auth/cron-auth", () => ({ autorizaCron: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/ai/skills/db", () => ({ getSkillsPool: vi.fn() }));
vi.mock("@/lib/avisos-equipe/lembrete-do-relatorio", () => ({ lembrarRelatorios: vi.fn(async () => ({ lembrados: 2, falhas: 0 })) }));

const linha = (org: string, tz: string) => ({
  organization_id: org,
  ativo: true,
  grupos: ["g"],
  horario: "20:30",
  dias: [1, 2, 3, 4, 5, 6, 7],
  tz,
  lembrete_horario: "20:00",
  ultimo_lembrete: null,
  ultima_checagem: null,
  organizations: { status: "active" },
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-29T23:05:00Z") });
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq"]) q[m] = () => q;
  q.limit = async () => ({ data: [linha("com-fuso-ruim", "Marte/Base"), linha("boa", "America/Sao_Paulo")], error: null });
  vi.mocked(createAdminClient).mockReturnValue({ from: () => q } as never);
});

describe("cron dos relatórios da equipe", () => {
  it("uma empresa com fuso inválido conta como falha dela e não para as outras", async () => {
    const r = await GET(new NextRequest("http://x/api/v1/cron/relatorios-da-equipe"));
    vi.useRealTimers();
    expect(((await r.json()) as { data: unknown }).data).toMatchObject({ lembrados: 2, falhas: 1 });
    expect(vi.mocked(lembrarRelatorios).mock.calls.map((c) => c[1].organization_id)).toEqual(["boa"]);
  });
});
