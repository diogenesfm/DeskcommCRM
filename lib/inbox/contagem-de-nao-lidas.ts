/**
 * O QUE ENTRA NO NÚMERO VERMELHO DE MENSAGENS NÃO LIDAS.
 *
 * Escolha de cada PESSOA (`raw_user_meta_data`, o mesmo lugar do lembrete de
 * tarefa), feita em Configurações > Notificações. Vale para o número do menu e
 * para o do ícone do app. Não esconde conversa nenhuma nem muda as abas.
 *
 * Cada conversa cai em UM grupo: spam vence tudo; depois, grupo; depois, a
 * categoria do contato. "Encerradas" (fechadas e arquivadas) é um corte à parte.
 */
import { z } from "zod";

export const CHAVE_DA_CONTAGEM = "contagem_de_nao_lidas";

export const contagemDeNaoLidasSchema = z
  .object({
    clientes: z.boolean(),
    grupos: z.boolean(),
    fornecedores: z.boolean(),
    equipe: z.boolean(),
    spam: z.boolean(),
    encerradas: z.boolean(),
  })
  .strict();
export type ContagemDeNaoLidas = z.infer<typeof contagemDeNaoLidasSchema>;

/** Sem escolha gravada, conta o que sempre contou. */
export const CONTAGEM_PADRAO: ContagemDeNaoLidas = {
  clientes: true,
  grupos: true,
  fornecedores: true,
  equipe: true,
  spam: false,
  encerradas: true,
};

/** Recebe o `user_metadata` inteiro; campo ausente ou torto cai no padrão. */
export function lerContagemDeNaoLidas(metadata: unknown): ContagemDeNaoLidas {
  const cru = ((metadata ?? {}) as Record<string, unknown>)[CHAVE_DA_CONTAGEM];
  const lida = { ...CONTAGEM_PADRAO };
  if (typeof cru !== "object" || cru === null) return lida;
  for (const k of Object.keys(lida) as Array<keyof ContagemDeNaoLidas>) {
    const v = (cru as Record<string, unknown>)[k];
    if (typeof v === "boolean") lida[k] = v;
  }
  return lida;
}

export interface LinhaNaoLida {
  is_group?: boolean | null;
  unread_count_for_assignee?: number | null;
  categoria_do_contato?: string | null;
  status?: string | null;
}

function grupoDaConversa(l: LinhaNaoLida): keyof ContagemDeNaoLidas {
  if (l.categoria_do_contato === "spam") return "spam";
  if (l.is_group) return "grupos";
  if (l.categoria_do_contato === "fornecedor") return "fornecedores";
  if (l.categoria_do_contato === "equipe") return "equipe";
  return "clientes";
}

/** Soma MENSAGENS por ler (e quantas conversas as têm), separando o que é de grupo. */
export function somarNaoLidas(
  linhas: readonly LinhaNaoLida[] | null,
  escolha: ContagemDeNaoLidas = CONTAGEM_PADRAO,
): { total: number; grupos: number; conversas: number } {
  const soma = { total: 0, grupos: 0, conversas: 0 };
  for (const l of linhas ?? []) {
    const n = l.unread_count_for_assignee ?? 0;
    if (n <= 0 || !escolha[grupoDaConversa(l)]) continue;
    if (!escolha.encerradas && (l.status === "closed" || l.status === "archived")) continue;
    soma.total += n;
    soma.conversas += 1;
    if (l.is_group) soma.grupos += n;
  }
  return soma;
}
