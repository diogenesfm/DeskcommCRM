/**
 * CONVERSAS DIÁRIAS PELA TELA (docs/specs/conversas-diarias.md): o administrador
 * liga a contagem, recalcula o mês, lê os números, abre quem trocou de número,
 * anota o Instagram e exporta o CSV.
 *
 * A semente é de mensagens cruas (service role) em dias passados: nenhuma rota
 * de produto cria conversa com data de ontem. A contagem em si é do produto.
 */
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { lerCreds, loginComoAdmin, semearCredenciais } from "./helpers/login-admin";
import { test } from "./helpers/test";
import { admin, creds, expect, transbordoDaPagina } from "./qa-l12-comum";

const EVIDENCIA = path.join(process.cwd(), "evidence/conversas-diarias");
const DIAS = 34;
const MARCA = `CD ${randomUUID().slice(0, 6)}`;
const P = randomUUID();
const F = randomUUID();
const contatos: Record<string, unknown>[] = [];
const conversas: Record<string, unknown>[] = [];
const mensagens: Record<string, unknown>[] = [];
let org = "";
let settingsDeAntes: unknown = null;

/** O dia de `n` dias atrás em São Paulo, às `hora`. */
function em(n: number, hora: string): string {
  const dia = new Date(Date.now() - 3 * 3_600_000 - n * 86_400_000).toISOString().slice(0, 10);
  return new Date(`${dia}T${hora}:00-03:00`).toISOString();
}

function novoContato(nome: string): string {
  const id = randomUUID();
  const fone = `+5562${String(900_000_000 + Math.floor(Math.random() * 99_999_999))}`;
  contatos.push({ id, organization_id: org, name: `${MARCA} ${nome}`, phone_number: fone });
  return id;
}

function novaConversa(contato: string, sessao: string, quando: string): string {
  const id = randomUUID();
  conversas.push({
    id, organization_id: org, contact_id: contato, channel_session_id: sessao, status: "open",
    channel: "whatsapp", created_at: quando, last_message_at: quando,
  });
  return id;
}

function fala(conversa: string, contato: string, sessao: string, de: "cliente" | "nos", quando: string): void {
  mensagens.push({
    organization_id: org, conversation_id: conversa, contact_id: contato, channel_session_id: sessao, type: "text",
    direction: de === "cliente" ? "inbound" : "outbound", status: "delivered",
    sent_via: de === "cliente" ? "external_device" : "crm", body: "teste", sent_at: quando,
  });
}

async function gravar(tabela: string, linhas: Record<string, unknown>[]): Promise<void> {
  for (let i = 0; i < linhas.length; i += 100) {
    const { error } = await admin.from(tabela).insert(linhas.slice(i, i + 100));
    expect(error, tabela).toBeNull();
  }
}

