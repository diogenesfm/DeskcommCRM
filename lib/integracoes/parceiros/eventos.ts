/**
 * Programa de Parceiros — os avisos de etapa (CRM → Parceiros).
 *
 * Quando o lead indicado avança, o CRM avisa a função `crm-eventos` do sistema
 * de Parceiros, para a indicação andar sem a recepção digitar de novo.
 *
 * De onde sai cada tipo:
 *   contato     ← `lead.created` (o card nasceu)
 *   agendou     ← `appointment.created`, ou o card entrou numa etapa "agend…"
 *   compareceu  ← `appointment.completed`, ou etapa "compareceu"/"realizada"/"atendido"
 *   fechou      ← `lead.won` (valor e procedimento)
 *   perdido     ← `lead.lost` (motivo)
 *
 * Só sai aviso de contato que veio pelo programa: com o código de indicação
 * lido na primeira mensagem, ou com a etiqueta do programa. Os demais leads da
 * clínica nunca saem do CRM (minimização, LGPD). Do nome, vai só o primeiro.
 *
 * Um aviso de cada tipo por contato, com o corpo gravado na primeira vez
 * (`parceiros_eventos`): o mesmo `evento_id` sai sempre com os mesmos dados,
 * mesmo que o lead mude entre uma tentativa e outra.
 */
import {
  dataComFuso,
  esperaDaTentativa,
  ETIQUETA_DO_PROGRAMA,
  MAXIMO_DE_TENTATIVAS,
  primeiroNome,
  telefoneParaOParceiros,
  type TipoDoEvento,
} from "./regras";

export const EVENTOS_CONSUMIDOS = [
  "lead.created",
  "lead.stage_changed",
  "lead.won",
  "lead.lost",
  "appointment.created",
  "appointment.completed",
] as const;

function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/gu, "");
}

/** O tipo pela etapa do funil, para quem acompanha a clínica pelo kanban. */
export function tipoPelaEtapa(nomeDaEtapa: string | null | undefined): TipoDoEvento | null {
  if (!nomeDaEtapa) return null;
  const nome = normalizar(nomeDaEtapa);
  if (/compareceu|compareceram|realizad|atendid/u.test(nome)) return "compareceu";
  if (/agend/u.test(nome)) return "agendou";
  return null;
}

export interface DadosDoLead {
  contactId: string | null;
  titulo: string | null;
  valorCents: number | null;
  motivoDaPerda: string | null;
  nomeDaEtapa: string | null;
  etapaGanha: boolean;
  etapaPerdida: boolean;
}

export interface DadosDoAgendamento {
  contactId: string | null;
}

export interface DadosDoContato {
  id: string;
  nome: string | null;
  telefone: string | null;
  codigo: string | null;
  etiquetas: string[];
  anonimizado: boolean;
}

export interface CorpoDoEvento {
  evento_id: string;
  tipo: TipoDoEvento;
  telefone: string;
  nome: string | null;
  codigo: string | null;
  data: string;
  valor?: number;
  procedimento?: string | null;
  motivo?: string | null;
}

export interface RegistroDoEvento {
  id: string;
  status: "pendente" | "enviado" | "sem_indicacao" | "desistiu";
  tentativas: number;
  corpo: CorpoDoEvento;
}

export interface DepsDosEventos {
  agora(): Date;
  novoId(): string;
  lerLead(leadId: string): Promise<DadosDoLead | null>;
  lerAgendamento(agendamentoId: string): Promise<DadosDoAgendamento | null>;
  lerContato(contactId: string): Promise<DadosDoContato | null>;
  /** INSERT único por contato + tipo. Se já existe, devolve o que está gravado. */
  registrar(contactId: string, corpo: CorpoDoEvento, origemEventoId: string): Promise<RegistroDoEvento>;
  marcar(
    id: string,
    campos: { status: RegistroDoEvento["status"]; tentativas: number; ultima_resposta: string | null; enviado_em?: string },
  ): Promise<void>;
  /** POST ao Parceiros. `http` 0 = sem resposta (rede, tempo esgotado). */
  postar(corpo: CorpoDoEvento): Promise<{ http: number; texto: string }>;
}

export interface EventoDeEntrada {
  id: string;
  tipoDoEvento: string;
  entidadeId: string | null;
  criadoEm?: string;
}

export type DesfechoDoEvento =
  | { tipo: "ignorado"; motivo: string }
  | { tipo: "enviado" | "sem_indicacao" | "desistiu" }
  | { tipo: "tentar_de_novo"; quando: Date };

interface Decisao {
  tipo: TipoDoEvento;
  contactId: string;
  extras: Pick<CorpoDoEvento, "valor" | "procedimento" | "motivo">;
}

