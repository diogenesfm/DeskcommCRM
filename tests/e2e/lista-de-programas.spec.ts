import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

import { expect, test, type Page } from "./helpers/test";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

/**
 * Lista de programas (docs/specs/lista-de-programas.md): importar, procurar na conversa, solicitar o que falta e
 * responder, contra o banco local e a RLS de verdade.
 *
 * Pré-requisitos: pnpm e2e:env && pnpm e2e:build
 */
const credenciais = credenciaisSupabaseDeTeste();
const db = createClient(credenciais.url, credenciais.serviceRole, { auth: { persistSession: false } });
const EVIDENCIA = "evidence/programas";
const ESPERA = 30_000;
const senha = `Local-${randomUUID()}!`;

test.describe.configure({ mode: "serial", timeout: 120_000 });

type Pessoa = { id: string; email: string };
const pessoas: Record<"manager" | "agent", Pessoa> = { manager: { id: "", email: "" }, agent: { id: "", email: "" } };
let org = "";
let conversa = "";

async function inserir(tabela: string, valor: Record<string, unknown>): Promise<string> {
  const { data, error } = await db.from(tabela).insert(valor).select("id").single();
  if (error) throw new Error(`${tabela}: ${error.message}`);
  return data.id as string;
}

async function modulo(id: string, estado: "ligado" | "desligado"): Promise<void> {
  const { error } = await db.from("organization_modules").upsert({ organization_id: org, modulo: id, estado }, { onConflict: "organization_id,modulo" });
  if (error) throw new Error(error.message);
}

async function entrar(page: Page, quem: Pessoa): Promise<void> {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(quem.email);
  await page.getByLabel(/senha/i).fill(senha);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: ESPERA });
}

test.beforeAll(async () => {
  org = await inserir("organizations", { slug: `progr-${randomUUID()}`, display_name: "Programas", legal_name: "Programas", onboarded_at: new Date().toISOString() });
  await modulo("assistencia_tecnica", "ligado");
  for (const papel of ["manager", "agent"] as const) {
    const email = `progr-${papel}-${randomUUID()}@invariant.test`;
    const { data, error } = await db.auth.admin.createUser({ email, password: senha, email_confirm: true, user_metadata: { full_name: `${papel} Teste` } });
    if (error || !data.user) throw error ?? new Error("auth_user_missing");
    pessoas[papel] = { id: data.user.id, email };
    await inserir("user_organizations", { organization_id: org, user_id: data.user.id, role: papel, accepted_at: new Date().toISOString() });
  }
  const canal = await inserir("channel_sessions", {
    organization_id: org, waha_session_name: `pg-${randomUUID().slice(0, 8)}`, display_name: "Recepção", status: "WORKING", webhook_secret_encrypted: "\\x00", metadata: {},
  });
  const contato = await inserir("contacts", { organization_id: org, name: "Ana Souza", phone_number: "+5562981890001" });
  conversa = await inserir("conversations", { organization_id: org, contact_id: contato, channel_session_id: canal, assigned_to_user_id: pessoas.agent.id, status: "open", last_message_at: new Date().toISOString() });
  await inserir("messages", {
    organization_id: org, conversation_id: conversa, channel_session_id: canal, contact_id: contato, direction: "inbound", type: "text", body: "Vocês instalam o Revit?", status: "delivered", metadata: {},
  });
  mkdirSync(EVIDENCIA, { recursive: true });
});

test.afterAll(async () => {
  if (org) await db.from("organizations").delete().eq("id", org);
  for (const p of Object.values(pessoas)) if (p.id) await db.auth.admin.deleteUser(p.id);
});

async function procurar(page: Page, nome: string) {
  if (!page.url().includes(conversa)) await page.goto(`/app/inbox?id=${conversa}`);
  await page.getByRole("button", { name: "Mais ações" }).first().click({ timeout: ESPERA });
  await page.getByTestId("acao-procurar-programa").click();
  const dialogo = page.getByTestId("programas-da-conversa");
  if (nome) await dialogo.getByRole("searchbox").fill(nome);
  return dialogo;
}
const campoDeTexto = (page: Page) => page.getByRole("textbox", { name: /mensagem/i }).last();

test("o gestor importa a planilha, e importar de novo não duplica", async ({ page }) => {
  await entrar(page, pessoas.manager);
  await page.goto("/app/programas");
  const planilha = [
    ["Programa", "Versões que instalamos", "Windows ou Mac", "Site oficial do instalador", "Instala remoto?", "Valor da instalação"],
    ["AutoCAD", "2024 e 2025", "Windows e Mac", "www.example.com/instalar", "Sim", "R$ 160"],
    ["Lumion", "", "Windows", "javascript:alert(1)", "Não", ""],
  ].map((l) => l.join("\t")).join("\n");
  for (const aviso of [/2 programas importados\. 0 já/, /0 programas importados\. 2 já/]) {
    await page.getByRole("button", { name: "Importar planilha" }).click();
    await page.getByLabel("Conteúdo da planilha").fill(planilha);
    await expect(page.getByTestId("previa-dos-programas")).toContainText("1 sites não são um endereço da web");
    await page.getByRole("button", { name: "Importar", exact: true }).click();
    await expect(page.getByText(aviso)).toBeVisible({ timeout: ESPERA });
  }
  const autocad = page.getByRole("listitem").filter({ hasText: "AutoCAD" });
  await expect(autocad).toHaveCount(1);
  await expect(autocad.getByRole("link", { name: "Site do instalador" })).toHaveAttribute("href", "https://www.example.com/instalar");
  await page.screenshot({ path: `${EVIDENCIA}/lista.png`, fullPage: true });
});

