# Cor e logo de cada canal

## Por que

O dono atende duas empresas e vários números de WhatsApp em cada uma. Na lista de
conversas, hoje, todo número aparece com o mesmo ícone do WhatsApp e o nome do canal
em cinza. Ele quer bater o olho na lista e saber por qual número cada conversa entrou.

## O que o administrador faz

Em **Conexões**, no card de cada número, um botão **Aparência** abre uma janela com:

- **Cor:** seletor de cor e campo de texto em hexadecimal (`#RRGGBB`), e o botão
  **Sem cor**, que volta ao visual de hoje.
- **Logo:** enviar uma imagem PNG ou JPG, ver a prévia e **Remover logo**.
  O navegador reduz a imagem para caber num quadrado de 256×256, sem cortar e
  mantendo a transparência do PNG. O servidor aceita até 256 KB.

Só o perfil **Administrador** altera a aparência (a mesma regra de renomear o número).

## O que todos veem

Na lista de conversas:

- uma **faixa à esquerda** na cor do canal;
- o **logo do canal no canto do avatar** do contato, no lugar do ícone do WhatsApp;
- o **nome do canal** num selo preenchido com a cor do canal e o texto em preto ou
  branco, o que for legível sobre ela. O selo continua aparecendo só quando a
  empresa tem mais de um canal, como hoje.

No cabeçalho da conversa, o mesmo logo e o mesmo selo colorido.

Canal **sem cor e sem logo** fica exatamente como hoje. Canal só com logo mostra o logo
e o selo de sempre; canal só com cor mostra a faixa, o selo colorido e o ícone da rede.

Quando a conversa está selecionada, vale a faixa de seleção de hoje; a do canal não
aparece por cima dela.

## Regras

- A cor é guardada só se for `#` mais 6 dígitos hexadecimais. O banco confere de novo
  (CHECK), porque o valor vira CSS na tela: texto livre ali seria injeção de CSS.
- O logo passa pelos mesmos filtros da foto do usuário, na mesma ordem:
  sessão e papel, limite de trocas, tamanho antes de ler, SVG recusado, tipo decidido
  pelos bytes (PNG ou JPG), **antivírus com falha fechada**, upload, gravação do
  ponteiro, e só então remoção do arquivo anterior.
- O arquivo mora no bucket público `channel-logos`, no caminho
  `<organization_id>/<channel_session_id>/<uuid>.<png|jpg>`. O uuid não é enumerável.
  O arquivo anterior só é apagado se estiver no prefixo daquele canal daquela empresa.
- O bucket é público como o das logos da marca e o das fotos de usuário: o logo
  aparece num `<img>` em toda linha da lista, e uma URL assinada venceria sozinha.
  Nenhuma policy em `storage.objects`: só o `service_role` escreve, pela rota.
- Toda alteração vai para a auditoria (`channel.appearance_updated`), com o que mudou.
- A tela calcula a URL pública a partir do caminho; nenhum endereço vem pronto do banco.

## Onde mexe

- Migration 9633: colunas `channel_sessions.cor` e `channel_sessions.logo_caminho`,
  bucket `channel-logos`, apêndice no `supabase/baseline.sql`.
- `lib/channels/aparencia.ts`: validação da cor, caminhos do logo, URL pública e
  a leitura segura da aparência de um canal.
- Rotas: `PATCH /api/v1/channel-sessions/[id]/aparencia` (cor) e
  `POST`/`DELETE /api/v1/channel-sessions/[id]/logo`.
- A lista de canais e a consulta da lista de conversas passam a trazer as duas colunas.
- Telas: `AparenciaDoCanal` no card de Conexões; `LogoDoCanal` no avatar da lista e no
  cabeçalho; faixa e selo coloridos na linha da lista.

## Fora do escopo

- Cor e logo de canal em outras telas (relatórios, filtros, painel).
- Logo em SVG.
- Aplicar a mesma aparência a vários canais de uma vez.
