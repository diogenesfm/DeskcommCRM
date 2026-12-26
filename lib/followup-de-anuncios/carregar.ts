/**
 * As leituras da tela de follow-up (docs/specs/followup-de-anuncios.md, seção 1):
 * a lista em três grupos, o quadro de situações e o relatório.
 *
 * ⚠️ Usa o client service-role (a rota já conferiu sessão e papel `manager`) e
 * FILTRA `organization_id` em toda consulta, inclusive nas que já partem de ids
 * desta organização.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { lerMembrosDosAvisos } from "@/lib/avisos-equipe/membros";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { dataIsoNoFuso } from "@/lib/propostas/data-no-fuso";
import { baldeDaConversa, destinoDoContato, DESTINOS, type Balde, type Destino } from "./baldes";
import type { ConfigDoFollowup } from "./config";
import { instanteNoFuso } from "./leitura";
import { donosDaConversa, type Dono } from "./sequencia";
import { encerrarFollowups, lerSequenciasAtivas, type SequenciaAtiva } from "./sequencia-banco";
import { COLUNAS_DA_SITUACAO, type SituacaoGravada } from "./situacao";
import {
  canalDoContato,
  canalPassaNoFiltro,
  SITUACOES,
  SITUACOES_FINAIS,
  TEXTO_DE_RETOMADA_PADRAO,
  type Canal,
  type FiltroDeCanal,
  type Situacao,
} from "./vocabulario";

const DIA_MS = 86_400_000;
const LIMITE_DE_CONVERSAS = 800;

interface LinhaDaConversa {
  id: string;
  contact_id: string;
  created_at: string;
  last_inbound_at: string | null;
  last_outbound_at: string | null;
  last_message_at: string | null;
  snooze_until: string | null;
  assigned_to_user_id: string | null;
  assigned_to_user_name: string | null;
  channel_session_id: string | null;
  contacts: {
    name: string | null;
    display_name: string | null;
    phone_number: string | null;
    source: string | null;
    source_metadata: unknown;
    is_personal: boolean;
    is_blocked: boolean;
    is_anonymized: boolean;
  } | null;
}

export interface Contato {
  conversation_id: string;
  contact_id: string;
  nome: string;
  final_do_telefone: string | null;
  canal: Canal;
  chegou_em: string;
  atendente: string | null;
}

export interface CartaoDoFollowup extends Contato {
  balde: Balde;
  desde: string | null;
  ultima_do_cliente: { texto: string; em: string } | null;
  ultima_da_equipe: { texto: string; em: string } | null;
  situacao: Situacao;
  sugestao: string;
  donos: Dono[];
  /** Só no grupo `enviar_hoje`: a mensagem que a pessoa lê, ajusta e envia. */
  sequencia: { id: string; total: number; mensagem: { id: string; ordem: number; texto: string; vence_em: string } } | null;
}

/** Follow-up preparado cuja próxima mensagem é de outro dia. */
export interface FollowupProgramado {
  sequencia_id: string;
  conversation_id: string;
  nome: string;
  donos: Dono[];
  mensagens: { ordem: number; vence_em: string; texto: string; status: string }[];
}

export interface ListaDoFollowup {
  contagem: Record<Balde, number>;
  cartoes: CartaoDoFollowup[];
  programados: FollowupProgramado[];
  /** Quantos cartões cada pessoa tem, antes do filtro por responsável. */
  por_pessoa: (Dono & { total: number })[];
  atualizada_em: string;
}

// A régua única do nome (lib/contacts/rotulo-do-contato.ts), com o fallback desta tela.
function nomeDoCartao(c: LinhaDaConversa["contacts"]): string {
  return nomeDoContato(c) ?? "Cliente";
}

function finalDoTelefone(tel: string | null | undefined): string | null {
  const d = (tel ?? "").replace(/\D/g, "");
  return d.length >= 4 ? d.slice(-4) : null;
}

