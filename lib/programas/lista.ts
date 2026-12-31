/** Regras puras da lista de programas: a chave que evita repetição, a busca e os textos das mensagens. */
import { casaTodasAsPalavras, palavrasDaBusca } from "@/lib/inbox/termo-de-busca";

export const SISTEMAS = ["windows", "mac", "ambos"] as const;
export type Sistema = (typeof SISTEMAS)[number];
export const ROTULO_DO_SISTEMA: Record<Sistema, string> = { windows: "Windows", mac: "Mac", ambos: "Windows e Mac" };

export interface DadosDoPrograma {
  nome: string;
  versoes: string | null;
  sistema: Sistema | null;
  site: string | null;
  licenca: string | null;
  requisitos: string | null;
  remoto: boolean | null;
  valor: string | null;
  observacoes: string | null;
}
export interface Programa extends DadosDoPrograma {
  id: string;
}

export interface DadosDoPedido {
  programa: string;
  versao: string | null;
  sistema: "windows" | "mac" | null;
  uso: string | null;
  tem_licenca: boolean | null;
  precisa_ate: string | null;
  responder_ate: string;
}
/** O pedido como a conversa do cliente o mostra. */
export interface PedidoDoCliente {
  id: string;
  programa: string;
  versao: string | null;
  situacao: "aberta" | "conseguimos" | "nao_conseguimos";
  motivo: string | null;
  responder_ate: string;
  mensagem_preparada_em: string | null;
}

const dobrar = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
export const chaveDoPrograma = (nome: string, versoes?: string | null): string => (versoes ? `${dobrar(nome)}|${dobrar(versoes)}` : dobrar(nome));

export function procurarProgramas<T extends DadosDoPrograma>(programas: readonly T[], busca: string): T[] {
  const palavras = palavrasDaBusca(busca);
  return programas.filter((p) => casaTodasAsPalavras(palavras, [p.nome, p.versoes, p.licenca, p.observacoes]));
}

export const dataBr = (iso: string) => iso.split("-").reverse().join("/");

/** «Ana, já podemos…» ou, sem nome, «Já podemos…». */
function comNome(nome: string | null, frase: string): string {
  const primeiro = nome?.trim().split(/\s+/)[0];
  return primeiro ? `${primeiro}, ${frase}` : frase.charAt(0).toUpperCase() + frase.slice(1);
}

/** Pergunta só o que ainda não se sabe. */
export function textoDaSolicitacao(nome: string | null, p: DadosDoPedido): string {
  const perguntas = [
    p.versao ? null : "Qual é a versão?",
    p.sistema ? null : "O seu computador é Windows ou Mac?",
    p.tem_licenca === null ? "Você já tem a licença?" : null,
    p.precisa_ate ? null : "Até quando você precisa?",
  ].filter(Boolean);
  return [
    comNome(nome, `ainda não temos o ${p.programa} na nossa lista de instalação, mas pedi para a equipe verificar.`),
    ...perguntas,
    `Volto a falar com você até ${dataBr(p.responder_ate)} para dizer se conseguimos.`,
  ].join(" ");
}

export function textoDoDisponivel(nome: string | null, p: Pick<DadosDoPrograma, "nome" | "versoes" | "valor">, foiPedido = false): string {
  const versao = p.versoes ? `, versão ${p.versoes}` : "";
  const valor = p.valor ? `O valor da instalação é ${p.valor}, com a sua licença.` : "A instalação é feita com a sua licença, e já confirmo o valor com você.";
  return `${comNome(nome, `${foiPedido ? "verificamos e " : ""}já podemos instalar o ${p.nome}${versao}.`)} ${valor} Qual é o melhor horário para você?`;
}

export function textoDoNaoConseguimos(nome: string | null, programa: string, motivo: string, alternativa: string | null): string {
  const base = comNome(nome, `verificamos o ${programa} e, por enquanto, não conseguimos instalar, porque ${motivo.trim().replace(/[.\s]+$/, "")}.`);
  return alternativa ? `${base} Uma opção que pode atender é o ${alternativa}. Quer que eu veja se serve para o seu caso?` : base;
}

/** O que a tarefa diz a quem vai verificar. */
export function descricaoDaSolicitacao(p: DadosDoPedido): string {
  return [
    `Versão: ${p.versao ?? "não informada"}`,
    `Sistema: ${p.sistema ? ROTULO_DO_SISTEMA[p.sistema] : "não informado"}`,
    `Tem a licença: ${p.tem_licenca === null ? "não informado" : p.tem_licenca ? "sim" : "não"}`,
    ...(p.uso ? [`Para que usa: ${p.uso}`] : []),
    ...(p.precisa_ate ? [`Precisa até: ${dataBr(p.precisa_ate)}`] : []),
    `Responder ao cliente até: ${dataBr(p.responder_ate)}`,
    "",
    "Verifique se há instalador oficial, o tipo de licença, os requisitos e o valor. Responda em Programas, aba Solicitações.",
  ].join("\n");
}
