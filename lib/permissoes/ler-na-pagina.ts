/**
 * As permissões de quem está na tela, para APRESENTAÇÃO (menu, hubs, botões).
 * Uma leitura por requisição (`cache`). Erro vira `null`: o menu cai no
 * comportamento de antes, e quem decide de verdade é a porta em `proxy.ts`,
 * que fecha quando não consegue ler.
 */
import { cache } from "react";

import { createClient } from "@/lib/supabase/server";

import { lerMinhasPermissoes, type MinhasPermissoes } from "./ler";

export const minhasPermissoesNaPagina = cache(async (org: string | null | undefined): Promise<MinhasPermissoes | null> => {
  if (!org) return null;
  try {
    return await lerMinhasPermissoes(await createClient(), org);
  } catch {
    return null;
  }
});