function contato(c: LinhaDaConversa): Contato {
  return {
    conversation_id: c.id,
    contact_id: c.contact_id,
    nome: nomeDoCartao(c.contacts),
    final_do_telefone: finalDoTelefone(c.contacts?.phone_number),
    canal: canalDoContato(c.contacts?.source, c.contacts?.source_metadata),
    chegou_em: c.created_at,
    atendente: c.assigned_to_user_name,
  };
}

const COLUNAS_DA_CONVERSA =
  "id, contact_id, created_at, last_inbound_at, last_outbound_at, last_message_at, snooze_until, assigned_to_user_id, assigned_to_user_name, channel_session_id, contacts!inner(name, display_name, phone_number, source, source_metadata, is_personal, is_blocked, is_anonymized)";

const contatoNaLista = (c: LinhaDaConversa) =>
  c.contacts && !c.contacts.is_personal && !c.contacts.is_blocked && !c.contacts.is_anonymized;

/** Conversas 1:1 da organização numa janela, sem contato pessoal, bloqueado ou anonimizado. */
async function conversas(
  admin: SupabaseClient,
  organizationId: string,
  campo: "last_message_at" | "created_at",
  de: Date,
  ate: Date | null,
): Promise<LinhaDaConversa[]> {
  let q = admin
    .from("conversations")
    .select(COLUNAS_DA_CONVERSA)
    .eq("organization_id", organizationId)
    .eq("is_group", false)
    .gte(campo, de.toISOString());
  if (ate) q = q.lte(campo, ate.toISOString());
  const { data, error } = await q.order(campo, { ascending: false }).limit(LIMITE_DE_CONVERSAS);
  if (error) throw new Error("Não foi possível ler as conversas.");
  return ((data ?? []) as unknown as LinhaDaConversa[]).filter(contatoNaLista);
}

/** As conversas pelos ids: o follow-up de 1 mês é de uma conversa que já saiu da janela da lista. */
async function conversasPorId(admin: SupabaseClient, organizationId: string, ids: string[]): Promise<LinhaDaConversa[]> {
  const todas: LinhaDaConversa[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await admin
      .from("conversations")
      .select(COLUNAS_DA_CONVERSA)
      .eq("organization_id", organizationId)
      .in("id", ids.slice(i, i + 100));
    if (error) throw new Error("Não foi possível ler as conversas.");
    todas.push(...((data ?? []) as unknown as LinhaDaConversa[]).filter(contatoNaLista));
  }
  return todas;
}

async function situacoes(
  admin: SupabaseClient,
  organizationId: string,
  contactIds: string[],
): Promise<Map<string, SituacaoGravada>> {
  const mapa = new Map<string, SituacaoGravada>();
  for (let i = 0; i < contactIds.length; i += 200) {
    const { data, error } = await admin
      .from("situacoes_dos_contatos")
      .select(COLUNAS_DA_SITUACAO)
      .eq("organization_id", organizationId)
      .in("contact_id", contactIds.slice(i, i + 200));
    if (error) throw new Error("Não foi possível ler as situações.");
    for (const s of (data ?? []) as unknown as (SituacaoGravada & { contact_id: string })[]) mapa.set(s.contact_id, s);
  }
  return mapa;
}

/** Contatos com compromisso na agenda do CRM (não cancelado) criado desde `desde`. */
async function agendados(
  admin: SupabaseClient,
  organizationId: string,
  contactIds: string[],
  desde: Date,
): Promise<Map<string, string>> {
  const mapa = new Map<string, string>();
  for (let i = 0; i < contactIds.length; i += 200) {
    const { data, error } = await admin
      .from("calendar_appointments")
      .select("contact_id, starts_at, created_at")
      .eq("organization_id", organizationId)
      .in("contact_id", contactIds.slice(i, i + 200))
      .is("cancelled_at", null)
      .gte("created_at", desde.toISOString());
    if (error) throw new Error("Não foi possível ler a agenda.");
    for (const a of (data ?? []) as { contact_id: string; starts_at: string }[]) {
      if (!mapa.has(a.contact_id)) mapa.set(a.contact_id, a.starts_at);
    }
  }
  return mapa;
}

