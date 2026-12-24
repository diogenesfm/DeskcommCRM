/**
 * `/api/mcp/empresa/<slug>` — o MESMO MCP, num endereço que só serve uma empresa.
 *
 * Existe porque o Claude recusa dois conectores com a mesma URL: quem administra
 * duas empresas conecta cada uma pelo endereço dela. O handler é o do `/api/mcp`,
 * que lê a empresa do caminho e recusa token de outra
 * (`docs/specs/conversas-diarias.md`).
 */
export { DELETE, GET, POST } from "../../route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;
