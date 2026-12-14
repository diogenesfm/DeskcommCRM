/**
 * A decisão da porta central (`proxy.ts`), sem rede: dado o caminho, o método e
 * as permissões já lidas, passa ou recusa (docs/specs/permissoes-por-cargo.md).
 *
 * - Leitura (GET, HEAD) exige "ver"; o resto, e toda server action, "gerenciar".
 *   OPTIONS (preflight) não lê nem escreve: passa.
 * - Rota compartilhada: a leitura passa (outra tela lê); a escrita segue o dono.
 * - Rota sem dono, não membro (`null`) e Administrador: passa. A rota continua
 *   com a checagem de cargo dela.
 * - Não conseguiu ler ("erro") numa rota mapeada: fecha com 503.
 */
import { nivelDe, type MinhasPermissoes } from "./ler";
import { ACAO_ADICIONAR_CANAL, ACAO_RECONECTAR } from "./recursos";
import { recursoDaRota } from "./rotas";
import { ORDEM_DO_NIVEL, type Nivel } from "./tipos";

export const MENSAGEM_SOMENTE_LEITURA = "Você só pode ver este recurso.";
export const MENSAGEM_SEM_PERMISSAO = "Você não tem acesso a este recurso.";
export const MENSAGEM_PERMISSOES_INDISPONIVEIS = "Não foi possível conferir suas permissões agora. Tente de novo em instantes.";

export type DecisaoDaPorta =
  | { passa: true }
  | {
      passa: false;
      status: 403 | 503;
      codigo: "sem_permissao" | "somente_leitura" | "permissoes_indisponiveis";
      mensagem: string;
    };

export interface EntradaDaPorta {
  pathname: string;
  method: string;
  serverAction: boolean;
  permissoes: MinhasPermissoes | null | "erro";
}

const LEITURA = new Set(["GET", "HEAD"]);

export function ehEscrita(method: string, serverAction: boolean): boolean | null {
  const m = method.toUpperCase();
  if (serverAction) return true;
  if (m === "OPTIONS") return null;
  return !LEITURA.has(m);
}

/**
 * Tela que também se LÊ por quem tem uma ação dela: quem pode reconectar (ou
 * adicionar canal) vê Conexões para achar o cartão, mesmo com a tela em
 * "Não acessa". Escrever na tela continua pedindo "Gerencia" nela. É a mesma
 * regra do menu (`lib/navigation/interface.ts`).
 */
const LIDA_TAMBEM_POR: Readonly<Record<string, readonly string[]>> = {
  "/app/connections": [ACAO_RECONECTAR, ACAO_ADICIONAR_CANAL],
};

export function decidirNaPorta(e: EntradaDaPorta): DecisaoDaPorta {
  const alvo = recursoDaRota(e.pathname, e.method);
  if (!alvo) return { passa: true };
  const escrita = ehEscrita(e.method, e.serverAction);
  if (escrita === null) return { passa: true };
  if (alvo.compartilhada && !escrita) return { passa: true };
  if (e.permissoes === "erro") {
    return { passa: false, status: 503, codigo: "permissoes_indisponiveis", mensagem: MENSAGEM_PERMISSOES_INDISPONIVEIS };
  }
  if (e.permissoes === null || e.permissoes.cargo === "admin") return { passa: true };

  const p = e.permissoes;
  let tem = nivelDe(p, alvo.recurso.id);
  if (!escrita && tem === "nenhum" && (LIDA_TAMBEM_POR[alvo.recurso.id] ?? []).some((a) => nivelDe(p, a) !== "nenhum")) {
    tem = "ver";
  }
  const precisa: Nivel = escrita || alvo.acao ? "gerenciar" : "ver";
  if (ORDEM_DO_NIVEL[tem] >= ORDEM_DO_NIVEL[precisa]) return { passa: true };
  return tem === "ver"
    ? { passa: false, status: 403, codigo: "somente_leitura", mensagem: MENSAGEM_SOMENTE_LEITURA }
    : { passa: false, status: 403, codigo: "sem_permissao", mensagem: MENSAGEM_SEM_PERMISSAO };
}
