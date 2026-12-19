import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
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
