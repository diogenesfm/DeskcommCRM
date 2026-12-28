/** Leitura e gravação da lista de programas, sempre pela organização recebida. */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Db } from "@/lib/db";
import { chaveDoPrograma, descricaoDaSolicitacao, type DadosDoPedido, type DadosDoPrograma, type PedidoDoCliente, type Programa } from "@/lib/programas/lista";
import { criarTarefaInterna } from "@/lib/tarefas/criar-tarefa";

export const COLUNAS_DO_PROGRAMA = "id, nome, versoes, sistema, site, licenca, requisitos, remoto, valor, observacoes";
const PAGINA = 1000;
const TETO = 10_000;

export async function lerProgramas(admin: SupabaseClient, org: string): Promise<Programa[]> {
  const todos: Programa[] = [];
  for (let de = 0; de < TETO; de += PAGINA) {
    const { data, error } = await admin.from("programas").select(COLUNAS_DO_PROGRAMA).eq("organization_id", org).order("chave").range(de, de + PAGINA - 1);
    if (error) throw new Error(error.message);
    todos.push(...((data ?? []) as Programa[]));
    if ((data ?? []).length < PAGINA) break;
  }
  return todos;
}

/** O que já está na lista não muda: a correção feita na tela vale mais que a planilha. */
export async function gravarProgramas(admin: SupabaseClient, org: string, userId: string, linhas: readonly DadosDoPrograma[]): Promise<{ gravados: number; ja_existiam: number }> {
  // Repetida no mesmo arquivo: vale a primeira.
  const porChave = new Map<string, DadosDoPrograma>();
  for (const l of linhas) {
    const chave = chaveDoPrograma(l.nome, l.versoes);
    if (!porChave.has(chave)) porChave.set(chave, l);
  }
  const { data, error } = await admin
    .from("programas")
    .upsert([...porChave].map(([chave, l]) => ({ ...l, chave, organization_id: org, criado_por: userId })), { onConflict: "organization_id,chave", ignoreDuplicates: true })
    .select("id");
  if (error) throw new Error(error.message);
  const gravados = (data ?? []).length;
  return { gravados, ja_existiam: linhas.length - gravados };
}

export async function lerResponsavel(admin: SupabaseClient, org: string): Promise<string | null> {
  const { data, error } = await admin.from("programas_config").select("responsavel_id").eq("organization_id", org).maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.responsavel_id as string | null | undefined) ?? null;
}

/** O primeiro que ainda está na equipe: tarefa para quem saiu não seria vista por ninguém. */
async function quemAindaEstaNaEquipe(admin: SupabaseClient, org: string, preferido: string | null, reserva: string): Promise<string> {
  if (!preferido || preferido === reserva) return reserva;
  const { data, error } = await admin.from("user_organizations").select("user_id").eq("organization_id", org).eq("user_id", preferido).is("revoked_at", null).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? preferido : reserva;
}

async function solicitacaoAberta(admin: SupabaseClient, org: string, programa: string): Promise<{ id: string; nova: boolean }> {
  const chave = chaveDoPrograma(programa);
  const ler = () => admin.from("programa_solicitacoes").select("id").eq("organization_id", org).eq("chave", chave).eq("situacao", "aberta").maybeSingle();
  const atual = await ler();
  if (atual.error) throw new Error(atual.error.message);
  if (atual.data) return { id: atual.data.id as string, nova: false };
  const { data, error } = await admin.from("programa_solicitacoes").insert({ organization_id: org, programa, chave }).select("id").single();
  if (!error) return { id: data.id as string, nova: true };
  // Outro atendente abriu a mesma no meio-tempo.
  const outra = error.code === "23505" ? await ler() : null;
  if (!outra?.data) throw new Error(error.message);
  return { id: outra.data.id as string, nova: false };
}

/** As tarefas vencem às 18h de São Paulo do dia combinado. */
const prazo = (dia: string) => new Date(`${dia}T18:00:00-03:00`).toISOString();

