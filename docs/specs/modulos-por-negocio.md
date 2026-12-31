# Módulos por tipo de negócio

**Problema.** O CRM atende negócios diferentes na mesma instalação. O que só serve a uma clínica, ou a uma assistência técnica, aparecia para todas as empresas.

**Regra.** Quase tudo é universal e fica sempre ligado. O que só faz sentido com paciente, procedimento ou Elemental Clinic entra em **Gestão de Clínica**; com equipamento, peça, garantia ou licença, em **Assistência Técnica**. O módulo é do tipo de negócio, não da empresa: preço, texto e contato continuam sendo de cada uma.

| Módulo | Função | O que fecha |
|---|---|---|
| `gestao_clinica` | `agenda_da_clinica` | `/api/v1/integrations/elemental-clinic/agenda` |
| `gestao_clinica` | `fornecedores_da_clinica` | O Elemental Clinic pergunta em `/api/v1/integrations/elemental-clinic/funcoes` antes de ler |
| `assistencia_tecnica` | `renovacoes` | Menu, busca do topo, `/app/renovacoes` e `/api/v1/renovacoes` |
| `assistencia_tecnica` | `programas` | Menu, busca do topo, `/app/programas`, `/api/v1/programas`, Procurar programa na conversa e `crm_search_programs` |

**Estado.** `organization_modules` (9416), sem migration nova. Aqui a regra é a oposta da dos módulos opcionais: linha ausente = **desligado**, e não há teto da instalação. A função sem linha acompanha o módulo; `desligado` a tira. Desligar o módulo não mexe nas funções, então religar devolve as escolhas.

**Quem liga.** Só quem administra a instalação, em `/admin/sistema`, bloco "Por empresa", com registro na auditoria. A empresa vê o estado em Configurações › Recursos opcionais. Desligar a agenda pede confirmação.

**Desligar.** O servidor responde 403 `modulo_desligado`; a página, 404. Se o banco não responde, é 503: ninguém afirma "desligado" sem saber. Nenhum dado é apagado, e a LGPD (cópia do titular e anonimização) continua alcançando os dados do módulo.

**Proteção contra afirmação clínica.** Fica em Segurança, fora do módulo. Desligar a gestão de clínica não pode derrubar uma proteção da IA.

**Função nova.** Acrescente o identificador em `lib/instalacao/modulos-de-negocio.ts`, o texto em `lib/recursos-opcionais/textos-de-negocio.ts`, `modulo:` na porta do menu e `funcaoFechada(...)` em cada rota.

**Limite.** A leitura de fornecedores depende de o Elemental Clinic perguntar: a busca de contatos é de uso geral e segue aberta a quem tem o token.
