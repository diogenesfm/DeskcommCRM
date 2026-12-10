/**
 * POST /api/v1/mensagens-agendadas/midia — sobe o anexo de uma mensagem agendada
 * na conversa (multipart, campo `file`).
 *
 * Mesmo caminho do anexo dos avisos à equipe (`avisos-equipe/midia`): fica em
 * `<org>/avisos/<uuid>.<ext>` no bucket `whatsapp-media` e é copiado para a
 * pasta da conversa na hora do envio. As travas são as da mídia da conversa:
 * tipo e tamanho aceitos pelo canal e antivírus antes de guardar. Aqui o piso é
 * `agent`, o mesmo de quem agenda a mensagem.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { fail, ok } from "@/lib/api/wrappers";
import { lerCorpoComTeto } from "@/lib/api/corpo-com-teto";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { traduzir } from "@/lib/i18n/dicionario";
import { extFromMime, MAX_MEDIA_BYTES } from "@/lib/messaging/media/types";
import { nomeDeArquivoLimpo } from "@/lib/messaging/media/nome-de-arquivo";
import { validateOutboundMedia } from "@/lib/messaging/media/upload-validation";
import { transcodificarNotaDeVoz } from "@/lib/messaging/media/voice-transcode";
import { recusaDoAntivirus } from "@/lib/seguranca/recusa-de-arquivo";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "mensagens_agendadas" });
  if (!auth.ok) return auth.response;
  const orgId = auth.org.orgId;
  const t = (texto: string) => traduzir(texto, IDIOMA_PADRAO);

  const corpo = await lerCorpoComTeto(req, MAX_MEDIA_BYTES + 1_048_576, {
    requestId,
    idioma: IDIOMA_PADRAO,
    acimaDoTeto: t("Arquivo acima de 50MB."),
  });
  if (!corpo.ok) return corpo.response;
  const form = await corpo.corpo.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return fail("validation_failed", t("Campo 'file' (multipart) obrigatório."), 422, { requestId });
  }

  const mime = file.type || "application/octet-stream";
  const verdict = validateOutboundMedia(mime, file.size);
  if (!verdict.ok) {
    const status = verdict.code === "payload_too_large" ? 413 : verdict.code === "unsupported_media_type" ? 415 : 422;
    return fail(verdict.code, verdict.message, status, { requestId });
  }

  const marca = z.literal("1").nullable().safeParse(form?.get("nota_de_voz") ?? null);
  if (!marca.success) return fail("validation_failed", t("Campo 'nota_de_voz' inválido."), 422, { requestId });
  const notaDeVoz = marca.data === "1";

  const audio = await transcodificarNotaDeVoz({ buffer: Buffer.from(await file.arrayBuffer()), mime, notaDeVoz });
  const recusa = await recusaDoAntivirus(audio.buffer, { nome: file.name, requestId, origem: "mensagens_agendadas.midia", organizationId: orgId });
  if (recusa) return recusa;

  const path = `${orgId}/avisos/${randomUUID()}.${extFromMime(audio.mime)}`;
  const { error } = await createAdminClient()
    .storage.from("whatsapp-media")
    .upload(path, audio.buffer, { contentType: audio.mime, upsert: false });
  if (error) return fail("internal_error", t("Erro ao subir o arquivo."), 500, { requestId });

  return ok(
    {
      path,
      tipo: verdict.kind,
      mime: audio.mime,
      nome: nomeDeArquivoLimpo(file.name),
      tamanho: audio.buffer.length,
      como_voz: notaDeVoz && verdict.kind === "audio",
    },
    { requestId },
  );
}
