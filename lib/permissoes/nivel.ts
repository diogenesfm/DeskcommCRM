/**
 * O nível efetivo de uma pessoa num recurso (docs/specs/permissoes-por-cargo.md).
 *
 * Administrador = "gerenciar" sempre. Para os outros: a exceção da pessoa, se
 * houver; senão o padrão da empresa para o cargo, se houver; senão a fábrica.
 * Nunca acima do teto do cargo (fábrica, ou `podeSubir` quando o recurso o
 * declara): uma exceção antiga para um cargo que mudou não promove ninguém.
 */
import type { Recurso } from "./recursos";
import { maiorNivel, menorNivel, type Cargo, type Nivel } from "./tipos";

export function teto(recurso: Recurso, cargo: Cargo): Nivel {
  const sobe = recurso.podeSubir?.[cargo];
  return sobe ? maiorNivel(recurso.fabrica[cargo], sobe) : recurso.fabrica[cargo];
}

export function nivelEfetivo(recurso: Recurso, cargo: Cargo, padraoDaEmpresa?: Nivel, daPessoa?: Nivel): Nivel {
  if (cargo === "admin") return "gerenciar";
  if (recurso.fixo) return recurso.fabrica[cargo];
  const escolhido = daPessoa ?? padraoDaEmpresa ?? recurso.fabrica[cargo];
  return menorNivel(escolhido, teto(recurso, cargo));
}
