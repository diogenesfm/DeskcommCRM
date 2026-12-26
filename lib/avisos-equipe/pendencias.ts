/**
 * Avisos de pendência à equipe (docs/specs/avisos-de-pendencia.md): quem precisa
 * ser avisado agora, de quê e com que texto. Regra pura, sem banco nem relógio
 * próprio; quem lê, grava e envia é `pendencias-rotina.ts`.
 *
 * O aviso é AGRUPADO: uma mensagem por pessoa com todos os clientes que esperam
 * por ela, no máximo uma a cada 30 minutos e 8 por dia. O texto do cliente não
 * entra no aviso.
 */
import type { RelogioComercial } from "@/lib/horario-comercial/horario";

export const INTERVALO_ENTRE_AVISOS_MS = 30 * 60_000;
export const MAXIMO_POR_DIA = 8;
/** Quantos clientes o texto nomeia; o resto entra em "e mais N". */
export const CLIENTES_NO_TEXTO = 10;
/** Até quanto tempo depois da abertura o resumo da manhã ainda sai. */
export const JANELA_DA_ABERTURA_MS = 30 * 60_000;
/** Até quanto tempo depois do horário o resumo do gestor ainda sai (cobre o intervalo de 30 min). */
export const JANELA_DO_GESTOR_MS = 55 * 60_000;
export const HORAS_DO_GESTOR = ["12:00", "17:00"] as const;
/** O resumo do gestor conta quem espera há mais que isto, em tempo de expediente. */
export const ESPERA_LONGA_SEGUNDOS = 3600;
/** O resumo da manhã alcança o fim de semana, não a semana passada. */
export const ALCANCE_DA_ABERTURA_MS = 4 * 86_400_000;

export type TipoDeAviso = "sem_resposta" | "abertura" | "gestor" | "relatorio";

export interface MembroDosAvisos {
  id: string;
  nome: string;
  telefone: string;
  user_id: string | null;
  gestor: boolean;
  recebe_pendencias: boolean;
  /** Conexões por que a pessoa responde. */
  conexoes: string[];
}

export interface FalaCurta {
  tipo: string;
  texto: string | null;
}

export interface EsperaAberta {
  conversation_id: string;
  channel_session_id: string | null;
  responsavel: string | null;
  nome: string | null;
  chegou: number;
  textos: FalaCurta[];
}

export interface EnvioFeito {
  membro_id: string;
  tipo: TipoDeAviso;
  chave: string;
  em: number;
}

export interface OpcoesDosAvisos {
  sem_resposta: boolean;
  abertura: boolean;
  resumo_do_gestor: boolean;
}

export interface AvisoDecidido {
  membro: MembroDosAvisos;
  tipo: Exclude<TipoDeAviso, "relatorio">;
  chave: string;
  texto: string;
  clientes: { conversation_id: string; desde: number }[];
  tarefas: number;
}

/** Palavras que, sozinhas ou juntas, só encerram a conversa. */
const ENCERRAM = new Set([
  "ok", "okay", "okey", "blz", "beleza", "obrigado", "obrigada", "obrigadao", "obg", "brigado", "brigada",
  "agradeco", "agradecido", "agradecida", "valeu", "vlw", "certo", "certinho", "combinado", "perfeito", "otimo",
  "show", "entendi", "tchau", "tranquilo", "joia", "gratidao",
]);
/** Palavras que acompanham as de cima e não mudam o sentido. */
const ACOMPANHAM = new Set([
  "muito", "ta", "esta", "tudo", "bom", "bem", "de", "por", "nada", "ate", "mais", "logo", "pela", "pelo", "pra", "para",
  "voce", "voces", "vcs", "vc", "atencao", "entao", "sim", "eu", "que", "igualmente", "atendimento", "ajuda", "viu", "e", "a", "o",
]);

/**
 * "Ok, obrigado", figurinha ou só emoji não pedem resposta. Na dúvida, pedem:
 * pergunta, número, mídia ou qualquer palavra fora da lista contam como espera.
 */
export function soEncerra(falas: FalaCurta[]): boolean {
  if (!falas.length) return false;
  return falas.every((f) => {
    if (f.tipo === "sticker") return true;
    if (f.tipo !== "text" || !f.texto?.trim()) return false;
    if (/[?\d]/.test(f.texto)) return false;
    const palavras = f.texto
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .split(/[^\p{L}]+/u)
      .filter(Boolean);
    if (!palavras.length) return /\p{Extended_Pictographic}/u.test(f.texto);
    return palavras.some((p) => ENCERRAM.has(p)) && palavras.every((p) => ENCERRAM.has(p) || ACOMPANHAM.has(p));
  });
}

