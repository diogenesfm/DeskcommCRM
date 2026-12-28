/** Nome e linha dos módulos por tipo de negócio. Puro: a tela do interruptor é de cliente. */
import type { FuncaoDeNegocio, ModuloDeNegocio } from "@/lib/instalacao/modulos-de-negocio";

export const TEXTO_DE_NEGOCIO: Record<ModuloDeNegocio | FuncaoDeNegocio, { nome: string; oQueFaz: string }> = {
  gestao_clinica: { nome: "Gestão de Clínica", oQueFaz: "Ferramentas para clínicas, integradas ao Elemental Clinic." },
  agenda_da_clinica: {
    nome: "Agenda com o Elemental Clinic",
    oQueFaz: "As consultas marcadas em um sistema aparecem no outro.",
  },
  fornecedores_da_clinica: {
    nome: "Fornecedores no Elemental Clinic",
    oQueFaz: "Quem está na categoria Fornecedor aqui entra na tela Fornecedores de lá.",
  },
  assistencia_tecnica: { nome: "Assistência Técnica", oQueFaz: "Ferramentas para quem conserta equipamentos e vende licenças." },
  renovacoes: {
    nome: "Renovações",
    oQueFaz: "Licenças e assinaturas vendidas que estão para vencer, com a mensagem de renovação pronta.",
  },
  programas: {
    nome: "Lista de programas",
    oQueFaz: "O que a empresa instala, com versões e valor, e o pedido do que ainda não está na lista.",
  },
};
