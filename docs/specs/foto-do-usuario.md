# Foto do usuário

Estado: **implementado** (30/11/2026, fork Kobogó e Clínica Elementus).

## O que a pessoa vê

- **Configurações → Perfil:** a foto atual (ou as iniciais), **Enviar foto** e **Remover foto**. A foto grava sozinha, sem o "Salvar" do formulário.
- **Menu da foto, no canto superior direito:** **Trocar foto**, que abre o seletor de arquivo direto.
- O link de foto colado (campo antigo "Avatar URL") saiu da tela. Quem já tinha um link continua com ele até enviar uma foto.

## Como funciona

1. O navegador lê a imagem, corta um quadrado pelo centro e reduz para 512×512 em JPG (`components/perfil/useFotoDoPerfil.ts`). A foto de um celular tem vários MB; o que sai tem poucas dezenas de KB.
2. `POST /api/v1/me/foto` (`app/api/v1/me/foto/route.ts`), na ordem:
   - sessão: a pessoa só troca a própria foto, e o dono vem da sessão, nunca do corpo;
   - até 10 trocas a cada 5 minutos por pessoa;
   - até 256 KB, antes de ler os bytes;
   - SVG recusado com o motivo; o tipo (PNG ou JPG) é decidido pelos bytes, não pelo que o navegador declarou;
   - antivírus (`lib/seguranca/recusa-de-arquivo.ts`), com falha fechada;
   - sobe o arquivo, grava o ponteiro e só então apaga a foto anterior.
3. `DELETE /api/v1/me/foto` grava o ponteiro vazio e apaga o arquivo.

## Onde a foto mora

- Bucket **`user-photos`** (migration 9516), separado do `brand-logos` para que aquele continue exclusivo de marca.
- **Público**, pelo mesmo motivo do logo: a foto aparece num `<img>` em toda tela, e uma URL assinada venceria sozinha. Contém a exposição:
  - nenhuma policy em `storage.objects`: só o `service_role` escreve, pela rota;
  - caminho `<user_id>/<uuid>.<png|jpg>`, com o nome do arquivo não enumerável;
  - só entram bytes farejados como PNG ou JPG e examinados pelo antivírus.
- O ponteiro é o **caminho**, em `user_metadata.avatar_path`. A URL é calculada a partir dele (`lib/perfil/foto.ts`), para sobreviver a uma troca de endereço do servidor. O `avatar_url` é gravado junto só para quem ainda lê o campo antigo.

## A regra de segurança que importa

O `user_metadata` é escrito pela própria pessoa (a API de login permite). Então o caminho gravado lá não é confiável:

- **Mostrar:** o caminho só vale se estiver no prefixo da própria pessoa (`fotoDoUsuario`); fora disso, cai no link antigo.
- **Apagar:** a rota só apaga a foto anterior se ela estiver no prefixo de quem pediu (`fotoEhDoUsuario`). Sem isso, alguém poria o caminho da foto de um colega no próprio perfil e, ao trocar de foto, faria a rota apagar a do colega.

## Testes

- `lib/perfil/foto.test.ts`: prefixo, forma do caminho, URL e precedência sobre o link.
- `app/api/v1/me/foto/route.test.ts`: sessão, gravação no prefixo, a foto alheia que não é apagada, SVG, antivírus, falha na gravação e remoção.
- `tests/invariants/foto-do-usuario.test.ts`: o bucket existe público, com o teto e os tipos de `lib/perfil/foto.ts`, e sem policy em `storage.objects`.

## Limites conhecidos

- Não há tela de ajuste do corte: o corte é sempre pelo centro.
- Excluir a conta de uma pessoa não apaga a foto dela do bucket. É um arquivo de poucos KB, num caminho não enumerável; fica registrado aqui como pendência.
