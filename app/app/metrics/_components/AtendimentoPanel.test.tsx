import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AtendimentoMetrics } from "@/hooks/metrics/useAtendimentoMetrics";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn() } }));

import { apiClient } from "@/lib/api/client";
import { AtendimentoPanel, tempoDeEspera } from "./AtendimentoPanel";

const JANELA = { from: "2026-12-01T03:00:00.000Z", to: "2026-12-11T03:00:00.000Z" };
const DIA = { abre: "09:00", fecha: "19:00" };

const COMPLETO: AtendimentoMetrics = {
  window: JANELA,
  owner_user_id: null,
  horario: { dias: [null, DIA, DIA, DIA, DIA, DIA, null], fecha_em_feriado: true, meta_minutos: 15 },
  tempo: {
    primeira: { total: 10, na_meta: 8, mediana_segundos: 420 },
    seguintes: { total: 0, na_meta: 0, mediana_segundos: null },
    respondidas_pela_ia: 0,
    fora_do_horario: { recebidas: 6, passaram_da_primeira_hora: 2 },
    agora: { sem_resposta: 3, acima_da_meta: 1, maior_espera_segundos: 5400, fora_do_horario_sem_resposta: 4 },
    atendentes: [
      {
        user_id: "ana",
        nome: "Ana",
        primeira: { total: 10, na_meta: 8, mediana_segundos: 420 },
        seguintes: { total: 0, na_meta: 0, mediana_segundos: null },
        sem_resposta: 3,
      },
    ],
  },
  conversao: { novos: 20, agendaram: 8, com_proposta: 5, compraram: 4 },
  tarefas: { com_prazo: 0, no_prazo: 0, em_atraso: 0 },
};

const AUDITORIA = {
  semanas: { desde: "", ate: "" },
  owner_user_id: null,
  atendentes: [
    { user_id: "ana", nome: "Ana", agente: false, auditados: 3, media: 80, bom: 3, regular: 0, ruim: 0 },
    { user_id: "bia", nome: "Bia", agente: false, auditados: 1, media: 60, bom: 0, regular: 1, ruim: 0 },
    { user_id: null, nome: null, agente: true, auditados: 9, media: 10, bom: 0, regular: 0, ruim: 9 },
  ],
};

let corpo: AtendimentoMetrics;
beforeEach(() => {
  corpo = COMPLETO;
  vi.mocked(apiClient.get).mockReset();
  vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
    if (url.startsWith("/api/v1/metrics/atendimento")) return { data: corpo };
    if (url.startsWith("/api/v1/metrics/auditoria")) return { data: AUDITORIA };
    if (url.startsWith("/api/v1/metrics/satisfacao")) return { data: { media: 4.5, respostas: 2, pedidos: 9 } };
    throw new Error(url);
  });
});

function montar(props: Partial<Parameters<typeof AtendimentoPanel>[0]> = {}) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AtendimentoPanel owner={null} janela={JANELA} canCompare currentUserId="ana" {...props} />
    </QueryClientProvider>,
  );
}
const cartao = async (id: string) => (await screen.findByTestId(`atendimento-${id}`)).textContent ?? "";

describe("painel Atendimento", () => {
  it("mostra os seis números, com o fora do horário à parte", async () => {
    montar();
    expect(await cartao("primeira-resposta")).toContain("7 min");
    expect(await cartao("primeira-resposta")).toContain("80% em até 15 min (8/10)");
    const sem = await cartao("sem-resposta");
    expect(sem).toContain("1 acima da meta");
    expect(sem).toContain("1 h 30 min");
    expect(sem).toContain("sem resposta após 1 h de abertura: 4");
    expect(sem).toContain("2/6");
    // A nota do agente de IA não entra na média da equipe.
    await waitFor(async () => expect(await cartao("qualidade")).toContain("75/100"));
    await waitFor(async () => expect(await cartao("satisfacao")).toContain("4,5/5"));
    expect(await cartao("conversao")).toContain("20%");
    // Nada com prazo no período é "não medido", nunca 0%.
    expect(await cartao("tarefas")).toContain("—");
  });

  it("sem horário configurado pede a configuração e não mostra tempo", async () => {
    corpo = { ...COMPLETO, horario: null, tempo: null };
    montar();
    expect(await screen.findByRole("link", { name: "Configurar horário comercial" })).toBeTruthy();
    expect(screen.queryByTestId("atendimento-primeira-resposta")).toBeNull();
    expect(await cartao("conversao")).toContain("20%");
  });

  it("o atendente não pede a satisfação, que é da gestão", async () => {
    montar({ canCompare: false });
    await cartao("primeira-resposta");
    expect(screen.queryByTestId("atendimento-satisfacao")).toBeNull();
    expect(vi.mocked(apiClient.get).mock.calls.some(([u]) => String(u).includes("satisfacao"))).toBe(false);
  });

  it("escreve o tempo como gente lê", () => {
    expect([null, 40, 900, 3600, 5400].map(tempoDeEspera)).toEqual(["—", "40 s", "15 min", "1 h", "1 h 30 min"]);
  });
});
