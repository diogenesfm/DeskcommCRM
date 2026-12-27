import { z } from "zod";
import { zernioBaseUrl } from "../zernio/credentials";
export class SocialError extends Error {
  constructor(
    message: string,
    public status = 502,
    public upstreamStatus?: number,
  ) {
    super(message);
  }
}
/** Fixed provider origin. Credentials never follow a redirect to another host. */
export async function socialRequest(
  key: string,
  path: string,
  body?: unknown,
  method: "GET" | "POST" | "PUT" | "DELETE" = body === undefined ? "GET" : "POST",
): Promise<unknown> {
  const response = await fetch(`${zernioBaseUrl()}/v1/${path}`, {
    method,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok)
    throw new SocialError(
      response.status === 401 || response.status === 403
        ? "Acesso recusado. Confira a chave e as permissões no provedor."
        : `O provedor não concluiu a operação (HTTP ${response.status}).`,
      response.status === 429 ? 429 : 502,
      response.status,
    );
  // A DELETE may answer 204 or an empty body; nothing in it is needed.
  return method === "DELETE" ? null : response.json();
}
const conversationsSchema = z.object({
  data: z.array(z.object({ participantId: z.string().nullish(), participantPicture: z.string().nullish() })),
  pagination: z.object({ hasMore: z.boolean().nullish(), nextCursor: z.string().nullish() }).nullish(),
});
/** ponytail: 500 conversas por conta; quem ficou para trás disso entra quando voltar a escrever. */
const MAX_CONVERSATION_PAGES = 5;
/** Participant id → avatar URL. https://docs.zernio.com (GET /v1/inbox/conversations). */
export async function listParticipantPictures(key: string, accountId: string): Promise<Map<string, string>> {
  const pictures = new Map<string, string>();
  let cursor: string | null = null;
  for (let page = 0; page < MAX_CONVERSATION_PAGES; page++) {
    const parsed = conversationsSchema.safeParse(
      await socialRequest(
        key,
        `inbox/conversations?accountId=${encodeURIComponent(accountId)}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      ),
    );
    if (!parsed.success) throw new SocialError("O provedor retornou uma lista de conversas inválida.");
    for (const c of parsed.data.data) {
      if (c.participantId && c.participantPicture && !pictures.has(c.participantId))
        pictures.set(c.participantId, c.participantPicture);
    }
    cursor = parsed.data.pagination?.hasMore ? (parsed.data.pagination.nextCursor ?? null) : null;
    if (!cursor) break;
  }
  return pictures;
}
const accountSchema = z.object({
  _id: z.string(),
  platform: z.string(),
  username: z.string().nullish(),
  displayName: z.string().nullish(),
  isActive: z.boolean(),
  profileId: z.union([z.string(), z.object({ _id: z.string(), name: z.string().optional() })]),
});
export type SocialAccount = z.infer<typeof accountSchema>;
export async function listSocialAccounts(key: string, profileId: string): Promise<SocialAccount[]> {
  const parsed = z
    .object({ accounts: z.array(accountSchema) })
    .safeParse(await socialRequest(key, `accounts?profileId=${encodeURIComponent(profileId)}`));
  if (!parsed.success) throw new SocialError("O provedor retornou uma lista de contas inválida.");
  return parsed.data.accounts.filter(
    (a) => (typeof a.profileId === "string" ? a.profileId : a.profileId._id) === profileId,
  );
}
