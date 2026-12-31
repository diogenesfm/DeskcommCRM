import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createClient } from "@supabase/supabase-js";

import { expect, test, type Page } from "./helpers/test";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

/**
 * ACEITE DE PONTA A PONTA DAS PERMISSÕES POR CARGO (docs/specs/permissoes-por-cargo.md,
 * lista "Como sabemos que funcionou").
 *
 * Organização própria, criada aqui pelo cliente de serviço do Supabase LOCAL, com
 * Administrador, Gerente e Atendente sem segundo fator. O WhatsApp é um dublê na
 * porta do `WAHA_API_BASE_URL` do `.env.e2e` (3999), com estado por sessão: o
 * teste decide qual número "leu o QR" mudando `me.id` da sessão.
 *
 * Pré-requisitos: pnpm e2e:env && pnpm e2e:build
 *   pnpm exec playwright test tests/e2e/permissoes-por-cargo.spec.ts
 */

const credenciais = credenciaisSupabaseDeTeste();
const db = createClient(credenciais.url, credenciais.serviceRole, { auth: { persistSession: false } });
const EVIDENCIA = "evidence/permissoes-por-cargo";
const ESPERA = 30_000;

test.describe.configure({ mode: "serial", timeout: 180_000 });

type Pessoa = { id: string; email: string };
type SessaoFalsa = { status: string; me: { id: string } | null; logouts: number };

const senha = `Local-${randomUUID()}!`;
const sessoes = new Map<string, SessaoFalsa>();
let whatsapp: Server;
let org = "";
const pessoas: Record<"admin" | "manager" | "agent", Pessoa> = {
  admin: { id: "", email: "" },
  manager: { id: "", email: "" },
  agent: { id: "", email: "" },
};

async function inserir(tabela: string, valor: Record<string, unknown>): Promise<string> {
  const { data, error } = await db.from(tabela).insert(valor).select("id").single();
  if (error) throw error;
  return data.id as string;
}

/** Conexão que já teve o número `numero`, caída, com a sessão falsa correspondente. */
async function conexaoCaida(nome: string, numero: string): Promise<{ id: string; sessao: string }> {
  const sessao = `pc-${randomUUID().slice(0, 8)}`;
  sessoes.set(sessao, { status: "STOPPED", me: null, logouts: 0 });
  const id = await inserir("channel_sessions", {
    organization_id: org,
    waha_session_name: sessao,
    display_name: nome,
    status: "STOPPED",
    phone_number: numero,
    webhook_secret_encrypted: "\\x00",
    metadata: {},
  });
  return { id, sessao };
}

