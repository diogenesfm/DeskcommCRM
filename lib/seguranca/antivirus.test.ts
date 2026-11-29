import { createServer, type Server } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ambiente = vi.hoisted(() => ({ CLAMAV_URL: "" }));
vi.mock("@/lib/env", () => ({ env: ambiente }));

import {
  AntivirusIndisponivel,
  antivirusConfigurado,
  antivirusResponde,
  programaExecutavel,
  textoDoBloqueio,
  varrerComClamav,
  verificarArquivo,
} from "./antivirus";

/** A assinatura de teste EICAR: todo antivírus a reconhece, e ela não faz nada. */
const EICAR = Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*", "latin1");

/**
 * Um clamd de mentira, com o protocolo de verdade (INSTREAM em blocos com o
 * tamanho na frente, terminado por bloco vazio). Responde FOUND quando o
 * arquivo traz a EICAR, e pode responder outra coisa para os casos de erro.
 */
function clamdFalso(resposta?: (dados: Buffer) => string): Promise<{ servidor: Server; porta: number; recebidos: Buffer[] }> {
  const recebidos: Buffer[] = [];
  const servidor = createServer((socket) => {
    let buf = Buffer.alloc(0);
    let comando: string | null = null;
    const partes: Buffer[] = [];
    socket.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      if (comando === null) {
        const fim = buf.indexOf(0);
        if (fim < 0) return;
        comando = buf.subarray(0, fim).toString();
        buf = buf.subarray(fim + 1);
        if (comando === "zPING") {
          socket.end("PONG\0");
          return;
        }
      }
      while (buf.length >= 4) {
        const n = buf.readUInt32BE(0);
        if (n === 0) {
          const arquivo = Buffer.concat(partes);
          recebidos.push(arquivo);
          const texto = resposta
            ? resposta(arquivo)
            : arquivo.includes(EICAR)
              ? "stream: Eicar-Test-Signature FOUND"
              : "stream: OK";
          socket.end(`${texto}\0`);
          return;
        }
        if (buf.length < 4 + n) return;
        partes.push(buf.subarray(4, 4 + n));
        buf = buf.subarray(4 + n);
      }
    });
  });
  return new Promise((ok) => servidor.listen(0, "127.0.0.1", () => {
    const endereco = servidor.address();
    ok({ servidor, porta: typeof endereco === "object" && endereco ? endereco.port : 0, recebidos });
  }));
}

let aberto: Server | null = null;
beforeEach(() => {
  ambiente.CLAMAV_URL = "";
});
afterEach(async () => {
  if (aberto) await new Promise((ok) => aberto!.close(() => ok(null)));
  aberto = null;
});

describe("programaExecutavel: pelos bytes, não pelo nome", () => {
  it("⭐ um .exe renomeado para .pdf continua sendo programa", () => {
    expect(programaExecutavel(Buffer.from("MZ\x90\x00", "latin1"), "boleto.pdf")).toMatch(/Windows/);
  });

  it("ELF e Mach-O", () => {
    expect(programaExecutavel(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]))).toMatch(/Linux/);
    expect(programaExecutavel(Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 7, 0]))).toMatch(/macOS/);
  });

  it("pela extensão, mesmo com bytes inocentes", () => {
    expect(programaExecutavel(Buffer.from("echo oi"), "instalar.BAT")).toMatch(/\.bat/);
    expect(programaExecutavel(Buffer.from("x"), "fatura.pdf.js")).toMatch(/\.js/);
  });

  it("PDF, imagem, áudio e texto passam", () => {
    expect(programaExecutavel(Buffer.from("%PDF-1.7"), "contrato.pdf")).toBeNull();
    expect(programaExecutavel(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), "foto.jpg")).toBeNull();
    expect(programaExecutavel(Buffer.from("OggS"), null)).toBeNull();
    expect(programaExecutavel(Buffer.from("M"), "nota.txt")).toBeNull();
  });
});

describe("verificarArquivo", () => {
  it("sem ClamAV configurado: só a barreira de executável, e diz que não verificou", async () => {
    expect(antivirusConfigurado()).toBe(false);
    expect(await verificarArquivo(Buffer.from("%PDF-1.7"))).toEqual({ situacao: "limpo", verificado: false });
    expect(await verificarArquivo(Buffer.from("MZ"))).toMatchObject({ situacao: "bloqueado", motivo: "executavel" });
  });

  it("CLAMAV_URL=off desliga o ClamAV", () => {
    ambiente.CLAMAV_URL = "off";
    expect(antivirusConfigurado()).toBe(false);
  });

  it("⭐ com o clamd: o arquivo limpo passa, verificado", async () => {
    const { servidor, porta, recebidos } = await clamdFalso();
    aberto = servidor;
    ambiente.CLAMAV_URL = `tcp://127.0.0.1:${porta}`;
    const arquivo = Buffer.alloc(200_000, 7); // maior que um bloco: o envio em pedaços é exercitado
    expect(await verificarArquivo(arquivo)).toEqual({ situacao: "limpo", verificado: true });
    expect(recebidos[0]?.equals(arquivo)).toBe(true);
  });

  it("⭐ com o clamd: a EICAR é bloqueada, com a assinatura", async () => {
    const { servidor, porta } = await clamdFalso();
    aberto = servidor;
    ambiente.CLAMAV_URL = `tcp://127.0.0.1:${porta}`;
    const r = await verificarArquivo(Buffer.concat([Buffer.from("cabeçalho "), EICAR]));
    expect(r).toEqual({ situacao: "bloqueado", motivo: "virus", detalhe: "Eicar-Test-Signature" });
    if (r.situacao === "bloqueado") expect(textoDoBloqueio(r)).toBe("Arquivo bloqueado pelo antivírus (Eicar-Test-Signature).");
  });

  it("⭐ clamd fora do ar: LANÇA (falha fechada), nunca diz limpo", async () => {
    ambiente.CLAMAV_URL = "tcp://127.0.0.1:1";
    await expect(verificarArquivo(Buffer.from("%PDF-1.7"))).rejects.toBeInstanceOf(AntivirusIndisponivel);
  });

  it("⭐ arquivo acima do limite do clamd: a resposta de erro também é falha fechada", async () => {
    const { servidor, porta } = await clamdFalso(() => "INSTREAM size limit exceeded. ERROR");
    aberto = servidor;
    ambiente.CLAMAV_URL = `tcp://127.0.0.1:${porta}`;
    await expect(verificarArquivo(Buffer.from("grande"))).rejects.toBeInstanceOf(AntivirusIndisponivel);
  });

  it("o executável é barrado antes de gastar a varredura", async () => {
    const varrer = vi.fn(varrerComClamav);
    ambiente.CLAMAV_URL = "tcp://127.0.0.1:1";
    expect(await verificarArquivo(Buffer.from("MZ"), { nome: "a.pdf" }, varrer)).toMatchObject({ motivo: "executavel" });
    expect(varrer).not.toHaveBeenCalled();
  });
});

describe("antivirusResponde", () => {
  it("PING/PONG; sem ClamAV, null; fora do ar, false", async () => {
    expect(await antivirusResponde()).toBeNull();
    const { servidor, porta } = await clamdFalso();
    aberto = servidor;
    ambiente.CLAMAV_URL = `tcp://127.0.0.1:${porta}`;
    expect(await antivirusResponde()).toBe(true);
    ambiente.CLAMAV_URL = "tcp://127.0.0.1:1";
    expect(await antivirusResponde()).toBe(false);
  });
});