/** Contatos com negócio ganho fechado desde `desde`. */
async function ganhos(admin: SupabaseClient, organizationId: string, contactIds: string[], desde: Date): Promise<Set<string>> {
  const set = new Set<string>();
  for (let i = 0; i < contactIds.length; i += 200) {
    const { data, error } = await admin
      .from("crm_leads")
      .select("contact_id")
      .eq("organization_id", organizationId)
      .in("contact_id", contactIds.slice(i, i + 200))
      .eq("status", "won")
      .gte("closed_at", desde.toISOString());
    if (error) throw new Error("Não foi possível ler os negócios.");
    for (const l of (data ?? []) as { contact_id: string }[]) set.add(l.contact_id);
  }
  return set;
}

/** A situação que a tela mostra: a gravada, ou Agendou quando há compromisso na agenda. */
function situacaoVista(gravada: SituacaoGravada | undefined, temAgenda: boolean): Situacao {
  if (gravada && (gravada.marcado_por === "pessoa" || SITUACOES_FINAIS.has(gravada.situacao))) return gravada.situacao;
  if (temAgenda) return "agendou";
  return gravada?.situacao ?? "em_andamento";
}

export function diaNoFuso(agora: Date, tz: string): { inicio: Date; fim: Date } {
  const [a, m, d] = dataIsoNoFuso(agora, tz).split("-").map(Number) as [number, number, number];
  const inicio = instanteNoFuso(a, m, d, 0, 0, tz);
  return { inicio, fim: new Date(instanteNoFuso(a, m, d + 1, 0, 0, tz).getTime() - 1) };
}

export function textoDeRetomada(modelo: string | null, nome: string): string {
  const primeiro = nome === "Cliente" ? "" : (nome.split(/\s+/)[0] ?? "");
  const texto = (modelo?.trim() || TEXTO_DE_RETOMADA_PADRAO).replace(/\{nome\}/g, primeiro);
  return texto.replace(/\s+([,!?.])/g, "$1").replace(/^Oi,\s*!/, "Oi!");
}