export async function registrarPedido(
  admin: SupabaseClient,
  db: Db,
  e: { org: string; userId: string; contactId: string; demandaId: string | null; pedido: DadosDoPedido; requestId: string },
): Promise<{ pedido_id: string; ja_pedido: boolean }> {
  const { programa, ...campos } = e.pedido;
  const solicitacao = await solicitacaoAberta(admin, e.org, programa);
  const repetido = await admin
    .from("programa_pedidos").select("id").eq("organization_id", e.org).eq("solicitacao_id", solicitacao.id).eq("contact_id", e.contactId).limit(1).maybeSingle();
  if (repetido.error) throw new Error(repetido.error.message);
  if (repetido.data) return { pedido_id: repetido.data.id as string, ja_pedido: true };

  const responsavel = await quemAindaEstaNaEquipe(admin, e.org, await lerResponsavel(admin, e.org), e.userId);
  const { data, error } = await admin
    .from("programa_pedidos")
    .insert({ ...campos, organization_id: e.org, solicitacao_id: solicitacao.id, contact_id: e.contactId, pedido_por: e.userId })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const tarefa = await criarTarefaInterna(db, {
    organizationId: e.org,
    titulo: `Solicitação de programa: ${programa}`,
    descricao: descricaoDaSolicitacao(e.pedido),
    venceEm: prazo(e.pedido.responder_ate),
    atribuirA: { usuario_id: responsavel },
    prioridade: "medium",
    contactId: e.contactId,
    demandaId: e.demandaId,
    createdBy: e.userId,
    origem: "programas:solicitacao",
    requestId: e.requestId,
  });
  if (!tarefa.ok) {
    // Pedido sem tarefa não seria visto por ninguém: desfaz, e a pessoa tenta de novo.
    await admin.from("programa_pedidos").delete().eq("organization_id", e.org).eq("id", data.id);
    if (solicitacao.nova) await admin.from("programa_solicitacoes").delete().eq("organization_id", e.org).eq("id", solicitacao.id);
    throw new Error(`tarefa: ${tarefa.codigo}`);
  }
  await admin.from("programa_pedidos").update({ tarefa_id: tarefa.tarefa_id }).eq("organization_id", e.org).eq("id", data.id);
  return { pedido_id: data.id as string, ja_pedido: false };
}

type LinhaDoPedido = {
  id: string;
  versao: string | null;
  responder_ate: string;
  mensagem_preparada_em: string | null;
  solicitacao: { programa: string; situacao: PedidoDoCliente["situacao"]; motivo: string | null; alternativa: string | null; programa_id: string | null };
};

export async function lerPedidosDoCliente(admin: SupabaseClient, org: string, contactId: string): Promise<(PedidoDoCliente & { alternativa: string | null; programa_id: string | null })[]> {
  const { data, error } = await admin
    .from("programa_pedidos")
    .select("id, versao, responder_ate, mensagem_preparada_em, solicitacao:programa_solicitacoes!inner(programa, situacao, motivo, alternativa, programa_id)")
    .eq("organization_id", org)
    .eq("contact_id", contactId)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as LinhaDoPedido[]).map(({ solicitacao, ...p }) => ({ ...p, ...solicitacao }));
}

export interface SolicitacaoDaTela {
  id: string;
  programa: string;
  situacao: PedidoDoCliente["situacao"];
  motivo: string | null;
  alternativa: string | null;
  respondida_em: string | null;
  created_at: string;
  /** Sem o nome do cliente: quem o atende o vê na conversa. */
  pedidos: { id: string; versao: string | null; sistema: "windows" | "mac" | null; uso: string | null; tem_licenca: boolean | null; precisa_ate: string | null; responder_ate: string }[];
}

