/**
 * Regras de escrita da grade (docs/specs/permissoes-por-cargo.md), sem rede.
 *
 * - O Administrador é fixo ("gerenciar"); telas pessoais são fixas.
 * - Tirar é sempre permitido; subir só até o teto do cargo.
 * - As tabelas guardam só a DIFERENÇA: nível igual ao de baixo apaga a linha.
 */
import { teto } from "./nivel";
import { RECURSOS, recursoPorId, type Recurso } from "./recursos";
import { CARGOS, ORDEM_DO_NIVEL, ehCargo, ehNivel, type Cargo, type Nivel } from "./tipos";

export type RecusaDaEscrita = "recurso_desconhecido" | "recurso_fixo" | "cargo_admin_fixo" | "acima_do_teto";

export function validarEscrita(recursoId: string, cargo: Cargo, nivel: Nivel): { ok: true } | { ok: false; codigo: RecusaDaEscrita } {
  const r = recursoPorId(recursoId);
  if (!r) return { ok: false, codigo: "recurso_desconhecido" };
  if (r.fixo) return { ok: false, codigo: "recurso_fixo" };
  if (cargo === "admin") return { ok: false, codigo: "cargo_admin_fixo" };
  if (ORDEM_DO_NIVEL[nivel] > ORDEM_DO_NIVEL[teto(r, cargo)]) return { ok: false, codigo: "acima_do_teto" };
  return { ok: true };
}

export type Linha = { acao: "apagar" } | { acao: "gravar"; nivel: Nivel };

/** Padrão da empresa para um cargo: `null` ou igual à fábrica = sem linha. */
export function linhaDoCargo(recursoId: string, cargo: Cargo, nivel: Nivel | null): Linha {
  const r = recursoPorId(recursoId);
  if (nivel === null || !r || r.fabrica[cargo] === nivel) return { acao: "apagar" };
  return { acao: "gravar", nivel };
}

/** Exceção da pessoa: igual ao que o cargo dela já tem = sem linha. */
export function linhaDaPessoa(recursoId: string, cargo: Cargo, padraoDaEmpresa: Nivel | undefined, nivel: Nivel | null): Linha {
  const r = recursoPorId(recursoId);
  if (nivel === null || !r) return { acao: "apagar" };
  const doCargo = padraoDaEmpresa ?? r.fabrica[cargo];
  return doCargo === nivel ? { acao: "apagar" } : { acao: "gravar", nivel };
}

export interface RecursoDaGrade {
  id: string;
  rotulo: string;
  grupo: string;
  pai?: string;
  fabrica: Record<Cargo, Nivel>;
  teto: Record<Cargo, Nivel>;
  padrao: Partial<Record<Cargo, Nivel>>;
}

export interface Excecao {
  user_id: string;
  cargo: Cargo;
  recurso: string;
  nivel: Nivel;
}

export interface Grade {
  recursos: RecursoDaGrade[];
  excecoes: Excecao[];
}

const ajustavel = (r: Recurso) => !r.fixo;

export function montarGrade(
  linhasDoCargo: ReadonlyArray<{ recurso: string; cargo: string; nivel: string }>,
  linhasDaPessoa: ReadonlyArray<{ user_id: string; recurso: string; nivel: string }>,
  cargoDe: ReadonlyMap<string, string>,
): Grade {
  const padrao = new Map<string, Partial<Record<Cargo, Nivel>>>();
  for (const l of linhasDoCargo) {
    if (!ehCargo(l.cargo) || l.cargo === "admin" || !ehNivel(l.nivel)) continue;
    const atual = padrao.get(l.recurso) ?? {};
    atual[l.cargo] = l.nivel;
    padrao.set(l.recurso, atual);
  }
  const recursos = RECURSOS.filter(ajustavel).map((r) => {
    const t = {} as Record<Cargo, Nivel>;
    for (const c of CARGOS) t[c] = c === "admin" ? "gerenciar" : teto(r, c);
    return {
      id: r.id,
      rotulo: r.rotulo,
      grupo: r.grupo,
      ...(r.pai ? { pai: r.pai } : {}),
      fabrica: r.fabrica,
      teto: t,
      padrao: padrao.get(r.id) ?? {},
    };
  });
  const excecoes: Excecao[] = [];
  for (const l of linhasDaPessoa) {
    const cargo = cargoDe.get(l.user_id);
    const r = recursoPorId(l.recurso);
    if (!ehCargo(cargo) || cargo === "admin" || !ehNivel(l.nivel) || !r || r.fixo) continue;
    excecoes.push({ user_id: l.user_id, cargo, recurso: l.recurso, nivel: l.nivel });
  }
  return { recursos, excecoes };
}
