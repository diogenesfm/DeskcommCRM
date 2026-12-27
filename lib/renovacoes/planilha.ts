/**
 * A planilha de vendas que vencem, lida NO NAVEGADOR (docs/specs/renovacoes.md).
 *
 * A planilha tem uma coluna com a chave de licença de cada cliente. Ela não sai
 * do computador de quem importa: só as colunas da lista abaixo são lidas, e o que
 * parecer chave dentro de outra coluna vira «[chave removida]», aqui e de novo no
 * servidor.
 */
import { normalizePhoneBR } from "@/lib/channels/phone-variants";

export interface LinhaDeRenovacao {
  nome: string;
  telefone: string | null;
  email: string | null;
  produto: string;
  quantidade: number;
  valor_centavos: number | null;
  comprado_em: string;
  vence_em: string;
  prazo_estimado: boolean;
  vendedor: string | null;
  equipamento: string | null;
}

export type MotivoDeFora = "sem_nome" | "sem_produto" | "sem_data" | "vencimento_invalido";
export interface LeituraDaPlanilha {
  linhas: LinhaDeRenovacao[];
  fora: { linha: number; motivo: MotivoDeFora }[];
}

const CHAVE_DE_LICENCA = /\b[A-Z0-9]{4,8}(?:-[A-Z0-9]{4,8}){2,}\b/gi;
export const semChave = (texto: string): string => texto.replace(CHAVE_DE_LICENCA, "[chave removida]");

/** Texto separado por tabulação (colado da planilha), ponto e vírgula ou vírgula (CSV), com aspas. */
export function separarCelulas(texto: string): string[][] {
  const limpo = texto.replace(/^\uFEFF/, "");
  const amostra = limpo.slice(0, 5_000);
  const sep = ["\t", ";", ","].reduce((a, b) => (amostra.split(b).length > amostra.split(a).length ? b : a));
  const linhas: string[][] = [];
  let linha: string[] = [];
  let celula = "";
  let aspas = false;
  for (let i = 0; i < limpo.length; i++) {
    const c = limpo[i]!;
    if (aspas) {
      if (c !== '"') celula += c;
      else if (limpo[i + 1] === '"') celula += limpo[++i];
      else aspas = false;
    } else if (c === '"' && celula === "") aspas = true;
    else if (c === sep) {
      linha.push(celula);
      celula = "";
    } else if (c === "\n") {
      linhas.push([...linha, celula.replace(/\r$/, "")]);
      linha = [];
      celula = "";
    } else celula += c;
  }
  if (celula || linha.length) linhas.push([...linha, celula]);
  return linhas;
}

const dobrar = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const COLUNAS = {
  nome: /^(nome|cliente|nome do cliente)$/,
  telefone: /^(numero|telefone|celular|whatsapp|contato)$/,
  email: /^e-?mail( do cliente)?$/,
  produto: /^(produto|licenca|antivirus)$/,
  quantidade: /^(qnt|qtd|qtde|quantidade)\.?$/,
  valor: /^(valor|preco|valor total)$/,
  comprado: /^(data da compra|data de compra|data da venda|compra|data)$/,
  vence: /^(vence em|vencimento|data de vencimento|validade)$/,
  vendedor: /^(revendedor|vendedor|vendido por)$/,
  equipamento: /^(equipamento|maquina|computador)$/,
} as const;
type Coluna = keyof typeof COLUNAS;

/** `dd/mm/aaaa` (ou `dd/mm/aa`) e `aaaa-mm-dd`, só se o dia existe. */
export function lerData(bruto: string): string | null {
  const br = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/.exec(bruto.trim());
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(bruto.trim());
  const partes = br ? [br[3]!.length === 2 ? `20${br[3]}` : br[3]!, br[2]!, br[1]!] : iso ? iso.slice(1) : null;
  if (!partes) return null;
  const [a, m, d] = partes.map(Number) as [number, number, number];
  const data = new Date(Date.UTC(a, m - 1, d));
  if (a < 2000 || a > 2100 || data.getUTCMonth() !== m - 1 || data.getUTCDate() !== d) return null;
  return data.toISOString().slice(0, 10);
}

