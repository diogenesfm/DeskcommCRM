/**
 * COR E LOGO DO CANAL na lista de conversas (docs/specs/cor-e-logo-do-canal.md).
 *
 * Com cor: faixa à esquerda e selo do nome preenchido na cor. Com logo: o logo
 * no canto do avatar, no lugar do ícone da rede. Sem nada: exatamente como antes.
 */
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ChannelLogo } from "./ChannelLogo";
import { ConversationListItem } from "./ConversationListItem";
import { conversaDeExemplo } from "./__fixtures__/conversa";

const BASE = "https://crm.exemplo.com";
const LOGO = "11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.png";

type JanelaComEnv = { __PUBLIC_ENV__?: { NEXT_PUBLIC_SUPABASE_URL?: string } };

beforeEach(() => {
  (window as unknown as JanelaComEnv).__PUBLIC_ENV__ = { NEXT_PUBLIC_SUPABASE_URL: BASE };
});
afterEach(() => {
  delete (window as unknown as JanelaComEnv).__PUBLIC_ENV__;
});

function conversaComCanal(extra: { cor?: string | null; logo_caminho?: string | null }) {
  return {
    ...conversaDeExemplo.conversation,
    channel_sessions: { ...conversaDeExemplo.conversation.channel_sessions!, ...extra },
  };
}

describe("ChannelLogo com logo do canal", () => {
  it("mostra a imagem enviada no lugar do ícone da rede", () => {
    render(<ChannelLogo channel={{ phone_number: null, display_name: "Vendas", provider: "x", logo_caminho: LOGO }} />);
    const img = screen.getByRole("img") as HTMLImageElement;
    expect(img.tagName).toBe("IMG");
    expect(img.getAttribute("src")).toBe(`${BASE}/storage/v1/object/public/channel-logos/${LOGO}`);
  });

  it("caminho fora da forma: cai no ícone da rede", () => {
    const { container } = render(
      <ChannelLogo channel={{ phone_number: null, display_name: "Vendas", provider: "x", logo_caminho: "../x.png" }} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
  });
});

describe("ConversationListItem — cor do canal", () => {
  it("com cor: faixa à esquerda e selo do canal preenchido na cor", () => {
    render(
      <ConversationListItem conversation={conversaComCanal({ cor: "#123456" })} {...conversaDeExemplo.props} mostrarCanal />,
    );
    const faixa = screen.getByTestId("faixa-do-canal");
    expect(faixa.style.getPropertyValue("--cor-canal")).toBe("#123456");
    const selo = screen.getByTestId("selo-do-canal");
    expect(selo.style.getPropertyValue("--cor-canal")).toBe("#123456");
    expect(selo.style.getPropertyValue("--frente-canal")).not.toBe("");
  });

  it("selecionada: vale a faixa de seleção, a do canal não aparece", () => {
    render(
      <ConversationListItem
        conversation={conversaComCanal({ cor: "#123456" })}
        {...conversaDeExemplo.props}
        isSelected
        mostrarCanal
      />,
    );
    expect(screen.queryByTestId("faixa-do-canal")).toBeNull();
  });

  it("sem cor e sem logo: nada de faixa, selo como antes", () => {
    render(<ConversationListItem conversation={conversaComCanal({})} {...conversaDeExemplo.props} mostrarCanal />);
    expect(screen.queryByTestId("faixa-do-canal")).toBeNull();
    const selo = screen.getByTestId("selo-do-canal");
    expect(selo.style.getPropertyValue("--cor-canal")).toBe("");
  });

  it("cor inválida vinda do banco nunca vira CSS", () => {
    render(
      <ConversationListItem
        conversation={conversaComCanal({ cor: "red;background:url(x)" })}
        {...conversaDeExemplo.props}
        mostrarCanal
      />,
    );
    expect(screen.queryByTestId("faixa-do-canal")).toBeNull();
  });
});