/** As abertas, da mais pedida para a menos, e as 20 últimas respondidas. */
export async function lerSolicitacoes(admin: SupabaseClient, org: string): Promise<{ abertas: SolicitacaoDaTela[]; respondidas: SolicitacaoDaTela[] }> {
  const base = () =>
    admin
      .from("programa_solicitacoes")
      .select("id, programa, situacao, motivo, alternativa, respondida_em, created_at, pedidos:programa_pedidos(id, versao, sistema, uso, tem_licenca, precisa_ate, responder_ate)")
      .eq("organization_id", org);
  const [abertas, respondidas] = await Promise.all([
    base().eq("situacao", "aberta").order("created_at").limit(500),
    base().neq("situacao", "aberta").order("respondida_em", { ascending: false }).limit(20),
  ]);
  if (abertas.error || respondidas.error) throw new Error((abertas.error ?? respondidas.error)!.message);
  return {
    abertas: ((abertas.data ?? []) as unknown as SolicitacaoDaTela[]).sort((a, b) => b.pedidos.length - a.pedidos.length),
    respondidas: (respondidas.data ?? []) as unknown as SolicitacaoDaTela[],
  };
}

export type Resposta = { resultado: "conseguimos"; programa: DadosDoPrograma } | { resultado: "nao_conseguimos"; motivo: string; alternativa: string | null };

/** `null` quando a solicitação não existe ou outra pessoa já respondeu. */
export async function responderSolicitacao(
  admin: SupabaseClient,
  db: Db,
  e: { org: string; userId: string; solicitacaoId: string; resposta: Resposta; hoje: string; requestId: string },
): Promise<{ avisados: number; sem_aviso: number } | null> {
  const aberta = await admin.from("programa_solicitacoes").select("id").eq("organization_id", e.org).eq("id", e.solicitacaoId).eq("situacao", "aberta").maybeSingle();
  if (aberta.error) throw new Error(aberta.error.message);
  if (!aberta.data) return null;

  let campos: Record<string, unknown>;
  if (e.resposta.resultado === "conseguimos") {
    const p = e.resposta.programa;
    await gravarProgramas(admin, e.org, e.userId, [p]);
    const { data, error } = await admin.from("programas").select("id").eq("organization_id", e.org).eq("chave", chaveDoPrograma(p.nome, p.versoes)).single();
    if (error) throw new Error(error.message);
    campos = { situacao: "conseguimos", programa_id: data.id };
  } else {
    campos = { situacao: "nao_conseguimos", motivo: e.resposta.motivo, alternativa: e.resposta.alternativa };
  }
  const { data: fechada, error } = await admin
    .from("programa_solicitacoes")
    .update({ ...campos, respondida_por: e.userId, respondida_em: new Date().toISOString() })
    .eq("organization_id", e.org)
    .eq("id", e.solicitacaoId)
    .eq("situacao", "aberta")
    .select("programa")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!fechada) return null;

  const pedidos = await admin.from("programa_pedidos").select("contact_id, tarefa_id, pedido_por, responder_ate").eq("organization_id", e.org).eq("solicitacao_id", e.solicitacaoId);
  if (pedidos.error) throw new Error(pedidos.error.message);
  const tarefas = (pedidos.data ?? []).flatMap((p) => (p.tarefa_id ? [p.tarefa_id as string] : []));
  if (tarefas.length) await admin.from("crm_tasks").update({ status: "done" }).eq("organization_id", e.org).in("id", tarefas).in("status", ["pending", "in_progress"]);

  // Quem pediu é quem fala com o cliente.
  let avisados = 0;
  const comCliente = (pedidos.data ?? []).filter((p) => p.contact_id);
  for (const p of comCliente) {
    const r = await criarTarefaInterna(db, {
      organizationId: e.org,
      titulo: `Responder ao cliente sobre o programa: ${fechada.programa}`,
      descricao: `${e.resposta.resultado === "conseguimos" ? "Conseguimos: o programa entrou na lista." : `Não conseguimos: ${e.resposta.motivo}`}\nNa conversa, abra Mais ações, Procurar programa e prepare a mensagem.`,
      venceEm: prazo(p.responder_ate < e.hoje ? e.hoje : p.responder_ate),
      atribuirA: { usuario_id: await quemAindaEstaNaEquipe(admin, e.org, p.pedido_por as string | null, e.userId) },
      prioridade: "medium",
      contactId: p.contact_id as string,
      createdBy: e.userId,
      origem: "programas:resposta",
      requestId: e.requestId,
    });
    if (r.ok) avisados++;
  }
  return { avisados, sem_aviso: comCliente.length - avisados };
}