async function decidir(deps: DepsDosEventos, evento: EventoDeEntrada): Promise<Decisao | string> {
  if (!evento.entidadeId) return "sem_entidade";

  if (evento.tipoDoEvento.startsWith("appointment.")) {
    const agendamento = await deps.lerAgendamento(evento.entidadeId);
    if (!agendamento?.contactId) return "agendamento_sem_contato";
    const tipo: TipoDoEvento = evento.tipoDoEvento === "appointment.created" ? "agendou" : "compareceu";
    return { tipo, contactId: agendamento.contactId, extras: {} };
  }

  const lead = await deps.lerLead(evento.entidadeId);
  if (!lead?.contactId) return "lead_sem_contato";
  switch (evento.tipoDoEvento) {
    case "lead.created":
      return { tipo: "contato", contactId: lead.contactId, extras: {} };
    case "lead.won":
      return {
        tipo: "fechou",
        contactId: lead.contactId,
        extras: {
          valor: Math.round(lead.valorCents ?? 0) / 100,
          procedimento: lead.titulo,
        },
      };
    case "lead.lost":
      return { tipo: "perdido", contactId: lead.contactId, extras: { motivo: lead.motivoDaPerda } };
    case "lead.stage_changed": {
      // Ganho e perda chegam pelos eventos próprios, com valor e motivo.
      if (lead.etapaGanha || lead.etapaPerdida) return "etapa_final";
      const tipo = tipoPelaEtapa(lead.nomeDaEtapa);
      if (!tipo) return "etapa_sem_aviso";
      return { tipo, contactId: lead.contactId, extras: {} };
    }
    default:
      return "outro_evento";
  }
}

/** Processa um evento do CRM. Nunca lança por regra de negócio; erro de banco sobe. */
export async function processarEventoDeEtapa(
  deps: DepsDosEventos,
  evento: EventoDeEntrada,
): Promise<DesfechoDoEvento> {
  const decisao = await decidir(deps, evento);
  if (typeof decisao === "string") return { tipo: "ignorado", motivo: decisao };

  const contato = await deps.lerContato(decisao.contactId);
  if (!contato) return { tipo: "ignorado", motivo: "contato_inexistente" };
  if (contato.anonimizado) return { tipo: "ignorado", motivo: "contato_anonimizado" };
  const doPrograma = Boolean(contato.codigo) || contato.etiquetas.includes(ETIQUETA_DO_PROGRAMA);
  if (!doPrograma) return { tipo: "ignorado", motivo: "fora_do_programa" };
  const telefone = telefoneParaOParceiros(contato.telefone);
  if (!telefone) return { tipo: "ignorado", motivo: "sem_telefone" };

  const instante = evento.criadoEm && Number.isFinite(Date.parse(evento.criadoEm))
    ? new Date(evento.criadoEm)
    : deps.agora();
  const corpo: CorpoDoEvento = {
    evento_id: deps.novoId(),
    tipo: decisao.tipo,
    telefone,
    nome: primeiroNome(contato.nome),
    codigo: contato.codigo,
    data: dataComFuso(instante),
    ...(decisao.tipo === "fechou" ? { valor: decisao.extras.valor, procedimento: decisao.extras.procedimento ?? null } : {}),
    ...(decisao.tipo === "perdido" ? { motivo: decisao.extras.motivo ?? null } : {}),
  };

  const registro = await deps.registrar(contato.id, corpo, evento.id);
  if (registro.status !== "pendente") return { tipo: "ignorado", motivo: `ja_${registro.status}` };
  return enviarRegistro(deps, registro);
}

/** Envia o corpo GRAVADO (nunca um recalculado) e decide o que vem depois. */
export async function enviarRegistro(deps: DepsDosEventos, registro: RegistroDoEvento): Promise<DesfechoDoEvento> {
  const tentativas = registro.tentativas + 1;
  let resposta: { http: number; texto: string };
  try {
    resposta = await deps.postar(registro.corpo);
  } catch (erro) {
    resposta = { http: 0, texto: erro instanceof Error ? erro.message : String(erro) };
  }
  const ultima = `${resposta.http} ${resposta.texto}`.slice(0, 500);

  if (resposta.http >= 200 && resposta.http < 300) {
    await deps.marcar(registro.id, {
      status: "enviado",
      tentativas,
      ultima_resposta: ultima,
      enviado_em: deps.agora().toISOString(),
    });
    return { tipo: "enviado" };
  }
  if (resposta.http === 404) {
    await deps.marcar(registro.id, { status: "sem_indicacao", tentativas, ultima_resposta: ultima });
    return { tipo: "sem_indicacao" };
  }
  // 401/403/400 também repetem: token trocado ou função recém-publicada se
  // resolvem do lado de lá, e o corpo gravado não muda.
  if (tentativas >= MAXIMO_DE_TENTATIVAS) {
    await deps.marcar(registro.id, { status: "desistiu", tentativas, ultima_resposta: ultima });
    return { tipo: "desistiu" };
  }
  await deps.marcar(registro.id, { status: "pendente", tentativas, ultima_resposta: ultima });
  return { tipo: "tentar_de_novo", quando: new Date(deps.agora().getTime() + esperaDaTentativa(tentativas)) };
}
