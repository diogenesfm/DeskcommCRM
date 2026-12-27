/**
 * Termos de outras empresas (docs/specs/separacao-entre-empresas.md): nomes que
 * não podem aparecer nos textos desta empresa. A lista mora em
 * `organizations.settings.crm.termos_de_outras_empresas` e nasce vazia.
 *
 * A recusa na GRAVAÇÃO é do banco (migration 9655, gatilho
 * `trg_texto_de_outra_empresa`); aqui ficam a leitura da lista, a mesma
 * comparação para o que não é gravação (a resposta da IA, o material
 * indexado) e a tradução do erro do banco.
 */
import { z } from "zod";

/** SQLSTATE que o gatilho usa. */
const SQLSTATE = "OE001";

export const MAXIMO_DE_TERMOS = 40;

export const termosSchema = z
  .array(z.string().trim().min(3).max(60))
  .max(MAXIMO_DE_TERMOS)
  .transform((termos) => {
    const vistos = new Set<string>();
    return termos.filter((termo) => {
      const chave = textoComparavel(termo);
      if (vistos.has(chave)) return false;
      vistos.add(chave);
      return true;
    });
  });

/** Sem acento e em minúsculas, como `fn_texto_comparavel` no banco. */
export function textoComparavel(texto: string): string {
  return texto.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function termosDaOrganizacao(settings: unknown): string[] {
  const lista = (settings as { crm?: { termos_de_outras_empresas?: unknown } } | null | undefined)?.crm
    ?.termos_de_outras_empresas;
  return Array.isArray(lista)
    ? lista.filter((t): t is string => typeof t === "string" && t.trim().length >= 3).map((t) => t.trim())
    : [];
}

/** O primeiro termo de outra empresa que o texto cita, ou `null`. */
export function termoDeOutraEmpresa(texto: string, termos: readonly string[]): string | null {
  if (termos.length === 0) return null;
  const alvo = textoComparavel(texto);
  return termos.find((termo) => alvo.includes(textoComparavel(termo))) ?? null;
}

export type ErroDoBanco = { code?: string | null; details?: string | null; detail?: string | null } | null | undefined;

/** O termo que o gatilho recusou, ou `null` quando o erro é outro. */
export function termoRecusadoPeloBanco(erro: ErroDoBanco): string | null {
  if (erro?.code !== SQLSTATE) return null;
  return erro.details ?? erro.detail ?? "";
}

export function mensagemDoTermo(termo: string, t: (texto: string) => string): string {
  return `${t("Este texto cita outra empresa e não foi salvo. Termo:")} ${termo}`;
}

/** Para quem devolve `message` em vez de resposta de API (tela do agente e conector). */
export function mensagemDoErroDeTexto(erro: (ErroDoBanco & { message?: string }) | null | undefined): string | undefined {
  const termo = termoRecusadoPeloBanco(erro);
  return termo === null ? erro?.message : mensagemDoTermo(termo, (texto) => texto);
}

interface Consulta {
  query: (sql: string, valores: unknown[]) => Promise<{ rows: unknown[] }>;
}

/** A lista pela conexão do worker. Falha vira `null`: quem chama registra e decide. */
export async function lerTermosPelaConexao(db: Consulta, organizationId: string): Promise<string[] | null> {
  try {
    const { rows } = await db.query("select settings from organizations where id = $1", [organizationId]);
    return termosDaOrganizacao((rows[0] as { settings?: unknown } | undefined)?.settings);
  } catch {
    return null;
  }
}
