/**
 * CATEGORIA DO CONTATO EM LOTE — pela tela, com o banco conferido depois.
 *
 * Marcar três conversas (uma de grupo) e escolher "Fornecedor" no Mais ações:
 * os dois contatos mudam, o grupo é recusado e continua como estava.
 *
 * Pré-requisitos (banco local, app buildada):
 *   pnpm exec tsx scripts/seed-e2e-credentials.ts
 *   pnpm e2e:env && pnpm e2e:build
 *   pnpm exec playwright test tests/e2e/inbox-categoria-em-lote.spec.ts
 */
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCIA = path.join(process.cwd(), "evidence/inbox-categoria-em-lote");
const PREFIXO = "Categoria em Lote E2E";

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
}
interface Semeada {
  conversa: string;
  contato: string;
}

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

let creds: Creds;
let sessaoCriada: string | null = null;
let pessoas: Semeada[] = [];
let grupo: Semeada;

async function limpar(): Promise<void> {
  const { data } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", creds.org_id)
    .like("display_name", `${PREFIXO}%`);
  const ids = ((data as Array<{ id: string }> | null) ?? []).map((c) => c.id);
  if (ids.length === 0) return;
  await admin.from("conversations").delete().in("contact_id", ids);
  await admin.from("contacts").delete().in("id", ids);
}

async function categorias(ids: string[]): Promise<Record<string, string>> {
  const { data, error } = await admin.from("contacts").select("id, contact_type").in("id", ids);
  if (error) throw new Error(`contacts: ${error.message}`);
  return Object.fromEntries(
    (data as Array<{ id: string; contact_type: string }>).map((c) => [c.id, c.contact_type]),
  );
}

test.describe("Inbox — categoria do contato em lote", () => {
  test.describe.configure({ timeout: 180_000 });

  test.beforeAll(async () => {
    if (!fs.existsSync(CREDS_PATH)) {
      execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
    }
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    await limpar();

    const { data: existente } = await admin
      .from("channel_sessions")
      .select("id")
      .eq("organization_id", creds.org_id)
      .limit(1)
      .maybeSingle();
    let sessaoId = (existente as { id: string } | null)?.id ?? null;
    if (!sessaoId) {
      const { data, error } = await admin
        .from("channel_sessions")
        .insert({
          organization_id: creds.org_id,
          waha_session_name: `e2e-categoria-em-lote-${Date.now()}`,
          webhook_secret_encrypted: "e2e",
        })
        .select("id")
        .single();
      if (error) throw new Error(`channel_sessions: ${error.message}`);
      sessaoId = sessaoCriada = (data as { id: string }).id;
    }

    const semear = async (n: number, ehGrupo: boolean): Promise<Semeada> => {
      const { data: contato, error: erroContato } = await admin
        .from("contacts")
        .insert({
          organization_id: creds.org_id,
          display_name: `${PREFIXO} ${n}`,
          phone_number: `+5511${n}${String(Date.now()).slice(-8)}`,
        })
        .select("id")
        .single();
      if (erroContato) throw new Error(`contacts: ${erroContato.message}`);
      const contatoId = (contato as { id: string }).id;
      const agora = new Date().toISOString();
      const { data: conversa, error } = await admin
        .from("conversations")
        .insert({
          organization_id: creds.org_id,
          contact_id: contatoId,
          channel_session_id: sessaoId,
          status: "open",
          is_group: ehGrupo,
          last_message_at: agora,
          last_inbound_at: agora,
          last_message_preview: "Oi",
        })
        .select("id")
        .single();
      if (error) throw new Error(`conversations: ${error.message}`);
      return { contato: contatoId, conversa: (conversa as { id: string }).id };
    };
    pessoas = [await semear(7, false), await semear(8, false)];
    grupo = await semear(9, true);
  });

  test.afterAll(async () => {
    await limpar();
    if (sessaoCriada) await admin.from("channel_sessions").delete().eq("id", sessaoCriada);
  });

  test("duas conversas viram Fornecedor de uma vez; o grupo é recusado", async ({ page }) => {
    const contatos = [...pessoas, grupo].map((s) => s.contato);
    const antes = await categorias(contatos);
    expect(Object.values(antes)).not.toContain("fornecedor");

    await page.goto("/login");
    await page.locator("#email").fill(creds.users.agent!.email);
    await page.locator("#password").fill(creds.password);
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await page.waitForURL(/\/app/, { timeout: 60_000 });
    await page.goto("/app/inbox?filter=all");

    // A caixinha só existe no modo de seleção.
    await page.getByTestId("menu-das-abas").click();
    await page.getByTestId("menu-das-abas-selecionar").click();
    for (const p of [...pessoas, grupo]) {
      const caixa = page.getByTestId(`selecao-em-lote-${p.conversa}`);
      await caixa.click({ timeout: 60_000 });
      await expect(caixa).toHaveAttribute("aria-checked", "true");
    }
    await page.getByTestId("barra-de-acoes-em-lote").getByRole("button", { name: "Mais ações" }).click();
    await expect(page.getByTestId("lote-categoria-fornecedor")).toBeVisible();
    fs.mkdirSync(EVIDENCIA, { recursive: true });
    await page.screenshot({ path: path.join(EVIDENCIA, "01-menu.png"), animations: "disabled" });
    await page.getByTestId("lote-categoria-fornecedor").click();

    await expect(page.getByTestId("barra-de-acoes-em-lote")).toHaveCount(0);
    await expect
      .poll(async () => Object.values(await categorias(pessoas.map((p) => p.contato))))
      .toEqual(["fornecedor", "fornecedor"]);
    // O grupo não tem categoria: o aviso diz que ele ficou de fora.
    await expect(page.getByText("2 atualizadas, 1 recusada.")).toBeVisible();
    // Fornecedor continua em Todas, com a etiqueta, sem recarregar a página.
    for (const p of pessoas) {
      await expect(
        page.locator(`[data-conversation-id="${p.conversa}"]`).getByText("Fornecedor", { exact: true }),
      ).toBeVisible();
    }
    await page.screenshot({ path: path.join(EVIDENCIA, "02-depois.png"), animations: "disabled" });

    expect((await categorias([grupo.contato]))[grupo.contato]).toBe(antes[grupo.contato]);
  });
});
