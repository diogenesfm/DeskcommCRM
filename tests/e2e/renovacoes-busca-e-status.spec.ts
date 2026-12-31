import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

import { expect, test, type Page } from "./helpers/test";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

/**
 * Renovações (docs/specs/renovacoes.md), busca de funções e do manual (⌘K) e a
 * resposta a um status na conversa, contra o banco local e a RLS de verdade.
 *
 * Pré-requisitos: pnpm e2e:env && pnpm e2e:build
 */
const credenciais = credenciaisSupabaseDeTeste();
const db = createClient(credenciais.url, credenciais.serviceRole, { auth: { persistSession: false } });
const EVIDENCIA = "evidence/renovacoes";
const ESPERA = 30_000;
const senha = `Local-${randomUUID()}!`;
const CHAVE = "AAAAA-BBBBB-CCCCC-DDDDD";
const PAGINA_DO_MANUAL = `Xilofone ${randomUUID().slice(0, 8)}`;
// JPEG de 1x1.
const MINIATURA =
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";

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
  org = await inserir("organizations", { slug: `renov-${randomUUID()}`, display_name: "Renovações", legal_name: "Renovações", onboarded_at: new Date().toISOString() });
  await modulo("assistencia_tecnica", "ligado");
  for (const papel of ["manager", "agent"] as const) {
    const email = `renov-${papel}-${randomUUID()}@invariant.test`;
    const { data, error } = await db.auth.admin.createUser({ email, password: senha, email_confirm: true, user_metadata: { full_name: `${papel} Teste` } });
    if (error || !data.user) throw error ?? new Error("auth_user_missing");
    pessoas[papel] = { id: data.user.id, email };
    await inserir("user_organizations", { organization_id: org, user_id: data.user.id, role: papel, accepted_at: new Date().toISOString() });
  }
  const canal = await inserir("channel_sessions", {
    organization_id: org, waha_session_name: `rn-${randomUUID().slice(0, 8)}`, display_name: "Recepção", status: "WORKING", webhook_secret_encrypted: "\\x00", metadata: {},
  });
  const contato = await inserir("contacts", { organization_id: org, name: "Ana Souza", phone_number: "+5562981890001" });
  conversa = await inserir("conversations", { organization_id: org, contact_id: contato, channel_session_id: canal, assigned_to_user_id: pessoas.manager.id, status: "open", last_message_at: new Date().toISOString() });
  await inserir("messages", {
    organization_id: org, conversation_id: conversa, channel_session_id: canal, contact_id: contato, direction: "inbound", type: "text", body: "Quanto custa?", status: "delivered",
    metadata: { resposta_ao_status: { tipo: "imagem", legenda: "Promoção de Natal", miniatura: `data:image/jpeg;base64,${MINIATURA}` } },
  });
  await inserir("manual_do_sistema", { arquivo: "1 Atendimento", pagina: PAGINA_DO_MANUAL, ordem_pagina: 900, secao: "Como afinar", ordem_secao: 1, texto: "Use o **xilofone** com calma.\n- passo um", versao: "teste" });
  mkdirSync(EVIDENCIA, { recursive: true });
});

test.afterAll(async () => {
  await db.from("manual_do_sistema").delete().eq("pagina", PAGINA_DO_MANUAL);
  if (org) await db.from("organizations").delete().eq("id", org);
  for (const p of Object.values(pessoas)) if (p.id) await db.auth.admin.deleteUser(p.id);
});

