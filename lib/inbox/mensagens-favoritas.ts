/** Uma mensagem com a estrela de quem está olhando (docs/specs/acoes-da-mensagem.md). */
export interface MensagemFavorita {
  id: string;
  sent_at: string;
  direction: "inbound" | "outbound";
  type: string;
  /** Vazio em mídia sem legenda: a tela mostra o nome do tipo. */
  body: string;
}
