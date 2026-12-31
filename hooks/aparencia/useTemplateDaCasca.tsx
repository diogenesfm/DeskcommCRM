"use client";

import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";

import { TEMPLATE_ELEMENTAL } from "@/lib/aparencia/montagem";

/**
 * Qual template está pintando a casca AGORA.
 *
 * O servidor entrega o que está salvo (sem piscar na primeira pintura); no
 * navegador vale o atributo do marcador `[data-marca-org]`, que a prévia da
 * tela Aparência troca sem gravar. Sem marcador (testes, telas fora de `/app`)
 * vale o do servidor, e sem provedor é `null`: a casca de fábrica.
 */
const TemplateSalvo = createContext<string | null>(null);

export function ProvedorDoTemplateDaCasca({ template, children }: { template: string | null; children: ReactNode }) {
  return <TemplateSalvo.Provider value={template}>{children}</TemplateSalvo.Provider>;
}

const marcador = () => document.querySelector("[data-marca-org]");

function observar(avisar: () => void) {
  const el = marcador();
  if (!el) return () => {};
  const o = new MutationObserver(avisar);
  o.observe(el, { attributes: true, attributeFilter: ["data-aparencia"] });
  return () => o.disconnect();
}

export function useTemplateDaCasca(): string | null {
  const salvo = useContext(TemplateSalvo);
  return useSyncExternalStore(
    observar,
    () => {
      const el = marcador();
      return el ? el.getAttribute("data-aparencia") : salvo;
    },
    () => salvo,
  );
}

/** A casca está montada como a do Elemental Clinic? */
export function useMontagemElemental(): boolean {
  return useTemplateDaCasca() === TEMPLATE_ELEMENTAL;
}