/**
 * Quem responde pela espera: o responsável marcado na conversa; sem cadastro
 * dele na equipe, as pessoas da conexão; sem ninguém, os gestores. Quem está
 * cadastrado mas não recebe avisos continua sendo o responsável: a espera dele
 * não é empurrada para outra pessoa.
 */
export function responsaveisPela(
  espera: Pick<EsperaAberta, "responsavel" | "channel_session_id">,
  membros: MembroDosAvisos[],
): MembroDosAvisos[] {
  const dono = espera.responsavel ? membros.find((m) => m.user_id === espera.responsavel) : undefined;
  if (dono) return [dono];
  const daConexao = membros.filter((m) => espera.channel_session_id && m.conexoes.includes(espera.channel_session_id));
  return daConexao.length ? daConexao : membros.filter((m) => m.gestor);
}

/** O primeiro nome, só com letras: o nome vem do cliente e não pode trazer link nem formatação. */
export function nomeNoAviso(nome: string | null): string {
  const primeiro = (nome ?? "").trim().split(/\s+/)[0]?.replace(/[^\p{L}\p{M}'’-]/gu, "").slice(0, 24) ?? "";
  return primeiro || "Cliente sem nome";
}

export function duracaoCurta(segundos: number): string {
  const min = Math.max(1, Math.floor(segundos / 60));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? "1 dia" : `${d} dias`;
}

export function linkDaConversa(base: string, conversationId: string): string {
  return `${base.replace(/\/+$/, "")}/app/inbox?id=${conversationId}`;
}

const chaveDaEspera = (membro: string, conversa: string, desde: number) => `${membro}|${conversa}|${desde}`;

/** A chave do registro "esta pessoa já foi avisada desta espera". */
export { chaveDaEspera };

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

function linhasDosClientes<E extends EsperaAberta>(esperas: E[], base: string, tempo: (e: E) => string): string[] {
  const linhas = esperas
    .slice(0, CLIENTES_NO_TEXTO)
    .map((e) => `• ${nomeNoAviso(e.nome)} (${tempo(e)})\n${linkDaConversa(base, e.conversation_id)}`);
  const resto = esperas.length - CLIENTES_NO_TEXTO;
  if (resto > 0) linhas.push(`e mais ${resto}.`);
  return linhas;
}

/** "AAAA-MM-DD" e "HH:mm" do instante no fuso da empresa. */
export interface RelogioDeParede {
  dia: string;
  hora: string;
  /** O instante de uma hora de parede de hoje. */
  instanteDe: (hhmm: string) => number;
}

/**
 * Os avisos desta rodada: no máximo um por pessoa. Ordem: resumo da abertura,
 * resumo do gestor, clientes sem resposta. O que não couber agora (limite do
 * dia ou os 30 minutos) entra na próxima mensagem.
 */
export function decidirAvisos(entrada: {
  agora: number;
  parede: RelogioDeParede;
  relogio: RelogioComercial;
  opcoes: OpcoesDosAvisos;
  membros: MembroDosAvisos[];
  esperas: EsperaAberta[];
  /** Avisos de hoje, de qualquer tipo. */
  enviosDeHoje: EnvioFeito[];
  /** Chaves de `chaveDaEspera` já avisadas. */
  jaAvisadas: ReadonlySet<string>;
  /** Tarefas atrasadas por usuário do CRM. */
  tarefasAtrasadas: ReadonlyMap<string, number>;
  /** Mensagens de follow-up que vencem hoje, por pessoa da equipe. */
  followupsDeHoje?: ReadonlyMap<string, number>;
  linkBase: string;
}): AvisoDecidido[] {
  const { agora, parede, relogio, opcoes, membros, linkBase } = entrada;
  const expediente = relogio.expedienteDe(agora);
  if (!expediente || agora < expediente.abre) return [];
  const aberto = agora < expediente.fecha;
  const meta = relogio.horario.meta_minutos * 60;

  const ativas = entrada.esperas
    .filter((e) => e.chegou <= agora && !soEncerra(e.textos))
    .map((e) => ({ ...e, segundos: relogio.segundosAbertos(e.chegou, agora), donos: responsaveisPela(e, membros) }))
    .sort((a, b) => a.chegou - b.chegou);

  const saida: AvisoDecidido[] = [];
  for (const membro of membros) {
    if (!membro.recebe_pendencias) continue;
    const meus = entrada.enviosDeHoje.filter((e) => e.membro_id === membro.id && e.tipo !== "relatorio");
    if (meus.length >= MAXIMO_POR_DIA) continue;
    if (meus.some((e) => agora - e.em < INTERVALO_ENTRE_AVISOS_MS)) continue;
    const jaSaiu = (tipo: TipoDeAviso, chave: string) => meus.some((e) => e.tipo === tipo && e.chave === chave);
    const minhas = ativas.filter((e) => e.donos.some((d) => d.id === membro.id));
    const nome = nomeNoAviso(membro.nome);
    const clientes = (lista: typeof minhas) => lista.map((e) => ({ conversation_id: e.conversation_id, desde: e.chegou }));

    if (opcoes.abertura && aberto && agora - expediente.abre < JANELA_DA_ABERTURA_MS && !jaSaiu("abertura", parede.dia)) {
      const pendentes = minhas.filter((e) => e.chegou < expediente.abre && agora - e.chegou <= ALCANCE_DA_ABERTURA_MS);
      const tarefas = membro.user_id ? (entrada.tarefasAtrasadas.get(membro.user_id) ?? 0) : 0;
      const followups = entrada.followupsDeHoje?.get(membro.id) ?? 0;
      if (pendentes.length || followups || tarefas) {
        const linhas = [`☀️ *Pendências de hoje, ${nome}*`];
        if (pendentes.length) {
          linhas.push("", `*${plural(pendentes.length, "cliente espera", "clientes esperam")} resposta:*`);
          linhas.push(...linhasDosClientes(pendentes, linkBase, (e) => `há ${duracaoCurta((agora - e.chegou) / 1000)}`));
        }
        if (followups) {
          linhas.push("", `*${plural(followups, "follow-up para enviar", "follow-ups para enviar")} hoje:*`, `${linkBase.replace(/\/+$/, "")}/app/followup-de-anuncios`);
        }
        if (tarefas) {
          linhas.push("", `*${plural(tarefas, "tarefa atrasada", "tarefas atrasadas")}:*`, `${linkBase.replace(/\/+$/, "")}/app/tasks`);
        }
        saida.push({ membro, tipo: "abertura", chave: parede.dia, texto: linhas.join("\n"), clientes: clientes(pendentes), tarefas });
        continue;
      }
    }

    if (opcoes.resumo_do_gestor && membro.gestor) {
      const hora = HORAS_DO_GESTOR.find((h) => {
        const quando = parede.instanteDe(h);
        return quando > expediente.abre && quando <= expediente.fecha && agora >= quando && agora - quando < JANELA_DO_GESTOR_MS;
      });
      const longas = ativas.filter((e) => e.segundos > ESPERA_LONGA_SEGUNDOS);
      const chave = `${parede.dia}T${hora}`;
      if (hora && longas.length && !jaSaiu("gestor", chave)) {
        const porPessoa = new Map<string, number>();
        for (const e of longas) {
          const quem = e.donos.length ? e.donos.map((d) => nomeNoAviso(d.nome)).join(" / ") : "Sem responsável";
          porPessoa.set(quem, (porPessoa.get(quem) ?? 0) + 1);
        }
        const texto = [
          `📋 *Resumo das ${hora}*`,
          `${plural(longas.length, "cliente espera", "clientes esperam")} há mais de 1 hora:`,
          ...[...porPessoa.entries()].sort((a, b) => b[1] - a[1]).map(([quem, n]) => `• ${quem}: ${n}`),
          "",
          `${linkBase.replace(/\/+$/, "")}/app/inbox`,
        ].join("\n");
        saida.push({ membro, tipo: "gestor", chave, texto, clientes: [], tarefas: 0 });
        continue;
      }
    }

    if (opcoes.sem_resposta && aberto) {
      const novas = minhas.filter(
        (e) => e.segundos >= meta && !entrada.jaAvisadas.has(chaveDaEspera(membro.id, e.conversation_id, e.chegou)),
      );
      if (novas.length) {
        const texto = [
          `⏰ *${nome}, ${plural(novas.length, "cliente espera", "clientes esperam")} resposta*`,
          ...linhasDosClientes(novas, linkBase, (e) => duracaoCurta(e.segundos)),
        ].join("\n");
        saida.push({ membro, tipo: "sem_resposta", chave: `${parede.dia}T${parede.hora}`, texto, clientes: clientes(novas), tarefas: 0 });
      }
    }
  }
  return saida;
}

/** O lembrete de quem ainda não mandou o relatório do dia. */
export function textoDoLembrete(nome: string, horario: string): string {
  return `📝 ${nomeNoAviso(nome)}, falta o seu relatório de hoje no grupo. A checagem é às ${horario}.`;
}

/** É hora do lembrete? Dia escolhido, depois do horário dele e antes da checagem, uma vez por dia. */
export function horaDeLembrar(
  cfg: { ativo: boolean; lembrete_horario: string | null; horario: string; dias: number[]; ultimo_lembrete: string | null },
  agora: { dia: string; hora: string; diaDaSemana: number },
): boolean {
  if (!cfg.ativo || !cfg.lembrete_horario) return false;
  if (!cfg.dias.includes(agora.diaDaSemana)) return false;
  return agora.hora >= cfg.lembrete_horario && agora.hora < cfg.horario && cfg.ultimo_lembrete !== agora.dia;
}
