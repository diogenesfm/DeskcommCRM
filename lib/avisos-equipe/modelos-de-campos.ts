/**
 * Modelos de campos do relatório do dia, com as MESMAS chaves que o Quadro de
 * Metas já usa por função. O dono escolhe um modelo no cadastro da pessoa e
 * ajusta se precisar; o texto de cada linha é o que o funcionário escreve no
 * relatório, para o Claude achar o número.
 */
import type { CampoDoRelatorio } from "@/lib/avisos-equipe/campos";

const n = (chave: string, descricao: string): CampoDoRelatorio => ({ chave, descricao, tipo: "numero" });
const s = (chave: string, descricao: string): CampoDoRelatorio => ({ chave, descricao, tipo: "sim_nao" });

export const MODELOS_DE_CAMPOS: { id: string; rotulo: string; campos: CampoDoRelatorio[] }[] = [
  {
    id: "recepcao",
    rotulo: "Recepção e vendas",
    campos: [
      n("prospects", "Prospects do dia"),
      n("leadsQual", "Leads qualificados"),
      n("leadsTotal", "Leads no total"),
      n("followups", "Follow-ups feitos"),
      n("agHoje", "Agendados para hoje"),
      n("atendidos", "Clientes atendidos"),
      n("faltas", "Faltas de clientes"),
      n("agAmanha", "Agendados para amanhã"),
      s("ponto", "Bateu o ponto"),
    ],
  },
  {
    id: "comercial",
    rotulo: "Gerência comercial",
    campos: [
      n("prospects", "🎯 Prospects (o feito, em 'feito/meta')"),
      n("vendasValor", "💵 Vendas: valor em reais"),
      n("vendasN", "💵 Vendas: número de vendas"),
      n("apresentados", "🧾 Orçamentos apresentados"),
      n("fechados", "🧾 Orçamentos fechados"),
      n("procedimentos", "💉 Procedimentos realizados"),
      s("anamnese", "💉 Anamnese e termo 100% (✅/❌)"),
      n("acompFeitos", "📞 Acompanhamentos 72h feitos"),
      n("acompTotal", "📞 Acompanhamentos 72h no total"),
      n("pagN", "💰 Pagamentos pendentes: quantidade"),
      n("pagValor", "💰 Pagamentos pendentes: valor em reais"),
    ],
  },
  {
    id: "marketing",
    rotulo: "Marketing",
    campos: [
      n("prospects", "Prospects do dia"),
      n("leadsTrafego", "Leads do tráfego pago"),
      n("investido", "Investido no tráfego (R$)"),
      n("cplRel", "Custo por lead (R$)"),
      n("goiania", "Leads de Goiânia"),
      n("leadsPassados", "Leads passados para o comercial"),
      s("stories", "Stories postados"),
      s("reels", "Reels postado"),
      s("antesDepois", "Antes e depois postado"),
      s("drive", "Drive organizado"),
      n("procedimentos", "Procedimentos realizados"),
      s("insumos", "Insumos conferidos"),
    ],
  },
];

/** Uma linha por campo: `chave | tipo | descrição` (tipo: numero, sim_nao ou texto). */
export function camposParaTexto(campos: CampoDoRelatorio[]): string {
  return campos.map((c) => `${c.chave} | ${c.tipo} | ${c.descricao}`).join("\n");
}

export function textoParaCampos(texto: string): CampoDoRelatorio[] {
  return texto
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [chave = "", tipo = "numero", ...resto] = l.split("|").map((x) => x.trim());
      const t = tipo === "sim_nao" || tipo === "texto" ? tipo : "numero";
      return { chave, tipo: t, descricao: resto.join(" | ") || chave };
    });
}
