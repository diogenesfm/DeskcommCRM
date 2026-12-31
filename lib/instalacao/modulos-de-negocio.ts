/**
 * MÓDULOS POR TIPO DE NEGÓCIO (docs/specs/modulos-por-negocio.md): o que só faz
 * sentido em uma clínica ou em uma assistência técnica, ligado por EMPRESA.
 *
 * A tabela é a mesma da camada por empresa (`organization_modules`, 9416), com a
 * regra invertida: linha ausente = DESLIGADO. Não há teto da instalação.
 *
 * Cada função tem a própria linha. Ausente, ela acompanha o módulo; `desligado`
 * a tira. Desligar o módulo não mexe nas linhas das funções: ao religar, as
 * escolhas voltam.
 *
 * Arquivo puro: a tela do interruptor é de cliente e também o importa.
 */
export const MODULOS_DE_NEGOCIO = ["gestao_clinica", "assistencia_tecnica"] as const;
export type ModuloDeNegocio = (typeof MODULOS_DE_NEGOCIO)[number];

export const FUNCOES_DE_NEGOCIO = ["agenda_da_clinica", "fornecedores_da_clinica", "renovacoes", "programas"] as const;
export type FuncaoDeNegocio = (typeof FUNCOES_DE_NEGOCIO)[number];

export const MODULO_DA_FUNCAO: Record<FuncaoDeNegocio, ModuloDeNegocio> = {
  agenda_da_clinica: "gestao_clinica",
  fornecedores_da_clinica: "gestao_clinica",
  renovacoes: "assistencia_tecnica",
  programas: "assistencia_tecnica",
};

export interface LinhaDeModulo {
  readonly modulo: string;
  readonly estado: string;
}

export interface NegocioNaEmpresa {
  readonly modulo: ModuloDeNegocio;
  readonly ligado: boolean;
  /** A ESCOLHA de cada função, também com o módulo desligado. */
  readonly funcoes: ReadonlyArray<{ readonly funcao: FuncaoDeNegocio; readonly escolhida: boolean }>;
}

export function resolverNegocio(linhas: readonly LinhaDeModulo[]): NegocioNaEmpresa[] {
  const estado = (id: string) => linhas.find((l) => l.modulo === id)?.estado;
  return MODULOS_DE_NEGOCIO.map((modulo) => ({
    modulo,
    ligado: estado(modulo) === "ligado",
    funcoes: FUNCOES_DE_NEGOCIO.filter((f) => MODULO_DA_FUNCAO[f] === modulo).map((funcao) => ({
      funcao,
      escolhida: (estado(funcao) ?? "ligado") === "ligado",
    })),
  }));
}

/** Os módulos e as funções que VALEM agora para a empresa. */
export function negocioLigado(linhas: readonly LinhaDeModulo[]): Array<ModuloDeNegocio | FuncaoDeNegocio> {
  return resolverNegocio(linhas)
    .filter((m) => m.ligado)
    .flatMap((m) => [m.modulo, ...m.funcoes.filter((f) => f.escolhida).map((f) => f.funcao)]);
}