test("o atendente acha o programa e a mensagem fica pronta; o que falta vira solicitação com tarefa", async ({ page }) => {
  await entrar(page, pessoas.agent);
  let dialogo = await procurar(page, "autocad 2025");
  await expect(dialogo).toContainText("R$ 160", { timeout: ESPERA });
  await page.screenshot({ path: `${EVIDENCIA}/conversa.png` });
  await dialogo.getByRole("button", { name: "Preparar mensagem" }).click();
  await expect(campoDeTexto(page)).toHaveValue(/Ana, já podemos instalar o AutoCAD.*R\$ 160/s, { timeout: ESPERA });

  // O que a pessoa escreveu não se perde quando outro texto pronto chega.
  await campoDeTexto(page).fill("Bom dia!");
  dialogo = await procurar(page, "Revit");
  await expect(dialogo).toContainText("não está na lista", { timeout: ESPERA });
  await dialogo.getByRole("button", { name: "Solicitar programa" }).click();
  await dialogo.getByLabel("Versão").fill("2027");
  await page.screenshot({ path: `${EVIDENCIA}/solicitar.png` });
  await dialogo.getByRole("button", { name: "Solicitar", exact: true }).click();
  await expect(campoDeTexto(page)).toHaveValue(/ainda não temos o Revit.*Windows ou Mac\?.*\nBom dia!$/s, { timeout: ESPERA });

  const { data: tarefas } = await db.from("crm_tasks").select("title, assigned_to").eq("organization_id", org);
  expect(tarefas).toEqual([{ title: "Solicitação de programa: Revit", assigned_to: pessoas.agent.id }]);
  // Preparar não envia: a conversa segue só com a mensagem do cliente.
  const { count } = await db.from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", conversa);
  expect(count).toBe(1);

  // Consulta a lista, mas não a altera nem vê as solicitações.
  await page.goto("/app/programas");
  await expect(page.getByText("AutoCAD").first()).toBeVisible({ timeout: ESPERA });
  await expect(page.getByRole("button", { name: "Importar planilha" })).toHaveCount(0);
  expect((await page.request.get("/api/v1/programas/solicitacoes")).status()).toBe(403);
});

test("o gestor responde: o programa entra na lista e o atendente recebe a tarefa e a mensagem", async ({ page }) => {
  await entrar(page, pessoas.manager);
  await page.goto("/app/programas");
  await page.getByRole("tab", { name: "Solicitações" }).click();
  await expect(page.getByText("1 cliente pediu")).toBeVisible({ timeout: ESPERA });
  await expect(page.getByText("Ana Souza")).toHaveCount(0);
  await page.screenshot({ path: `${EVIDENCIA}/solicitacoes.png`, fullPage: true });
  await page.getByRole("button", { name: "Conseguimos", exact: true }).click();
  await page.getByLabel("Valor da instalação").fill("R$ 200");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText("Nenhuma solicitação aberta.")).toBeVisible({ timeout: ESPERA });

  const { data: tarefas } = await db.from("crm_tasks").select("title, status, assigned_to").eq("organization_id", org).order("created_at");
  expect(tarefas).toEqual([
    { title: "Solicitação de programa: Revit", status: "done", assigned_to: pessoas.agent.id },
    { title: "Responder ao cliente sobre o programa: Revit", status: "pending", assigned_to: pessoas.agent.id },
  ]);

  await entrar(page, pessoas.agent);
  const dialogo = await procurar(page, "");
  await expect(dialogo).toContainText("Revit 2027: conseguimos", { timeout: ESPERA });
  await dialogo.getByRole("button", { name: "Preparar mensagem" }).click();
  await expect(campoDeTexto(page)).toHaveValue(/verificamos e já podemos instalar o Revit, versão 2027.*R\$ 200/s, { timeout: ESPERA });
});

test("com a Assistência Técnica desligada, a tela, a conversa e o servidor fecham", async ({ page }) => {
  await modulo("assistencia_tecnica", "desligado");
  await entrar(page, pessoas.agent);
  expect((await page.request.get("/api/v1/programas")).status()).toBe(403);
  expect((await page.request.get(`/api/v1/conversations/${conversa}/programas`)).status()).toBe(403);
  await page.goto(`/app/inbox?id=${conversa}`);
  await page.getByRole("button", { name: "Mais ações" }).first().click({ timeout: ESPERA });
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  await expect(page.getByTestId("acao-procurar-programa")).toHaveCount(0);
});
