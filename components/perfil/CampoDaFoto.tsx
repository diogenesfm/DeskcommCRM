"use client";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { useUser } from "@/hooks/auth/AuthProvider";
import { iniciaisDoUsuario } from "@/lib/perfil/iniciais";

import { useFotoDoPerfil } from "./useFotoDoPerfil";

/** A foto no perfil: prévia, "Enviar foto" e "Remover". */
export function CampoDaFoto() {
  const t = useT();
  const user = useUser();
  const { escolher, remover, enviando, propsDaEntrada } = useFotoDoPerfil();

  return (
    <div className="space-y-2">
      <Label>{t("Foto")}</Label>
      <div className="flex items-center gap-4">
        <Avatar className="h-16 w-16">
          {user.avatar_url && <AvatarImage src={user.avatar_url} alt="" />}
          <AvatarFallback>{iniciaisDoUsuario(user.full_name, user.email)}</AvatarFallback>
        </Avatar>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={enviando} onClick={escolher}>
            {enviando ? t("Enviando…") : t("Enviar foto")}
          </Button>
          {user.avatar_url && (
            <Button type="button" variant="ghost" disabled={enviando} onClick={() => void remover()}>
              {t("Remover foto")}
            </Button>
          )}
        </div>
        <input {...propsDaEntrada} />
      </div>
      <p className="text-xs text-muted-foreground">
        {t("JPG ou PNG. A foto é cortada em quadrado pelo centro.")}
      </p>
    </div>
  );
}