test("o gestor importa a planilha sem as chaves e abre a conversa com o convite pronto", async ({ page }) => {
  await entrar(page, pessoas.manager);
  await page.goto("/app/renovacoes");
  await page.getByRole("button", { name: "Importar planilha" }).click();
  // O dia é o de São Paulo, como no sistema: em máquina com relógio UTC, das 21h à meia-noite já seria amanhã.
  const [dia, mes, ano] = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date()).split("/");
  const compra = `${dia}/${mes}/${Number(ano) - 1}`;
  await page.getByLabel("Conteúdo da planilha").fill(
    [
      ["Nome", "Número", "Data da compra", "Qnt", "Valor", "Produto", "Chave"],
      ["JANEIRO"],
      ["Ana Souza", "62 98189-0001", compra, "1", "R$175,00", "Antivírus X - 1 ano", CHAVE],
      ["Bia Lima", "", compra, "1", "R$175,00", "Antivírus Y", CHAVE],
    ].map((l) => l.join("\t")).join("\n"),
  );
  await expect(page.getByTestId("previa-da-importacao")).toContainText("2 vendas prontas para importar");
  const [pedido] = await Promise.all([page.waitForRequest("**/api/v1/renovacoes/importar"), page.getByRole("button", { name: "Importar", exact: true }).click()]);
  expect(pedido.postData()).not.toContain("AAAAA");

  await page.getByRole("button", { name: /^Todas/ }).click();
  const ana = page.getByRole("listitem").filter({ hasText: "Ana Souza" });
  await expect(ana).toContainText("Vence hoje", { timeout: ESPERA });
  await expect(page.getByRole("listitem").filter({ hasText: "Bia Lima" })).toContainText("Prazo de 1 ano presumido");
  await page.screenshot({ path: `${EVIDENCIA}/lista.png`, fullPage: true });

  await ana.getByRole("button", { name: "Preparar mensagem" }).click();
  await page.waitForURL(/\/app\/inbox\?id=.*rascunho=/, { timeout: ESPERA });
  await expect(page.getByRole("textbox", { name: /mensagem/i }).last()).toHaveValue(/Olá, Ana!.*Antivírus X/s, { timeout: ESPERA });
  // Preparar não envia: a conversa segue só com a mensagem do cliente.
  const { count } = await db.from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", conversa);
  expect(count).toBe(1);
});

test("com a Assistência Técnica desligada, Renovações some e o servidor recusa; religar devolve as vendas", async ({ page }) => {
  await entrar(page, pessoas.manager);
  await modulo("assistencia_tecnica", "desligado");
  expect((await page.request.get("/api/v1/renovacoes")).status()).toBe(403);
  await page.goto("/app/renovacoes");
  await expect(page.getByRole("button", { name: "Importar planilha" })).toHaveCount(0);
  await page.goto("/app/crm");
  await expect(page.getByRole("link", { name: /Contatos/ }).first()).toBeVisible({ timeout: ESPERA });
  await expect(page.getByRole("link", { name: /Renovações/ })).toHaveCount(0);

  await modulo("assistencia_tecnica", "ligado");
  await page.reload();
  await expect(page.getByRole("link", { name: /Renovações/ }).first()).toBeVisible({ timeout: ESPERA });
  await page.goto("/app/renovacoes");
  await page.getByRole("button", { name: /^Todas/ }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Ana Souza" })).toBeVisible({ timeout: ESPERA });
});

test("a resposta ao status mostra a publicação", async ({ page }) => {
  await entrar(page, pessoas.manager);
  await page.goto(`/app/inbox?id=${conversa}`);
  const status = page.getByTestId("status-respondido");
  await expect(status).toContainText("Respondeu ao seu status", { timeout: ESPERA });
  await expect(status).toContainText("Foto: Promoção de Natal");
  const largura = await status.getByRole("img").evaluate((i: HTMLImageElement) => i.naturalWidth);
  expect(largura).toBeGreaterThan(0);
  await page.screenshot({ path: `${EVIDENCIA}/status.png` });
});

test("a busca do topo acha uma função e uma página do manual; o atendente não alcança Renovações", async ({ page }) => {
  await entrar(page, pessoas.agent);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.keyboard.press("Control+k");
  const campo = page.getByRole("combobox");
  await campo.fill("contato bloquear");
  await expect(page.getByRole("option", { name: /Bloquear número/ })).toBeVisible();
  await page.screenshot({ path: `${EVIDENCIA}/busca.png` });
  await campo.fill("licença vencimento");
  await expect(page.getByRole("option", { name: /Renova/ })).toHaveCount(0);
  await campo.fill("xilofone");
  await page.getByRole("option", { name: /Como afinar/ }).click({ timeout: ESPERA });
  await expect(page.getByRole("heading", { name: PAGINA_DO_MANUAL })).toBeVisible({ timeout: ESPERA });
  await expect(page.locator("strong", { hasText: "xilofone" })).toBeVisible();
  expect((await page.request.get("/api/v1/renovacoes")).status()).toBe(403);
});
