/** A resposta de API para o texto que o banco recusou por citar outra empresa. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { fail } from "@/lib/api/wrappers";

import { mensagemDoTermo, termoDeOutraEmpresa, termoRecusadoPeloBanco, termosDaOrganizacao, type ErroDoBanco } from "./termos";

/** A recusa pronta quando o erro da gravação é do gatilho; senão `null` e a rota segue. */
export function recusaPorOutraEmpresa(
  erro: ErroDoBanco,
  t: (texto: string) => string,
  requestId: string,
): Response | null {
  const termo = termoRecusadoPeloBanco(erro);
  if (termo === null) return null;
  return fail("texto_de_outra_empresa", mensagemDoTermo(termo, t), 422, { requestId });
}

/** Para a gravação que roda dentro de outra função (idempotência) e só pode lançar. */
export class TextoDeOutraEmpresa extends Error {
  constructor(readonly termo: string) {
    super("texto_de_outra_empresa");
  }
  resposta(t: (texto: string) => string, requestId: string): Response {
    return fail("texto_de_outra_empresa", mensagemDoTermo(this.termo, t), 422, { requestId });
  }
}

/** O termo que o texto cita, conferido antes de gravar. Leitura que falha deixa a decisão com o banco. */
export async function termoCitado(db: SupabaseClient, organizationId: string, texto: string): Promise<string | null> {
  const { data } = await db.from("organizations").select("settings").eq("id", organizationId).maybeSingle();
  return termoDeOutraEmpresa(texto, termosDaOrganizacao((data as { settings?: unknown } | null)?.settings));
}
