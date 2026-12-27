/** Leitura e gravação de `renovacoes`, sempre pela organização recebida. */
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import type { Renovacao } from "@/lib/renovacoes/lista";
import type { LinhaDeRenovacao } from "@/lib/renovacoes/planilha";

export const COLUNAS_DA_RENOVACAO =
  "id, contact_id, nome, telefone, email, produto, quantidade, valor_centavos, comprado_em, vence_em, prazo_estimado, vendedor, equipamento, observacao, situacao, preparada_em";
const PAGINA = 1000;
const TETO = 20_000;

export async function lerRenovacoes(admin: SupabaseClient, org: string): Promise<Renovacao[]> {
  const todas: Renovacao[] = [];
  for (let de = 0; de < TETO; de += PAGINA) {
    const { data, error } = await admin
      .from("renovacoes")
      .select(COLUNAS_DA_RENOVACAO)
      .eq("organization_id", org)
      .order("vence_em", { ascending: true })
      .order("id")
      .range(de, de + PAGINA - 1);
    if (error) throw new Error(error.message);
    todas.push(...((data ?? []) as Renovacao[]));
    if ((data ?? []).length < PAGINA) break;
  }
  return todas;
}

/** Importar a mesma planilha de novo não duplica: a venda é reconhecida pelo que a identifica. */
export function chavesDasLinhas(linhas: readonly LinhaDeRenovacao[]): string[] {
  const vistas = new Map<string, number>();
  return linhas.map((l) => {
    const base = JSON.stringify([l.nome.toLowerCase(), l.telefone, l.comprado_em, l.produto.toLowerCase(), l.equipamento?.toLowerCase() ?? null, l.quantidade, l.valor_centavos]);
    // Duas vendas iguais no mesmo arquivo são duas vendas: a ordem as separa.
    const vez = (vistas.get(base) ?? 0) + 1;
    vistas.set(base, vez);
    return createHash("sha256").update(`${base}#${vez}`).digest("hex");
  });
}

/** Liga cada venda ao contato pelo telefone e, sem ele, pelo e-mail. Nome nunca liga. */
async function acharContatos(admin: SupabaseClient, org: string, linhas: readonly LinhaDeRenovacao[]): Promise<(string | null)[]> {
  const buscar = async (coluna: "phone_number" | "email_normalized", valores: string[]) => {
    const achados = new Map<string, string | null>();
    for (let i = 0; i < valores.length; i += 100) {
      const { data, error } = await admin
        .from("contacts")
        .select(`id, ${coluna}`)
        .eq("organization_id", org)
        .eq("is_anonymized", false)
        .is("is_merged_into", null)
        .in(coluna, valores.slice(i, i + 100));
      if (error) throw new Error(error.message);
      for (const c of (data ?? []) as unknown as Record<string, string>[]) {
        // Dois contatos com o mesmo dado: não dá para saber qual é, e não se liga a nenhum.
        achados.set(c[coluna]!, achados.has(c[coluna]!) ? null : c.id!);
      }
    }
    return achados;
  };
  const variantes = linhas.map((l) => (l.telefone ? phoneLookupVariants(l.telefone) : []));
  const [porTelefone, porEmail] = await Promise.all([
    buscar("phone_number", [...new Set(variantes.flat())]),
    buscar("email_normalized", [...new Set(linhas.flatMap((l) => (l.email ? [l.email] : [])))]),
  ]);
  return linhas.map((l, i) => variantes[i]!.map((v) => porTelefone.get(v)).find(Boolean) ?? (l.email ? (porEmail.get(l.email) ?? null) : null));
}

export async function gravarRenovacoes(
  admin: SupabaseClient,
  org: string,
  userId: string,
  linhas: readonly LinhaDeRenovacao[],
): Promise<{ gravadas: number; ja_existiam: number; ligadas: number }> {
  const chaves = chavesDasLinhas(linhas);
  const contatos = await acharContatos(admin, org, linhas);
  let gravadas = 0;
  let ligadas = 0;
  for (let i = 0; i < linhas.length; i += 200) {
    const lote = linhas.slice(i, i + 200).map((l, j) => ({
      ...l,
      organization_id: org,
      contact_id: contatos[i + j],
      chave_importacao: chaves[i + j],
      criada_por: userId,
    }));
    const { data, error } = await admin
      .from("renovacoes")
      .upsert(lote, { onConflict: "organization_id,chave_importacao", ignoreDuplicates: true })
      .select("contact_id");
    if (error) throw new Error(error.message);
    gravadas += (data ?? []).length;
    ligadas += (data ?? []).filter((r) => r.contact_id).length;
  }
  return { gravadas, ja_existiam: linhas.length - gravadas, ligadas };
}
