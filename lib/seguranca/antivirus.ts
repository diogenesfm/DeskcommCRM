/**
 * ANTIVÍRUS E TIPO REAL DO ARQUIVO — toda mídia que entra no sistema passa aqui.
 *
 * O que entra: a mídia que o cliente manda pelo canal (worker de persistência e
 * o repasse direto ao navegador, antes de persistir) e o que a equipe sobe
 * (mídia da conversa, de nota, anexo de negócio, mídia de modelo, arquivo da
 * base de conhecimento). Desenho em docs/specs/antivirus-na-midia.md.
 *
 * Duas barreiras, nesta ordem:
 *
 * 1. PROGRAMA EXECUTÁVEL, pelos primeiros bytes (não pelo nome nem pelo tipo
 *    declarado, que quem manda escolhe) e pela extensão do nome. Um `.exe`
 *    renomeado para `.pdf` continua começando com `MZ`.
 * 2. VÍRUS, pelo ClamAV (`clamd`, protocolo INSTREAM, sem dependência externa).
 *
 * FALHA FECHADA: com o antivírus configurado e fora do ar, `verificarArquivo`
 * LANÇA `AntivirusIndisponivel` — quem chama não libera o arquivo (o worker
 * tenta de novo depois; a rota responde 503). Sem `CLAMAV_URL` (instalação que
 * não sobe o ClamAV), só a barreira 1 vale e o resultado diz `verificado:
 * false`, para a tela e a auditoria saberem.
 */
import { connect } from "node:net";

import { env } from "@/lib/env";

export type ResultadoDaVerificacao =
  | { situacao: "limpo"; verificado: boolean }
  | { situacao: "bloqueado"; motivo: "virus" | "executavel"; detalhe: string };

export class AntivirusIndisponivel extends Error {
  constructor(motivo: string) {
    super(`antivírus indisponível: ${motivo}`);
    this.name = "AntivirusIndisponivel";
  }
}

/** Extensões de programa e de script que o Windows executa ao abrir. */
const EXTENSOES_EXECUTAVEIS = new Set([
  "exe", "scr", "com", "pif", "bat", "cmd", "msi", "msp", "hta", "cpl", "jar",
  "vbs", "vbe", "js", "jse", "wsf", "wsh", "ps1", "psm1", "lnk", "reg", "dll", "sys",
]);

/**
 * O arquivo é um programa? Pelos primeiros bytes (PE do Windows, ELF do Linux,
 * Mach-O do macOS) ou pela extensão do nome. Devolve o porquê, ou `null`.
 */
export function programaExecutavel(dados: Uint8Array, nome?: string | null): string | null {
  const b = dados;
  if (b.length >= 2 && b[0] === 0x4d && b[1] === 0x5a) return "programa do Windows (MZ)";
  if (b.length >= 4 && b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46) return "programa do Linux (ELF)";
  if (b.length >= 4) {
    const m = ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0;
    // Mach-O 32/64 bits nas duas ordens de bytes. 0xCAFEBABE fica de fora de
    // propósito: é também o começo de todo .class Java, e o .jar já cai pela
    // extensão.
    if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(m)) return "programa do macOS (Mach-O)";
  }
  const extensao = nome?.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (extensao && EXTENSOES_EXECUTAVEIS.has(extensao)) return `arquivo executável (.${extensao})`;
  return null;
}

