import { describe, expect, it } from "vitest";
import { horaDeChecar } from "@/lib/avisos-equipe/checagem";
import { camposParaTexto, MODELOS_DE_CAMPOS, textoParaCampos } from "@/lib/avisos-equipe/modelos-de-campos";
import {
  cabecalhoDoRelatorio,
  dataDoRelatorio,
  esquemaDaLeitura,
  membroDoCabecalho,
  textoDoResumo,
} from "@/lib/avisos-equipe/relatorio-do-dia";

const TZ = "America/Sao_Paulo";

// O exemplo real mandado pelo dono (Filipi, 30/11), com os espaços e o caractere invisível do WhatsApp.
const FILIPI = `📊 Relatório Filipi referentes aos dias – 30/11

 💵 Vendas (R$/nº):  3.012,30  / 3 venda

🎯 Prospects: 30/30
🧾 Orçamentos: Apresentados 0 / 0 fechados
💉 Procedimentos realizados: 1(anamnese e termo 100%: ✅)
📞 Acompanhamentos 72h: 0 de 0
💰 Pagamentos pendentes: 0
⚠️ Observações: 0

* Mensagem de bom dia: ✅
* ⁠Temperatura frigobar: ❌`;

const membros = [
  { id: "a", nome: "Ana Luiza", apelido: "ana", telefone: "+5562900000001" },
  { id: "f", nome: "Filipi Souza", apelido: "filipi", telefone: "+5562900000002" },
  { id: "m", nome: "Marcos", apelido: null, telefone: "+5562900000003" },
];

describe("cabeçalho do relatório", () => {
  it("reconhece o relatório real do Filipi", () => {
    expect(cabecalhoDoRelatorio(FILIPI)).toEqual({ nome: "Filipi", dia: 30, mes: 11, ano: null });
  });
  it("aceita variações e ignora mensagem comum", () => {
    expect(cabecalhoDoRelatorio("Relatório da Ana 02/12/2026\n...")).toMatchObject({ nome: "Ana", dia: 2, mes: 12, ano: 2026 });
    expect(cabecalhoDoRelatorio("relatorio marcos")).toMatchObject({ nome: "marcos", dia: null });
    expect(cabecalhoDoRelatorio("Bom dia, pessoal! Mandem o relatório até 20h")).toBeNull();
  });
  it("acha a pessoa pelo apelido ou pelo primeiro nome, sem acento", () => {
    expect(membroDoCabecalho("Filipi", membros)?.id).toBe("f");
    expect(membroDoCabecalho("ANA", membros)?.id).toBe("a");
    expect(membroDoCabecalho("Márcos", membros)?.id).toBe("m");
    expect(membroDoCabecalho("Joana", membros)).toBeNull();
  });
  it("dois candidatos = ninguém", () => {
    expect(membroDoCabecalho("ana", [...membros, { id: "x", nome: "Ana Paula", apelido: null, telefone: "+5562900000009" }])).toBeNull();
  });
});

describe("data do relatório", () => {
  const cab = (dia: number | null, mes: number | null) => ({ nome: "x", dia, mes, ano: null });
  it("relatório de ontem mandado hoje cedo vale para ontem, sem aviso", () => {
    expect(dataDoRelatorio(cab(30, 11), new Date("2026-12-01T10:00:00-03:00"), TZ)).toEqual({ data: "2026-11-30", aviso: null });
  });
  it("31/12 mandado em 01/01 é do ano anterior", () => {
    expect(dataDoRelatorio(cab(31, 12), new Date("2027-01-01T08:00:00-03:00"), TZ).data).toBe("2026-12-31");
  });
  it("data estranha ganha aviso para conferir", () => {
    expect(dataDoRelatorio(cab(27, 10), new Date("2026-10-30T20:00:00-03:00"), TZ).aviso).toMatch(/Conferir/);
  });
  it("sem data no cabeçalho, vale o dia do envio no fuso da empresa", () => {
    expect(dataDoRelatorio(cab(null, null), new Date("2026-12-02T01:30:00Z"), TZ).data).toBe("2026-12-01");
  });
});

describe("checagem das 20:30", () => {
  const cfg = { ativo: true, horario: "20:30", dias: [1, 2, 3, 4, 5], tz: TZ, ultima_checagem: null as string | null };
  it("só depois do horário, em dia útil, uma vez por dia", () => {
    expect(horaDeChecar(cfg, new Date("2026-12-02T20:29:00-03:00"))).toBe(false);
    expect(horaDeChecar(cfg, new Date("2026-12-02T20:30:00-03:00"))).toBe(true);
    expect(horaDeChecar({ ...cfg, ultima_checagem: "2026-12-02" }, new Date("2026-12-02T21:00:00-03:00"))).toBe(false);
    expect(horaDeChecar(cfg, new Date("2026-12-05T21:00:00-03:00"))).toBe(false); // sábado
    expect(horaDeChecar({ ...cfg, ativo: false }, new Date("2026-12-02T21:00:00-03:00"))).toBe(false);
  });
});

describe("resumo e campos", () => {
  it("resumo ao dono", () => {
    expect(textoDoResumo({ data: "2026-12-02", enviaram: ["Ana", "Filipi"], faltaram: ["Marcos"], aConferir: ["Filipi"] })).toBe(
      "📊 *Relatórios de 02/12*\n✅ Enviaram: Ana, Filipi\n❌ Faltaram: Marcos\n⚠️ A conferir: Filipi",
    );
  });
  it("os modelos ida e volta pelo texto", () => {
    for (const m of MODELOS_DE_CAMPOS) expect(textoParaCampos(camposParaTexto(m.campos))).toEqual(m.campos);
  });
  it("o esquema da leitura aceita null e recusa tipo errado", () => {
    const e = esquemaDaLeitura([
      { chave: "vendasValor", descricao: "valor", tipo: "numero" },
      { chave: "anamnese", descricao: "ok", tipo: "sim_nao" },
    ]);
    expect(e.safeParse({ c: { vendasValor: 3012.3, anamnese: true }, checklist: [], obs: null }).success).toBe(true);
    expect(e.safeParse({ c: { vendasValor: null, anamnese: null }, checklist: [{ item: "Bom dia", feito: true }], obs: null }).success).toBe(true);
    expect(e.safeParse({ c: { vendasValor: "3.012,30", anamnese: true }, checklist: [], obs: null }).success).toBe(false);
  });
});
