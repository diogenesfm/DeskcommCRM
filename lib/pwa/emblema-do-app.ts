/**
 * O número no ícone do app na barra de tarefas (Windows) e no dock/tela inicial.
 *
 * Usa a Badging API (`navigator.setAppBadge`), que só existe com o CRM
 * INSTALADO como app (PWA) num navegador que a implementa (Chrome e Edge no
 * Windows, macOS e Android). Fora disso as funções não fazem nada.
 *
 * A preferência é DO APARELHO (`localStorage`): quem usa o CRM em dois
 * computadores escolhe em cada um. Padrão: ligado.
 */
export const CHAVE_DO_EMBLEMA = "crm:emblema-nao-lidas";
export const EVENTO_DO_EMBLEMA = "crm:emblema-nao-lidas-mudou";

export function emblemaLigado(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(CHAVE_DO_EMBLEMA) !== "0";
  } catch {
    return true;
  }
}

export function gravarEmblemaLigado(ligado: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CHAVE_DO_EMBLEMA, ligado ? "1" : "0");
  } catch {
    // Armazenamento bloqueado: a escolha vale só até recarregar.
  }
  window.dispatchEvent(new Event(EVENTO_DO_EMBLEMA));
}

interface NavegadorComEmblema {
  setAppBadge?: (n?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
}

/** O navegador sabe pôr número no ícone? */
export function emblemaSuportado(): boolean {
  if (typeof navigator === "undefined") return false;
  return typeof (navigator as Navigator & NavegadorComEmblema).setAppBadge === "function";
}

/** Põe `quantidade` no ícone, ou limpa com 0 (ou com a preferência desligada). */
export function aplicarEmblema(quantidade: number, ligado: boolean): void {
  if (!emblemaSuportado()) return;
  const nav = navigator as Navigator & NavegadorComEmblema;
  const n = Math.max(0, Math.floor(quantidade));
  const acao = ligado && n > 0 ? nav.setAppBadge?.(n) : nav.clearAppBadge?.();
  void acao?.catch(() => {});
}
