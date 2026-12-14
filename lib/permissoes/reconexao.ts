/**
 * Reconectar é socorro de número CAÍDO (docs/specs/permissoes-por-cargo.md):
 * vale para todos os cargos, mas só numa conexão fora do ar. Parar ou deslogar
 * um número que está funcionando (o `force` descarta a credencial e obriga a
 * ler o QR de novo) continua sendo do Administrador.
 */
import type { Role } from "@/lib/auth/types";

export const MENSAGEM_CONEXAO_FUNCIONANDO =
  "Esta conexão está funcionando. Só um Administrador pode reiniciá-la.";

export function reconexaoPermitida(e: { cargo: Role; status: string | null | undefined }): boolean {
  return e.cargo === "admin" || e.status !== "WORKING";
}