/** O `clamd` configurado, ou `null` quando a instalação não sobe o ClamAV. */
function enderecoDoClamav(): { host: string; port: number } | null {
  const bruto = env.CLAMAV_URL?.trim();
  // `off`: o operador decidiu não subir o ClamAV (o Compose usa o serviço por
  // padrão quando a variável está vazia).
  if (!bruto || /^(off|desligado|false|0)$/i.test(bruto)) return null;
  const url = new URL(bruto.replace(/^tcp:\/\//, "http://"));
  return { host: url.hostname, port: Number(url.port || 3310) };
}

export function antivirusConfigurado(): boolean {
  return enderecoDoClamav() !== null;
}

/** Tempo máximo de uma varredura: um PDF de 100 MB leva alguns segundos. */
const TEMPO_MAXIMO_MS = 120_000;
const BLOCO = 64 * 1024;

/** Fala INSTREAM com o clamd. Erro de rede, tempo esgotado ou resposta estranha LANÇAM. */
export async function varrerComClamav(
  dados: Uint8Array,
  endereco: { host: string; port: number },
): Promise<{ limpo: true } | { limpo: false; assinatura: string }> {
  const resposta = await new Promise<string>((resolver, rejeitar) => {
    const socket = connect(endereco);
    let texto = "";
    socket.setTimeout(TEMPO_MAXIMO_MS, () => socket.destroy(new Error("sem resposta")));
    socket.on("error", rejeitar);
    socket.on("data", (d) => {
      texto += d.toString("utf8");
    });
    socket.on("end", () => resolver(texto));
    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      for (let i = 0; i < dados.length; i += BLOCO) {
        const parte = dados.subarray(i, i + BLOCO);
        const tamanho = Buffer.alloc(4);
        tamanho.writeUInt32BE(parte.length);
        socket.write(tamanho);
        socket.write(parte);
      }
      socket.write(Buffer.alloc(4));
    });
  });
  const linha = resposta.replace(/\0/g, "").trim();
  if (/\bOK$/.test(linha)) return { limpo: true };
  const achado = /: (.+) FOUND$/.exec(linha);
  if (achado) return { limpo: false, assinatura: achado[1] ?? "desconhecida" };
  // "INSTREAM size limit exceeded", "ERROR" etc.: não dá para dizer que está limpo.
  throw new Error(`resposta inesperada: ${linha.slice(0, 120)}`);
}

/**
 * A verificação inteira. Bloqueado → quem chama recusa o arquivo (e não o
 * grava). Limpo → segue. Antivírus configurado e fora do ar → LANÇA.
 */
export async function verificarArquivo(
  dados: Uint8Array,
  opcoes: { nome?: string | null } = {},
  varrer: typeof varrerComClamav = varrerComClamav,
): Promise<ResultadoDaVerificacao> {
  const executavel = programaExecutavel(dados, opcoes.nome);
  if (executavel) return { situacao: "bloqueado", motivo: "executavel", detalhe: executavel };
  const endereco = enderecoDoClamav();
  if (!endereco) return { situacao: "limpo", verificado: false };
  let r: Awaited<ReturnType<typeof varrerComClamav>>;
  try {
    r = await varrer(dados, endereco);
  } catch (err) {
    throw new AntivirusIndisponivel(err instanceof Error ? err.message : String(err));
  }
  if (!r.limpo) return { situacao: "bloqueado", motivo: "virus", detalhe: r.assinatura };
  return { situacao: "limpo", verificado: true };
}

/** O texto que a pessoa lê quando o arquivo é recusado. */
export function textoDoBloqueio(r: Extract<ResultadoDaVerificacao, { situacao: "bloqueado" }>): string {
  return r.motivo === "virus"
    ? `Arquivo bloqueado pelo antivírus (${r.detalhe}).`
    : `Arquivo bloqueado: ${r.detalhe} não é aceito.`;
}

/** O clamd responde? Para a página de saúde. Sem ClamAV configurado, `null`. */
export async function antivirusResponde(): Promise<boolean | null> {
  const endereco = enderecoDoClamav();
  if (!endereco) return null;
  return new Promise((resolver) => {
    const socket = connect(endereco);
    socket.setTimeout(3000, () => {
      socket.destroy();
      resolver(false);
    });
    socket.on("error", () => resolver(false));
    socket.on("data", (d) => {
      resolver(d.toString().includes("PONG"));
      socket.end();
    });
    socket.on("connect", () => socket.write("zPING\0"));
  });
}