/** «R$ 1.175,00» e «1175.50» em centavos. */
export function lerValor(bruto: string): number | null {
  const s = bruto.replace(/[^\d.,]/g, "");
  if (!/\d/.test(s)) return null;
  const decimal = /[.,](\d{1,2})$/.exec(s);
  const inteiro = (decimal ? s.slice(0, decimal.index) : s).replace(/\D/g, "") || "0";
  const centavos = Number(inteiro) * 100 + (decimal ? Number(decimal[1]!.padEnd(2, "0")) : 0);
  return Number.isSafeInteger(centavos) && centavos < 1e11 ? centavos : null;
}

/** «2 anos», «2+ anos», «18 meses» dentro do nome do produto. */
export function lerPrazoEmMeses(produto: string): number | null {
  const achados = [...dobrar(produto).matchAll(/(\d{1,2})\s*\+?\s*(anos?|mes(?:es)?)\b/g)];
  const ultimo = achados.at(-1);
  const meses = ultimo ? Number(ultimo[1]) * (ultimo[2]!.startsWith("ano") ? 12 : 1) : 0;
  return meses >= 1 && meses <= 120 ? meses : null;
}

/** Soma meses sem pular de mês: 31/01 + 1 mês é 28 ou 29/02. */
export function somarMeses(iso: string, meses: number): string {
  const [a, m, d] = iso.split("-").map(Number) as [number, number, number];
  const ultimoDia = new Date(Date.UTC(a, m + meses, 0)).getUTCDate();
  return new Date(Date.UTC(a, m - 1 + meses, Math.min(d, ultimoDia))).toISOString().slice(0, 10);
}

/** `null` quando não há uma linha de títulos com nome, produto e data da compra. */
export function lerPlanilha(texto: string): LeituraDaPlanilha | null {
  const celulas = separarCelulas(texto);
  const indices = (linha: string[]) => {
    const titulos = linha.map(dobrar);
    // Título repetido (a planilha tem duas «Qnt»): vale o primeiro.
    return Object.fromEntries(Object.entries(COLUNAS).map(([c, re]) => [c, titulos.findIndex((t) => re.test(t))])) as Record<Coluna, number>;
  };
  const cabecalho = celulas.slice(0, 30).findIndex((l) => {
    const i = indices(l);
    return i.nome >= 0 && i.produto >= 0 && i.comprado >= 0;
  });
  if (cabecalho < 0) return null;
  const col = indices(celulas[cabecalho]!);

  const leitura: LeituraDaPlanilha = { linhas: [], fora: [] };
  celulas.slice(cabecalho + 1).forEach((celula, i) => {
    const ler = (c: Coluna, teto = 200) => (col[c] < 0 ? "" : semChave((celula[col[c]] ?? "").replace(/\s+/g, " ").trim()).slice(0, teto));
    const nome = ler("nome", 160);
    const produto = ler("produto");
    const data = ler("comprado");
    // Linha vazia ou só o nome do mês («JANEIRO») não é venda e não é erro.
    if ([nome, produto, data].filter(Boolean).length <= 1) return;
    const fora = (motivo: MotivoDeFora) => void leitura.fora.push({ linha: cabecalho + i + 2, motivo });
    if (!nome) return fora("sem_nome");
    if (!produto) return fora("sem_produto");
    const comprado_em = lerData(data);
    if (!comprado_em) return fora("sem_data");
    const informado = lerData(ler("vence"));
    const meses = lerPrazoEmMeses(produto);
    const vence_em = informado ?? somarMeses(comprado_em, meses ?? 12);
    if (vence_em < comprado_em) return fora("vencimento_invalido");
    const quantidade = Number.parseInt(ler("quantidade"), 10);
    const email = ler("email").toLowerCase();
    leitura.linhas.push({
      nome,
      telefone: normalizePhoneBR(ler("telefone")),
      email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : null,
      produto,
      quantidade: quantidade >= 1 && quantidade <= 9999 ? quantidade : 1,
      valor_centavos: lerValor(ler("valor")),
      comprado_em,
      vence_em,
      prazo_estimado: !informado && meses === null,
      vendedor: ler("vendedor", 120) || null,
      equipamento: ler("equipamento") || null,
    });
  });
  return leitura;
}
