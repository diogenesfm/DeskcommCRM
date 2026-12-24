import { z } from "zod";

const numero = z.coerce.number();

/** As linhas de `fn_gasto_de_ia_por_tipo`, da mais cara para a mais barata. */
export const gastoPorTipoSchema = z.array(
  z.object({
    purpose: z.string().nullable(),
    provider: z.string().nullable(),
    model: z.string().nullable(),
    chamadas: numero,
    falhas: numero,
    sem_custo: numero,
    input_tokens: numero,
    output_tokens: numero,
    custo_cents: numero,
  }),
);
export type GastoPorTipo = z.infer<typeof gastoPorTipoSchema>[number];
