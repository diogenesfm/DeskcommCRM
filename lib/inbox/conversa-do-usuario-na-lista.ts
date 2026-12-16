/**
 * A lista de conversas lê `conversa_do_usuario` (9632) de QUEM está olhando:
 * o filtro "Favoritas" e, em cada linha, `silenciada_ate` e `favorita`
 * (docs/specs/menu-do-botao-direito.md). A leitura é pela sessão — a RLS só
 * devolve a linha da própria pessoa. Ator que não é pessoa (token do MCP) não
 * tem favoritas nem silêncio.
 */

interface Consulta {
  select: (c: string) => Consulta;
  eq: (c: string, v: unknown) => Consulta;
  in: (c: string, v: unknown[]) => Consulta;
  not: (c: string, op: string, v: unknown) => Consulta;
  then: PromiseLike<{ data: unknown[] | null; error: unknown }>["then"];
}
interface Leitor {
  from: (t: string) => unknown;
}

function tabela(db: Leitor): Consulta {
  return db.from("conversa_do_usuario") as Consulta;
}

/** Ids das conversas favoritas da pessoa. Falha de leitura = nenhuma. */
export async function idsDasFavoritas(db: Leitor, organizationId: string, userId: string | null): Promise<string[]> {
  if (!userId) return [];
  try {
    const { data } = await tabela(db)
      .select("conversation_id")
      .eq("organization_id", organizationId)
      .eq("user_id", userId)
      .not("favorita_em", "is", null);
    return ((data ?? []) as Array<{ conversation_id: string }>).map((l) => l.conversation_id);
  } catch {
    return [];
  }
}

export interface CamposDaPessoa {
  silenciada_ate: string | null;
  favorita: boolean;
}

/**
 * Põe `silenciada_ate` e `favorita` em cada conversa da página. Sem linha (ou
 * se a leitura falhar) a conversa sai como não silenciada e não favorita: o
 * menu e os ícones nunca afirmam o que não leram.
 */
export async function anexarCamposDaPessoa<T extends { id: string }>(
  db: Leitor,
  organizationId: string,
  userId: string | null,
  pagina: T[],
): Promise<Array<T & CamposDaPessoa>> {
  const vazio = (c: T) => ({ ...c, silenciada_ate: null, favorita: false });
  if (!userId || pagina.length === 0) return pagina.map(vazio);
  let linhas: Array<{ conversation_id: string; silenciada_ate: string | null; favorita_em: string | null }> = [];
  try {
    const { data } = await tabela(db)
      .select("conversation_id, silenciada_ate, favorita_em")
      .eq("organization_id", organizationId)
      .eq("user_id", userId)
      .in("conversation_id", pagina.map((c) => c.id));
    linhas = (data ?? []) as typeof linhas;
  } catch {
    linhas = [];
  }
  const porConversa = new Map(linhas.map((l) => [l.conversation_id, l]));
  return pagina.map((c) => {
    const l = porConversa.get(c.id);
    return l ? { ...c, silenciada_ate: l.silenciada_ate, favorita: l.favorita_em != null } : vazio(c);
  });
}
