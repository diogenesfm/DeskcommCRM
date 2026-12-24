---
impacto: exige_acao
secao: corrigido
titulo: Login direto na internet com limite de tentativas
---
Vale para a instalação com o Supabase na mesma VPS e o Caddy do kit.

- **Senha e código de verificação só entram pela tela do CRM,** que limita tentativas. O endereço interno de login (`/auth/v1`) respondia direto na internet, sem limite nenhum. Agora ele recusa essas tentativas com 403.
- **Links de e-mail, login com Google e o kit seguem iguais,** e o que continua público ganha limite por endereço de internet.
- **O CRM fala com o login pela rede interna.** O atualizador já configura isso; nada a preencher no `.env`.
- **Com Traefik ou Nginx Proxy Manager no lugar do Caddy,** esse bloqueio ainda não existe.

## Requer atenção

Se você tem programa próprio que entra direto por `/auth/v1/token`, `/auth/v1/otp` ou `/auth/v1/factors`, ele passa a receber 403. Use um token de API do CRM (Configurações → Tokens de API).
