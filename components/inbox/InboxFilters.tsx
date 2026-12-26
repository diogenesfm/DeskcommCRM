"use client";
import { useT } from "@/hooks/i18n/useT";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  CalendarBlank,
  CaretDown,
  CaretLeft,
  CaretRight,
  DotsThree,
  EnvelopeSimple,
  MagnifyingGlass,
  Phone,
  Stack,
  Tag,
  UsersThree,
  PushPin,
  Star,
  X,
} from "@/lib/ui/icons";
import { ICONE_DA_ABA } from "@/components/inbox/icones-das-abas";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ChipDeEtiqueta } from "@/components/tags/ChipDeEtiqueta";
import { PontoDaEtiqueta } from "@/components/tags/PontoDaEtiqueta";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";
import {
  type ModoDeEtiqueta,
  marcadoresEscolhidos,
} from "@/lib/inbox/marcador-da-conversa";
import { termoSemAcento } from "@/lib/inbox/termo-de-busca";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useContactTagVocabulary } from "@/hooks/contacts/useContactTagVocabulary";
import { useConversationTagVocabulary } from "@/hooks/inbox/useConversationTags";
import { useConversationCounts } from "@/hooks/inbox/useConversationCounts";
import { useDepoisDeMontar } from "@/hooks/ui/useDepoisDeMontar";
import { roleAtLeast, type Role, type VisibilityMode } from "@/lib/auth/types";
import { SeletorDeAtendente } from "@/components/inbox/SeletorDeAtendente";
import { DialogoDasAbas } from "@/components/inbox/DialogoDasAbas";
import type { Sector } from "@/hooks/team/useSectors";
import { abasPadrao, faixaDaPessoa, type AbaDaPessoa } from "@/lib/inbox/abas-da-inbox";

export type InboxTab =
  | "unassigned"
  | "mine"
  | "all"
  | "closed"
  | "archived"
  | "ai"
  /**
   * A aba "Pessoal" (#4434): o fora-da-operação que continua alcançável para
   * quem marcou o contato. Não é trabalho, e por isso fecha a faixa.
   */
  | "pessoal"
  /**
   * Categorias de contato (docs/specs/categorias-de-contato.md): "Parceiros" é a
   * Fila de quem é equipe ou fornecedor; "Spam" é o lugar exclusivo do spam.
   */
  | "parceiros"
  | "spam";

/**
 * A faixa na ORDEM DO TRABALHO (#2498): primeiro o que o robô conduz, depois o
 * que espera gente, depois o histórico. Antes "Automático" fechava a faixa,
 * depois de dois passados — o valor que o operador mais olha era o último.
 *
 * Só a ordem mudou: mesmos `value`, mesmos rótulos, mesmas permissões
 * (`visibleInboxTabs` filtra sem reordenar) e mesmas contagens (`countFor` lê
 * por chave, e a chave não acompanha a posição). `moveTab` anda pelo MESMO
 * array, então as setas continuam vizinha a vizinha.
 */
const INBOX_TABS: { value: InboxTab; label: string }[] = [
  // "Automático", não "IA": a palavra deste ator já é contrato em quatro arquivos
  // e no dicionário, e `handoff-por-orcamento.test.ts` usa literalmente "Voltar
  // para a IA" como a sabotagem que deve reprovar. O rótulo não mudou quando o
  // significado mudou (deixou de filtrar `ai_handling` e passou a perguntar a
  // régua do motor) — e a posição sim: ela era a última fora do padrão.
  { value: "ai", label: "Automático" },
  { value: "unassigned", label: "Fila" },
  // Categorias de contato: a Fila de equipe e fornecedores, ao lado da Fila.
  { value: "parceiros", label: "Parceiros" },
  { value: "mine", label: "Minhas" },
  { value: "all", label: "Todas" },
  { value: "closed", label: "Fechadas" },
  // "Arquivadas" fica ao lado de "Fechadas" porque as duas são passado — e
  // separada dela porque são passados diferentes (#923): fechada é atendimento
  // encerrado, arquivada é o que saiu da fila de trabalho sem ser destruído.
  { value: "archived", label: "Arquivadas" },
  // Spam: fora de toda aba de trabalho, sem aviso; fica no fim, antes do Pessoal.
  { value: "spam", label: "Spam" },
  // PESSOAL (#4434): o fora-da-operação que continua alcançável. Fecha a faixa de
  // propósito — é o único lugar da tela que não é trabalho, e o operador
  // atravessa as abas de atendimento para chegar nele.
  { value: "pessoal", label: "Pessoal" },
];

/**
 * Visões visíveis por papel + escopo (G4-02, acceptance 1). 'Todas' fica oculta
 * para `agent` quando visibility_mode ≠ 'all'; viewer/manager/admin sempre veem.
 * É apenas cosmético — a RLS (G4-01) é quem garante o escopo mesmo via ?filter=all.
 */
export function visibleInboxTabs(role: Role, mode: VisibilityMode | undefined): InboxTab[] {
  // `own_and_sector` (#4022): a conversa do colega do setor não está na Fila nem
  // em Minhas — sem a aba Todas ela não aparece em lugar nenhum da tela.
  const hideAll = role === "agent" && mode !== "all" && mode !== "own_and_sector";
  // A aba "Pessoal" (#4434) segue a MESMA régua da rota que marca e desmarca:
  // `manager`+ (`requireRole("manager")`). Para quem não pode marcar, ela seria
  // uma porta para um conjunto que ele nunca preenche.
  //
  // ⚠️ Visibilidade de ABA não é permissão: o `admin` vê a aba e, dentro dela,
  // só o próprio pessoal. Quem decide o que aparece é o dono da marca, no
  // servidor — esta linha é cosmética, como a de "Todas".
  const hidePessoal = !roleAtLeast(role, "manager");
  return INBOX_TABS.filter(
    (t) => !(t.value === "all" && hideAll) && !(t.value === "pessoal" && hidePessoal),
  ).map((t) => t.value);
}

export interface InboxFiltersValue {
  tab: InboxTab;
  search: string;
  onlyUnread: boolean;
  channel_session_id?: string;
  /**
   * A etiqueta escolhida, ou VÁRIAS (#1274).
   *
   * `string` continua aceito e continua significando a MESMA coisa: é o que o
   * `InboxLayout`, o deep-link e qualquer chamada antiga produzem. Uma etiqueta
   * só nunca tem dois sentidos, porque o caminho singular da régua
   * (`aplicarMarcador`) é o mesmo de antes — byte a byte.
   */
  tag?: string | readonly string[];
  /** E ou OU entre as etiquetas escolhidas (#1274). `e` é o padrão. */
  tagMode?: ModoDeEtiqueta;
  /** A aba "Grupos" (Task 10): manda `is_group=true` na listagem. */
  onlyGroups?: boolean;
  /** Só os grupos de gestão (melhorias de dez/2026): manda `gestao=true`. */
  onlyGestao?: boolean;
  /** Só as favoritas de quem olha (menu do botão direito): manda `favoritas=true`. */
  onlyFavoritas?: boolean;
  /** Só as que tiveram mensagem hoje (desde a 0h de Brasília): manda `hoje=true`. */
  onlyHoje?: boolean;
  /** Só as que não têm etiqueta (nem na conversa, nem no contato): manda `sem_etiqueta=true`. */
  semEtiqueta?: boolean;
  /**
   * Só as conversas deste atendente (id do usuário). Filtro de GERENTE para cima;
   * ausente = todas. A aba Minhas já é "as minhas", então ali ele não vale.
   */
  assigned_to?: string;
  /**
   * A FILA escolhida (#3876): id do setor. Ausente = todas as filas. É o mesmo
   * valor que vai para a lista (`sector_id` no GET) e para as contagens — um
   * seletor que muda a tela sem mudar a lista seria pior que seletor nenhum.
   */
  sector_id?: string;
}

