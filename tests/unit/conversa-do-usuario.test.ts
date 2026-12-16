import { describe, expect, it } from "vitest";

import { estaSilenciada, silenciadaAte, SILENCIO_SEMPRE } from "@/lib/inbox/conversa-do-usuario";

const AGORA = new Date("2026-12-15T12:00:00.000Z");

describe("silenciar notificações por pessoa (docs/specs/menu-do-botao-direito.md)", () => {
  it("8 horas, 1 semana e sempre", () => {
    expect(silenciadaAte("8h", AGORA)).toBe("2026-12-15T20:00:00.000Z");
    expect(silenciadaAte("1semana", AGORA)).toBe("2026-12-22T12:00:00.000Z");
    expect(silenciadaAte("sempre", AGORA)).toBe(SILENCIO_SEMPRE);
    expect(silenciadaAte(null, AGORA)).toBeNull();
  });

  it("está silenciada enquanto o prazo não passou", () => {
    expect(estaSilenciada(null, AGORA)).toBe(false);
    expect(estaSilenciada(undefined, AGORA)).toBe(false);
    expect(estaSilenciada("infinity", AGORA)).toBe(true);
    expect(estaSilenciada("2026-12-15T12:00:01.000Z", AGORA)).toBe(true);
    expect(estaSilenciada("2026-12-15T11:59:59.000Z", AGORA)).toBe(false);
    expect(estaSilenciada("lixo", AGORA)).toBe(false);
  });
});
