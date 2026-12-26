/**
 * CAIXA DE ENTRADA — Hoje, Sem etiqueta, etiqueta pelo botão direito e seleção
 * só quando pedida (docs/specs/caixa-de-entrada.md), com o banco de verdade.
 *
 * Quatro conversas: sem etiqueta hoje, sem etiqueta ontem, etiqueta na conversa e
 * etiqueta no contato. A última é a que um filtro lendo uma caixa só deixaria passar.
 */
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCIA = path.join(process.cwd(), "evidence/inbox-caixa-de-entrada");
const PREFIXO = "Caixa de Entrada E2E";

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
let limpa: Semeada;
let antiga: Semeada;
let naConversa: Semeada;
let noContato: Semeada;
const ETIQUETA = `caixa-${Date.now()}`;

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

test.describe("Inbox — filtros, etiquetas e seleção", () => {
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
          waha_session_name: `e2e-caixa-de-entrada-${Date.now()}`,
          webhook_secret_encrypted: "e2e",
        })
        .select("id")
        .single();
      if (error) throw new Error(`channel_sessions: ${error.message}`);
      sessaoId = sessaoCriada = (data as { id: string }).id;
    }

    const semear = async (n: number, extra: { conversa?: string[]; contato?: string[]; dias?: number } = {}): Promise<Semeada> => {
      const { data: contato, error: erroContato } = await admin
        .from("contacts")
        .insert({
          organization_id: creds.org_id,
          display_name: `${PREFIXO} ${n}`,
          tags: extra.contato ?? [],
          phone_number: `+5511${n}${String(Date.now()).slice(-8)}`,
        })
        .select("id")
        .single();
      if (erroContato) throw new Error(`contacts: ${erroContato.message}`);
      const contatoId = (contato as { id: string }).id;
      const agora = new Date(Date.now() - (extra.dias ?? 0) * 86_400_000).toISOString();
      const { data: conversa, error } = await admin
        .from("conversations")
        .insert({
          organization_id: creds.org_id,
          contact_id: contatoId,
          channel_session_id: sessaoId,
          status: "open",
          tags: extra.conversa ?? [],
          last_message_at: agora,
          last_inbound_at: agora,
          last_message_preview: "Oi",
        })
        .select("id")
        .single();
      if (error) throw new Error(`conversations: ${error.message}`);
      return { contato: contatoId, conversa: (conversa as { id: string }).id };
    };
    limpa = await semear(1);
    antiga = await semear(2, { dias: 2 });
    naConversa = await semear(3, { conversa: [ETIQUETA] });
    noContato = await semear(4, { contato: [ETIQUETA] });
  });

  test.afterAll(async () => {
    await limpar();
    if (sessaoCriada) await admin.from("channel_sessions").delete().eq("id", sessaoCriada);
  });

  test("filtra, etiqueta pelo botão direito e seleciona só quando pedido", async ({ page }) => {
    const linha = (s: Semeada) => page.locator(`[data-conversation-id="${s.conversa}"]`);
    await page.goto("/login");
    await page.locator("#email").fill(creds.users.agent!.email);
    await page.locator("#password").fill(creds.password);
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await page.waitForURL(/\/app/, { timeout: 60_000 });
    await page.goto("/app/inbox?filter=all");
    await page.getByLabel("Buscar conversas").fill(PREFIXO);
    for (const s of [limpa, antiga, naConversa, noContato]) await expect(linha(s)).toBeVisible({ timeout: 60_000 });

    // Hoje: some só a de dois dias atrás.
    const hoje = page.getByTestId("filtro-hoje");
    await hoje.click();
    await expect(linha(antiga)).toHaveCount(0);
    await expect(linha(limpa)).toBeVisible();
    await hoje.click();
    await expect(linha(antiga)).toBeVisible();

    // Sem etiqueta: saem a da conversa E a do contato.
    await page.getByRole("button", { name: "Filtrar por etiqueta" }).click();
    await page.getByTestId("filtro-sem-etiqueta").click();
    await page.keyboard.press("Escape");
    await expect(linha(naConversa)).toHaveCount(0);
    await expect(linha(noContato)).toHaveCount(0);
    await expect(linha(limpa)).toBeVisible();
    await expect(linha(antiga)).toBeVisible();

    // Etiqueta nova pelo botão direito: grava, e a conversa sai do "Sem etiqueta".
    fs.mkdirSync(EVIDENCIA, { recursive: true });
    await linha(limpa).click({ button: "right" });
    await page.getByTestId("menu-lista-etiquetas").click();
    const campo = page.getByTestId("menu-lista-etiqueta-busca");
    await campo.click();
    await campo.pressSequentially(`${ETIQUETA}-nova`);
    await expect(campo).toHaveValue(`${ETIQUETA}-nova`);
    await page.screenshot({ path: path.join(EVIDENCIA, "01-etiquetas.png"), animations: "disabled" });
    await campo.press("Enter");
    await expect
      .poll(async () => (await admin.from("conversations").select("tags").eq("id", limpa.conversa).single()).data?.tags)
      .toEqual([`${ETIQUETA}-nova`]);
    // A conversa sai do filtro, e o menu continua aberto para marcar outra.
    await expect(linha(limpa)).toHaveCount(0);
    await expect(campo).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(campo).toHaveCount(0);

    // Seleção: sem caixinha até pedir; tocar na linha marca; Concluir tira tudo.
    const caixa = page.getByTestId(`selecao-em-lote-${antiga.conversa}`);
    await expect(caixa).toHaveCount(0);
    await linha(antiga).click({ button: "right" });
    await page.getByTestId("menu-lista-selecionar").click();
    await expect(caixa).toHaveAttribute("aria-checked", "true");
    // Em 1280×720 as faixas já espremeram a lista até sumir: ela tem altura mínima.
    expect((await linha(antiga).locator("xpath=ancestor::*[contains(@class,'min-h-72')]").boundingBox())!.height).toBeGreaterThanOrEqual(288);
    await linha(antiga).click();
    await expect(caixa).toHaveAttribute("aria-checked", "false");
    await page.screenshot({ path: path.join(EVIDENCIA, "02-selecao.png"), animations: "disabled" });
    await page.getByTestId("concluir-selecao").click();
    await expect(caixa).toHaveCount(0);
  });
});