export async function carregarLista(
  admin: SupabaseClient,
  cfg: ConfigDoFollowup,
  filtro: FiltroDeCanal,
  agora = new Date(),
  opcoes: {
    /** Só os cartões desta pessoa (chave de `donosDaConversa`). */
    responsavel?: string;
    /** Das conversas dadas, as que quem pede pode abrir. */
    visiveis?: (ids: string[]) => Promise<ReadonlySet<string>>;
  } = {},
): Promise<ListaDoFollowup> {
  const desde = new Date(agora.getTime() - cfg.dias_para_sair * DIA_MS);
  await encerrarFollowups(admin, cfg.organization_id);
  const [recentes, sequencias, equipe] = await Promise.all([
    conversas(admin, cfg.organization_id, "last_message_at", desde, null),
    lerSequenciasAtivas(admin, cfg.organization_id),
    lerMembrosDosAvisos(admin, cfg.organization_id),
  ]);
  const jaLidas = new Set(recentes.map((c) => c.id));
  const antigas = await conversasPorId(admin, cfg.organization_id, [...sequencias.keys()].filter((id) => !jaLidas.has(id)));
  // O follow-up preparado aparece em qualquer filtro de canal: alguém já decidiu fazê-lo.
  let todas = [...recentes, ...antigas].filter(
    (c) => sequencias.has(c.id) || canalPassaNoFiltro(canalDoContato(c.contacts?.source, c.contacts?.source_metadata), filtro),
  );
  if (opcoes.visiveis) {
    const pode = await opcoes.visiveis(todas.map((c) => c.id));
    todas = todas.filter((c) => pode.has(c.id));
  }
  const ids = [...new Set(todas.map((c) => c.contact_id))];
  const [mapaDeSituacoes, mapaDeAgenda, setDeGanhos] = await Promise.all([
    situacoes(admin, cfg.organization_id, ids),
    agendados(admin, cfg.organization_id, ids, desde),
    ganhos(admin, cfg.organization_id, ids, desde),
  ]);
  const dia = diaNoFuso(agora, cfg.tz);

  let escolhidos: { c: LinhaDaConversa; balde: Balde; situacao: Situacao; donos: Dono[]; sequencia: SequenciaAtiva | null }[] = [];
  const programados: FollowupProgramado[] = [];
  for (const c of todas) {
    const sequencia = sequencias.get(c.id) ?? null;
    // Venda ou desfecho posterior à sequência já a encerrou; o que veio antes não esconde o follow-up novo.
    if (!sequencia && setDeGanhos.has(c.contact_id)) continue;
    const situacao = situacaoVista(mapaDeSituacoes.get(c.contact_id), mapaDeAgenda.has(c.contact_id));
    if (!sequencia && SITUACOES_FINAIS.has(situacao)) continue;
    const donos = donosDaConversa(c, equipe);
    if (sequencia) {
      if (Date.parse(sequencia.proxima.vence_em) <= dia.fim.getTime()) {
        escolhidos.push({ c, balde: "enviar_hoje", situacao, donos, sequencia });
      } else {
        programados.push({
          sequencia_id: sequencia.id,
          conversation_id: c.id,
          nome: nomeDoCartao(c.contacts),
          donos,
          mensagens: sequencia.mensagens.map(({ ordem, vence_em, texto, status }) => ({ ordem, vence_em, texto, status })),
        });
      }
      continue;
    }
    const balde = baldeDaConversa(c, {
      agora,
      horasParaRetomar: cfg.horas_para_retomar,
      inicioDoDia: dia.inicio,
      fimDoDia: dia.fim,
    });
    if (balde) escolhidos.push({ c, balde, situacao, donos, sequencia: null });
  }

  const porPessoa = new Map<string, Dono & { total: number }>();
  for (const { donos } of escolhidos) {
    for (const d of donos) porPessoa.set(d.chave, { ...d, total: (porPessoa.get(d.chave)?.total ?? 0) + 1 });
  }
  const daPessoa = (donos: Dono[]) => !opcoes.responsavel || donos.some((d) => d.chave === opcoes.responsavel);
  escolhidos = escolhidos.filter((e) => daPessoa(e.donos));

  const ultimas = await ultimasMensagens(
    admin,
    cfg.organization_id,
    escolhidos.map((e) => e.c.id),
    desde,
  );
  const sugestoes = await proximasMensagens(admin, cfg.organization_id, escolhidos.map((e) => e.c.id));

  const contagem: Record<Balde, number> = { responder_agora: 0, enviar_hoje: 0, retornar_hoje: 0, retomar: 0 };
  const cartoes = escolhidos.map(({ c, balde, situacao, donos, sequencia }) => {
    contagem[balde]++;
    const base = contato(c);
    const u = ultimas.get(c.id);
    return {
      ...base,
      balde,
      desde: balde === "responder_agora" ? c.last_inbound_at : balde === "retornar_hoje" ? c.snooze_until : c.last_outbound_at,
      ultima_do_cliente: u?.cliente ?? null,
      ultima_da_equipe: u?.equipe ?? null,
      situacao,
      sugestao: sugestoes.get(c.id) ?? textoDeRetomada(cfg.texto_de_retomada, base.nome),
      donos,
      sequencia: sequencia
        ? {
            id: sequencia.id,
            total: sequencia.mensagens.length,
            mensagem: {
              id: sequencia.proxima.id,
              ordem: sequencia.proxima.ordem,
              texto: sequencia.proxima.texto,
              vence_em: sequencia.proxima.vence_em,
            },
          }
        : null,
    } satisfies CartaoDoFollowup;
  });
  // Quem espera há mais tempo primeiro, em cada grupo.
  cartoes.sort((a, b) => (Date.parse(a.desde ?? "") || 0) - (Date.parse(b.desde ?? "") || 0));
  return {
    contagem,
    cartoes,
    programados: programados
      .filter((p) => daPessoa(p.donos))
      .sort((a, b) => proximaDoProgramado(a).localeCompare(proximaDoProgramado(b))),
    por_pessoa: [...porPessoa.values()].sort((a, b) => b.total - a.total || a.nome.localeCompare(b.nome, "pt-BR")),
    atualizada_em: agora.toISOString(),
  };
}

