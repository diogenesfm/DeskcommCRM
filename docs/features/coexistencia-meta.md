# Coexistência com a API oficial da Meta (WhatsApp Cloud API + app WhatsApp Business)

Atualizado em 10/12/2026.

## O que é

Na Coexistência, o **mesmo número** continua no app WhatsApp Business do celular e passa a falar também pela API oficial (Cloud API).
- O que chega pelo app aparece no CRM.
- O que o CRM envia aparece no app.

Não é preciso migrar o número nem perder o histórico do celular.

## O que o CRM já tem

- **Conexão pelo Facebook.** O fluxo Embedded Signup fica em `components/connections/ConectarPeloFacebook.tsx` e já abre a janela da Meta com `featureType: "whatsapp_business_app_onboarding"`.
- **Leitura do retorno.** O evento `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING` é lido em `lib/channels/meta/sessao-do-embedded-signup.ts`. O canal é gravado com origem "coexistência".
- **Webhook por número:** `https://crm.kobogo.com.br/api/v1/webhooks/meta/<token-do-número>`. O token é gerado sozinho, e a tela do canal oficial mostra a URL e o token de verificação.
- **Envio e mensagens.** Envio por modelo aprovado (template) fora da janela de 24 horas, sincronização de modelos e status de entrega.
- **Cadastro do app da Meta.** Fica em **Admin › Meta** (`/admin/meta`): App ID, App Secret e **Configuration ID** do Embedded Signup.

Ou seja, a parte de sistema está pronta. O que falta é cadastro na Meta, que só o dono da empresa pode fazer.

## Passo a passo para o dono

### 1. Conta e verificação da empresa (Meta Business)

1. Em https://business.facebook.com, use (ou crie) o portfólio empresarial da Kobogó.
2. Em **Configurações › Central de segurança**, faça a **verificação da empresa**. Vai precisar do CNPJ, do comprovante de endereço e de um domínio ou telefone da empresa. A análise leva de 1 a 5 dias úteis.

### 2. App de desenvolvedor (uma vez só, serve para as três organizações)

1. Em https://developers.facebook.com/apps, crie um app do tipo **Empresa**, ligado ao portfólio verificado.
2. Adicione os produtos **WhatsApp** e **Login do Facebook para Empresas**.
3. Em **Login do Facebook para Empresas › Configurações**, crie uma configuração do tipo **WhatsApp Embedded Signup** e anote o **Configuration ID**.
4. Em **Configurações do app › Básico**, anote o **App ID** e o **App Secret**. Coloque como domínio do app `crm.kobogo.com.br` e preencha a URL da política de privacidade.
5. Para atender números de outras empresas (Elementus e Diógenes Pessoal contam como clientes do mesmo app), torne-se **Provedor de tecnologia** (Tech Provider):
   - peça acesso avançado às permissões `whatsapp_business_management` e `whatsapp_business_messaging`;
   - faça a análise do app, que inclui um vídeo mostrando o fluxo de conexão no CRM.

### 3. Cadastro no CRM

1. Entre como administrador da plataforma em https://crm.kobogo.com.br/admin/meta.
2. Cole o App ID, o App Secret e o Configuration ID e salve. **O App Secret é digitado por você, não por mim.**

3. Na mesma página, copie a **URL de callback** (`https://crm.kobogo.com.br/api/v1/webhooks/meta/app`) e o **token de verificação**. Se o token não foi guardado, gere outro.
4. No painel da Meta, em **WhatsApp › Configuração › Webhook**, cole os dois e clique em verificar. Depois assine os campos `messages`, `message_template_status_update`, `smb_message_echoes`, `smb_app_state_sync`, `history` e `account_update`.

**Faça isso antes de conectar o primeiro número.** A Meta manda o histórico uma única vez, e o CRM não consegue conferir por API se os campos foram assinados.

### 4. Conectar cada número (Elementus, Kobogó e Pessoal)

Antes de começar:
- O número precisa estar no **app WhatsApp Business** (não no WhatsApp comum), com uma versão recente.
- O número precisa estar ativo há algum tempo.

Depois, em cada organização:
1. Abra **Configurações › Canal oficial** (ou **Conexões › Novo canal › Oficial**) e clique em **Conectar com o Facebook**.
2. Na janela da Meta, escolha **conectar o app WhatsApp Business existente** e informe o número.
3. Confirme no celular: o app mostra um QR code ou aviso, e você escolhe compartilhar o histórico (até 6 meses).
4. Volte ao CRM. O canal aparece como conectado, em modo coexistência.
5. Adicione uma **forma de pagamento** na conta WhatsApp (WABA) no Gerenciador do WhatsApp. Conversas iniciadas pela empresa são cobradas pela Meta.

### 5. Depois de conectar

- O CRM pede sozinho os contatos e o histórico, e mostra o andamento em **Conexões › API Oficial (Meta)**. Se a Meta recusar, o botão **Pedir de novo** vale nas primeiras 24 horas. Ver `docs/specs/coexistencia-sincronizacao.md`.
- Se o número já estava no CRM por QR code, cada contato passa a ter uma segunda conversa, a do canal oficial. A sessão por QR code também pode cair, porque a conexão desvincula os aparelhos.
- O número antigo pelo WAHA (QR code) pode ser desligado no CRM, para não haver duas entradas do mesmo número. **Faça isso só depois de ver mensagens chegando pelo canal oficial.**
- Mensagens fora da janela de 24 horas só saem por **modelo aprovado**. Crie os modelos na tela de modelos do CRM ou no Gerenciador do WhatsApp.
- Figurinhas pela API oficial precisam ser WebP: até 100 KB as estáticas e até 500 KB as animadas.

## Limites conhecidos da Coexistência

Confira na documentação da Meta, que muda com frequência:
- grupos **não** passam pela API (continuam só no app);
- mensagens temporárias e de visualização única não são suportadas;
- o app precisa ser aberto pelo menos a cada 14 dias para o número continuar ligado.

## Fontes (Meta)

- Onboarding de usuários do app WhatsApp Business (Coexistência): https://developers.facebook.com/docs/whatsapp/embedded-signup/custom-flows/onboarding-business-app-users
- Primeiros passos para Tech Providers: https://developers.facebook.com/docs/whatsapp/solution-providers/get-started-for-tech-providers
- Embedded Signup: https://developers.facebook.com/docs/whatsapp/embedded-signup
