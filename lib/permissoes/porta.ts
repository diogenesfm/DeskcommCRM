/**
 * A decisão da porta central (`proxy.ts`), sem rede: dado o caminho, o método e
 * as permissões já lidas, passa ou recusa (docs/specs/permissoes-por-cargo.md).
 *
 * - Leitura (GET, HEAD) e server action exigem "ver"; o resto, "gerenciar".
 *   OPTIONS (preflight) não lê nem escreve: passa.
 * - Rota compartilhada: a leitura passa (outra tela lê); a escrita segue o dono.
 *   Se a leitura devolve dado de cliente (`leituraDeCliente`), ela também segue o
 *   dono, e a ficha de um item abre por qualquer tela que a mostre.
 * - Rota sem dono, não membro (`null`) e Administrador: passa. A rota continua
 *   com a checagem de cargo dela.
 * - Não conseguiu ler ("erro") numa rota mapeada: fecha com 503.
 * - A grade só TIRA acesso: sem linha gravada (do cargo ou da pessoa) para o
 *   recurso, a porta não recusa e a rota decide pelo cargo dela, como antes da
 *   grade. A fábrica é rótulo da tela, não regra de rota: ela sai do `minRole`
 *   da tela e é mais estreita que várias rotas (presença, vendas, ligações).
 *   Exceção: as ações de canal (`acao`) nasceram com a grade e seguem a fábrica.
 */
import { nivelDe, type MinhasPermissoes } from "./ler";
import { ACAO_ADICIONAR_CANAL, ACAO_RECONECTAR } from "./recursos";
import { leituraDeCliente, recursoDaRota } from "./rotas";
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
  const telasDaFicha = alvo.compartilhada && !escrita ? leituraDeCliente(e.pathname) : [];
  if (telasDaFicha === null) return { passa: true };
  if (e.permissoes === "erro") {
    return { passa: false, status: 503, codigo: "permissoes_indisponiveis", mensagem: MENSAGEM_PERMISSOES_INDISPONIVEIS };
  }
  if (e.permissoes === null || e.permissoes.cargo === "admin") return { passa: true };

  const p = e.permissoes;
  const id = alvo.recurso.id;
  if (!alvo.acao && p.cargoPadrao[id] === undefined && p.pessoa[id] === undefined) return { passa: true };
  let tem = nivelDe(p, alvo.recurso.id);
  if (!escrita && tem === "nenhum" && [...(LIDA_TAMBEM_POR[id] ?? []), ...telasDaFicha].some((a) => nivelDe(p, a) !== "nenhum")) {
    tem = "ver";
  }
  // Server action pede só "ver" na tela: o proxy não distingue a ação do shell
  // (sair, trocar de empresa, idioma, menu) da ação de negócio, e esta continua
  // com a checagem de cargo dela. As rotas de API seguem o método.
  const precisa: Nivel = alvo.acao || (escrita && !e.serverAction) ? "gerenciar" : "ver";
  if (ORDEM_DO_NIVEL[tem] >= ORDEM_DO_NIVEL[precisa]) return { passa: true };
  return tem === "ver"
    ? { passa: false, status: 403, codigo: "somente_leitura", mensagem: MENSAGEM_SOMENTE_LEITURA }
    : { passa: false, status: 403, codigo: "sem_permissao", mensagem: MENSAGEM_SEM_PERMISSAO };
}
