import Link from "next/link";
import type { ReactNode } from "react";

import type { SecaoDoManual } from "@/lib/ajuda/manual";

const TRECHO = /(\*\*[^*]+\*\*|`[^`]+`|\[\[[^\]]+\]\]|\[[^\]]+\]\([^)\s]+\))/g;

/** Negrito, código e links de uma linha. O texto sai sempre como texto, nunca como HTML. */
function emLinha(texto: string): ReactNode[] {
  return texto.split(TRECHO).map((p, i) => {
    if (p.startsWith("**")) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (p.startsWith("`")) return <code key={i} className="rounded-sm bg-muted px-1">{p.slice(1, -1)}</code>;
    if (p.startsWith("[[")) {
      const [pagina, nome] = p.slice(2, -2).split("|");
      const alvo = pagina!.split("#")[0]!.split("/").pop()!;
      return <Link key={i} href={`/app/ajuda?manual=${encodeURIComponent(alvo)}`} className="text-primary underline">{nome ?? alvo}</Link>;
    }
    const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(p);
    if (link) return <a key={i} href={link[2]} target="_blank" rel="noopener noreferrer" className="text-primary underline">{link[1]}</a>;
    return p;
  });
}

function Texto({ texto }: { texto: string }) {
  return (
    <div className="flex flex-col gap-2 text-sm">
      {texto.split(/\r?\n/).map((linha, i) => {
        const l = linha.trim();
        if (!l || /^!\[/.test(l) || /^\|?[\s:|-]+\|?$/.test(l)) return null;
        const titulo = /^#{1,6}\s+(.*)$/.exec(l);
        if (titulo) return <h3 key={i} className="mt-2 font-semibold">{emLinha(titulo[1]!)}</h3>;
        const item = /^(?:[-*]|(\d+\.))\s+(.*)$/.exec(l);
        if (item) return <p key={i} className="pl-4">{item[1] ?? "•"} {emLinha(item[2]!)}</p>;
        if (l.startsWith("|")) return <p key={i}>{emLinha(l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()).join(" · "))}</p>;
        return <p key={i}>{emLinha(l.replace(/^>\s?(\[![a-z]+\]\s*)?/i, ""))}</p>;
      })}
    </div>
  );
}

export function PaginaDoManual({ pagina, secoes, voltar, vazia }: { pagina: string; secoes: SecaoDoManual[]; voltar: string; vazia: string }) {
  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto p-6">
      <header>
        <Link href="/app/ajuda" className="text-sm text-muted-foreground hover:underline">{voltar}</Link>
        <h1 className="text-2xl font-semibold tracking-tight">{pagina}</h1>
      </header>
      {secoes.length === 0 && <p className="text-sm text-muted-foreground">{vazia}</p>}
      <div className="flex max-w-3xl flex-col gap-6">
        {secoes.map((s) => (
          <section key={s.ordem} id={`secao-${s.ordem}`} className="scroll-mt-4">
            {s.secao !== pagina && <h2 className="mb-2 text-lg font-semibold">{s.secao}</h2>}
            <Texto texto={s.texto} />
          </section>
        ))}
      </div>
    </div>
  );
}