/**
 * O conteúdo de UMA opção do seletor de fila (#3876): o ponto da cor, o nome e
 * quantas conversas esperam ali.
 *
 * Exportado porque é a única parte da opção com informação a medir — o
 * `SelectContent` do Radix só existe no portal DEPOIS do clique, e um teste que
 * dependesse de abrir o menu mediria o Radix, não a cor da fila. Sem cor
 * declarada (migration 9084), o ponto não é desenhado: um cinza fixo ao lado de
 * toda fila transformaria "não escolhi cor" em "escolhi cinza".
 */
export function OpcaoDaFila({
  fila,
  esperando,
}: {
  fila: Pick<Sector, "id" | "name" | "color">;
  esperando?: number;
}) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      {fila.color != null && (
        <span
          aria-hidden
          data-cor-da-fila={fila.id}
          className="inline-block size-2 shrink-0 rounded-full"
          style={{ backgroundColor: fila.color }}
        />
      )}
      <span className="truncate">{fila.name}</span>
      {/* O número é o trabalho que ESPERA naquela fila — o mesmo predicado da
          aba Fila (`por_fila` na rota counts). Zero não é desenhado: um "0" ao
          lado de toda fila vazia é ruído. */}
      {typeof esperando === "number" && esperando > 0 && (
        <span className="tabular-nums text-text-subtle">{esperando}</span>
      )}
    </span>
  );
}

/**
 * Trocar de aba, por QUALQUER caminho (clique na aba ou setas de "Aba anterior"/
 * "Próxima aba"). Minhas já é "só as minhas": um atendente escolhido antes não
 * vale ali, e seguir com ele deixaria as outras abas contando o atendente com o
 * seletor escondido.
 */
export function comAba(value: InboxFiltersValue, tab: InboxTab): InboxFiltersValue {
  return { ...value, tab, ...(tab === "mine" ? { assigned_to: undefined } : {}) };
}

/** O ícone à frente do rótulo, dentro de um seletor em cápsula. */
function RotuloComIcone({ icone, children }: { icone: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <span className="shrink-0" aria-hidden>
        {icone}
      </span>
      <span className="min-w-0 truncate">{children}</span>
    </div>
  );
}

/** Os três estados do vocabulário de etiqueta (#1336) — ver `estadoDoVocabulario`. */
type EstadoDoVocabularioDeTag = "carregando" | "vazio" | "com-itens";

interface Props {
  value: InboxFiltersValue;
  onChange: (next: InboxFiltersValue) => void;
  /**
   * As filas da organização, JÁ filtradas pelo módulo (#3876).
   *
   * Vêm de fora, e não de um `useSectors` aqui dentro, por duas razões: a barra
   * de filtros é montada em 16 arquivos de teste que não têm `QueryClient`
   * (ela nunca consultou o servidor — as contagens chegam por hook dublado), e
   * quem sabe se Setores está ligado é a página, que já tem o `activeOrg` e o
   * provider. Ausente = organização sem Setores: o seletor não existe.
   */
  filas?: Pick<Sector, "id" | "name" | "color">[];
  /**
   * As abas DESTA PESSOA (#3313): a ordem da faixa e quais ficam no menu "Mais".
   *
   * Vêm do SERVIDOR (`app/app/inbox/page.tsx` -> `carregarAbasDaInbox`), pela
   * mesma razão da lateral (#3008): a preferência mora no metadata da pessoa, e
   * a faixa não pode nascer na ordem padrão e "pular" para a dela depois da
   * hidratação. Ausente (os testes que montam a barra, ou quem nunca escolheu)
   * = o padrão, que é a faixa de hoje.
   */
  abasIniciais?: AbaDaPessoa[];
  /** O botão de começar conversa, ao lado da busca. Vem pronto do `InboxLayout`. */
  acao?: ReactNode;
  /** Liga a seleção em lote. Ausente = quem olha não age em lote, e o item não existe. */
  onSelecionar?: () => void;
}

