"use server";

/**
 * O que entra no número vermelho de mensagens não lidas, por PESSOA. Mora em
 * `raw_user_meta_data`, como o lembrete de tarefa (`updateTaskReminderPrefs.ts`):
 * vale em qualquer aparelho, e é a rota das contagens que a lê.
 */
import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { invalidarUsuario } from "@/lib/auth/cache-curto";
import { loadAuthUser } from "@/lib/auth/server";
import { supportWriteError } from "@/lib/impersonate/support";
import {
  CHAVE_DA_CONTAGEM,
  contagemDeNaoLidasSchema,
  lerContagemDeNaoLidas,
  type ContagemDeNaoLidas,
} from "@/lib/inbox/contagem-de-nao-lidas";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

export async function updateContagemDeNaoLidas(input: ContagemDeNaoLidas): Promise<{ ok: boolean }> {
  const parsed = contagemDeNaoLidasSchema.safeParse(input);
  if (!parsed.success) return { ok: false };
  const authUser = await loadAuthUser();
  if (!authUser || supportWriteError(authUser.support)) return { ok: false };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ data: { [CHAVE_DA_CONTAGEM]: parsed.data } });
  invalidarUsuario(authUser.id);
  if (error) {
    logger.error("[contagem-de-nao-lidas] updateUser falhou", { user_id: authUser.id, error: error.message });
    return { ok: false };
  }
  await audit({
    action: "user.unread_count_prefs_updated",
    actorUserId: authUser.id,
    organizationId: null,
    resourceType: "user",
    resourceId: authUser.id,
    metadata: parsed.data,
  });
  revalidatePath("/app/settings/notifications");
  return { ok: true };
}

/** `null` = não deu para ler; a tela não oferece o que não sabe. */
export async function carregarContagemDeNaoLidas(): Promise<ContagemDeNaoLidas | null> {
  if (!(await loadAuthUser())) return null;
  const { data, error } = await (await createClient()).auth.getUser();
  return error || !data.user ? null : lerContagemDeNaoLidas(data.user.user_metadata);
}