const proximaDoProgramado = (p: FollowupProgramado) => p.mensagens.find((m) => m.status === "pendente")?.vence_em ?? "";

const TIPOS_SEM_TEXTO: Record<string, string> = {
  audio: "[áudio]",
  ptt: "[áudio]",
  voice: "[áudio]",
  image: "[imagem]",
  video: "[vídeo]",
  document: "[documento]",
  sticker: "[figurinha]",
  location: "[localização]",
};

async function ultimasMensagens(
  admin: SupabaseClient,
  organizationId: string,
  conversationIds: string[],
  desde: Date,
): Promise<Map<string, { cliente?: { texto: string; em: string }; equipe?: { texto: string; em: string } }>> {
  const mapa = new Map<string, { cliente?: { texto: string; em: string }; equipe?: { texto: string; em: string } }>();
  for (let i = 0; i < conversationIds.length; i += 50) {
    const { data, error } = await admin
      .from("messages")
      .select("conversation_id, direction, type, body, created_at, revoked_at")
      .eq("organization_id", organizationId)
      .in("conversation_id", conversationIds.slice(i, i + 50))
      .gte("created_at", desde.toISOString())
      .neq("type", "reaction")
      .order("created_at", { ascending: false })
      .limit(1500);
    if (error) throw new Error("Não foi possível ler as mensagens.");
    for (const m of (data ?? []) as { conversation_id: string; direction: string; type: string; body: string | null; created_at: string; revoked_at: string | null }[]) {
      const lado = m.direction === "inbound" ? "cliente" : "equipe";
      const atual = mapa.get(m.conversation_id) ?? {};
      if (atual[lado]) continue;
      // O que foi apagado no WhatsApp não reaparece aqui.
      const texto = m.revoked_at ? "[mensagem apagada]" : (m.body ?? "").trim() || TIPOS_SEM_TEXTO[m.type] || `[${m.type}]`;
      atual[lado] = { texto: texto.length > 160 ? `${texto.slice(0, 157)}...` : texto, em: m.created_at };
      mapa.set(m.conversation_id, atual);
    }
  }
  return mapa;
}

/** A próxima mensagem sugerida pela auditoria mais recente de cada conversa. */
async function proximasMensagens(
  admin: SupabaseClient,
  organizationId: string,
  conversationIds: string[],
): Promise<Map<string, string>> {
  const mapa = new Map<string, string>();
  for (let i = 0; i < conversationIds.length; i += 200) {
    const { data, error } = await admin
      .from("auditorias_de_atendimento")
      .select("conversation_id, proxima_mensagem, semana")
      .eq("organization_id", organizationId)
      .in("conversation_id", conversationIds.slice(i, i + 200))
      .not("proxima_mensagem", "is", null)
      .order("semana", { ascending: false });
    if (error) return mapa;
    for (const a of (data ?? []) as { conversation_id: string; proxima_mensagem: string }[]) {
      if (!mapa.has(a.conversation_id)) mapa.set(a.conversation_id, a.proxima_mensagem);
    }
  }
  return mapa;
}

// ── Quadro de situações ──────────────────────────────────────────────────────

export interface CartaoDoQuadro extends Contato {
  situacao: Situacao;
  orcamento_texto: string | null;
  orcamento_cents: number | null;
  venda_cents: number | null;
  consulta_em: string | null;
  agendou_em: string | null;
  marcado_por: "leitura" | "pessoa" | "agenda" | null;
}

export interface QuadroDeSituacoes {
  colunas: Record<Situacao, CartaoDoQuadro[]>;
  orcamento_em_aberto_cents: number;
}

