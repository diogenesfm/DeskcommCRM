/**
 * A Meta desconectou o número (`account_update`, coexistência). Arquivo à parte
 * para a tela importar sem trazer código de servidor.
 */

/** Gravado em `channel_sessions.status_reason`. */
export const MOTIVO_DESCONECTADO_PELA_META = "desconectado_pela_meta";

/** Onde mora o detalhe, em `channel_sessions.metadata`. */
export const CHAVE_DA_DESCONEXAO = "meta_desconexao";

/** Quando a conexão atual foi feita (ISO), em `channel_sessions.metadata`. */
export const CHAVE_DA_CONEXAO = "meta_conectado_em";

/** Erro da sincronização quando nem se pediu: a Meta entregaria em outro endereço. */
export const ENDERECO_NAO_REGISTRADO = "endereco_nao_registrado";

export interface DesconexaoDaMeta {
  /** `disconnection_info.reason`; `null` quando a Meta não disse. */
  motivo: string | null;
  por: string | null;
  em: string;
}

export function lerDesconexaoDaMeta(metadata: unknown): DesconexaoDaMeta | null {
  const v = (metadata as Record<string, unknown> | null | undefined)?.[CHAVE_DA_DESCONEXAO];
  if (!v || typeof v !== "object") return null;
  const d = v as Partial<DesconexaoDaMeta>;
  return typeof d.em === "string" ? { motivo: d.motivo ?? null, por: d.por ?? null, em: d.em } : null;
}

/** A frase de cada motivo, em português (chave do dicionário). Motivo novo da Meta cai na genérica. */
export function fraseDaDesconexao(motivo: string | null): string {
  switch (motivo) {
    case "ACCOUNT_DISCONNECTED":
      return "A conexão foi desfeita no aplicativo WhatsApp Business do celular.";
    case "CHANGE_NUMBER":
      return "O número do WhatsApp foi trocado no celular.";
    case "USER_RE_REGISTERED":
      return "O WhatsApp foi registrado de novo em outro celular.";
    case "BUSINESS_DOWNGRADE":
      return "O celular deixou de usar o aplicativo WhatsApp Business.";
    case "PRIMARY_INACTIVITY":
    case "COMPANION_INACTIVITY":
      return "O aplicativo WhatsApp Business ficou muito tempo sem ser aberto no celular.";
    default:
      return "A Meta encerrou a conexão deste número com o CRM.";
  }
}
