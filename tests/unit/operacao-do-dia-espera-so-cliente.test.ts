import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * "QUEM ESPERA UMA PESSOA AGORA", na Operação do dia, é só cliente
 * (docs/specs/categorias-de-contato.md): spam não fica pendente, e equipe e
 * fornecedor não entram no "esperando há mais tempo".
 *
 * Sabotagem: tirar o `.eq("categoria_do_contato", "cliente")` da seção
 * "aguardando" de `lib/operacao/operacao-do-dia.ts` derruba este caso.
 */
describe("lib/operacao/operacao-do-dia.ts", () => {
  it("a seção aguardando filtra a categoria cliente", () => {
    const fonte = readFileSync(join(process.cwd(), "lib", "operacao", "operacao-do-dia.ts"), "utf8");
    const inicio = fonte.indexOf('"aguardando",');
    const fim = fonte.indexOf("tetado(\"aguardando\"", inicio);
    expect(inicio).toBeGreaterThan(0);
    expect(fonte.slice(inicio, fim)).toMatch(/\.eq\("categoria_do_contato", "cliente"\)/);
  });
});
