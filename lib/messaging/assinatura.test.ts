/**
 * A assinatura do emissor (#2066): o nome de quem fala em negrito acima do texto.
 *
 * A casa de regras é PURA (`lib/messaging/assinatura.ts`) — quem lê o settings
 * e resolve o nome do atendente é o handler. Este arquivo prende o formato
 * (`*Nome*\n`), o opt-in só-com-`true`, o nome configurável da IA e a regra de
 * "não assina automação". A fiação dentro do handler tem prova à parte em
 * `tests/unit/assinatura-nas-mensagens.test.ts`.
 */
import { describe, expect, it } from "vitest";

import {
  aplicarAssinatura,
  capitalizarIniciais,
  configAssinatura,
  linhaDeAssinatura,
  podeTrocarDeNome,
  type ConfigAssinatura,
} from "./assinatura";

/** Os campos do "Assinar como…" quando nada foi configurado. */
const SEM_TROCA: Pick<ConfigAssinatura, "nomesAlternativos" | "duracaoMin" | "quemTroca" | "usuariosQueTrocam"> = {
  nomesAlternativos: [],
  duracaoMin: 60,
  quemTroca: "todos",
  usuariosQueTrocam: [],
};

describe("configAssinatura", () => {
  it("degenera para tudo desligado quando não há settings (adição não muda instalação existente)", () => {
    expect(configAssinatura(undefined)).toEqual({ humanos: false, ia: false, nomeIa: "Assistente Virtual", porAgente: false, nomeAlternativo: null, ...SEM_TROCA });
    expect(configAssinatura({})).toEqual({ humanos: false, ia: false, nomeIa: "Assistente Virtual", porAgente: false, nomeAlternativo: null, ...SEM_TROCA });
    expect(configAssinatura({ outras: 1 })).toEqual({ humanos: false, ia: false, nomeIa: "Assistente Virtual", porAgente: false, nomeAlternativo: null, ...SEM_TROCA });
  });

  it("lê humanos/ia/nome_ia do settings, e jsonb torto degrada sem lançar", () => {
    const on = configAssinatura({
      assinatura_mensagens: { humanos: true, ia: true, nome_ia: "Ana I.A." },
    });
    expect(on).toEqual({ humanos: true, ia: true, nomeIa: "Ana I.A.", porAgente: false, nomeAlternativo: null, ...SEM_TROCA });

    // A string "true" não liga — só o booleano (régua da casa).
    expect(configAssinatura({ assinatura_mensagens: { humanos: "true", ia: 1 } }).humanos).toBe(false);
    expect(configAssinatura({ assinatura_mensagens: "lixo" })).toEqual({
      humanos: false,
      ia: false,
      nomeIa: "Assistente Virtual",
      porAgente: false,
      nomeAlternativo: null,
      ...SEM_TROCA,
    });
  });
});

describe("capitalizarIniciais", () => {
  it("põe a primeira letra de cada palavra em maiúscula, sem rebaixar 'da/de/do'", () => {
    expect(capitalizarIniciais("junior da silva")).toBe("Junior Da Silva");
    expect(capitalizarIniciais("carlos gaban")).toBe("Carlos Gaban");
    expect(capitalizarIniciais("")).toBe("");
  });
});

describe("linhaDeAssinatura", () => {
  it("humano: `*Nome*\n` com iniciais em maiúsculo, quando a config liga humanos", () => {
    expect(linhaDeAssinatura({ humanos: true, ia: false, nomeIa: "x", porAgente: false, nomeAlternativo: null, ...SEM_TROCA }, "user", "carlos gaban")).toBe(
      "*Carlos Gaban*\n",
    );
  });

  it("humano desligado → null, mesmo com o nome à mão", () => {
    expect(linhaDeAssinatura({ humanos: false, ia: false, nomeIa: "x", porAgente: false, nomeAlternativo: null, ...SEM_TROCA }, "user", "Carlos")).toBeNull();
  });

  it("humano sem nome resolvido → null (não assina uma linha sem dono)", () => {
    expect(linhaDeAssinatura({ humanos: true, ia: false, nomeIa: "x", porAgente: false, nomeAlternativo: null, ...SEM_TROCA }, "user", "  ")).toBeNull();
    expect(linhaDeAssinatura({ humanos: true, ia: false, nomeIa: "x", porAgente: false, nomeAlternativo: null, ...SEM_TROCA }, "user", null)).toBeNull();
  });

  it("IA: usa o nome configurável da organização, no formato que ela deu", () => {
    expect(linhaDeAssinatura({ humanos: false, ia: true, nomeIa: "Assistente Virtual", porAgente: false, nomeAlternativo: null, ...SEM_TROCA }, "ai")).toBe(
      "*Assistente Virtual*\n",
    );
    expect(linhaDeAssinatura({ humanos: false, ia: true, nomeIa: "Agente Juliana", porAgente: false, nomeAlternativo: null, ...SEM_TROCA }, "ai")).toBe(
      "*Agente Juliana*\n",
    );
  });

  it("IA desligada → null", () => {
    expect(linhaDeAssinatura({ humanos: false, ia: false, nomeIa: "x", porAgente: false, nomeAlternativo: null, ...SEM_TROCA }, "ai")).toBeNull();
  });
});

