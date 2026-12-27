"use client";
import { useMemo, useState } from "react";

import { useRouter } from "next/navigation";

import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { useAgentsList } from "@/hooks/ai/useAgents";
import { useFollowupFlows } from "@/hooks/followup/useFollowupFlows";
import { useManualNaPaleta } from "@/hooks/ajuda/useManualNaPaleta";
import { usePipelinesDaPaleta } from "@/hooks/pipelines/usePipelinesDaPaleta";
import { roleAtLeast } from "@/lib/auth/types";
import { GRUPO_DOS_MODULOS, NAV_GROUPS, searchable } from "@/lib/navigation/registry";
import {
  GRUPOS_DE_ITENS_DA_BUSCA,
  itensDaBusca,
  type GrupoDeItensDaBusca,
} from "@/lib/navigation/itens-da-paleta";
import { GRUPO_DAS_FUNCOES, GRUPO_DO_MANUAL, funcoesVisiveis } from "@/lib/navigation/funcoes";
import { BookOpen, FlowArrow, Funnel, PuzzlePiece, Robot } from "@/lib/ui/icons";
import { PaletaDeDestinos, type DestinoDaPaleta } from "@/components/shell/PaletaDeDestinos";
import { usePainelDoModulo } from "@/components/modulo/PainelDoModulo";

/**
 * Paleta de busca do topo (⌘K) do APP DO TENANT.
 *
 * A UI, o filtro e o teclado moram em `PaletaDeDestinos` desde que o painel do
 * administrador passou a precisar da mesma busca. O que sobra aqui é a FONTE
 * deste lado:
 *
 *   - `searchable(...)`, que filtra o registro de `lib/navigation/registry.ts`
 *     pelo que este usuário/empresa pode ver;
 *   - os ITENS das três listas que a comunidade não achava (#4593): funis,
 *     fluxos de follow-up e agentes de IA, montados por
 *     `lib/navigation/itens-da-paleta.ts`.
 *
 * ─── Por que os itens passaram a entrar ────────────────────────────────────
 *
 * A v1 buscava só NAVEGAÇÃO, e o texto estava escrito aqui. Na prática, quem
 * tinha treze fluxos de retomada digitava o nome do fluxo, via «nenhum
 * resultado» e concluía que a busca do sistema não funcionava — o destino
 * existia, o item não.
 *
 * ─── Quem vê o quê ────────────────────────────────────────────────────────
 *
 * Cada fonte só é consultada quando a TELA dela está entre os destinos visíveis
 * (é o mesmo `searchable` que decide o menu) e quando a rota aceita o papel:
 *
 *   - fluxos e agentes: rota autenticada, recorte por RLS;
 *   - funis: `GET /api/v1/pipelines` exige `manager` — para `agent`/`viewer` a
 *     consulta nem sai, e o grupo não aparece. Ver a nota no hook.
 *
 *   - FUNÇÕES (`lib/navigation/funcoes.ts`): o que se faz dentro de cada tela;
 *   - o MANUAL do sistema, buscado no servidor enquanto a pessoa digita.
 *
 * As leituras só acontecem com a paleta ABERTA (`enabled`): a casca monta esta
 * paleta em toda página, e três listas por navegação seria caro por nada.
 */
