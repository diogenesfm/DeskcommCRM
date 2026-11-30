/** As iniciais que aparecem no lugar da foto: duas palavras do nome, ou o começo do e-mail. */
export function iniciaisDoUsuario(nome: string | null, email: string): string {
  if (nome && nome.trim()) {
    return nome
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0])
      .join("")
      .toUpperCase();
  }
  return email.slice(0, 2).toUpperCase();
}