test.describe("Conversas diárias, pela tela", () => {
  test.describe.configure({ timeout: 240_000 });

  test.beforeAll(async () => {
    semearCredenciais();
    org = creds().org_id;
    const { data } = await admin.from("organizations").select("settings").eq("id", org).single();
    settingsDeAntes = (data as { settings: unknown }).settings;
    await gravar("channel_sessions", [
      { id: P, organization_id: org, waha_session_name: `cd-${P}`, display_name: "Elementus – Principal", phone_number: "+5562933330001", status: "WORKING", webhook_secret_encrypted: "\\x00" },
      { id: F, organization_id: org, waha_session_name: `cd-${F}`, display_name: "Filipi – Elementus", phone_number: "+5562933330002", status: "WORKING", webhook_secret_encrypted: "\\x00" },
    ]);
    for (let n = DIAS; n >= 1; n--) {
      const quantas = 5 + ((n * 7) % 9);
      for (let i = 0; i < quantas; i++) {
        const sessao = i % 5 === 4 ? F : P;
        const c = novoContato(`${n}-${i}`);
        const v = novaConversa(c, sessao, em(n, "09:00"));
        // Um terço começa por nós; no dia de ontem ninguém é respondido.
        if (i % 3 === 2) fala(v, c, sessao, "nos", em(n, "08:30"));
        fala(v, c, sessao, "cliente", em(n, "09:00"));
        if (n !== 1 && i % 4 !== 3) fala(v, c, sessao, "nos", em(n, "09:20"));
      }
    }
    // Falava no Principal há dez dias e ontem escreveu no do Filipi.
    const trocou = novoContato("Trocou de número");
    fala(novaConversa(trocou, P, em(10, "10:00")), trocou, P, "cliente", em(10, "10:00"));
    fala(novaConversa(trocou, F, em(1, "10:00")), trocou, F, "cliente", em(1, "10:00"));
    await gravar("contacts", contatos);
    await gravar("conversations", conversas);
    await gravar("messages", mensagens);
  });

  test.afterAll(async () => {
    await admin.from("conversas_diarias").delete().eq("organization_id", org);
    await admin.from("messages").delete().in("channel_session_id", [P, F]);
    await admin.from("conversations").delete().in("channel_session_id", [P, F]);
    await admin.from("contacts").delete().eq("organization_id", org).like("name", `${MARCA}%`);
    const { error } = await admin.from("channel_sessions").delete().in("id", [P, F]);
    expect(error).toBeNull();
    await admin.from("organizations").update({ settings: settingsDeAntes }).eq("id", org);
  });

  test("ligar, recalcular, ler, anotar e exportar", async ({ page }) => {
    fs.mkdirSync(EVIDENCIA, { recursive: true });
    const foto = (nome: string) =>
      page.screenshot({ path: path.join(EVIDENCIA, `${nome}.png`), fullPage: true, animations: "disabled" });

    await page.setViewportSize({ width: 1440, height: 2400 });
    await loginComoAdmin(page, lerCreds());
    await page.goto("/app/conversas-diarias");
    await expect(page.getByTestId("metrica-desligada")).toBeVisible();

    await page.getByLabel("Contar as conversas todo dia").check();
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.getByTestId("metrica-desligada")).toBeHidden();

    await page.getByRole("button", { name: "Recalcular", exact: true }).click();
    await expect(page.getByText(/Dias recalculados: \d+/)).toBeVisible({ timeout: 120_000 });
    const aguardando = page.getByTestId("cartao-aguardando_atendimento");
    await expect(aguardando).toHaveAttribute("data-alerta", "true");
    await expect(page.getByTestId("tabela-diaria").getByRole("row")).toHaveCount(31);

    await page.getByRole("button", { name: "Trocaram de número" }).click();
    const lista = page.getByTestId("lista-do-dia");
    await expect(lista.getByRole("link", { name: `${MARCA} Trocou de número` })).toBeVisible();
    await expect(lista).toContainText("Elementus – Principal → Filipi – Elementus");

    const instagram = page.getByTestId("tabela-diaria").getByLabel(/^Instagram/).nth(1);
    await instagram.fill("7");
    const gravou = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/conversas-diarias/"));
    await instagram.press("Enter");
    expect((await gravou).ok()).toBe(true);
    await page.reload();
    await expect(page.getByTestId("tabela-diaria").getByLabel(/^Instagram/).nth(1)).toHaveValue("7");
    await page.waitForTimeout(800); // entrada do gráfico
    await foto("tela-clara");

    const hoje = em(0, "12:00").slice(0, 10);
    const csv = await page.request.get(`/api/v1/conversas-diarias/exportar?de=${em(5, "12:00").slice(0, 10)}&ate=${hoje}`);
    expect(csv.ok()).toBe(true);
    const linhas = (await csv.text()).replace("\uFEFF", "").trim().split(/\r?\n/);
    expect(linhas[0]).toBe(
      "dia,dia_semana,conversas,principal,filipi,instagram,novos_no_dia,aguardando_atendimento,em_followup,fechados,hora_contagem,parcial,fonte",
    );
    expect(linhas).toHaveLength(7);

    await page.emulateMedia({ colorScheme: "dark" });
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await foto("tela-escura");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(page.getByTestId("tabela-diaria")).toBeVisible();
    expect((await transbordoDaPagina(page)).transborda).toBe(false);
    await page.waitForTimeout(800);
    await foto("celular");
  });
});