export function InboxFilters({ value, onChange, filas: filasDaOrganizacao, abasIniciais, acao, onSelecionar }: Props) {
  const t = useT();
  const [abasDaPessoa, setAbasDaPessoa] = useState<AbaDaPessoa[]>(() => abasIniciais ?? abasPadrao());
  const [organizandoAbas, setOrganizandoAbas] = useState(false);
  const [searchInput, setSearchInput] = useState(value.search);
  const tabsListRef = useRef<HTMLDivElement>(null);
  const [moreTabs, setMoreTabs] = useState({ left: false, right: false });
  const updateMoreTabs = useCallback(() => {
    const list = tabsListRef.current;
    if (!list) return;
    const maxScroll = Math.max(0, list.scrollWidth - list.clientWidth);
    const next = { left: list.scrollLeft > 1, right: list.scrollLeft < maxScroll - 1 };
    setMoreTabs((previous) =>
      previous.left === next.left && previous.right === next.right ? previous : next,
    );
  }, []);
  useEffect(() => {
    const list = tabsListRef.current;
    if (!list) return;
    const centerSelectedTab = () => {
      // Deixar a aba só na borda esconde as vizinhas. Centralizar mostra o
      // contexto dos dois lados, salvo nas extremidades naturais da faixa.
      const selected = list.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
      if (selected) {
        const selectedCenter =
          selected.getBoundingClientRect().left - list.getBoundingClientRect().left +
          list.scrollLeft + selected.offsetWidth / 2;
        const maxScroll = Math.max(0, list.scrollWidth - list.clientWidth);
        list.scrollLeft = Math.max(0, Math.min(maxScroll, selectedCenter - list.clientWidth / 2));
      }
      updateMoreTabs();
    };
    centerSelectedTab();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(centerSelectedTab);
    observer.observe(list);
    list.querySelectorAll<HTMLElement>('[role="tab"]').forEach((tab) => observer.observe(tab));
    return () => observer.disconnect();
  }, [value.tab, updateMoreTabs]);
  /**
   * O campo escuta o valor de FORA — e só ele.
   *
   * O estado do campo é próprio porque o debounce mora nele. O preço era não
   * saber quando o filtro morria por outro caminho: "Limpar filtros" zerava a
   * busca aplicada e deixava o termo escrito na tela, mostrando uma busca que
   * não valia mais — a mesma mentira de tela que esta entrega existe para matar.
   *
   * A ref guarda o que ESTE campo propagou. Valor de fora diferente dela = a
   * mudança veio de outro lugar, e o campo adota. Igual = foi o próprio campo, e
   * adotar atropelaria quem continuou digitando.
   *
   * ⚠️ O QUE O TESTE ALCANÇA, E O QUE NÃO. Tirar este efeito reprova o primeiro
   * caso de `tests/unit/limpar-filtros-limpa-o-campo.test.tsx` — medido. Já a
   * marca lá embaixo, no timer, NÃO é alcançada por teste determinístico: ela
   * defende a corrida entre o timer disparar e este efeito rodar, e nessa fresta
   * o teste nunca consegue digitar. Medido também: sabotá-la deixa os dois casos
   * verdes. Está escrito aqui em vez de fingir cobertura que não existe.
   */
  const propagado = useRef(value.search);
  useEffect(() => {
    if (value.search !== propagado.current) {
      propagado.current = value.search;
      setSearchInput(value.search);
    }
  }, [value.search]);
  const { data: channels } = useChannelSessions({ refetchInterval: 30_000 });
  const { activeOrg } = useAuth();
  /**
   * As opções são a UNIÃO das duas caixas — as mesmas que o filtro consulta
   * (`conversations.tags` ou `contacts.tags`, no handler da lista).
   *
   * Vinham só do vocabulário de CONVERSA: o marcador escrito no contato nem
   * aparecia para ser escolhido. Quem oferece e quem filtra lendo fontes
   * diferentes é o defeito espelhado — ou a opção existe e devolve vazio, ou o
   * marcador que funciona nunca é oferecido.
   */
  const orgId = activeOrg?.orgId ?? null;
  const { data: tagsDeConversa } = useConversationTagVocabulary(orgId);
  const { data: tagsDeContato } = useContactTagVocabulary(orgId);
  const tagVocabulary = useMemo(
    () =>
      tagsDeConversa == null && tagsDeContato == null
        ? undefined
        : [...new Set([...(tagsDeConversa ?? []), ...(tagsDeContato ?? [])])].sort((a, b) =>
            a.localeCompare(b),
          ),
    [tagsDeConversa, tagsDeContato],
  );
  // A lista de etiquetas escolhida, normalizada pelo MESMO caminho do servidor
  // (`marcadoresEscolhidos`): sem vazio, sem repetido, com a ordem da primeira
  // aparição. Duas fontes de verdade para "quantas etiquetas estão escolhidas"
  // fariam a tela mostrar um filtro e a lista aplicar outro.
  const etiquetas = useMemo(
    () => marcadoresEscolhidos(typeof value.tag === "string" ? [value.tag] : (value.tag ?? [])),
    [value.tag],
  );
  // Os MESMOS filtros que a lista aplicou. Badge que conta o que a aba não mostra
  // manda o atendente procurar trabalho que não existe — a regra já estava escrita
  // na rota; faltava alcançar os filtros ao lado da aba.
  // #3736 — o badge de contagem NÃO entra no HTML do servidor nem no primeiro
  // render da hidratação: a contagem chega por react-query e, quando a resposta
  // chegava no meio da hidratação, o `<span>` aparecia num render que o React
  // comparava com um HTML sem ele (React #418, `isText=false`). `depoisDeMontar`
  // é `false` no servidor E no snapshot de servidor do cliente, então o primeiro
  // render do cliente é idêntico ao HTML por construção; o badge entra na
  // re-renderização seguinte. Ver `hooks/ui/useDepoisDeMontar.ts`.
  const depoisDeMontar = useDepoisDeMontar();
  const { data: counts } = useConversationCounts(activeOrg?.orgId ?? null, {
    assigned_to: value.assigned_to,
    unread: value.onlyUnread,
    tag: etiquetas,
    tagMode: value.tagMode,
    channel_session_id: value.channel_session_id,
    sector_id: value.sector_id,
    hoje: value.onlyHoje,
    sem_etiqueta: value.semEtiqueta,
  });

  /**
   * A FILA (#3876) — o seletor que faltava.
   *
   * Setores é MÓDULO OPCIONAL da instalação (doc 213), desligado por padrão: com
   * ele fora, `useSectors` nem pergunta (a rota daria 404) e o seletor não
   * existe. Sem fila criada é a mesma coisa — um controle que abre uma lista
   * vazia é ruído na coluna de 280 px.
   *
   * A COR vem da fila (migration 9084) e o NÚMERO, de `por_fila`: quantas
   * conversas esperam gente naquela fila, com o mesmo predicado da aba Fila.
   * Nome + ponto + contagem é a mesma gramática do seletor de etiqueta logo
   * abaixo — quem já aprendeu um leu o outro sem explicação.
   */
  const filas = filasDaOrganizacao ?? [];
  const filaForaDaLista =
    value.sector_id != null && filas.length > 0 && !filas.some((f) => f.id === value.sector_id);
  const mostrarSeletorDeFila = filas.length > 0 || filaForaDaLista;

  // Filtro por ATENDENTE: só para gerente ou acima (a lista de quem atende é da
  // gestão; o atendente comum continua vendo só o escopo dele, que a RLS impõe).
  const podeFiltrarPorAtendente = roleAtLeast(activeOrg?.role, "manager");
  const mostrarSeletorDeAtendente = podeFiltrarPorAtendente && value.tab !== "mine";

  // O que o PAPEL permite (`visibleInboxTabs`), e só depois a preferência da
  // pessoa: ela ordena e oculta dentro disso, nunca devolve uma aba que o papel
  // tirou (#3313).
  const permitidas = activeOrg
    ? visibleInboxTabs(activeOrg.role, activeOrg.visibility_mode)
    : INBOX_TABS.map((t) => t.value);
  const { faixa: tabs, ocultas } = faixaDaPessoa(permitidas, abasDaPessoa);
  const rotuloDaAba = (tab: InboxTab) => t(INBOX_TABS.find((x) => x.value === tab)!.label);
  // A aba aberta pode ser uma das ocultas (o padrão "Fila", um `?filter=` de
  // link, ou a escolhida no menu). Ela aparece no botão do menu, marcada como a
  // aba ativa: a pessoa sempre vê onde está.
  const ativaOculta = ocultas.includes(value.tab);
  const moveTab = (direction: -1 | 1) => {
    const next = tabs[tabs.indexOf(value.tab) + direction];
    if (next) onChange(comAba(value, next));
  };
  /**
   * As abas cujo número PAROU no teto de cem linhas (#4451).
   *
   * "Fechadas" e "Arquivadas" são as pastas do histórico — o conjunto que cresce
   * sem limite com a idade da instalação. A rota conta ATÉ cem linhas e para:
   * abaixo do teto o número é EXATO (a pasta vazia mostra zero, e o badge some);
   * no teto ele é "pelo menos cem", e o "+" é o que separa um badge honesto de
   * um número que se apresenta como total sem ser. O `title` explica o corte.
   */
  const contagensTruncadas = counts?.truncadas ?? [];
  const countFor: Partial<Record<InboxTab, number>> = {
    // `fila` é o nome novo; `unassigned` é o alias que a rota versionada mantém.
    // O `??` cobre a janela em que a página ainda lê um cache de react-query
    // gravado antes do deploy — sem ele o badge sumiria por alguns segundos.
    unassigned: counts?.fila ?? counts?.unassigned,
    // A aba do automático ganhou contador junto com o significado: ela deixou de
    // filtrar `ai_handling` (2 conversas) e passou a mostrar o que o robô conduz
    // (47, na instalação onde isto foi medido). Um número que existe na API e não
    // aparece na tela é trabalho feito que ninguém vê.
    ai: counts?.automatico,
    mine: counts?.mine,
    all: counts?.all,
    closed: counts?.closed,
    archived: counts?.archived,
    // A aba "Pessoal" (#4434): badge que conta o que a aba lista — o pessoal
    // DESTE usuário. Opcional na resposta por causa de cache antigo (ver
    // `ConversationCounts`), então `undefined` some, não vira zero.
    pessoal: counts?.pessoal,
    parceiros: counts?.parceiros,
    spam: counts?.spam,
  };
  /**
   * O NÚMERO VISÍVEL é o de conversas NÃO LIDAS da aba (pedido do dono,
   * 14/12/2026); o total aparece na dica, ao parar o cursor. A segunda contagem
   * é a MESMA rota com `unread=true` — a régua não muda, só o recorte.
   *
   * A FILA é a exceção (pedido do dono, 18/12/2026): o número dela é o de
   * conversas SEM RESPOSTA, lidas ou não. Com as não lidas, Fila e Todas
   * mostravam o mesmo número.
   */
  const { data: naoLidas } = useConversationCounts(activeOrg?.orgId ?? null, {
    assigned_to: value.assigned_to,
    unread: true,
    tag: etiquetas,
    tagMode: value.tagMode,
    channel_session_id: value.channel_session_id,
    sector_id: value.sector_id,
    hoje: value.onlyHoje,
    sem_etiqueta: value.semEtiqueta,
  });
  const naoLidasFor: Partial<Record<InboxTab, number>> = {
    unassigned: value.onlyUnread ? (naoLidas?.fila ?? naoLidas?.unassigned) : countFor.unassigned,
    ai: naoLidas?.automatico,
    mine: naoLidas?.mine,
    all: naoLidas?.all,
    closed: naoLidas?.closed,
    archived: naoLidas?.archived,
    pessoal: naoLidas?.pessoal,
    parceiros: naoLidas?.parceiros,
    spam: naoLidas?.spam,
  };
  // O NOME do botão do menu das abas, para o leitor de tela. Sem ocultas, é a
  // porta do diálogo; com ocultas, "Mais abas" — no celular a barra de baixo já
  // tem um "Mais" (a navegação), e dois controles com o mesmo nome na mesma tela
  // é defeito. Com a aba aberta oculta, o nome dela, o contador e o "Mais abas":
  // explícito, porque o nome calculado do conteúdo cola o rótulo no contador
  // ("Arquivadas1"). O contador segue a mesma regra do visível (só depois de
  // montar), para servidor e cliente não divergirem na hidratação.
  const contadorDaAtiva = naoLidasFor[value.tab];
  const nomeDoMenuDasAbas =
    ocultas.length === 0
      ? t("Personalizar abas")
      : ativaOculta
        ? [
            rotuloDaAba(value.tab),
            depoisDeMontar && typeof contadorDaAtiva === "number" && contadorDaAtiva > 0
              ? String(contadorDaAtiva)
              : null,
          ]
            .filter(Boolean)
            .join(" ") + ` · ${t("Mais abas")}`
        : t("Mais abas");
  // Filtrar por um número que saiu da lista (o operador acabou de excluir o
  // canal) deixa o inbox mostrando um subconjunto — às vezes vazio — sem nada na
  // tela dizendo que há filtro. O número some do dropdown junto com o canal, e o
  // alternador inteiro sumiria com ele se sobrasse menos de dois.
  const filtroForaDaLista =
    value.channel_session_id != null &&
    channels != null &&
    !channels.some((c) => c.id === value.channel_session_id);
  // Alternador só aparece com 2+ números — com um só não há o que alternar.
  const showChannelSwitch = (channels?.length ?? 0) >= 2 || filtroForaDaLista;
  // Com 2 ou 3 números, botões: trocar de número é um toque. Com 4 ou mais eles
  // ocupariam a coluna inteira, e com o filtro num número removido só a lista tem
  // como mostrar que há filtro ("Número removido").
  const numerosEmBotoes =
    showChannelSwitch && !filtroForaDaLista && channels != null && channels.length <= 3 ? channels : null;
  /**
   * O SELETOR NÃO PODE SUMIR DEBAIXO DO MENU ABERTO — NEM COM O FILTRO
   * APLICADO (#1336).
   *
   * A condicional abaixo decide a EXISTÊNCIA do controle, e ela lia duas
   * queries em voo como um booleano só: "tenho vocabulário?". `undefined`
   * (ainda não sei) e `[]` (sei: esta organização não tem etiqueta) caíam no
   * mesmo lado, e os dois lados estavam errados:
   *
   *   - um render em que o vocabulário voltasse a indefinido DESMONTAVA o
   *     controle, e o menu recém-aberto fechava sozinho;
   *   - na PRIMEIRA renderização com filtro vindo da URL (`?tag=`, o deep-link
   *     do relatório Por etiqueta, `components/inbox/InboxLayout.tsx:311`) não
   *     havia vocabulário lembrado nenhum: o seletor não nascia, e a lista
   *     ficava num subconjunto — às vezes vazio — sem nada na tela para desfazer.
   *
   * Por isso o vocabulário passa a ter TRÊS estados, e é `estadoDoVocabulario`
   * quem decide a visibilidade do gatilho:
   *
   *   (a) `carregando` — org nula ou consultas em voo. O gatilho FICA e o menu
   *       diz que está carregando. Nascer desde o primeiro render é o que
   *       impede a piscada: o controle não aparece quando o dado chega, ele já
   *       estava lá.
   *   (b) `vazio` — sei que a organização não tem etiqueta. Sem filtro,
   *       continua sem seletor (nada de controle morto); COM filtro, o gatilho
   *       fica, porque é a única válvula para desfazer.
   *   (c) `com-itens` — o seletor de sempre.
   *
   * O último vocabulário NÃO-VAZIO conhecido continua segurando o controle
   * quando o de agora oscila — o quadro faz o mesmo por outro caminho, mantendo
   * o gatilho montado e só o desligando (`components/kanban/FilterBar.tsx`).
   * Com o menu ABERTO a condição também não pode virar falsa: destruir o
   * popover debaixo do dedo é o defeito original, e `menuDeEtiquetaAberto`
   * impede a desmontagem. Ele não força abertura nenhuma — só não destrói o que
   * já está aberto.
   *
   * Medido em `tests/unit/inbox-filtro-de-tag-tres-estados.test.tsx` e
   * `tests/unit/inbox-filtro-de-tag-nao-desmonta.test.tsx`.
   */
  const [ultimoVocabulario, setUltimoVocabulario] = useState<string[]>([]);
  if (tagVocabulary != null && tagVocabulary.length > 0 && tagVocabulary !== ultimoVocabulario) {
    // Ajuste de estado DURANTE a renderização (o padrão que a documentação do
    // React chama de "adjusting state when props change"): o React reinicia o
    // render deste componente com o valor novo antes de pintar, então o seletor
    // nunca chega à tela com o vocabulário velho. Efeito aqui não serviria —
    // ele roda DEPOIS da pintura, e a janela de um frame é exatamente a que
    // desmonta o controle.
    setUltimoVocabulario(tagVocabulary);
  }
  const vocabularioDoSeletor =
    tagVocabulary != null && tagVocabulary.length > 0 ? tagVocabulary : ultimoVocabulario;
  /**
   * OS TRÊS ESTADOS (a/b/c), num lugar só.
   *
   * `vocabularioDoSeletor` já inclui a lembrança do último não-vazio, então
   * "tenho itens" cobre tanto o vocabulário de agora quanto o que esta tela já
   * conheceu. A ordem importa: `vazio` só é dito quando o vocabulário FOI
   * conhecido e é vazio (`tagVocabulary` é `[]`, não `undefined`); `undefined`
   * é sempre `carregando` — "ainda não sei" —, e essa é a distinção que faltava.
   */
  const estadoDoVocabulario: EstadoDoVocabularioDeTag =
    vocabularioDoSeletor.length > 0 ? "com-itens" : tagVocabulary != null ? "vazio" : "carregando";
  /**
   * A ETIQUETA APLICADA NUNCA DEPENDE DE O VOCABULÁRIO SER CONHECIDO.
   *
   * O filtro órfão já era validado sobre a LISTA (#1274), mas só quando o
   * vocabulário era "conhecido" — e no estado (a) ele não é, então a válvula
   * morria junto com o seletor. Aqui a pergunta é só "esta etiqueta está na
   * lista que eu tenho?": se não está, entra como opção e pode ser desmarcada.
   * Em (a) a lista é vazia, então TODA etiqueta aplicada entra — que é
   * exatamente o que se precisa para desfazer um filtro que chegou pela URL.
   *
   * ⚠️ `filter` devolve SEMPRE lista (o `&&` de antes devolvia `false |
   * string[]`, e o resto do componente só precisa do comprimento).
   */
  const etiquetasForaDoVocabulario = etiquetas.filter((tag) => !vocabularioDoSeletor.includes(tag));
  const [menuDeEtiquetaAberto, setMenuDeEtiquetaAberto] = useState(false);
  const mostrarSeletorDeTag =
    estadoDoVocabulario !== "vazio" ||
    etiquetas.length > 0 ||
    value.semEtiqueta === true ||
    menuDeEtiquetaAberto;
  // O menu não fecha a cada clique: quem escolhe duas etiquetas não pode ter de
  // reabrir o menu entre a primeira e a segunda, e o `DropdownMenuCheckboxItem`
  // é o item que NÃO fecha (o `Select` de hoje fecha). A regra é do componente,
  // e por isso o gatilho é um botão com `aria-expanded` em vez de um `Select`.
  const opcoesDoSeletor = [
    ...vocabularioDoSeletor,
    ...etiquetasForaDoVocabulario,
  ];
  /**
   * A BUSCA DENTRO DO SELETOR (#2498) — e ela é de propósito SEM consulta.
   *
   * O vocabulário inteiro já está no navegador (as mesmas duas caixas que o
   * filtro consulta), então filtrar aqui custa um `filter` em memória. O que a
   * busca NÃO pode fazer é mexer em `value`: `tag`/`tagMode` são a CHAVE da
   * query de contagens e do pedido da lista, e cada tecla que os alterasse
   * mandaria uma ida ao servidor por caractere digitado — o oposto do que a
   * issue pede.
   *
   * O estado mora aqui e é ZERADO ao fechar o menu (`onOpenChange`): um termo
   * esquecido reabriria o seletor já filtrado, sem dizer que há filtro — a
   * mesma tela que mente que esta entrega existe para matar.
   */
  const [buscaDeEtiqueta, setBuscaDeEtiqueta] = useState("");
  // Os DOIS lados pela régua de acento do repo (`termoSemAcento`, #4410):
  // `toLocaleLowerCase` dobra CAIXA e não ACENTO, então `orcamento` não achava
  // a etiqueta "Orçamento enviado".
  const termoDaEtiqueta = termoSemAcento(buscaDeEtiqueta.trim());
  const opcoesVisiveis = termoDaEtiqueta
    ? opcoesDoSeletor.filter((tag) => termoSemAcento(tag).includes(termoDaEtiqueta))
    : opcoesDoSeletor;
  const alternaEtiqueta = (tag: string) => {
    const escolhida = etiquetas.includes(tag);
    const proximas = escolhida ? etiquetas.filter((t) => t !== tag) : [...etiquetas, tag];
    onChange({
      ...value,
      tag: proximas.length === 0 ? undefined : proximas,
      // Etiqueta escolhida e "Sem etiqueta" se contradizem: uma desliga a outra.
      semEtiqueta: undefined,
      // O `modo` só faz sentido com DUAS: ao voltar para uma etiqueta só, ele
      // sai, porque `?tag=vip&modo=ou` é um link que não significa nada e
      // polui a URL (e a chave de cache do react-query) à toa.
      tagMode: proximas.length > 1 ? value.tagMode : undefined,
    });
  };

  // O timer lê o valor MAIS RECENTE, não o do render em que foi agendado.
  //
  // Antes, o efeito dependia só de `[searchInput]` e a closure capturava `value`
  // inteiro — `tab` incluso. Digitar e trocar de aba em menos de 250 ms fazia o
  // timer disparar com a aba VELHA e devolver o operador à aba anterior, sem ele
  // ter pedido. Some em teste manual: quem sabe do defeito digita devagar.
  //
  // As refs são o que permite manter `[searchInput]` como única dependência (pôr
  // `value`/`onChange` ali reagendaria o timer a cada render e a busca nunca
  // fecharia) SEM pagar o preço da closure velha.
  const valorRef = useRef(value);
  const onChangeRef = useRef(onChange);
  // A atualização vai num efeito, e não no corpo do render: escrever em ref
  // durante a renderização é proibido pela regra `react-hooks/refs` — o React
  // pode renderizar sem efetivar, e aí a ref passa a apontar para um estado que
  // nunca chegou à tela. O efeito roda depois do commit, quando `value` é real.
  useEffect(() => {
    valorRef.current = value;
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    const t = setTimeout(() => {
      const atual = valorRef.current;
      if (searchInput !== atual.search) {
        // Marca ANTES de propagar: se o efeito de sincronização rodar depois de
        // a pessoa ter digitado mais uma tecla, ele veria o valor que ESTE campo
        // acabou de mandar e o adotaria por cima do que já está na tela. Sem
        // teste que alcance — ver o aviso no efeito lá em cima.
        propagado.current = searchInput;
        onChangeRef.current({ ...atual, search: searchInput });
      }
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const campoDeBusca = useRef<HTMLInputElement>(null);
  // Sem esperar os 250 ms: quem clica no X quer a lista inteira de volta já.
  const limparBusca = () => {
    setSearchInput("");
    propagado.current = "";
    if (value.search !== "") onChange({ ...value, search: "" });
    campoDeBusca.current?.focus();
  };

  return (
    <div className="border-b border-border bg-background">
      <div className="space-y-2 px-3 pt-3 pb-2">
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <MagnifyingGlass
              size={15}
              weight="regular"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-subtle"
              aria-hidden
            />
            {/* "última mensagem", e não "mensagem": a busca alcança apenas
                `conversations.last_message_preview` — a ÚLTIMA mensagem, truncada em 200
                caracteres já na ingestão (`grep -rn 'slice(0, 200)' lib/channels/` mostra onde).
                Medido numa conversa real de 32 mensagens: buscar o que o cliente pediu na
                3ª devolve ZERO. Alcançar o histórico é projeto próprio (índice trigram +
                retenção + LGPD); até lá, a tela não promete o que o backend não faz. */}
            <Input
              ref={campoDeBusca}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t("Buscar por nome, telefone ou última mensagem…")}
              className="h-9 rounded-full border-transparent bg-surface-elevated pl-9 pr-10 shadow-none focus-visible:border-border focus-visible:bg-background"
              aria-label={t("Buscar conversas")}
            />
            {searchInput !== "" && (
              <button
                type="button"
                onClick={limparBusca}
                aria-label={t("Limpar busca")}
                title={t("Limpar busca")}
                className="absolute right-1 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-surface hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X size={14} aria-hidden />
              </button>
            )}
          </div>
          {acao}
        </div>
        {/* Os filtros rápidos têm linha própria: dividindo a da busca, sobravam
            menos de 100px para digitar numa coluna de 272px. Botão pressionável
            em vez de Switch, com ícone e rótulo. */}
        {numerosEmBotoes && (
          <div
            role="group"
            aria-label={t("Filtrar por número de WhatsApp")}
            data-testid="numeros-em-botoes"
            className="flex flex-wrap items-center gap-1.5"
          >
            {[{ id: undefined, rotulo: t("Todos") }, ...numerosEmBotoes.map((c) => ({ id: c.id, rotulo: channelLabel(c) }))].map(
              ({ id, rotulo }) => {
                const escolhido = value.channel_session_id === id;
                return (
                  <button
                    key={id ?? "todos"}
                    type="button"
                    aria-pressed={escolhido}
                    title={rotulo}
                    onClick={() => onChange({ ...value, channel_session_id: id })}
                    className={cn(
                      "inline-flex h-8 min-w-0 max-w-full items-center rounded-full border px-3 text-xs font-medium transition-colors",
                      "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                      escolhido
                        ? "border-accent bg-accent-soft text-accent"
                        : "border-border bg-transparent text-text-muted hover:bg-surface-elevated",
                    )}
                  >
                    <span className="truncate">{rotulo}</span>
                  </button>
                );
              },
            )}
          </div>
        )}
        {/* `px-2`/`gap-1.5`: os cinco cabem em duas linhas na coluna mais estreita (272 px). */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={value.onlyHoje ?? false}
            onClick={() => onChange({ ...value, onlyHoje: !value.onlyHoje })}
            data-testid="filtro-hoje"
            title={t("Só as conversas com mensagem recebida ou enviada hoje")}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2 text-xs font-medium transition-colors",
              "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
              value.onlyHoje
                ? "border-accent bg-accent text-accent-foreground"
                : "border-border bg-transparent text-text-muted hover:bg-surface-elevated",
            )}
          >
            <CalendarBlank size={14} weight={value.onlyHoje ? "fill" : "regular"} aria-hidden />
            {t("Hoje")}
          </button>
          <button
            type="button"
            aria-pressed={value.onlyUnread}
            onClick={() => onChange({ ...value, onlyUnread: !value.onlyUnread })}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2 text-xs font-medium transition-colors",
              "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
              value.onlyUnread
                ? "border-accent bg-accent text-accent-foreground"
                : "border-border bg-transparent text-text-muted hover:bg-surface-elevated",
            )}
          >
            <EnvelopeSimple size={14} weight={value.onlyUnread ? "fill" : "regular"} aria-hidden />
            {t("Não lidos")}
          </button>
          {/* MESMO PADRÃO do botão acima: filtro auxiliar pressionável, na
              mesma linha. "Grupos" manda `is_group=true` na listagem — sem ele
              a aba mostra tudo, individual e grupo misturados, como hoje. */}
          <button
            type="button"
            aria-pressed={value.onlyGroups ?? false}
            onClick={() => onChange({ ...value, onlyGroups: !value.onlyGroups })}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2 text-xs font-medium transition-colors",
              "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
              value.onlyGroups
                ? "border-accent bg-accent text-accent-foreground"
                : "border-border bg-transparent text-text-muted hover:bg-surface-elevated",
            )}
          >
            <UsersThree size={14} weight={value.onlyGroups ? "fill" : "regular"} aria-hidden />
            {t("Grupos")}
          </button>
          <button
            type="button"
            aria-pressed={value.onlyGestao ?? false}
            onClick={() => onChange({ ...value, onlyGestao: !value.onlyGestao })}
            data-testid="filtro-grupos-de-gestao"
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2 text-xs font-medium transition-colors",
              "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
              value.onlyGestao
                ? "border-accent bg-accent text-accent-foreground"
                : "border-border bg-transparent text-text-muted hover:bg-surface-elevated",
            )}
          >
            <PushPin size={14} weight={value.onlyGestao ? "fill" : "regular"} aria-hidden />
            {t("Gestão")}
          </button>
          <button
            type="button"
            aria-pressed={value.onlyFavoritas ?? false}
            onClick={() => onChange({ ...value, onlyFavoritas: !value.onlyFavoritas })}
            data-testid="filtro-favoritas"
            title={t("Só as conversas que você marcou como favoritas")}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2 text-xs font-medium transition-colors",
              "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
              value.onlyFavoritas
                ? "border-accent bg-accent text-accent-foreground"
                : "border-border bg-transparent text-text-muted hover:bg-surface-elevated",
            )}
          >
            <Star size={14} weight={value.onlyFavoritas ? "fill" : "regular"} aria-hidden />
            {t("Favoritas")}
          </button>
        </div>

        {((showChannelSwitch && !numerosEmBotoes) || mostrarSeletorDeTag || mostrarSeletorDeAtendente) && (
          <div className="flex gap-2">
            {showChannelSwitch && !numerosEmBotoes && (
              <Select
                value={value.channel_session_id ?? "all"}
                onValueChange={(v) =>
                  onChange({ ...value, channel_session_id: v === "all" ? undefined : v })
                }
              >
                <SelectTrigger
                  className={cn(
                    "h-8 min-w-0 flex-1 rounded-full border-transparent bg-surface-elevated px-3 text-xs shadow-none",
                    value.channel_session_id != null && "border-accent bg-accent-soft text-accent",
                  )}
                  aria-label={t("Filtrar por número de WhatsApp")}
                >
                  <RotuloComIcone icone={<Phone size={14} aria-hidden />}>
                    <SelectValue placeholder={t("Todos os números")} />
                  </RotuloComIcone>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("Todos os números")}</SelectItem>
                  {filtroForaDaLista && value.channel_session_id != null && (
                    <SelectItem value={value.channel_session_id}>{t("Número removido")}</SelectItem>
                  )}
                  {channels?.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {channelLabel(c)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            {mostrarSeletorDeTag && (
              <DropdownMenu
                onOpenChange={(aberto) => {
                  // `menuDeEtiquetaAberto` é o que impede a condição de
                  // desmontar o popover com ele aberto — ver o comentário de
                  // `mostrarSeletorDeTag`. Não abre nada à força: só registra.
                  setMenuDeEtiquetaAberto(aberto);
                  if (!aberto) setBuscaDeEtiqueta("");
                }}
              >
                {/*
                  ⚠️ POR QUE ISTO DEIXOU DE SER UM `Select` (#1274).
                  O `Select` do Radix é de escolha ÚNICA e — o que mata a
                  multi-seleção — FECHA o menu a cada item escolhido. Para uma
                  etiqueta só isso era certo; para duas, o operador teria de
                  reabrir o menu entre a primeira e a segunda, e o custo do
                  segundo clique é o que faz a feature parecer idiota. O
                  `DropdownMenuCheckboxItem` marca e NÃO fecha, que é a
                  diferença entre um filtro de duas etiquetas e um formulário.

                  O gatilho continua com `aria-label="Filtrar por etiqueta"` e a MESMA
                  aparência de cápsula, porque quem procura este controle no
                  Inbox (e o teste `inbox-filtro-de-tag-nao-desmonta`, que
                  vigia a desmontagem) não pode ver o filtro mudar de figura.
                */}
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className={cn(
                      "h-8 min-w-0 flex-1 truncate rounded-full border border-transparent bg-surface-elevated px-3 text-left text-xs shadow-none",
                      "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                      (etiquetas.length > 0 || value.semEtiqueta) && "border-accent bg-accent-soft text-accent",
                    )}
                    aria-label={t("Filtrar por etiqueta")}
                  >
                    {etiquetas.length > 0 ? (
                      <span className="inline-flex items-center gap-1">
                        {/* O CHIP da primeira etiqueta + o resto resumido: a coluna
                            é de 280 px e três chips não cabem. A cor continua sendo
                            a mesma que a lista mostra ao lado — mesma razão do
                            `border-accent`, que é o que faz o filtro ativo se
                            reconhecer de relance. */}
                        <ChipDeEtiqueta tag={etiquetas[0]!} className="h-5 px-1.5 text-[11px]" />
                        {etiquetas.length > 1 && (
                          <span className="tabular-nums text-[11px]">+{etiquetas.length - 1}</span>
                        )}
                      </span>
                    ) : (
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Tag size={14} className="shrink-0" aria-hidden />
                        <span className="min-w-0 truncate">{value.semEtiqueta ? t("Sem etiqueta") : t("Todas as etiquetas")}</span>
                        <CaretDown size={12} className="ml-auto shrink-0 opacity-50" aria-hidden />
                      </span>
                    )}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-64">
                  <DropdownMenuLabel>{t("Todas as etiquetas")}</DropdownMenuLabel>
                  {/* ESTADO (a): enquanto o vocabulário não chegou, o menu diz
                      que está carregando em vez de parecer uma lista vazia.
                      `status`, e não `alert`: não é erro, é espera. */}
                  {estadoDoVocabulario === "carregando" && (
                    <p role="status" className="px-2 pb-1 text-xs text-text-subtle">
                      {t("Carregando etiquetas…")}
                    </p>
                  )}
                  {/*
                    A BUSCA (#2498): filtra o vocabulário que já está aqui dentro,
                    sem tocar em `value` — ver o comentário junto de
                    `opcoesVisiveis`. Ela fica ACIMA dos itens de propósito: o
                    "Todas as etiquetas" (que limpa o filtro) e o E/OU continuam
                    alcançáveis mesmo com a lista toda filtrada, que é quando mais
                    se precisa deles.
                  */}
                  {opcoesDoSeletor.length > 0 && (
                    <div className="px-2 pb-1">
                      <Input
                        value={buscaDeEtiqueta}
                        onChange={(e) => setBuscaDeEtiqueta(e.target.value)}
                        onKeyDown={(e) => {
                          // O typeahead do Radix lê QUALQUER tecla imprimível que
                          // suba do conteúdo e salta o foco para o item que começa
                          // com ela — dentro de um campo de texto isso rouba a
                          // segunda letra. `stopPropagation` só nas caracteres:
                          // Escape continua subindo e fecha o menu.
                          if (e.key.length === 1) e.stopPropagation();
                        }}
                        placeholder={t("Buscar etiqueta")}
                        aria-label={t("Buscar etiqueta")}
                        className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs shadow-none focus-visible:border-border"
                      />
                    </div>
                  )}
                  <DropdownMenuItem
                    onClick={() =>
                      onChange({ ...value, tag: undefined, tagMode: undefined, semEtiqueta: undefined })
                    }
                  >
                    {t("Todas as etiquetas")}
                  </DropdownMenuItem>
                  <DropdownMenuCheckboxItem
                    checked={value.semEtiqueta === true}
                    data-testid="filtro-sem-etiqueta"
                    onCheckedChange={(marcado) =>
                      onChange({
                        ...value,
                        tag: undefined,
                        tagMode: undefined,
                        semEtiqueta: marcado ? true : undefined,
                      })
                    }
                    onSelect={(e) => e.preventDefault()}
                  >
                    {t("Sem etiqueta")}
                  </DropdownMenuCheckboxItem>
                  {/*
                    O E/OU só aparece havendo DUAS etiquetas. Com uma só o parâmetro
                    não muda o resultado, e um botão que não muda nada é um
                    controle morto — a mesma razão pela qual o seletor some quando
                    a organização não tem vocabulário.
                  */}
                  {etiquetas.length > 1 && (
                    <>
                      <DropdownMenuSeparator />
                      {/* Rádio, e não item comum: marca o modo ATIVO (e só ele) e
                          expõe `aria-checked` a quem usa leitor de tela. */}
                      <DropdownMenuRadioGroup
                        value={value.tagMode === "ou" ? "ou" : "e"}
                        onValueChange={(modo) =>
                          onChange({ ...value, tagMode: modo === "ou" ? "ou" : undefined })
                        }
                      >
                        <DropdownMenuRadioItem value="e">{t("Todas (E)")}</DropdownMenuRadioItem>
                        <DropdownMenuRadioItem value="ou">
                          {t("Qualquer uma (OU)")}
                        </DropdownMenuRadioItem>
                      </DropdownMenuRadioGroup>
                    </>
                  )}
                  <DropdownMenuSeparator />
                  {/* As órfãs entram na lista: sem elas o gatilho mostraria o
                      resumo de um filtro cujas opções não estão mais lá, e o
                      operador não teria como tirá-las. */}
                  {opcoesVisiveis.map((tag) => (
                    <DropdownMenuCheckboxItem
                      key={tag}
                      checked={etiquetas.includes(tag)}
                      onCheckedChange={() => alternaEtiqueta(tag)}
                      onSelect={(e) => e.preventDefault()}
                    >
                      {/* Ponto, não chip: a opção é uma linha de 280 px que já
                          divide espaço com o filtro de número. O nome continua
                          sendo o que se lê; a cor só acelera o reconhecimento
                          de quem já conhece o vocabulário da operação. */}
                      <span className="inline-flex items-center gap-2">
                        <PontoDaEtiqueta tag={tag} />
                        {tag}
                      </span>
                    </DropdownMenuCheckboxItem>
                  ))}
                  {/* Dizer que NADA casou é diferente de uma lista vazia: sem
                      esta linha o operador lê um menu em branco e acha que o
                      seletor quebrou. Só existe quando há busca — sem termo,
                      lista vazia é o caso "organização sem etiqueta", que o
                      seletor nem deveria estar desenhando. */}
                  {termoDaEtiqueta !== "" && opcoesVisiveis.length === 0 && (
                    <p className="px-2 py-1.5 text-xs text-text-subtle">
                      {t("Nenhuma etiqueta com esse texto")}
                    </p>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            {mostrarSeletorDeAtendente && (
              <SeletorDeAtendente
                value={value.assigned_to}
                onChange={(atendente) => onChange({ ...value, assigned_to: atendente })}
              />
            )}
          </div>
        )}

        {/* A FILA (#3876) ganha LINHA PRÓPRIA, e não a quarta cápsula da fileira
            de cima: aquela linha divide 280 px entre número, etiqueta e
            atendente, e um quarto controle truncaria os quatro. Aqui o seletor
            tem a largura toda, o que deixa o nome da fila legível — e a cor
            (migration 9084) aparece no item e no gatilho, porque o `SelectValue`
            desenha os filhos do item escolhido. Sem cor, nada muda: o ponto só
            existe quando a fila declarou uma. */}
        {mostrarSeletorDeFila && (
          <div className="flex gap-2">
            <Select
              value={value.sector_id ?? "todas"}
              onValueChange={(v) =>
                onChange({ ...value, sector_id: v === "todas" ? undefined : v })
              }
            >
              <SelectTrigger
                data-testid="filtro-de-fila"
                className={cn(
                  "h-8 min-w-0 flex-1 rounded-full border-transparent bg-surface-elevated px-3 text-xs shadow-none",
                  value.sector_id != null && "border-accent bg-accent-soft text-accent",
                )}
                aria-label={t("Filtrar por fila")}
              >
                <RotuloComIcone icone={<Stack size={14} aria-hidden />}>
                  <SelectValue placeholder={t("Todas as filas")} />
                </RotuloComIcone>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todas">{t("Todas as filas")}</SelectItem>
                {/* Fila apagada com o filtro ainda ligado: sem esta linha o
                    gatilho mostraria um resumo de filtro que não está mais na
                    lista, e não haveria como desligá-lo. A mesma válvula do
                    seletor de número (`Número removido`). */}
                {filaForaDaLista && value.sector_id != null && (
                  <SelectItem value={value.sector_id}>{t("Fila removida")}</SelectItem>
                )}
                {filas.map((fila) => (
                  <SelectItem key={fila.id} value={fila.id}>
                    <OpcaoDaFila fila={fila} esperando={counts?.por_fila?.[fila.id]} />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      {/* As setas aparecem só quando há abas fora da área visível; a faixa e o
          ícones continuam dentro da coluna da lista.

          `flex-wrap` + `gap-x-1` (#2745) — A FAIXA QUEBRA EM VEZ DE ESCONDER.
          Medido em browser real, com o CSS do produto compilado e a fonte
          verdadeira (`tests/sonda-abas-inbox-1280.test.tsx`), as seis abas
          somam 358px de rótulo+contagem e 378px com o gap de 4px; a coluna da
          lista vale de 240 (mínimo do arraste, `LIMITES_LISTA`) a 520px, e o
          padrão da faixa `xl` — a janela de 1280px da issue — é 272px. Sem
          quebra, o `overflow-x-auto` rolava 191px na coluna de 272 e 13px na
          de 450: "Fechadas" cortada e "Arquivadas" escondida atrás da seta,
          que era exatamente o corte medido. Agora, na mesma medição: 2 linhas
          (68px) em 272, 1 linha (30px) em 450, e as seis dentro da coluna em
          toda a faixa — rolagem zero.

          `shrink-0` + `whitespace-nowrap` seguem valendo: rótulo não encolhe
          nem parte no meio. O `gap-x-1` só aperta onde não há folga (com
          `justify-between` a sobra continua distribuída, então a faixa larga
          não muda de figura) — e é o que leva 272px de 3 linhas para 2. A
          seta de rolagem fica sendo o que sempre foi: reserva para o caso em
          que UMA aba sozinha não cabe (zoom alto, coluna arrastada no mínimo).

          Só o LAYOUT mudou: `value.tab`, `onChange`, `visibleInboxTabs` e
          `countFor` estão byte a byte como estavam — a aba continua o mesmo
          filtro com o mesmo rótulo, e "Automático" continua "Automático". */}
      <Tabs
        value={value.tab}
        onValueChange={(v) => onChange(comAba(value, v as InboxTab))}
        className="px-3"
      >
        <div className="flex items-center gap-1">
          {moreTabs.left ? (
            <button
              type="button"
              onClick={() => moveTab(-1)}
              aria-label={t("Aba anterior")}
              className="flex w-4 shrink-0 items-center justify-center text-text-muted hover:text-text focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CaretLeft size={13} aria-hidden />
            </button>
          ) : null}
          <TabsList
            ref={tabsListRef}
            onScroll={updateMoreTabs}
            className="h-auto min-w-0 flex-1 flex-wrap justify-start gap-x-1 gap-y-1 rounded-none bg-transparent p-0 pb-2 [scrollbar-width:none]"
          >
            {tabs.map((tab) => {
              const meta = INBOX_TABS.find((t) => t.value === tab)!;
              const Icone = ICONE_DA_ABA[tab];
              // O badge mostra as NÃO LIDAS; o total vai para a dica da aba.
              const count = naoLidasFor[tab];
              const total = countFor[tab];
              const historico = tab === "closed" || tab === "archived";
              const truncada = historico && (naoLidas?.truncadas ?? []).includes(tab);
              const totalTruncado = historico && contagensTruncadas.includes(tab);
              const dicaDoTotal =
                typeof total !== "number"
                  ? undefined
                  : tab === "unassigned"
                    ? `${total} ${total === 1 ? t("conversa aguardando resposta") : t("conversas aguardando resposta")}`
                  : totalTruncado
                    ? t("Mais de 99 conversas no total")
                    : `${total} ${total === 1 ? t("conversa no total") : t("conversas no total")}`;
              return (
                <TabsTrigger
                  key={tab}
                  value={tab}
                  title={depoisDeMontar ? dicaDoTotal : undefined}
                  // Ícone em cima, rótulo embaixo e o contador no canto. A base de
                  // 54px é o que põe quatro por linha na coluna de 272px; o teto de um
                  // quarto alinha a segunda linha com a primeira.
                  className="relative min-w-[54px] max-w-[calc(25%-3px)] shrink-0 grow basis-[54px] flex-col gap-0.5 rounded-md px-0 pb-1 pt-2 text-[10px] font-medium leading-tight text-text-muted hover:bg-surface-elevated hover:text-text data-[state=active]:bg-accent-soft data-[state=active]:text-accent data-[state=active]:shadow-none"
                >
                  <Icone size={18} weight={value.tab === tab ? "fill" : "regular"} aria-hidden />
                  {t(meta.label)}
                  {depoisDeMontar && typeof count === "number" && count > 0 && (
                    <span
                      className={cn(
                        "absolute left-1/2 top-0.5 ml-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums",
                        // O que espera trabalho chama a atenção; o resto só informa.
                        tab === "unassigned" || tab === "mine"
                          ? "bg-accent text-accent-foreground"
                          : "border border-border bg-background text-text-muted",
                      )}
                      title={
                        truncada
                          ? t("Mais de 99: esta aba conta o histórico inteiro")
                          : dicaDoTotal
                      }
                    >
                      {/* `99+` e não `100`: no teto o total não foi contado, e um
                          número com cara de exato seria a mesma mentira do
                          `count: planned` por outra porta (#4451). */}
                      {truncada ? `${count}+` : count}
                    </span>
                  )}
                </TabsTrigger>
              );
            })}
          </TabsList>
          {moreTabs.right ? (
            <button
              type="button"
              onClick={() => moveTab(1)}
              aria-label={t("Próxima aba")}
              className="flex w-4 shrink-0 items-center justify-center text-text-muted hover:text-text focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CaretRight size={13} aria-hidden />
            </button>
          ) : null}
          {/* O MENU DAS ABAS (#3313): as ocultas e a porta para organizar.
              Fica FORA do `TabsList` — dentro dele seria um item a mais num
              `tablist`, que o leitor de tela anunciaria como aba.

              Três caras, um botão só:
                - a aba aberta está oculta → o nome dela, marcado como ativa;
                - há ocultas → "Mais";
                - nenhuma oculta → só os três pontos (a porta para organizar). */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-testid="menu-das-abas"
                aria-label={nomeDoMenuDasAbas}
                title={ocultas.length === 0 ? t("Personalizar abas") : undefined}
                data-state-aba={ativaOculta ? "active" : undefined}
                className={cn(
                  "flex shrink-0 items-center gap-1 self-start rounded-none border-b-2 border-transparent pb-2 pt-1 text-xs font-medium text-text-muted hover:text-text focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                  ativaOculta && "border-accent text-text",
                )}
              >
                {ativaOculta ? (
                  <>
                    {rotuloDaAba(value.tab)}
                    {depoisDeMontar && typeof contadorDaAtiva === "number" && contadorDaAtiva > 0 && (
                      <span className="text-[11px] tabular-nums text-text-subtle">{contadorDaAtiva}</span>
                    )}
                    <CaretDown size={11} aria-hidden />
                  </>
                ) : ocultas.length > 0 ? (
                  <>
                    {t("Mais")}
                    <CaretDown size={11} aria-hidden />
                  </>
                ) : (
                  <DotsThree size={14} weight="bold" aria-hidden />
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {ocultas.length > 0 && (
                <>
                  <DropdownMenuLabel className="text-xs">{t("Abas ocultas")}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={ativaOculta ? value.tab : ""}
                    onValueChange={(v) => onChange(comAba(value, v as InboxTab))}
                  >
                    {ocultas.map((tab) => {
                      const Icone = ICONE_DA_ABA[tab];
                      const count = naoLidasFor[tab];
                      return (
                        <DropdownMenuRadioItem key={tab} value={tab} className="text-xs">
                          <Icone size={14} className="mr-2 shrink-0" aria-hidden />
                          <span className="flex-1">{rotuloDaAba(tab)}</span>
                          {depoisDeMontar && typeof count === "number" && count > 0 && (
                            <span className="text-[11px] tabular-nums text-text-subtle">{count}</span>
                          )}
                        </DropdownMenuRadioItem>
                      );
                    })}
                  </DropdownMenuRadioGroup>
                  <DropdownMenuSeparator />
                </>
              )}
              {onSelecionar && (
                <DropdownMenuItem
                  className="text-xs"
                  data-testid="menu-das-abas-selecionar"
                  onSelect={onSelecionar}
                >
                  {t("Selecionar conversas")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem className="text-xs" onSelect={() => setOrganizandoAbas(true)}>
                {t("Personalizar abas…")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </Tabs>
      <DialogoDasAbas
        aberto={organizandoAbas}
        onAbertoChange={setOrganizandoAbas}
        abas={abasDaPessoa}
        permitidas={permitidas}
        rotuloDe={rotuloDaAba}
        onSalvas={setAbasDaPessoa}
      />
    </div>
  );
}
