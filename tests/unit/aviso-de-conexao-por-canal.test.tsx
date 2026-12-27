import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConexaoCaidaBanner } from "@/components/app/ConexaoCaidaBanner";
import { AuthProvider } from "@/hooks/auth/AuthProvider";
import { avisoDaConexao, listarConexoesCaidas, type ConexaoCaida } from "@/lib/channels/health";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import type { AuthUser, Role } from "@/lib/auth/types";

vi.mock("@/lib/supabase/browser", () => ({
  resetRealtimeAuthentication: vi.fn(),
  createClient: () => ({ auth: { refreshSession: vi.fn() } }),
}));

const user: AuthUser = {
  id: "actor", email: "actor@example.test", full_name: null, avatar_url: null,
  organizations: [{ organization_id: "org", organization_name: "Organização", role: "admin" }],
  idioma: "pt-BR", is_platform_admin: false,
};
const instagram: ConexaoCaida = { id: "ig", apelido: "instagram · marca", status: "FAILED", outroCanal: true };
const facebook: ConexaoCaida = { id: "fb", apelido: "facebook · marca", status: "FAILED", outroCanal: true };
const whatsapp: ConexaoCaida = { id: "wa", apelido: "Vendas", status: "FAILED" };

function faixa(caidas: ConexaoCaida[], role: Role = "admin") {
  render(
    <AuthProvider user={user} activeOrg={{ orgId: "org", name: "Organização", role }}>
      <IdiomaProvider locale="pt-BR"><ConexaoCaidaBanner caidas={caidas} /></IdiomaProvider>
    </AuthProvider>,
  );
  return screen.getByRole("alert");
}

/** Dublê da consulta: devolve as linhas como o PostgREST devolveria. */
function cliente(linhas: Record<string, unknown>[]) {
  const q = { select: () => q, eq: () => q, is: () => q, in: () => q, then: (r: (v: unknown) => void) => r({ data: linhas }) };
  return { from: () => q } as never;
}

describe("a faixa diz qual canal caiu", () => {
  it("duas redes sociais caídas não viram WhatsApp, e aparecem pelo nome", () => {
    const alerta = faixa([instagram, facebook]);
    expect(alerta).not.toHaveTextContent("WhatsApp");
    expect(alerta).toHaveTextContent(
      "2 conexões estão desconectadas: instagram · marca, facebook · marca — nenhuma mensagem entra nem sai por elas.",
    );
  });

  it("uma rede social caída aparece como canal", () => {
    const alerta = faixa([instagram]);
    expect(alerta).not.toHaveTextContent("WhatsApp");
    expect(alerta).toHaveTextContent("Canal instagram · marca está desconectado");
  });

  it("WhatsApp e rede social juntos: nomeia os dois, sem chamar tudo de WhatsApp", () => {
    const alerta = faixa([whatsapp, instagram]);
    expect(alerta).not.toHaveTextContent("de WhatsApp");
    expect(alerta).toHaveTextContent("Vendas, instagram · marca");
  });

  it("só WhatsApp caído segue com o texto de sempre", () => {
    expect(faixa([whatsapp, { ...whatsapp, id: "wa2" }])).toHaveTextContent(
      "2 conexões de WhatsApp estão desconectadas — nenhuma mensagem entra nem sai.",
    );
  });

  it("quem não administra recebe orientação sem citar WhatsApp", () => {
    const alerta = faixa([instagram], "agent");
    expect(alerta).not.toHaveTextContent("WhatsApp");
    expect(alerta).toHaveTextContent("Peça a quem administra para revisar a conexão.");
  });
});

describe("o canal vem do provedor gravado", () => {
  it("marca a rede social e deixa o número de WhatsApp sem marca", async () => {
    const linha = { phone_number: null, status: "FAILED", waha_session_name: null };
    expect(
      await listarConexoesCaidas(
        cliente([
          { ...linha, id: "ig", display_name: "instagram · marca", provider: "zernio_social" },
          { ...linha, id: "wa", display_name: "Vendas", provider: "waha" },
        ]),
        "org",
      ),
    ).toEqual([instagram, whatsapp]);
  });
});

describe("o aviso da Central", () => {
  const caida = { reachable: true, status: "FAILED", detail: null };
  it("não chama a rede social de WhatsApp", () => {
    expect(avisoDaConexao(caida, "instagram · marca", "pt-BR", true)?.title).toBe(
      'Canal "instagram · marca" fora do ar (FAILED)',
    );
  });
  it("mantém o título do número de WhatsApp", () => {
    expect(avisoDaConexao(caida, "Vendas")?.title).toBe('WhatsApp "Vendas" fora do ar (FAILED)');
  });
});
