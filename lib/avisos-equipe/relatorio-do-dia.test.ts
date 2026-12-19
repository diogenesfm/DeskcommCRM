import { describe, expect, it } from "vitest";
import { horaDeChecar } from "@/lib/avisos-equipe/checagem";
import { camposParaTexto, MODELOS_DE_CAMPOS, textoParaCampos } from "@/lib/avisos-equipe/modelos-de-campos";
import {
  cabecalhoDoRelatorio,
  dataDoRelatorio,
  esquemaDaLeitura,
  inicioDaLeitura,
  mandaRelatorio,
  relatoriosDasMensagens,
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

describe("o que a checagem lê", () => {
  const agora = new Date("2026-12-19T12:00:00Z");
  const horas = (d: Date) => (agora.getTime() - d.getTime()) / 3_600_000;

  it("a primeira checagem traz 30 dias de histórico; as seguintes, as últimas 36 horas", () => {
    expect(horas(inicioDaLeitura(null, agora))).toBe(30 * 24);
    expect(horas(inicioDaLeitura("2026-12-18", agora))).toBe(36);
  });
  it("depois de dias parada, volta até a última checagem, com teto de 30 dias", () => {
    expect(inicioDaLeitura("2026-12-11", agora).toISOString()).toBe("2026-12-11T00:00:00.000Z");
    expect(horas(inicioDaLeitura("2026-01-01", agora))).toBe(30 * 24);
  });

  const pessoa = (id: string, nome: string) => ({ id, nome, apelido: id, telefone: "", campos_do_relatorio: [{}] });
  const membros = [pessoa("ana", "Ana Luiza"), pessoa("filipi", "Filipi Viana"), pessoa("marcos", "Marcos Paulo")];
  const msg = (id: string, body: string | null, created_at = "2026-12-18T20:10:34Z") => ({ id, body, created_at });

  it("acha os relatórios da equipe no meio da conversa do grupo, como chegam de verdade", () => {
    const achados = relatoriosDasMensagens(
      [
        msg("1", "📊 Relatório Filipi referentes aos dias – 17 e 18/12\n💵 Vendas (R$/nº): 1"),
        msg("2", "Relatório diário\nLeads totais por dia 17/12"),
        msg("3", "📊 *Relatório Ana Luiza – 18/12*\n🎯 Prospects: 45/45"),
        msg("4", "*RELATÓRIO DO DIA · Clínica Elementus*\nSexta, 18/12/2026"),
        msg("5", "📊 *Relatório Marcos – 16/12\n🎯 Prospects: 60/60", "2026-12-16T21:00:58Z"),
        msg("6", null),
      ],
      membros,
      TZ,
    );
    expect(achados.map((r) => [r.membro.id, r.data, r.msg.id])).toEqual([
      ["filipi", "2026-12-18", "1"],
      ["ana", "2026-12-18", "3"],
      ["marcos", "2026-12-16", "5"],
    ]);
  });
  it("mandou de novo no mesmo dia: vale o último", () => {
    const achados = relatoriosDasMensagens(
      [msg("1", "Relatório Ana – 18/12\nProspects: 40"), msg("2", "Relatório Ana – 18/12\nProspects: 45")],
      membros,
      TZ,
    );
    expect(achados.map((r) => r.msg.id)).toEqual(["2"]);
  });
  it("só falta quem tem campos de relatório no cadastro", () => {
    expect(mandaRelatorio({ campos_do_relatorio: [{ chave: "prospects" }] })).toBe(true);
    expect(mandaRelatorio({ campos_do_relatorio: [] })).toBe(false);
    expect(mandaRelatorio({ campos_do_relatorio: null })).toBe(false);
  });
});
