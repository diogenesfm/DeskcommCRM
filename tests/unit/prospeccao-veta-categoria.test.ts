import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { motivoDoVetoDoContato } from "@/lib/prospecting/guard";

/**
 * A ABORDAGEM FRIA NÃO SAI PARA SPAM, EQUIPE NEM FORNECEDOR
 * (docs/specs/categorias-de-contato.md): é envio automático, e a categoria pára
 * todo envio automático pela régua do contato interno.
 *
 * Sabotagem: tirar `contact.contact_type` da chamada de `ehContatoInterno` em
 * `lib/prospecting/guard.ts` faz os três primeiros casos voltarem `null`; tirar
 * `contact_type` de `COLUNAS_DO_CONTATO` derruba a cerca do fim.
 */
const LIMPO = {
  is_blocked: false,
  force_human: false,
  is_anonymized: false,
  source: "prospecting",
  consent: { legitimate_interest: { ref: "LIA-example" } },
  is_personal: false,
  ai_opt_out: false,
  tags: [] as string[],
};

describe("motivoDoVetoDoContato com a categoria", () => {
  it.each(["spam", "equipe", "fornecedor"])("%s é vetado", (categoria) => {
    expect(motivoDoVetoDoContato({ ...LIMPO, contact_type: categoria })).toBe(
      "Contato de categoria que não recebe envio automático.",
    );
  });

  it("cliente (ou sem o campo) segue abordável", () => {
    expect(motivoDoVetoDoContato({ ...LIMPO, contact_type: "cliente" })).toBeNull();
    expect(motivoDoVetoDoContato(LIMPO)).toBeNull();
  });

  it("a leitura do contato traz a categoria", () => {
    const fonte = readFileSync(join(process.cwd(), "lib", "prospecting", "guard.ts"), "utf8");
    expect(fonte).toMatch(/const COLUNAS_DO_CONTATO =\s*"[^"]*\bcontact_type\b[^"]*"/);
  });
});
