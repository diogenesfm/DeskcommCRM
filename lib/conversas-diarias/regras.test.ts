import { describe, expect, it } from "vitest";

import {
  CABECALHO_DO_CSV,
  CONFIGURACAO_PADRAO,
  diasParaCalcular,
  diaUtilAnterior,
  estadoAindaVale,
  lerConfiguracao,
  lerCsv,
  papelDaCaixa,
  paraCsv,
  resumoPorMes,
  telefonesDoTexto,
  type Linha,
  type LinhaGravada,
} from "./regras";

const SP = "America/Sao_Paulo";
/** Hora de São Paulo (UTC-3) do dia 24/12/2026, uma quinta. */
const as = (hora: string, dia = "2026-12-24") => new Date(`${dia}T${hora}:00-03:00`);

function linha(dia: string, extra: Partial<Linha> = {}): Linha {
  return {
    dia, total: 10, pessoas: 9, novos_no_dia: 2, responderam_contato: 0, ja_conhecidos: 0, trocas_de_numero: 0,
    trocas_de_para: [], so_mensagens_nossas: 1, aguardando_atendimento: 3, em_followup: null, fechados: 1,
    por_status: null, por_etapa: null, grupos_excluidos: 1, equipe_excluida: 1, instagram_manual: null, observacao: null,
    por_caixa: [
      { id: "a", nome: "Elementus – Principal", papel: "principal", total: 7 },
      { id: "b", nome: "Filipi – Elementus", papel: "filipi", total: 2 },
      { id: "c", nome: "Recepção", papel: null, total: 1 },
    ],
    calculado_em: as("20:00", dia).toISOString(), parcial: false, fonte: "CRM", ...extra,
  };
}

describe("o que a tarefa calcula agora", () => {
  const gravada = (hora: string, dia: string, extra: Partial<LinhaGravada> = {}): [string, LinhaGravada] => [
    dia,
    { calculado_em: as(hora, dia).toISOString(), parcial: false, fonte: "CRM", ...extra },
  ];
  const pedir = (agora: Date, gravadas: [string, LinhaGravada][], primeiroDia: string | null = "2026-12-23") =>
    diasParaCalcular({ agora, fuso: SP, hora: 20, primeiroDia, gravadas: new Map(gravadas) });

  it("antes das 20h não toca em hoje; às 20h grava uma vez", () => {
    const ontem = gravada("00:05", "2026-12-23");
    expect(pedir(as("19:59"), [ontem])).toEqual([]);
    expect(pedir(as("20:00"), [ontem])).toEqual(["2026-12-24"]);
    expect(pedir(as("20:15"), [ontem, gravada("20:00", "2026-12-24", { parcial: true })])).toEqual([]);
  });

  it("um recálculo à tarde não cancela a contagem das 20h", () => {
    expect(pedir(as("20:05"), [gravada("00:05", "2026-12-23"), gravada("15:00", "2026-12-24", { parcial: true })])).toEqual([
      "2026-12-24",
    ]);
  });

  it("depois da meia-noite fecha o dia parcial e preenche o que falta, sem passar do primeiro dia", () => {
    expect(pedir(as("00:05", "2026-12-25"), [gravada("20:00", "2026-12-24", { parcial: true })])).toEqual([
      "2026-12-23",
      "2026-12-24",
    ]);
  });

  it("dia importado fica como está, e empresa sem conversa não gera nada", () => {
    expect(pedir(as("10:00"), [gravada("20:00", "2026-12-23", { parcial: true, fonte: "CRM antigo (Attrae)" })])).toEqual([]);
    expect(pedir(as("21:00"), [], null)).toEqual([]);
  });

  it("o estado de agora vale para hoje e para ontem só até as 3h", () => {
    expect(estadoAindaVale("2026-12-24", as("12:00"), SP)).toBe(true);
    expect(estadoAindaVale("2026-12-24", as("00:20", "2026-12-25"), SP)).toBe(true);
    expect(estadoAindaVale("2026-12-24", as("09:00", "2026-12-25"), SP)).toBe(false);
  });
});