export async function carregarQuadro(
  admin: SupabaseClient,
  cfg: ConfigDoFollowup,
  filtro: FiltroDeCanal,
  de: Date,
  ate: Date,
): Promise<QuadroDeSituacoes> {
  const lista = (await conversas(admin, cfg.organization_id, "created_at", de, ate)).filter((c) =>
    canalPassaNoFiltro(canalDoContato(c.contacts?.source, c.contacts?.source_metadata), filtro),
  );
  // Um cartão por contato: a conversa mais recente.
  const porContato = new Map<string, LinhaDaConversa>();
  for (const c of lista) if (!porContato.has(c.contact_id)) porContato.set(c.contact_id, c);
  const ids = [...porContato.keys()];
  const [mapaDeSituacoes, mapaDeAgenda] = await Promise.all([
    situacoes(admin, cfg.organization_id, ids),
    agendados(admin, cfg.organization_id, ids, de),
  ]);

  const colunas = Object.fromEntries(SITUACOES.map((s) => [s, [] as CartaoDoQuadro[]])) as Record<Situacao, CartaoDoQuadro[]>;
  let emAberto = 0;
  for (const c of porContato.values()) {
    const g = mapaDeSituacoes.get(c.contact_id);
    const agenda = mapaDeAgenda.get(c.contact_id) ?? null;
    const situacao = situacaoVista(g, agenda !== null);
    const veioDaAgenda = situacao === "agendou" && g?.situacao !== "agendou";
    colunas[situacao].push({
      ...contato(c),
      situacao,
      orcamento_texto: g?.orcamento_texto ?? null,
      orcamento_cents: g?.orcamento_cents ?? null,
      venda_cents: g?.venda_cents ?? null,
      consulta_em: veioDaAgenda ? agenda : (g?.consulta_em ?? null),
      agendou_em: g?.agendou_em ?? null,
      marcado_por: veioDaAgenda ? "agenda" : (g?.marcado_por ?? null),
    });
    if (situacao === "orcamento_enviado" && g?.orcamento_cents) emAberto += g.orcamento_cents;
  }
  return { colunas, orcamento_em_aberto_cents: emAberto };
}

// ── Relatório ────────────────────────────────────────────────────────────────

export type Agrupamento = "dia" | "semana" | "mes";

export interface LinhaDoRelatorio {
  chave: string;
  rotulo: string;
  incompleto: boolean;
  contatos: number;
  vendas: number;
  receita_cents: number;
}

export interface Relatorio {
  resumo: { contatos: number; vendas: number; receita_cents: number };
  linhas: LinhaDoRelatorio[];
  por_canal: Record<Canal, { contatos: number; vendas: number; receita_cents: number }>;
  destinos: Record<Destino, number>;
}

const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

/** A chave e o rótulo do período de uma data (aaaa-mm-dd) no agrupamento. */
export function periodoDaData(dataIso: string, agrupar: Agrupamento): { chave: string; rotulo: string; inicio: string; fim: string } {
  const [a, m, d] = dataIso.split("-").map(Number) as [number, number, number];
  const fmt = (x: Date) => x.toISOString().slice(0, 10);
  const br = (x: Date) => `${String(x.getUTCDate()).padStart(2, "0")}/${String(x.getUTCMonth() + 1).padStart(2, "0")}`;
  if (agrupar === "dia") {
    const x = new Date(Date.UTC(a, m - 1, d));
    return { chave: fmt(x), rotulo: br(x), inicio: fmt(x), fim: fmt(x) };
  }
  if (agrupar === "semana") {
    const x = new Date(Date.UTC(a, m - 1, d));
    const segunda = new Date(x.getTime() - ((x.getUTCDay() + 6) % 7) * DIA_MS);
    const domingo = new Date(segunda.getTime() + 6 * DIA_MS);
    return { chave: fmt(segunda), rotulo: `${br(segunda)} a ${br(domingo)}`, inicio: fmt(segunda), fim: fmt(domingo) };
  }
  const inicio = new Date(Date.UTC(a, m - 1, 1));
  const fim = new Date(Date.UTC(a, m, 0));
  return { chave: fmt(inicio).slice(0, 7), rotulo: `${MESES[m - 1]}/${a}`, inicio: fmt(inicio), fim: fmt(fim) };
}

