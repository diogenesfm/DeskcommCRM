import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * A POSIÇÃO NA FILA E O TAMANHO DA FILA CONTAM SÓ CLIENTE
 * (docs/specs/categorias-de-contato.md): spam, equipe e fornecedor não estão
 * na Fila, então não empurram o cliente para trás nem inflam o tempo médio.
 *
 * Sabotagem: tirar um dos `.eq("categoria_do_contato", "cliente")` de
 * `lib/routing/queue.ts` derruba a contagem abaixo.
 */
describe("lib/routing/queue.ts", () => {
  it("toda consulta da fila filtra a categoria cliente", () => {
    const fonte = readFileSync(join(process.cwd(), "lib", "routing", "queue.ts"), "utf8");
    const consultas = fonte.match(/\.in\("comando_da_conversa", naFila\)/g) ?? [];
    const filtradas = fonte.match(/\.in\("comando_da_conversa", naFila\)\s*(?:\/\/[^\n]*\n\s*)?\.eq\("categoria_do_contato", "cliente"\)/g) ?? [];
    expect(consultas.length).toBe(3);
    expect(filtradas.length).toBe(consultas.length);
  });
});
