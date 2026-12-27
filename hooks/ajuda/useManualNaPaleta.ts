"use client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { MINIMO_PARA_BUSCAR_NO_MANUAL, type AchadoNoManual } from "@/lib/ajuda/manual";
import { apiClient } from "@/lib/api/client";

const NADA: AchadoNoManual[] = [];

/** O que o manual tem sobre o termo. Falha vira lista vazia: a busca de telas continua valendo. */
export function useManualNaPaleta(termo: string): AchadoNoManual[] {
  const [parado, setParado] = useState("");
  useEffect(() => {
    const espera = setTimeout(() => setParado(termo.trim()), 300);
    return () => clearTimeout(espera);
  }, [termo]);
  const consulta = useQuery({
    queryKey: ["manual-na-paleta", parado],
    enabled: parado.length >= MINIMO_PARA_BUSCAR_NO_MANUAL && parado === termo.trim(),
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: ({ signal }) =>
      apiClient.get<{ data: AchadoNoManual[] }>(`/api/v1/ajuda/manual?${new URLSearchParams({ q: parado })}`, { signal }),
  });
  return parado === termo.trim() && parado.length >= MINIMO_PARA_BUSCAR_NO_MANUAL ? (consulta.data?.data ?? NADA) : NADA;
}