const ICONE_DO_GRUPO: Record<GrupoDeItensDaBusca, typeof Funnel> = {
  funis: Funnel,
  followups: FlowArrow,
  agentes: Robot,
};

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const router = useRouter();
  const { user, activeOrg } = useAuth();

  const visiveis = useMemo(
    () =>
      searchable(
        user.is_platform_admin && !user.support,
        activeOrg?.role ?? null,
        activeOrg?.interface_settings,
        activeOrg?.modulos_ligados ?? [],
        activeOrg?.capacidades_ligadas ?? [],
        activeOrg?.modulos_conectados ?? [],
        activeOrg?.permissoes,
      ),
    [
      user.is_platform_admin,
      user.support,
      activeOrg?.role,
      activeOrg?.interface_settings,
      activeOrg?.modulos_ligados,
      activeOrg?.capacidades_ligadas,
      activeOrg?.modulos_conectados,
      activeOrg?.permissoes,
    ],
  );

  // "Abrir ao lado: <módulo>": um item por módulo conectado, no grupo gerado. Escolher abre o painel
  // lateral (em tela estreita o painel leva à rota do módulo). O `href` é só identidade na lista.
  const { modulos, abrir } = usePainelDoModulo();
  const rotuloAoLado = t("Abrir ao lado");

  const { podeVerFunis, podeVerFluxos, podeVerAgentes } = useMemo(
    () => ({
      podeVerFunis: visiveis.some((d) => d.href === "/app/kanban"),
      podeVerFluxos: visiveis.some((d) => d.href === "/app/ai/followups"),
      podeVerAgentes: visiveis.some((d) => d.href === "/app/ai/agents"),
    }),
    [visiveis],
  );

  const funis = usePipelinesDaPaleta(
    open && podeVerFunis && roleAtLeast(activeOrg?.role ?? null, "manager"),
  );
  const fluxos = useFollowupFlows({ enabled: open && podeVerFluxos });
  const agentes = useAgentsList({ enabled: open && podeVerAgentes });

  const [digitado, setDigitado] = useState("");
  const manual = useManualNaPaleta(open ? digitado : "");

  const destinos = useMemo<DestinoDaPaleta[]>(() => {
    const iconeDaTela = new Map(visiveis.map((d) => [d.href, d.icon]));
    const funcoes = funcoesVisiveis(new Set(iconeDaTela.keys())).map((f) => ({
      // O fragmento só dá identidade ao item: várias funções moram na mesma tela.
      href: `${f.href ?? f.tela}#${encodeURIComponent(f.nome)}`,
      label: f.nome,
      description: f.onde,
      group: GRUPO_DAS_FUNCOES.id,
      icon: iconeDaTela.get(f.tela)!,
      termos: f.termos,
      soNaBusca: true,
      acao: () => router.push(f.href ?? f.tela),
    }));
    const itens = itensDaBusca({
      funis: funis.data ?? [],
      fluxos: fluxos.data ?? [],
      agentes: agentes.data ?? [],
    });
    return [
      ...visiveis,
      ...funcoes,
      ...itens.map((item) => ({ ...item, icon: ICONE_DO_GRUPO[item.group] })),
      ...modulos.map((m) => ({
        href: `painel-do-modulo:${m.slug}`,
        label: `${rotuloAoLado}: ${m.titulo}`,
        description: "Módulo conectado",
        group: GRUPO_DOS_MODULOS.id,
        icon: PuzzlePiece,
        acao: () => abrir(m.slug),
      })),
      ...manual.map((m) => ({
        href: `/app/ajuda?manual=${encodeURIComponent(m.pagina)}#secao-${m.ordem}`,
        label: m.secao === m.pagina ? m.pagina : `${m.pagina}: ${m.secao}`,
        description: m.trecho,
        group: GRUPO_DO_MANUAL.id,
        icon: BookOpen,
        soNaBusca: true,
        jaFiltrado: true,
        semTraducao: true,
      })),
    ];
  }, [router, manual, visiveis, funis.data, fluxos.data, agentes.data, modulos, abrir, rotuloAoLado]);

  // O grupo "Módulos" é gerado: entra no fim da lista de categorias e só aparece com destino nele.
  const grupos = useMemo(() => [...NAV_GROUPS, GRUPO_DAS_FUNCOES, ...GRUPOS_DE_ITENS_DA_BUSCA, GRUPO_DOS_MODULOS, GRUPO_DO_MANUAL], []);

  return (
    <PaletaDeDestinos
      open={open}
      onOpenChange={onOpenChange}
      destinos={destinos}
      grupos={grupos}
      titulo={t("Buscar no sistema")}
      rotuloLista={t("Resultados")}
      placeholder={t(
        "Buscar qualquer função (ex: agendar mensagem, bloquear, recesso)…",
      )}
      aoBuscar={setDigitado}
    />
  );
}