function subirWhatsappFalso(porta: number, host: string): Promise<Server> {
  const servidor = createServer((req, res) => {
    const url = req.url ?? "";
    const metodo = req.method ?? "";
    req.resume();
    req.on("end", () => {
      const json = (status: number, dado: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(dado));
      };
      if (metodo === "GET" && url === "/api/server/version") return json(200, { engine: "NOWEB" });
      if (metodo === "POST" && url === "/api/sessions") return json(201, {});
      const m = url.match(/^\/api\/sessions\/([^/?]+)(?:\/([a-z]+))?/);
      const qr = url.match(/^\/api\/([^/]+)\/auth\/qr/);
      if (qr) {
        res.writeHead(200, { "content-type": "image/png" });
        res.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64"));
        return;
      }
      if (!m) return json(404, { statusCode: 404 });
      const nome = decodeURIComponent(m[1]!);
      const s = sessoes.get(nome);
      if (!s) return json(404, { statusCode: 404 });
      const acao = m[2];
      if (metodo === "GET" && !acao) {
        return json(200, { name: nome, status: s.status, engine: { engine: "NOWEB" }, config: {}, me: s.me });
      }
      if (acao === "stop") s.status = "STOPPED";
      else if (acao === "start" || acao === "restart") s.status = "SCAN_QR_CODE";
      else if (acao === "logout") {
        s.logouts += 1;
        s.status = "STOPPED";
        s.me = null;
      }
      return json(201, { name: nome });
    });
  });
  return new Promise((resolve, reject) => {
    servidor.once("error", reject);
    servidor.listen(porta, host, () => resolve(servidor));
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

async function abrirPermissoes(page: Page): Promise<void> {
  await page.goto("/app/team?aba=permissoes");
  // Dentro da aba: a empresa deste teste tem o mesmo nome do cartão, e o cabeçalho também o mostra.
  const aba = page.getByRole("tabpanel", { name: "Permissões" });
  await expect(aba.getByText("Permissões por cargo", { exact: true })).toBeVisible({ timeout: ESPERA });
}

/** A tela de Desempenho e a API dela, do ponto de vista de quem está logado. */
async function desempenhoAberto(page: Page): Promise<boolean> {
  const api = await page.request.get("/api/v1/metrics/funil");
  await page.goto("/app/metrics");
  const tela = !/\/app\/sem-acesso|\/403/.test(page.url());
  expect(tela, `tela e API discordam (API ${api.status()})`).toBe(api.status() !== 403);
  return tela;
}

/** Espera a troca da grade chegar e devolve quanto levou (ms). */
async function esperarDesempenho(page: Page, aberto: boolean): Promise<number> {
  const inicio = Date.now();
  await expect.poll(async () => {
    const api = await page.request.get("/api/v1/metrics/funil");
    return api.status() !== 403;
  }, { timeout: 20_000, intervals: [500] }).toBe(aberto);
  const levou = Date.now() - inicio;
  test.info().annotations.push({ type: "troca da grade", description: `${levou} ms` });
  expect(await desempenhoAberto(page)).toBe(aberto);
  return levou;
}

test.beforeAll(async () => {
  const destino = new URL(process.env.WAHA_API_BASE_URL ?? "");
  expect(["127.0.0.1", "localhost"]).toContain(destino.hostname);
  whatsapp = await subirWhatsappFalso(Number(destino.port), destino.hostname);

  org = await inserir("organizations", {
    slug: `permissoes-${randomUUID()}`,
    display_name: "Permissões por cargo",
    legal_name: "Permissões por cargo",
    onboarded_at: new Date().toISOString(),
    settings: {},
  });
  for (const papel of ["admin", "manager", "agent"] as const) {
    const email = `permissoes-${papel}-${randomUUID()}@invariant.test`;
    const { data, error } = await db.auth.admin.createUser({
      email,
      password: senha,
      email_confirm: true,
      user_metadata: { full_name: `E2E ${papel}` },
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
  mkdirSync(EVIDENCIA, { recursive: true });
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => (whatsapp ? whatsapp.close(() => resolve()) : resolve()));
  if (org) await db.from("organizations").delete().eq("id", org);
  for (const p of Object.values(pessoas)) if (p.id) await db.auth.admin.deleteUser(p.id);
});

test("Atendente reconecta pelo mesmo número", async ({ page }) => {
  const canal = await conexaoCaida("Recepção", "5511999990001");
  await entrar(page, pessoas.agent);
  await page.goto("/app/connections");
  await expect(page.getByRole("button", { name: "Reconectar" }).first()).toBeVisible({ timeout: ESPERA });
  await page.getByRole("button", { name: "Reconectar" }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible({ timeout: ESPERA });
  await page.screenshot({ path: `${EVIDENCIA}/atendente-reconecta.png`, fullPage: true });

  const falsa = sessoes.get(canal.sessao)!;
  falsa.status = "WORKING";
  falsa.me = { id: "5511999990001@c.us" };
  const saude = await page.request.get(`/api/v1/channel-sessions/${canal.id}`);
  expect(saude.status()).toBe(200);

  const { data } = await db.from("channel_sessions").select("status_reason").eq("id", canal.id).single();
  expect(data?.status_reason).not.toBe("numero_diferente");
  expect(falsa.logouts).toBe(0);
});

test("outro número é recusado com a frase", async ({ page }) => {
  const canal = await conexaoCaida("Comercial", "5511999990002");
  await entrar(page, pessoas.agent);
  const reconexao = await page.request.post(`/api/v1/channel-sessions/${canal.id}/reconnect`);
  expect(reconexao.status(), await reconexao.text()).toBeLessThan(400);

  const falsa = sessoes.get(canal.sessao)!;
  falsa.status = "WORKING";
  falsa.me = { id: "5521988887777@c.us" };
  const saude = await page.request.get(`/api/v1/channel-sessions/${canal.id}`);
  expect(saude.status()).toBe(200);

  await expect
    .poll(async () => (await db.from("channel_sessions").select("status_reason").eq("id", canal.id).single()).data?.status_reason, {
      timeout: 15_000,
    })
    .toBe("numero_diferente");
  expect(falsa.logouts).toBeGreaterThan(0);

  await page.goto("/app/connections");
  await expect(
    page.getByText("Este QR code foi lido por outro número. Para conectar um número novo, peça a um Gerente ou Administrador."),
  ).toBeVisible({ timeout: ESPERA });
  await page.screenshot({ path: `${EVIDENCIA}/outro-numero-recusado.png`, fullPage: true });
});

test("Atendente não adiciona canal; Gerente adiciona", async ({ page }) => {
  await entrar(page, pessoas.agent);
  await page.goto("/app/connections");
  await expect(page.getByRole("button", { name: "Reconectar" }).first()).toBeVisible({ timeout: ESPERA });
  await expect(page.getByRole("button", { name: "Conectar novo WhatsApp" })).toHaveCount(0);
  const criar = await page.request.post("/api/v1/channel-sessions", {
    headers: { "Idempotency-Key": randomUUID() },
    data: { display_name: "Não pode" },
  });
  expect(criar.status()).toBe(403);

  await entrar(page, pessoas.manager);
  await page.goto("/app/connections");
  await expect(page.getByRole("button", { name: "Conectar novo WhatsApp" })).toBeVisible({ timeout: ESPERA });
  await page.screenshot({ path: `${EVIDENCIA}/gerente-adiciona.png`, fullPage: true });
});

test("tirar Desempenho do Gerente esconde o menu, bloqueia tela e API; Voltar ao padrão devolve", async ({ page }) => {
  await entrar(page, pessoas.manager);
  expect(await desempenhoAberto(page)).toBe(true);

  await entrar(page, pessoas.admin);
  await abrirPermissoes(page);
  await page.getByLabel("Desempenho — Gerente", { exact: true }).selectOption("nenhum");
  await expect(page.getByRole("button", { name: "Voltar ao padrão: Desempenho — Gerente" })).toBeVisible({ timeout: ESPERA });
  await page.screenshot({ path: `${EVIDENCIA}/grade-desempenho-gerente.png`, fullPage: true });

  await entrar(page, pessoas.manager);
  await esperarDesempenho(page, false);
  await page.goto("/app");
  await expect(page.getByRole("link", { name: "Desempenho", exact: true })).toHaveCount(0);

  await entrar(page, pessoas.admin);
  await abrirPermissoes(page);
  await page.getByRole("button", { name: "Voltar ao padrão: Desempenho — Gerente" }).click();
  await expect(page.getByRole("button", { name: "Voltar ao padrão: Desempenho — Gerente" })).toHaveCount(0, { timeout: ESPERA });

  await entrar(page, pessoas.manager);
  await esperarDesempenho(page, true);
});

test("exceção da pessoa vence o cargo", async ({ page }) => {
  await entrar(page, pessoas.admin);
  await abrirPermissoes(page);
  await page.getByRole("button", { name: "+ Adicionar exceção" }).click();
  await page.getByLabel("Pessoa", { exact: true }).selectOption({ label: "E2E manager (Gerente)" });
  await page.getByLabel("Recurso", { exact: true }).selectOption({ label: "Desempenho" });
  await page.getByLabel("Nível", { exact: true }).selectOption("nenhum");
  await page.getByRole("button", { name: "Salvar exceção" }).click();
  const tirar = page.getByRole("button", { name: /^Tirar exceção: .*Desempenho$/ });
  await expect(tirar).toBeVisible({ timeout: ESPERA });
  await page.screenshot({ path: `${EVIDENCIA}/excecao-da-pessoa.png`, fullPage: true });

  await entrar(page, pessoas.manager);
  await esperarDesempenho(page, false);

  await entrar(page, pessoas.admin);
  await abrirPermissoes(page);
  await tirar.click();
  await expect(tirar).toHaveCount(0, { timeout: ESPERA });

  await entrar(page, pessoas.manager);
  await esperarDesempenho(page, true);
});

test("Administrador não tira acesso da coluna dele", async ({ page }) => {
  await entrar(page, pessoas.admin);
  await abrirPermissoes(page);
  const linha = page.getByRole("row", { name: "Desempenho", exact: true });
  await expect(linha.getByText("Gerencia (fixo)")).toBeVisible();
  await expect(page.getByLabel("Desempenho — Administrador", { exact: true })).toHaveCount(0);

  const tentativa = await page.request.put("/api/v1/permissoes", {
    data: { recurso: "/app/metrics", cargo: "admin", nivel: "nenhum" },
  });
  expect(tentativa.status()).toBeGreaterThanOrEqual(400);
  expect(tentativa.status()).toBeLessThan(500);
});
