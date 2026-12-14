import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { requireAuth } from "@/lib/auth/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/**
 * Destino da porta das permissões (`proxy.ts`) quando uma TELA é recusada.
 * Não é recurso da grade, então nunca é recusada ela mesma.
 */
export default async function SemAcessoPage({ searchParams }: { searchParams: Promise<{ motivo?: string }> }) {
  const user = await requireAuth();
  const idioma = user.idioma;
  const { motivo } = await searchParams;
  // Literais por ramo (o guarda de i18n não aceita chave em variável); são as
  // mesmas frases de lib/permissoes/porta.ts.
  const mensagem =
    motivo === "somente_leitura"
      ? traduzir("Você só pode ver este recurso.", idioma)
      : motivo === "permissoes_indisponiveis"
        ? traduzir("Não foi possível conferir suas permissões agora. Tente de novo em instantes.", idioma)
        : traduzir("Você não tem acesso a este recurso.", idioma);
  return (
    <main className="flex h-full items-center justify-center p-8">
      <Card className="w-full max-w-lg p-8 text-center">
        <h1 className="text-2xl font-semibold">{traduzir("Acesso negado", idioma)}</h1>
        <p className="mt-3 text-sm text-muted-foreground">{mensagem}</p>
        <p className="mt-2 text-sm text-muted-foreground">
          {traduzir("Se precisar deste recurso, fale com um Administrador da sua empresa.", idioma)}
        </p>
        <div className="mt-6 flex justify-center">
          <Button asChild>
            <Link href="/app">{traduzir("Voltar ao início", idioma)}</Link>
          </Button>
        </div>
      </Card>
    </main>
  );
}