describe("aplicarAssinatura", () => {
  it("prefixa o texto quando há assinatura", () => {
    expect(aplicarAssinatura("*Carlos*\n", "Bom dia!")).toBe("*Carlos*\nBom dia!");
  });

  it("devolve o texto como veio sem assinatura ou sem texto — mídia sem legenda não ganha linha solta", () => {
    expect(aplicarAssinatura(null, "oi")).toBe("oi");
    expect(aplicarAssinatura("*Carlos*\n", null)).toBeNull();
    expect(aplicarAssinatura("*Carlos*\n", "")).toBe("");
  });
});
describe("semAssinatura — a volta do que aplicarAssinatura pôs (#2079)", async () => {
  const { semAssinatura } = await import("./assinatura");

  it("tira exatamente a linha que a assinatura pôs, para IA e humano", () => {
    const cfg = configAssinatura({ assinatura_mensagens: { humanos: true, ia: true, nome_ia: "Bia" } });
    for (const linha of [linhaDeAssinatura(cfg, "ai"), linhaDeAssinatura(cfg, "user", "carlos gaban")]) {
      expect(semAssinatura(aplicarAssinatura(linha, "oi\n*tudo bem?*") ?? "")).toBe("oi\n*tudo bem?*");
    }
  });

  it("texto sem assinatura volta como veio, inclusive negrito que não é a primeira linha", () => {
    expect(semAssinatura("oi")).toBe("oi");
    expect(semAssinatura("*promo*")).toBe("*promo*");
  });
});

describe("Assinar como… — vários nomes, duração e quem pode (dez/2026)", () => {
  it("a gravação antiga, de um nome só, vira uma lista de um nome", () => {
    const c = configAssinatura({ assinatura_mensagens: { humanos: true, nome_alternativo: "Diógenes Fidel" } });
    expect(c.nomesAlternativos).toEqual(["Diógenes Fidel"]);
    expect(c.nomeAlternativo).toBe("Diógenes Fidel");
    expect(c.duracaoMin).toBe(60);
    expect(c.quemTroca).toBe("todos");
  });

  it("a lista nova manda: limpa vazios, asterisco, repetidos e o excesso", () => {
    const c = configAssinatura({
      assinatura_mensagens: {
        nome_alternativo: "Antigo",
        nomes_alternativos: ["Recepção", " ", "Dra. Ana", "recepção", "Com*asterisco", 7, ...Array(12).fill(0).map((_, i) => `Nome ${i}`)],
        duracao_min: 240,
        quem_troca: "escolhidos",
        usuarios_que_trocam: ["5f0c9a3e-1b2c-4d5e-8f90-123456789abc"],
      },
    });
    expect(c.nomesAlternativos.slice(0, 3)).toEqual(["Recepção", "Dra. Ana", "Nome 0"]);
    expect(c.nomesAlternativos).toHaveLength(10);
    expect(c.nomeAlternativo).toBe("Recepção");
    expect(c.duracaoMin).toBe(240);
    expect(c.quemTroca).toBe("escolhidos");
    expect(c.usuariosQueTrocam).toEqual(["5f0c9a3e-1b2c-4d5e-8f90-123456789abc"]);
  });

  it("lista vazia desliga, mesmo com o campo antigo preenchido; duração fora da régua volta a 60", () => {
    const c = configAssinatura({ assinatura_mensagens: { nome_alternativo: "X", nomes_alternativos: [], duracao_min: 45 } });
    expect(c.nomesAlternativos).toEqual([]);
    expect(c.nomeAlternativo).toBeNull();
    expect(c.duracaoMin).toBe(60);
  });

  it("quem pode trocar: admin sempre; gerentes; só os escolhidos", () => {
    const eu = "5f0c9a3e-1b2c-4d5e-8f90-123456789abc";
    const todos = { quemTroca: "todos" as const, usuariosQueTrocam: [] };
    expect(podeTrocarDeNome(todos, { userId: eu, papel: "agent" })).toBe(true);
    const gerentes = { quemTroca: "gerentes" as const, usuariosQueTrocam: [] };
    expect(podeTrocarDeNome(gerentes, { userId: eu, papel: "agent" })).toBe(false);
    expect(podeTrocarDeNome(gerentes, { userId: eu, papel: "manager" })).toBe(true);
    expect(podeTrocarDeNome(gerentes, { userId: eu, papel: "admin" })).toBe(true);
    const escolhidos = { quemTroca: "escolhidos" as const, usuariosQueTrocam: [eu] };
    expect(podeTrocarDeNome(escolhidos, { userId: eu, papel: "agent" })).toBe(true);
    expect(podeTrocarDeNome(escolhidos, { userId: "outra-pessoa", papel: "manager" })).toBe(false);
    expect(podeTrocarDeNome(escolhidos, { userId: "outra-pessoa", papel: "admin" })).toBe(true);
  });
});