describe("configuração", () => {
  it("ausente ou malformada = desligada", () => {
    expect(lerConfiguracao(null)).toEqual(CONFIGURACAO_PADRAO);
    expect(lerConfiguracao({ conversas_diarias: { ligada: "sim" } }).ligada).toBe(false);
    expect(lerConfiguracao({ conversas_diarias: { ligada: true } })).toMatchObject({ ligada: true, hora: 20 });
  });

  it("a coluna sai da escolha e, sem ela, do nome da conexão", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(papelDaCaixa({ nome: "Filipi – Elementus", ids: [id] }, CONFIGURACAO_PADRAO)).toBe("filipi");
    expect(papelDaCaixa({ nome: "Recepção", ids: [id] }, CONFIGURACAO_PADRAO)).toBeNull();
    const config = { ...CONFIGURACAO_PADRAO, caixas: { principal: id, filipi: null } };
    expect(papelDaCaixa({ nome: "Recepção", ids: [id] }, config)).toBe("principal");
  });
});

describe("mês e dia útil", () => {
  it("mês mais recente primeiro, média só de segunda a sexta, parcial fora", () => {
    const meses = resumoPorMes([
      linha("2026-11-30", { total: 50 }),
      linha("2026-12-18", { total: 80 }),
      linha("2026-12-19", { total: 10 }),
      linha("2026-12-21", { total: 90 }),
      linha("2026-12-24", { total: 5, parcial: true }),
    ]);
    expect(meses.map((m) => m.mes)).toEqual(["2026-12", "2026-11"]);
    expect(meses[0]).toMatchObject({ dias: 3, dias_uteis: 2, valores: { total: { total: 180, media: 85 } } });
    expect(meses[0]!.valores.em_followup).toEqual({ total: null, media: null });
  });

  it("segunda compara com sexta", () => {
    const linhas = [linha("2026-12-18"), linha("2026-12-19"), linha("2026-12-20"), linha("2026-12-21")];
    expect(diaUtilAnterior(linhas, "2026-12-21")?.dia).toBe("2026-12-18");
  });
});

describe("CSV", () => {
  it("exporta as colunas pedidas, com vazio no que não foi medido", () => {
    const [cabecalho, dia] = paraCsv([linha("2026-12-22")], SP).trim().split("\n");
    expect(cabecalho).toBe(
      "dia,dia_semana,conversas,principal,filipi,instagram,novos_no_dia,aguardando_atendimento,em_followup,fechados,hora_contagem,parcial,fonte",
    );
    expect(dia).toBe("2026-12-22,ter,10,7,2,,2,3,,1,20:00,nao,CRM");
  });

  it("lê o que exportou", () => {
    const r = lerCsv(paraCsv([linha("2026-12-22", { instagram_manual: 4 })], SP), "2026-12-24");
    expect(r).toEqual({
      ok: true,
      dias: [
        {
          dia: "2026-12-22", total: 10, principal: 7, filipi: 2, instagram: 4, novos_no_dia: 2,
          aguardando_atendimento: 3, em_followup: null, fechados: 1, hora: "20:00", parcial: false,
        },
      ],
    });
  });

  it("aceita o arquivo salvo pelo Excel: BOM, ponto e vírgula e dd/mm/aaaa", () => {
    const csv = `\uFEFF${CABECALHO_DO_CSV.join(";")}\r\n01/10/2026;qui;42;40;2;;;;;;20:00;nao;CRM antigo (Attrae)\r\n`;
    expect(lerCsv(csv, "2026-12-24")).toMatchObject({ ok: true, dias: [{ dia: "2026-10-01", total: 42, instagram: null }] });
  });

  it("um erro recusa o arquivo e diz a linha", () => {
    const r = lerCsv("dia,conversas\n2026-10-01,10\n2026-02-30,3\n2026-10-01,5\n2026-10-02,muitas\n2027-01-01,1", "2026-12-24");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const texto = r.erros.join("\n");
      for (const n of [3, 4, 5, 6]) expect(texto).toContain(`Linha ${n}:`);
    }
    expect(lerCsv("data,total\n", "2026-12-24")).toMatchObject({ ok: false });
  });
});

describe("lista de telefones conhecidos", () => {
  it("tira só os telefones, com DDI, sem repetir", () => {
    const csv = 'nome,telefone,obs\n"Maria","(62) 98888-1234",cliente\nJoão,+55 62 98888-1234,123\nAna,062 3333-4444,\n';
    expect(telefonesDoTexto(csv).sort()).toEqual(["556233334444", "5562988881234"]);
  });
});
