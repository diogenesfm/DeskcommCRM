import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

import { expect, test, type Page } from "./helpers/test";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

/**
 * Exportação de contatos por recorte e separação entre empresas
 * (docs/specs/separacao-entre-empresas.md), contra o banco e a RLS de verdade.
 *
 * Pré-requisitos: pnpm e2e:env && pnpm e2e:build
 */
const credenciais = credenciaisSupabaseDeTeste();
const db = createClient(credenciais.url, credenciais.serviceRole, { auth: { persistSession: false } });
const EVIDENCIA = "evidence/exportar-contatos";
const ESPERA = 30_000;
const senha = `Local-${randomUUID()}!`;
const email = `exportar-${randomUUID()}@invariant.test`;

test.describe.configure({ mode: "serial", timeout: 120_000 });

let org = "";
let pessoa = "";

async function inserir(tabela: string, valor: Record<string, unknown>): Promise<string> {
  const { data, error } = await db.from(tabela).insert(valor).select("id").single();
  if (error) throw new Error(`${tabela}: ${error.message}`);
  return data.id as string;
}

async function entrar(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).fill(senha);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: ESPERA });
}

test.beforeAll(async () => {
  org = await inserir("organizations", {
    slug: `exportar-${randomUUID()}`, display_name: "Empresa Azul", legal_name: "Empresa Azul", onboarded_at: new Date().toISOString(),
    settings: { crm: { termos_de_outras_empresas: ["Empresa Verde"] } },
  });
  const { data, error } = await db.auth.admin.createUser({ email, password: senha, email_confirm: true, user_metadata: { full_name: "Gestor Teste" } });
  if (error || !data.user) throw error ?? new Error("auth_user_missing");
  pessoa = data.user.id;
  await inserir("user_organizations", { organization_id: org, user_id: pessoa, role: "manager", accepted_at: new Date().toISOString() });
  const canal = await inserir("channel_sessions", {
    organization_id: org, waha_session_name: `ex-${randomUUID().slice(0, 8)}`, display_name: "Compras", status: "WORKING", webhook_secret_encrypted: "\\x00", metadata: {},
  });
  for (const [i, [name, contact_type]] of ([["Cliente Um", "cliente"], ["Distribuidora Dois", "fornecedor"], ["Fornecedor Três", "fornecedor"], ["Golpe Quatro", "spam"], ["Parceiro Cinco", "equipe"]] as const).entries()) {
    const contato = await inserir("contacts", { organization_id: org, name, contact_type, phone_number: `+556298189100${i}` });
    if (name === "Distribuidora Dois")
      await inserir("conversations", { organization_id: org, contact_id: contato, channel_session_id: canal, status: "open", last_message_at: new Date().toISOString() });
  }
  mkdirSync(EVIDENCIA, { recursive: true });
});

test.afterAll(async () => {
  if (org) await db.from("organizations").delete().eq("id", org);
  if (pessoa) await db.auth.admin.deleteUser(pessoa);
});

test("exporta todos, por categoria e pela conexão, com a empresa no arquivo", async ({ page }) => {
  await entrar(page);
  await expect(page.getByTestId("empresa-atual")).toHaveAttribute("aria-label", /Empresa Azul/);
  await page.goto("/app/contacts");
  await page.getByRole("button", { name: "Exportar" }).click();
  const janela = page.getByRole("dialog"), total = janela.getByTestId("total-a-exportar");
  await expect(janela).toContainText("Empresa Azul");
  await expect(total).toContainText("Contatos no arquivo: 5", { timeout: ESPERA });

  await janela.getByLabel("Escolher por categoria e outros filtros").check();
  await janela.getByLabel("Spam").check();
  await expect(total).toContainText("Contatos no arquivo: 1");
  await janela.getByLabel("Equipe e parceiros").check();
  await expect(total).toContainText("Contatos no arquivo: 2");
  await janela.getByLabel("Spam").uncheck();
  await janela.getByLabel("Equipe e parceiros").uncheck();
  await janela.getByLabel("Fornecedor").check();
  await expect(total).toContainText("Contatos no arquivo: 2");
  await janela.getByLabel("Conexão").selectOption({ label: "Compras" });
  await expect(total).toContainText("Contatos no arquivo: 1");
  await page.screenshot({ path: `${EVIDENCIA}/janela.png` });

  const [arquivo] = await Promise.all([page.waitForEvent("download"), janela.getByRole("button", { name: "Exportar", exact: true }).click()]);
  expect(arquivo.suggestedFilename()).toMatch(/^contatos-empresa-azul-.*\.csv$/);
  const texto = readFileSync(await arquivo.path(), "utf8");
  expect(texto).toContain("Distribuidora Dois");
  expect(texto).toContain("Empresa Azul");
  expect(texto).not.toContain("Fornecedor Três");
  expect(texto).not.toContain("Cliente Um");
});

test("arquivo e resposta rápida de outra empresa são recusados", async ({ page }) => {
  await entrar(page);
  const envio = await page.request.post("/api/v1/contacts/import", {
    multipart: { file: { name: "c.csv", mimeType: "text/csv", buffer: Buffer.from("nome,telefone,empresa_do_crm\nZeca,+5562981891999,Empresa Verde\n") } },
  });
  expect(envio.status()).toBe(422);
  expect(await envio.text()).toContain("arquivo_de_outra_empresa");
  const { count } = await db.from("contacts").select("id", { count: "exact", head: true }).eq("organization_id", org);
  expect(count).toBe(5);

  const { error } = await db.from("message_templates").insert({ organization_id: org, title: "Boas-vindas", body: "Aqui é da empresa VERDE" });
  expect(error?.code).toBe("OE001");
});
