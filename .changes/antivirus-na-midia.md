---
impacto: exige_acao
secao: adicionado
titulo: Antivírus na mídia: arquivo com vírus ou programa executável é bloqueado antes de chegar a alguém
---

Todo arquivo que entra no CRM passa a ser examinado antes de ser guardado. Isso vale para o que o cliente manda pelo WhatsApp (ou outro canal) e para o que a equipe sobe: mídia da conversa, de nota, anexo de negócio, mídia de modelo de mensagem e arquivo da base de conhecimento da IA. Arquivo com vírus, ou que seja um programa executável (mesmo renomeado, como um `.exe` disfarçado de `.pdf`), é recusado e nunca chega à tela, ao armazenamento nem ao cliente. Na conversa, a bolha mostra "Arquivo bloqueado pelo antivírus.".

O exame usa o ClamAV, que passa a subir junto com o CRM como um serviço a mais (`clamav`, cerca de 1,2 GB de memória). Se o antivírus estiver fora do ar, o arquivo não é liberado: a mídia recebida espera e é examinada assim que ele voltar, e o envio da equipe pede para tentar em instantes. No primeiro início, o ClamAV leva alguns minutos para baixar as assinaturas de vírus.

## Requer atenção

O CRM passa a usar cerca de 1,2 GB de memória a mais, por causa do novo serviço `clamav`. Confira se o servidor tem folga antes de atualizar. Quem não puder subir o ClamAV deve pôr `CLAMAV_URL=off` no `.env` e remover o bloco `clamav` do `docker-compose.prod.yml`; aí só a barreira de programa executável vale.
