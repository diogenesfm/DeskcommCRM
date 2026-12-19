/**
 * O TOCADOR que sobrevive à troca de conversa.
 *
 * Cada balão toca o próprio `<audio>`. Este módulo tem UM elemento a mais, fora da
 * página, que assume em dois casos: o balão saiu da tela tocando (a pessoa abriu
 * outra conversa) e o próximo áudio da sequência. Enquanto ele toca, o balão do
 * mesmo áudio, se estiver na tela, é só o controle dele; se não estiver, quem
 * controla é a barra (`components/inbox/media/BarraDeAudio.tsx`).
 *
 * Só em memória: o áudio do cliente não é guardado no aparelho (D4 da ADR-0006).
 */
import { mediaSrc } from "@/components/inbox/media/media-utils";

export interface AudioNaFila {
  id: string;
  conversationId: string;
  mime: string | null;
}

export interface EstadoDoTocador extends AudioNaFila {
  tocando: boolean;
  tempo: number;
  duracao: number;
  velocidade: number;
}

const CHAVE_DA_SEQUENCIA = "crm:audios-em-sequencia";

let elemento: HTMLAudioElement | null = null;
let estado: EstadoDoTocador | null = null;
let blob: string | null = null;
let sequencia: boolean | null = null;
let proximo: (atual: AudioNaFila) => AudioNaFila | null = () => null;
/** Quem está tocando num balão agora: só um áudio por vez. */
let local: { id: string; pausar: () => void } | null = null;
const naTela = new Map<string, number>();
const ouvintes = new Set<() => void>();

const avisar = () => ouvintes.forEach((f) => f());
const mudar = (parte: Partial<EstadoDoTocador>) => {
  if (!estado) return;
  estado = { ...estado, ...parte };
  avisar();
};

export function inscrever(f: () => void): () => void {
  ouvintes.add(f);
  return () => ouvintes.delete(f);
}

export const lerEstado = (): EstadoDoTocador | null => estado;
/** O áudio do tocador não tem balão na tela: é quando a barra aparece. */
export const semBalaoNaTela = (): EstadoDoTocador | null => (estado && !naTela.has(estado.id) ? estado : null);

export function registrarBalao(id: string): () => void {
  naTela.set(id, (naTela.get(id) ?? 0) + 1);
  avisar();
  return () => {
    const n = (naTela.get(id) ?? 1) - 1;
    if (n > 0) naTela.set(id, n);
    else naTela.delete(id);
    avisar();
  };
}

export function sequenciaLigada(): boolean {
  if (sequencia === null) {
    try {
      sequencia = window.localStorage.getItem(CHAVE_DA_SEQUENCIA) !== "nao";
    } catch {
      sequencia = true;
    }
  }
  return sequencia;
}

export function definirSequencia(ligada: boolean): void {
  sequencia = ligada;
  try {
    window.localStorage.setItem(CHAVE_DA_SEQUENCIA, ligada ? "sim" : "nao");
  } catch {
    // Navegador sem armazenamento: vale até recarregar a página.
  }
  avisar();
}

/** Quem conhece as mensagens da conversa (a barra) diz qual é o próximo áudio. */
export function definirProximo(f: typeof proximo): () => void {
  proximo = f;
  return () => {
    if (proximo === f) proximo = () => null;
  };
}

function soltarBlob(): void {
  if (blob) URL.revokeObjectURL(blob);
  blob = null;
}

function obterElemento(): HTMLAudioElement {
  if (elemento) return elemento;
  const el = document.createElement("audio");
  el.addEventListener("timeupdate", () => mudar({ tempo: el.currentTime }));
  for (const evento of ["loadedmetadata", "durationchange"]) {
    el.addEventListener(evento, () => mudar({ duracao: Number.isFinite(el.duration) ? el.duration : 0 }));
  }
  el.addEventListener("pause", () => mudar({ tocando: false }));
  el.addEventListener("playing", () => mudar({ tocando: true }));
  el.addEventListener("ended", () => {
    if (estado) terminou(estado, estado.velocidade);
  });
  el.addEventListener("error", () => {
    // O formato pode ser o que este aparelho não toca: tenta a cópia em AAC uma vez.
    if (estado && !blob) void tocarConvertido(estado);
    else parar();
  });
  elemento = el;
  return el;
}

function carregar(src: string, inicio: number): void {
  const el = obterElemento();
  el.src = src;
  const velocidade = estado?.velocidade ?? 1;
  el.defaultPlaybackRate = velocidade;
  el.playbackRate = velocidade;
  if (inicio > 0) {
    el.addEventListener("loadedmetadata", () => { el.currentTime = inicio; }, { once: true });
  }
  Promise.resolve(el.play()).catch(() => mudar({ tocando: false }));
}

async function tocarConvertido(item: AudioNaFila): Promise<void> {
  try {
    const r = await fetch(`${mediaSrc(item.id)}?formato=aac`, { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    const dados = await r.blob();
    if (estado?.id !== item.id) return;
    blob = URL.createObjectURL(dados);
    carregar(blob, 0);
  } catch {
    if (estado?.id === item.id) parar();
  }
}

/**
 * O tocador assume `item`. `src` é o endereço que o balão já tocava (pode ser o
 * `blob:` da versão convertida, que passa a ser solto daqui).
 */
export function assumir(
  item: AudioNaFila,
  opcoes: { src?: string; inicio?: number; duracao?: number; velocidade?: number } = {},
): void {
  local?.pausar();
  local = null;
  soltarBlob();
  estado = {
    id: item.id,
    conversationId: item.conversationId,
    mime: item.mime,
    tocando: true,
    tempo: opcoes.inicio ?? 0,
    duracao: opcoes.duracao ?? 0,
    velocidade: opcoes.velocidade ?? 1,
  };
  avisar();
  if (opcoes.src?.startsWith("blob:")) blob = opcoes.src;
  const el = obterElemento();
  if (!opcoes.src && item.mime && el.canPlayType(item.mime) === "") {
    el.pause();
    void tocarConvertido(item);
    return;
  }
  carregar(opcoes.src ?? mediaSrc(item.id), opcoes.inicio ?? 0);
}

/** Um áudio chegou ao fim: segue a sequência, ou para. */
export function terminou(item: AudioNaFila, velocidade: number): void {
  if (local?.id === item.id) local = null;
  const seguinte = sequenciaLigada() ? proximo(item) : null;
  if (seguinte) assumir(seguinte, { velocidade });
  else if (estado?.id === item.id) parar();
}

export function parar(): void {
  if (!estado) return;
  estado = null;
  elemento?.pause();
  elemento?.removeAttribute("src");
  soltarBlob();
  avisar();
}

export function alternar(): void {
  if (!estado || !elemento) return;
  if (estado.tocando) elemento.pause();
  else Promise.resolve(elemento.play()).catch(() => mudar({ tocando: false }));
}

export function buscar(tempo: number): void {
  if (elemento) elemento.currentTime = tempo;
  mudar({ tempo });
}

export function definirVelocidade(velocidade: number): void {
  if (elemento) elemento.playbackRate = velocidade;
  mudar({ velocidade });
}

/** Um balão começou a tocar o próprio `<audio>`: os outros param. */
export function tocandoNoBalao(id: string, pausar: () => void): void {
  if (local && local.id !== id) local.pausar();
  local = { id, pausar };
  parar();
}

/** Dentro do toque da pessoa: o iPhone só deixa tocar depois um elemento já usado num gesto. */
export function prepararNoGesto(): void {
  if (elemento) return;
  Promise.resolve(obterElemento().play()).catch(() => {});
}