export async function carregarRelatorio(
  admin: SupabaseClient,
  cfg: ConfigDoFollowup,
  filtro: FiltroDeCanal,
  de: Date,
  ate: Date,
  agrupar: Agrupamento,
  agora = new Date(),
): Promise<Relatorio> {
  const deIso = dataIsoNoFuso(de, cfg.tz);
  const ateIso = dataIsoNoFuso(ate, cfg.tz);
  const lista = (await conversas(admin, cfg.organization_id, "created_at", de, ate)).filter((c) =>
    canalPassaNoFiltro(canalDoContato(c.contacts?.source, c.contacts?.source_metadata), filtro),
  );
  const porContato = new Map<string, LinhaDaConversa>();
  for (const c of [...lista].reverse()) if (!porContato.has(c.contact_id)) porContato.set(c.contact_id, c);

  const linhas = new Map<string, LinhaDoRelatorio>();
  const linha = (dataIso: string) => {
    const p = periodoDaData(dataIso, agrupar);
    let l = linhas.get(p.chave);
    if (!l) {
      l = { chave: p.chave, rotulo: p.rotulo, incompleto: p.inicio < deIso || p.fim > ateIso, contatos: 0, vendas: 0, receita_cents: 0 };
      linhas.set(p.chave, l);
    }
    return l;
  };
  const vazio = () => ({ contatos: 0, vendas: 0, receita_cents: 0 });
  const porCanal: Record<Canal, { contatos: number; vendas: number; receita_cents: number }> = {
    google: vazio(),
    meta: vazio(),
    site: vazio(),
    sem_origem: vazio(),
  };
  const resumo = vazio();

  for (const c of porContato.values()) {
    const canal = canalDoContato(c.contacts?.source, c.contacts?.source_metadata);
    linha(dataIsoNoFuso(new Date(c.created_at), cfg.tz)).contatos++;
    porCanal[canal].contatos++;
    resumo.contatos++;
  }

  const ids = [...porContato.keys()];
  const [mapaDeSituacoes, mapaDeAgenda] = await Promise.all([
    situacoes(admin, cfg.organization_id, ids),
    agendados(admin, cfg.organization_id, ids, de),
  ]);

  // Vendas: as que fecharam no período, de qualquer contato do filtro (o
  // contato pode ter chegado antes do período e fechado dentro dele).
  const { data: vendas, error } = await admin
    .from("situacoes_dos_contatos")
    .select("contact_id, venda_cents, fechou_em, contacts!inner(source, source_metadata)")
    .eq("organization_id", cfg.organization_id)
    .eq("situacao", "fechou")
    .gte("fechou_em", de.toISOString())
    .lte("fechou_em", ate.toISOString());
  if (error) throw new Error("Não foi possível ler as vendas.");
  for (const v of (vendas ?? []) as unknown as {
    venda_cents: number | null;
    fechou_em: string;
    contacts: { source: string | null; source_metadata: unknown } | null;
  }[]) {
    const canal = canalDoContato(v.contacts?.source, v.contacts?.source_metadata);
    if (!canalPassaNoFiltro(canal, filtro)) continue;
    const l = linha(dataIsoNoFuso(new Date(v.fechou_em), cfg.tz));
    const valor = v.venda_cents ?? 0;
    l.vendas++;
    l.receita_cents += valor;
    porCanal[canal].vendas++;
    porCanal[canal].receita_cents += valor;
    resumo.vendas++;
    resumo.receita_cents += valor;
  }

  const destinos = Object.fromEntries(DESTINOS.map((d) => [d, 0])) as Record<Destino, number>;
  for (const c of porContato.values()) {
    const situacao = situacaoVista(mapaDeSituacoes.get(c.contact_id), mapaDeAgenda.has(c.contact_id));
    destinos[destinoDoContato(situacao, c, { agora, horasParaRetomar: cfg.horas_para_retomar })]++;
  }

  return {
    resumo,
    linhas: [...linhas.values()].sort((a, b) => a.chave.localeCompare(b.chave)),
    por_canal: porCanal,
    destinos,
  };
}
