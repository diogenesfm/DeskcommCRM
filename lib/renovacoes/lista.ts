/** Regras puras da lista de renovações: em que grupo cada venda cai e o texto do convite. */
import { phoneLookupVariants } from "@/lib/channels/phone-variants";

export const SITUACOES = ["ativa", "avisada", "renovada", "nao_renovou"] as const;
export type SituacaoDaRenovacao = (typeof SITUACOES)[number];
export const FILTROS = ["vencidas", "30", "60", "90", "sem_telefone", "a_conferir", "encerradas", "todas"] as const;
export type FiltroDeRenovacao = (typeof FILTROS)[number];

export interface Renovacao {
  id: string;
  contact_id: string | null;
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
  observacao: string | null;
  situacao: SituacaoDaRenovacao;
  preparada_em: string | null;
}
export interface RenovacaoDaLista extends Renovacao {
  /** Dias até vencer; negativo quando já venceu. */
  dias: number;
  /** O mesmo cliente comprou de novo perto do vencimento: a renovação já aconteceu. */
  comprou_de_novo_em: string | null;
}

const DIA = 86_400_000;
const emDias = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / DIA;
/** Compra a partir de 90 dias antes do vencimento conta como renovação dele. */
const ANTECEDENCIA = 90;

function clientes(r: Renovacao): string[] {
  return [
    ...(r.contact_id ? [`c:${r.contact_id}`] : []),
    ...(r.telefone ? phoneLookupVariants(r.telefone).map((t) => `t:${t}`) : []),
    ...(r.email ? [`e:${r.email.toLowerCase()}`] : []),
  ];
}

export function montarLista(vendas: readonly Renovacao[], hoje: string): RenovacaoDaLista[] {
  const compras = new Map<string, string[]>();
  for (const v of vendas) for (const c of clientes(v)) compras.set(c, [...(compras.get(c) ?? []), v.comprado_em]);
  return vendas.map((v) => {
    const depois = clientes(v)
      .flatMap((c) => compras.get(c) ?? [])
      .filter((d) => d > v.comprado_em && emDias(d) >= emDias(v.vence_em) - ANTECEDENCIA)
      .sort();
    return { ...v, dias: emDias(v.vence_em) - emDias(hoje), comprou_de_novo_em: depois[0] ?? null };
  });
}

const emAberto = (r: RenovacaoDaLista) => (r.situacao === "ativa" || r.situacao === "avisada") && !r.comprou_de_novo_em;

export function cabeNoFiltro(r: RenovacaoDaLista, filtro: FiltroDeRenovacao): boolean {
  switch (filtro) {
    case "todas":
      return true;
    case "encerradas":
      return !emAberto(r);
    case "vencidas":
      return emAberto(r) && r.dias < 0;
    case "sem_telefone":
      return emAberto(r) && !r.telefone && !r.contact_id;
    case "a_conferir":
      return emAberto(r) && r.prazo_estimado;
    default:
      return emAberto(r) && r.dias >= 0 && r.dias <= Number(filtro);
  }
}

const dataBr = (iso: string) => iso.split("-").reverse().join("/");

/** O texto que abre pronto na conversa. A pessoa lê, ajusta e envia. */
export function textoDoConvite(r: Pick<Renovacao, "nome" | "produto" | "vence_em">, hoje: string): string {
  const primeiro = r.nome.trim().split(/\s+/)[0]!;
  const nome = primeiro.charAt(0).toUpperCase() + primeiro.slice(1).toLowerCase();
  const quando = r.vence_em < hoje ? `venceu em ${dataBr(r.vence_em)}` : r.vence_em === hoje ? "vence hoje" : `vence em ${dataBr(r.vence_em)}`;
  // Fora do molde: um molde iniciado por "Olá, " contaria como prova para qualquer
  // saudação das lições (`curso/licoes-apontam-para-a-tela.test.ts`).
  return "Olá, " + nome + `! Tudo bem?\n\nSua licença do ${r.produto} ${quando}. Quer que eu já prepare a renovação para você continuar protegido?`;
}

export function hojeEmSaoPaulo(agora = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(agora);
}
