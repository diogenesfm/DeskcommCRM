import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createClient } from "@supabase/supabase-js";

import { expect, test, type Page } from "./helpers/test";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

/**
 * TELA "MENSAGENS AGENDADAS" (docs/specs/tela-de-mensagens-agendadas.md), contra
 * o banco local: os filtros de situação passam pelo PostgREST de verdade, e a
 * visibilidade é a RLS da conversa, não um dublê.
 *
 * Pré-requisitos: pnpm e2e:env && pnpm e2e:build
 *   pnpm exec playwright test tests/e2e/mensagens-agendadas-tela.spec.ts
 */
const credenciais = credenciaisSupabaseDeTeste();
const db = createClient(credenciais.url, credenciais.serviceRole, { auth: { persistSession: false } });
const EVIDENCIA = "evidence/mensagens-agendadas";
const ESPERA = 30_000;
const senha = `Local-${randomUUID()}!`;

test.describe.configure({ mode: "serial", timeout: 120_000 });

type Pessoa = { id: string; email: string };
const pessoas: Record<"manager" | "agent", Pessoa> = { manager: { id: "", email: "" }, agent: { id: "", email: "" } };
let org = "";
let recepcao = "";

async function inserir(tabela: string, valor: Record<string, unknown>): Promise<string> {
  const { data, error } = await db.from(tabela).insert(valor).select("id").single();
  if (error) throw new Error(`${tabela}: ${error.message}`);
  return data.id as string;
}

async function canal(nome: string): Promise<string> {
  return inserir("channel_sessions", {
    organization_id: org,
    waha_session_name: `ag-${randomUUID().slice(0, 8)}`,
    display_name: nome,
    status: "WORKING",
    webhook_secret_encrypted: "\\x00",
    metadata: {},
  });
}

