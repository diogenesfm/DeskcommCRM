/** A planilha de programas, lida no navegador (docs/specs/lista-de-programas.md). */
import type { DadosDoPrograma, Sistema } from "@/lib/programas/lista";
import { separarCelulas } from "@/lib/renovacoes/planilha";

export const TETO_DA_IMPORTACAO = 500;

const dobrar = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Pelo começo do título: o modelo explica as opções entre parênteses. */
const COLUNAS = {
  nome: /^(programa|nome|software)\b/,
  versoes: /^vers/,
  sistema: /^(windows|sistema|plataforma)\b/,
  site: /^(site|link|instalador)\b/,
  licenca: /^(tipo de licenca|licenca)\b/,
  requisitos: /^requisitos\b/,
  remoto: /^(instala remoto|remoto)\b/,
  valor: /^(valor|preco)\b/,
  observacoes: /^(observac|obs\b)/,
} as const;
type Coluna = keyof typeof COLUNAS;

export function lerSistema(bruto: string): Sistema | null {
  const s = dobrar(bruto);
  const ambos = /\b(ambos|os dois)\b/.test(s);
  const windows = ambos || /\b(windows|win|pc)\b/.test(s);
  const mac = ambos || /\bmac/.test(s);
  return windows && mac ? "ambos" : windows ? "windows" : mac ? "mac" : null;
}

export function lerSimOuNao(bruto: string): boolean | null {
  const s = dobrar(bruto);
  return /^(s|sim|x|yes)\b/.test(s) ? true : /^(n|nao|no)\b/.test(s) ? false : null;
}

/** «www.exemplo.com» ganha `https://`; o que não for endereço da web fica de fora. */
export function lerSite(bruto: string): string | null {
  const s = bruto.trim();
  if (!s || /\s/.test(s)) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(s) ? s : `https://${s}`);
    return /^https?:$/.test(url.protocol) && url.hostname.includes(".") && url.href.length <= 500 ? url.href : null;
  } catch {
    return null;
  }
}

/** `null` quando não há uma linha de títulos com a coluna Programa. */
export function lerPlanilhaDeProgramas(texto: string): { linhas: DadosDoPrograma[]; sites_recusados: number } | null {
  const celulas = separarCelulas(texto);
  const indices = (linha: string[]) => {
    const titulos = linha.map(dobrar);
    return Object.fromEntries(Object.entries(COLUNAS).map(([c, re]) => [c, titulos.findIndex((t) => re.test(t))])) as Record<Coluna, number>;
  };
  // Duas colunas conhecidas: «Programa» sozinho pode ser só o título da planilha.
  const cabecalho = celulas.slice(0, 30).findIndex((l) => {
    const i = indices(l);
    return i.nome >= 0 && Object.values(i).filter((x) => x >= 0).length >= 2;
  });
  if (cabecalho < 0) return null;
  const col = indices(celulas[cabecalho]!);
  let sites_recusados = 0;
  const linhas = celulas.slice(cabecalho + 1).flatMap((celula) => {
    const ler = (c: Coluna, teto: number) => (col[c] < 0 ? "" : (celula[col[c]] ?? "").replace(/\s+/g, " ").trim()).slice(0, teto) || null;
    const nome = ler("nome", 120);
    if (!nome) return [];
    const siteLido = ler("site", 500);
    const site = lerSite(siteLido ?? "");
    if (siteLido && !site) sites_recusados++;
    return [
      {
        nome,
        versoes: ler("versoes", 200),
        sistema: lerSistema(ler("sistema", 60) ?? ""),
        site,
        licenca: ler("licenca", 200),
        requisitos: ler("requisitos", 500),
        remoto: lerSimOuNao(ler("remoto", 20) ?? ""),
        valor: ler("valor", 200),
        observacoes: ler("observacoes", 1000),
      },
    ];
  });
  return { linhas, sites_recusados };
}
