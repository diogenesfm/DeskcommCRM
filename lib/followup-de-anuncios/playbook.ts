/**
 * O playbook de vendas da organização (`playbooks_de_venda`, migration 9633).
 * Versões imutáveis; a ativa é a de maior número. A auditoria lê a ativa e
 * grava o número da versão que usou.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export const LIMITE_DO_PLAYBOOK = 40_000;

export interface Playbook {
  versao: number;
  conteudo: string;
}

/** Modelo que a tela oferece quando a organização ainda não escreveu o seu. */
export const MODELO_DO_PLAYBOOK = `# Playbook de vendas

## 1. Etapas e o que precisa estar feito para avançar
- Primeiro contato: [PREENCHER] (ex.: responder em até 5 minutos, apresentar-se e perguntar o nome)
- Diagnóstico: [PREENCHER] (ex.: entender a necessidade, o prazo e quem decide)
- Proposta: [PREENCHER] (ex.: enviar o orçamento por escrito, com validade)
- Fechamento: [PREENCHER] (ex.: combinar data e forma de pagamento)

## 2. Perguntas obrigatórias
- [PREENCHER]

## 3. Objeções comuns e como responder
- "Está caro": [PREENCHER]
- "Vou pensar": [PREENCHER]

## 4. Nunca dizer ou prometer
- [PREENCHER] (ex.: preço fora da tabela, prazo que a equipe não confirmou)

## 5. Tom e linguagem da marca
- [PREENCHER]
`;

/** A versão ativa, ou null quando a organização não tem playbook. LANÇA quando a leitura falha. */
export async function lerPlaybookAtivo(admin: SupabaseClient, organizationId: string): Promise<Playbook | null> {
  const { data, error } = await admin
    .from("playbooks_de_venda")
    .select("versao, conteudo")
    .eq("organization_id", organizationId)
    .order("versao", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Não foi possível ler o playbook.");
  return (data as Playbook | null) ?? null;
}

/** O playbook como vai ao modelo: delimitado, sem deixar o texto fechar a marca antes da hora. */
export function blocoDoPlaybook(playbook: Playbook | null): string {
  if (!playbook) return "<playbook>\n(A empresa ainda não escreveu o playbook. Use boas práticas de venda consultiva.)\n</playbook>";
  const texto = playbook.conteudo.replace(/<\/?playbook>/gi, "").trim();
  return `<playbook versao="${playbook.versao}">\n${texto}\n</playbook>`;
}