async function conversa(nome: string, sessao: string, dono: string): Promise<{ id: string; contato: string; sessao: string }> {
  const contato = await inserir("contacts", {
    organization_id: org,
    // Só o nome que veio do WhatsApp, como a maioria dos contatos reais.
    display_name: nome,
    phone_number: `+55119${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
  });
  const id = await inserir("conversations", {
    organization_id: org,
    contact_id: contato,
    channel_session_id: sessao,
    assigned_to_user_id: dono,
    status: "open",
  });
  return { id, contato, sessao };
}

async function agendar(c: { id: string; contato: string; sessao: string }, autor: string, extra: Record<string, unknown>) {
  return inserir("mensagens_agendadas", {
    organization_id: org,
    conversation_id: c.id,
    contact_id: c.contato,
    channel_session_id: c.sessao,
    created_by_user_id: autor,
    ...extra,
  });
}

async function entrar(page: Page, quem: Pessoa): Promise<void> {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(quem.email);
  await page.getByLabel(/senha/i).fill(senha);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: ESPERA });
}

const linhas = (page: Page) => page.getByTestId("lista-de-agendadas").getByRole("listitem");

test.beforeAll(async () => {
  org = await inserir("organizations", {
    slug: `agendadas-${randomUUID()}`,
    display_name: "Mensagens agendadas",
    legal_name: "Mensagens agendadas",
    onboarded_at: new Date().toISOString(),
    settings: { visibility_mode: "own" },
  });
  for (const papel of ["manager", "agent"] as const) {
    const email = `agendadas-${papel}-${randomUUID()}@invariant.test`;
    const { data, error } = await db.auth.admin.createUser({
      email,
      password: senha,
      email_confirm: true,
      user_metadata: { full_name: papel === "manager" ? "Gerente Teste" : "Atendente Teste" },
    });
    if (error || !data.user) throw error ?? new Error("auth_user_missing");
    pessoas[papel] = { id: data.user.id, email };
    await inserir("user_organizations", {
      organization_id: org,
      user_id: data.user.id,
      role: papel,
      accepted_at: new Date().toISOString(),
    });
  }
  recepcao = await canal("Recepção");
  const comercial = await canal("Comercial");
  const doAtendente = await conversa("Cliente da Recepção", recepcao, pessoas.agent.id);
  const doGerente = await conversa("Cliente do Comercial", comercial, pessoas.manager.id);
  const daqui = (dias: number) => new Date(Date.now() + dias * 86_400_000).toISOString();
  const mensagem = (c: typeof doAtendente, status: string) =>
    inserir("messages", {
      organization_id: org,
      conversation_id: c.id,
      channel_session_id: c.sessao,
      contact_id: c.contato,
      direction: "outbound",
      type: "text",
      body: "sintética",
      status,
    });

  await agendar(doGerente, pessoas.manager.id, { body: "Sai depois de amanhã", scheduled_at: daqui(2) });
  await agendar(doAtendente, pessoas.agent.id, { body: "Sai amanhã", scheduled_at: daqui(1) });
  await agendar(doAtendente, pessoas.agent.id, {
    body: "Já foi",
    scheduled_at: daqui(-1),
    status: "encaminhada",
    message_id: await mensagem(doAtendente, "sent"),
  });
  await agendar(doAtendente, pessoas.agent.id, {
    body: "Caiu no canal",
    scheduled_at: daqui(-2),
    status: "encaminhada",
    message_id: await mensagem(doAtendente, "failed"),
  });
  await agendar(doAtendente, pessoas.agent.id, {
    body: "Nem chegou ao canal",
    scheduled_at: daqui(-3),
    status: "falhou",
    motivo: "sem_acesso",
  });
  mkdirSync(EVIDENCIA, { recursive: true });
});

test.afterAll(async () => {
  if (org) await db.from("organizations").delete().eq("id", org);
  for (const p of Object.values(pessoas)) if (p.id) await db.auth.admin.deleteUser(p.id);
});

test("o gerente acha a tela no CRM e filtra por situação, canal, pessoa e período", async ({ page }) => {
  await entrar(page, pessoas.manager);
  await page.goto("/app/crm");
  await page.getByRole("main").getByRole("link", { name: /Mensagens agendadas/ }).click();
  await page.waitForURL("**/app/mensagens-agendadas");

  // As pendentes, a próxima a sair primeiro.
  await expect(linhas(page)).toHaveCount(2, { timeout: ESPERA });
  await expect(linhas(page).first()).toContainText("Sai amanhã");
  await expect(linhas(page).first()).toContainText("Recepção · Atendente Teste");
  await page.screenshot({ path: `${EVIDENCIA}/tela.png`, fullPage: true });

  await page.getByLabel("Canal", { exact: true }).selectOption({ label: "Comercial" });
  await expect(linhas(page)).toHaveCount(1);
  await expect(linhas(page)).toContainText("Cliente do Comercial");
  await page.getByLabel("Canal", { exact: true }).selectOption("");

  const situacao = page.getByLabel("Situação", { exact: true });
  await situacao.selectOption("enviada");
  await expect(linhas(page)).toHaveCount(1);
  await expect(linhas(page)).toContainText("Já foi");

  // Falha de antes do canal e falha do canal: as duas são "não saiu".
  await situacao.selectOption("falhou");
  await expect(linhas(page)).toHaveCount(2);
  await expect(linhas(page).nth(0)).toContainText("Caiu no canal");
  await expect(linhas(page).nth(1)).toContainText("quem agendou não tem mais acesso");

  await situacao.selectOption("todas");
  await expect(linhas(page)).toHaveCount(5);
  await page.getByLabel("Quem agendou").selectOption({ label: "Gerente Teste" });
  await expect(linhas(page)).toHaveCount(1);
  await page.getByLabel("Quem agendou").selectOption("");

  const amanha = new Date(Date.now() + 86_400_000);
  const dia = `${amanha.getFullYear()}-${String(amanha.getMonth() + 1).padStart(2, "0")}-${String(amanha.getDate()).padStart(2, "0")}`;
  await page.getByLabel("De", { exact: true }).fill(dia);
  await page.getByLabel("Até", { exact: true }).fill(dia);
  await expect(linhas(page)).toHaveCount(1);
  await expect(linhas(page)).toContainText("Sai amanhã");
});

test("o atendente só vê o da conversa dele, edita e cancela ali mesmo", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await entrar(page, pessoas.agent);
  await page.goto("/app/mensagens-agendadas");
  await expect(linhas(page)).toHaveCount(1, { timeout: ESPERA });
  await expect(linhas(page)).toContainText("Cliente da Recepção");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  await page.screenshot({ path: `${EVIDENCIA}/celular.png`, fullPage: true });

  await page.getByRole("button", { name: /^Editar agendamento/ }).click();
  await page.getByLabel("Mensagem", { exact: true }).fill("Texto corrigido");
  await page.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(linhas(page)).toContainText("Texto corrigido", { timeout: ESPERA });

  await page.getByRole("button", { name: /^Cancelar mensagem agendada/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancelar mensagem" }).click();
  await expect(page.getByText(/Nada programado para sair/)).toBeVisible({ timeout: ESPERA });

  await page.getByLabel("Situação", { exact: true }).selectOption("cancelada");
  await expect(linhas(page)).toContainText("Texto corrigido");
  const { data } = await db.from("mensagens_agendadas").select("status").eq("organization_id", org).eq("body", "Texto corrigido");
  expect(data).toEqual([{ status: "cancelada" }]);
});

test("com a Inbox em 'Só vê', a lista abre sem editar nem cancelar; filtro inválido é recusado", async ({ page }) => {
  const { error } = await db
    .from("permissoes_do_cargo")
    .insert({ organization_id: org, recurso: "/app/inbox", cargo: "manager", nivel: "ver" });
  expect(error?.message).toBeUndefined();
  await entrar(page, pessoas.manager);
  await page.goto("/app/mensagens-agendadas");
  await expect(linhas(page)).toHaveCount(1, { timeout: ESPERA });
  await expect(page.getByRole("button", { name: /^Editar agendamento/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Cancelar mensagem agendada/ })).toHaveCount(0);

  const invalida = await page.request.get("/api/v1/mensagens-agendadas?situacao=qualquer");
  expect(invalida.status()).toBe(422);
});

/**
 * ANEXOS, NOVAS TENTATIVAS E AVISO: da tela ao canal. O transporte é um servidor
 * local na porta do `.env.e2e`; upload, Storage, rotina de envio e barramento de
 * eventos são os de produção.
 */
test.describe("anexos e novas tentativas", () => {
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
  const enviados: Array<{ rota: string; legenda: string }> = [];
  let recusarArquivo = true;
  let servidor: Server;
  let cliente: Awaited<ReturnType<typeof conversa>>;

  const rotina = async (page: Page, nome: string) => {
    const segredo = process.env.INTERNAL_CRON_SECRET || process.env.INTERNAL_SECRET;
    const res = await page.request.post(`/api/v1/cron/${nome}`, { headers: { authorization: `Bearer ${segredo}` } });
    expect(res.status()).toBe(200);
  };

  test.beforeAll(async () => {
    expect(process.env.WAHA_API_BASE_URL, "a prova exige o transporte simulado do ambiente de teste").toBe("http://127.0.0.1:3999");
    servidor = createServer((req, res) => {
      const partes: Buffer[] = [];
      req.on("data", (p: Buffer) => partes.push(p));
      req.on("end", () => {
        const rota = new URL(req.url ?? "/", "http://127.0.0.1:3999").pathname;
        res.setHeader("content-type", "application/json");
        if (rota.startsWith("/api/send") && rota !== "/api/sendSeen") {
          const corpo = JSON.parse(Buffer.concat(partes).toString() || "{}") as { caption?: string; text?: string };
          enviados.push({ rota, legenda: corpo.caption ?? corpo.text ?? "" });
          if (rota === "/api/sendFile" && recusarArquivo) res.statusCode = 500;
          return res.end(JSON.stringify({ id: `true_5511@c.us_${randomUUID()}` }));
        }
        if (rota.endsWith("/check-exists")) return res.end(JSON.stringify({ numberExists: true, chatId: "5511@c.us" }));
        return res.end(JSON.stringify({ status: "WORKING" }));
      });
    });
    await new Promise<void>((ok, erro) => servidor.once("error", erro).listen(3999, "127.0.0.1", ok));
    cliente = await conversa("Cliente dos anexos", recepcao, pessoas.agent.id);
  });

  test.afterAll(async () => {
    await new Promise<void>((ok) => servidor.close(() => ok()));
  });

  test("anexa imagem e PDF na conversa; saem os dois, e o que falhou fica marcado para tentar de novo", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await entrar(page, pessoas.agent);
    await page.goto(`/app/inbox?id=${cliente.id}`);
    await page.getByTestId("botao-mensagens-agendadas").click({ timeout: ESPERA });
    const janela = page.getByRole("dialog");
    await janela.getByRole("button", { name: "Adicionar" }).click();
    await janela.getByLabel("Mensagem", { exact: true }).fill("Segue o material");
    await janela.getByTestId("ag-arquivo").setInputFiles([
      { name: "foto.png", mimeType: "image/png", buffer: PNG },
      { name: "preparo.pdf", mimeType: "application/pdf", buffer: PDF },
    ]);
    await expect(janela.getByTestId("ag-anexo")).toHaveCount(2, { timeout: ESPERA });
    await page.screenshot({ path: `${EVIDENCIA}/formulario-com-anexos.png` });
    await janela.getByRole("button", { name: "Criar", exact: true }).click();
    await expect(janela.getByRole("listitem")).toContainText("2 anexos", { timeout: ESPERA });

    const vencida = await db
      .from("mensagens_agendadas")
      .update({ scheduled_at: new Date(Date.now() - 60_000).toISOString() })
      .eq("conversation_id", cliente.id)
      .select("id");
    expect(vencida.data).toHaveLength(1);
    await rotina(page, "mensagens-agendadas");

    expect(enviados).toEqual([
      { rota: "/api/sendImage", legenda: "Segue o material" },
      { rota: "/api/sendFile", legenda: "" },
    ]);
    const { data: mensagens } = await db.from("messages").select("type, status").eq("conversation_id", cliente.id).order("type");
    expect(mensagens).toEqual([
      { type: "document", status: "failed" },
      { type: "image", status: "sent" },
    ]);

    await page.goto("/app/mensagens-agendadas");
    await page.getByLabel("Situação", { exact: true }).selectOption("falhou");
    await expect(linhas(page).filter({ hasText: "Cliente dos anexos" })).toContainText("tentando de novo às", { timeout: ESPERA });
    await page.screenshot({ path: `${EVIDENCIA}/tentando-de-novo.png`, fullPage: true });
  });

  test("dá para cancelar a nova tentativa, e ela não sai", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await entrar(page, pessoas.agent);
    await page.goto(`/app/inbox?id=${cliente.id}`);
    await page.getByTestId("botao-mensagens-agendadas").click({ timeout: ESPERA });
    const janela = page.getByRole("dialog");
    await janela.getByRole("button", { name: /Relatório/ }).click();
    await janela.getByRole("button", { name: "Cancelar mensagem agendada" }).click({ timeout: ESPERA });
    await expect(page.getByText("Mensagem agendada cancelada.")).toBeVisible({ timeout: ESPERA });
    const { data } = await db.from("mensagens_agendadas").select("status, nova_tentativa_em").eq("conversation_id", cliente.id);
    expect(data).toEqual([{ status: "cancelada", nova_tentativa_em: null }]);
  });

  test("passados 3 minutos, sai de novo sozinha; esgotadas as 2 tentativas, quem agendou é avisado", async ({ page }) => {
    recusarArquivo = false;
    enviados.length = 0;
    const falhou = async (texto: string, tentativas: number) => {
      const agendamento = await agendar(cliente, pessoas.agent.id, {
        body: texto,
        scheduled_at: new Date(Date.now() - 300_000).toISOString(),
        status: "falhou",
        motivo: "envio_recusado",
      });
      const id = await inserir("messages", {
        organization_id: org,
        conversation_id: cliente.id,
        channel_session_id: cliente.sessao,
        contact_id: cliente.contato,
        direction: "outbound",
        type: "text",
        body: texto,
        status: "failed",
        sent_via: "automation",
        error_code: "ack_error",
        updated_at: new Date(Date.now() - 240_000).toISOString(),
        metadata: {
          source: "scheduled_message",
          scheduled_message_id: agendamento,
          idempotency_key: `scheduled:${agendamento}`,
          scheduled_by_user_id: pessoas.agent.id,
          agendada_tentativas: tentativas,
        },
      });
      const { data: evento, error } = await db.rpc("emit_event", {
        p_event_type: "message.failed",
        p_entity_kind: "message",
        p_entity_id: id,
        p_payload: { message_id: id, sent_via: "automation" },
        p_metadata: {},
        p_organization_id: org,
      });
      expect(error?.message).toBeUndefined();
      // Na frente da fila: num banco reusado, a rotina levaria dezenas de rodadas nos eventos antigos.
      const frente = await db.from("event_log").update({ created_at: "2020-01-01T00:00:00Z" }).eq("id", evento as string).select("id");
      expect(frente.data).toHaveLength(1);
      return { id, agendamento };
    };
    const volta = await falhou("Lembrete que volta", 0);
    const acabou = await falhou("Lembrete que não saiu", 2);
    const situacao = async (id: string) => (await db.from("messages").select("status").eq("id", id).single()).data?.status;

    await expect(async () => {
      await rotina(page, "event-log-drain");
      expect(await situacao(volta.id)).toBe("sent");
    }).toPass({ timeout: ESPERA });
    expect(enviados.map((e) => e.legenda)).toEqual(["Lembrete que volta"]);
    expect(await situacao(acabou.id)).toBe("failed");
    const { data: desfechos } = await db.from("mensagens_agendadas").select("status").in("id", [volta.agendamento, acabou.agendamento]).order("status");
    expect(desfechos).toEqual([{ status: "encaminhada" }, { status: "falhou" }]);

    await expect
      .poll(async () => (await db.from("agent_inbox_items").select("para_user_id, ref_id").eq("organization_id", org).eq("title", "Mensagem agendada não entregue")).data)
      .toEqual([{ para_user_id: pessoas.agent.id, ref_id: cliente.id }]);
    await entrar(page, pessoas.agent);
    await page.goto("/app/ai/inbox");
    await expect(page.getByText("Mensagem agendada não entregue").first()).toBeVisible({ timeout: ESPERA });
    await page.screenshot({ path: `${EVIDENCIA}/aviso-na-central.png` });
  });

  test("a pessoa tira os grupos do número vermelho, e só ele muda", async ({ page }) => {
    const marcar = (id: string, valor: Record<string, unknown>) => db.from("conversations").update(valor).eq("id", id);
    const grupo = await conversa("Grupo do condomínio", recepcao, pessoas.agent.id);
    const feito = await Promise.all([
      marcar(cliente.id, { unread_count_for_assignee: 2 }),
      marcar(grupo.id, { unread_count_for_assignee: 7, is_group: true, group_chat_id: `${Date.now()}@g.us` }),
    ]);
    expect(feito.map((r) => r.error?.message)).toEqual([undefined, undefined]);
    await page.setViewportSize({ width: 1280, height: 900 });
    await entrar(page, pessoas.agent);
    await page.goto("/app/settings/notifications");
    const numero = page.getByTestId("contador-da-fila").first();
    await expect(numero).toHaveText("9", { timeout: ESPERA });
    await page.getByTestId("contagem-grupos").click();
    await expect(numero).toHaveText("2", { timeout: ESPERA });
    await page.getByTestId("contagem-de-nao-lidas").screenshot({ path: `${EVIDENCIA}/numero-vermelho.png` });
    await page.reload();
    await expect(page.getByTestId("contagem-grupos")).toHaveAttribute("aria-checked", "false", { timeout: ESPERA });
    await expect(numero).toHaveText("2");
  });
});
