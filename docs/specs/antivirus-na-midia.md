# Antivírus na mídia

Estado: **entregue** (fork `diogenesfm/DeskcommCRM`, branch `fix/antivirus-na-midia`).

## O que se quer

Nenhum arquivo entra no sistema sem exame: nem o que o cliente manda pelo canal, nem o que a equipe sobe. Arquivo com vírus ou programa executável é recusado e **nunca** chega ao Storage, à tela nem ao cliente.

## As duas barreiras

1. **Programa executável**, pelos primeiros bytes e pela extensão do nome (`lib/seguranca/antivirus.ts`, `programaExecutavel`).
   - Bytes: PE do Windows (`MZ`), ELF do Linux, Mach-O do macOS. O tipo declarado e o nome são escolha de quem manda, então um `.exe` renomeado para `.pdf` continua começando com `MZ`.
   - Extensão: `exe`, `scr`, `bat`, `cmd`, `msi`, `js`, `vbs`, `ps1`, `jar`, `lnk` e outras que o Windows executa ao abrir.
   - Vale **mesmo sem ClamAV**.
2. **Vírus**, pelo ClamAV (`clamd`, protocolo INSTREAM, sem dependência externa), quando `CLAMAV_URL` aponta para ele.

**Falha fechada:** com o ClamAV configurado e fora do ar (ou respondendo erro, como arquivo acima do limite), o arquivo **não** é liberado. A função lança `AntivirusIndisponivel`, e quem chama decide como esperar.

## Onde a varredura entra

| Caminho | Bloqueado | Antivírus fora do ar |
| --- | --- | --- |
| Mídia recebida do cliente (`workers/media-persist-worker.ts`), antes do Storage | não grava; `metadata.media_status = "blocked"`, `media_bloqueio {motivo, detalhe}`, `media_url = null`; a derivação (IA) não é pedida | nova tentativa no próximo tique; na última, `media_status = "failed"` com o motivo, sem gravar |
| Repasse direto ao navegador antes da persistência (`GET /api/v1/messages/:id/media`, inclusive a conversão de áudio) | 410 `media_blocked` | 503 `antivirus_indisponivel` |
| Mídia já bloqueada, pela mesma rota | 410 `media_blocked`, sem buscar nada | — |
| Mídia que a equipe manda na conversa, mídia de nota, anexo de negócio, mídia de modelo de mensagem, arquivo da base de conhecimento da IA (`lib/seguranca/recusa-de-arquivo.ts`) | 422 `arquivo_bloqueado` | 503 `antivirus_indisponivel` |
| Imagem que o agente de IA baixa da internet (`guardarImagemNaConversa`) | `bloqueado_pelo_antivirus` | `antivirus_indisponivel` |

Na conversa, a bolha da mídia bloqueada mostra **"Arquivo bloqueado pelo antivírus."** (ou "programas executáveis não são aceitos"), no mesmo componente do aviso de mídia expirada.

## Instalação

- `docker-compose.prod.yml` e `docker-compose.local.yml` sobem o serviço `clamav` (`clamav/clamav:1.5.4-debian13-slim`), com as assinaturas num volume (`clamav-db`).
- `CLAMAV_URL` vazio aponta para ele (`tcp://clamav:3310`). `CLAMAV_URL=off` desliga o ClamAV, e aí vale só a barreira de executável.
- Os limites do `clamd` sobem para 110 MB por arquivo (`CLAMD_CONF_StreamMaxLength`), porque o WhatsApp manda documento de até 100 MB e o padrão é 25 MB.
- **Memória:** cerca de 1,2 GB com as assinaturas carregadas (`mem_limit` padrão de 1536m, ajustável por `CLAMAV_MEM_LIMIT`).
- **Primeiro boot:** o ClamAV baixa as assinaturas (alguns minutos). Até lá, a mídia recebida espera na fila e o upload da equipe responde "tente em instantes".

## Fora do escopo

- Arquivos que só administradores sobem e que não chegam a clientes nem à equipe como anexo: logo da marca, sons, fotos de produto, áudio de apresentação.
- Varredura retroativa da mídia guardada antes desta versão.
