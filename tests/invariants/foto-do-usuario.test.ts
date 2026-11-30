import { describe, expect, it } from "vitest";

import { BUCKET_DE_FOTOS, TAMANHO_MAXIMO_DA_FOTO } from "@/lib/perfil/foto";

import { lastLine, sql } from "./gov-helpers";

/**
 * A FOTO DO USUÁRIO (migration 9516) — o que o banco promete à rota
 * `app/api/v1/me/foto`. Desenho: docs/specs/foto-do-usuario.md.
 */
describe("user-photos — o bucket que a rota supõe", () => {
  it("existe PÚBLICO, com o teto e os tipos de lib/perfil/foto.ts", () => {
    const linha = lastLine(
      sql(`select public::text || '|' || file_size_limit::text || '|' ||
                  coalesce(array_to_string(allowed_mime_types, ','), 'NULO')
             from storage.buckets where id = '${BUCKET_DE_FOTOS}';`),
    );
    expect(linha).toBe(`true|${TAMANHO_MAXIMO_DA_FOTO}|image/png,image/jpeg`);
  });

  it("NENHUMA policy de storage.objects nomeia o bucket — só o service_role grava", () => {
    const policies = lastLine(
      sql(`select coalesce(string_agg(policyname, ',' order by policyname), 'NENHUMA')
             from pg_policies
            where schemaname = 'storage' and tablename = 'objects'
              and (coalesce(qual, '') || coalesce(with_check, '')) like '%${BUCKET_DE_FOTOS}%';`),
    );
    expect(policies).toBe("NENHUMA");
  });
});
