import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_ADMIN,
  GOV_AGENT_A,
  GOV_CONTACT_1,
  GOV_CONV_UNASSIGNED,
  GOV_LEAD,
  GOV_MANAGER,
  GOV_ORG,
  GOV_VIEWER,
  lastLine,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";

/**
 * Migrations 9644 a 9646 — quem chega aos dados dos clientes pelo banco.
 *
 * A API confere MFA e cargo, mas o navegador também fala direto com `/rest/v1` e
 * com o Storage, com o mesmo token de sessão. Ali só valem as políticas. Aqui se
 * mede esse caminho:
 *   1. sessão com fator cadastrado e código não confirmado não lê nem grava;
 *   2. "Somente leitura" não grava em tabela com dado de cliente;
 *   3. arquivo de exportação da LGPD é só do Administrador;
 *   4. quem sai da empresa leva junto os tokens que criou.
 */
const FATOR = "cccccccc-9644-4000-8000-0000000000f1";
const SESSAO = "cccccccc-9644-4000-8000-0000000000a1";
const PDF_LGPD = `${GOV_ORG}/pedido-1/report.pdf`;

function como(userId: string, corpo: string, claims: Record<string, unknown> = {}): string {
  return sql(`
    begin;
    set local role authenticated;
    select set_config('request.jwt.claims', '${JSON.stringify({ sub: userId, session_id: SESSAO, aal: "aal1", ...claims })}', true);
    ${corpo}
    rollback;
  `)
    .split("\n")
    .filter((l) => l !== "" && !["BEGIN", "SET", "ROLLBACK"].includes(l))
    .slice(1)
    .join("\n");
}
const conta = (userId: string, de: string, claims?: Record<string, unknown>) =>
  Number(lastLine(como(userId, `select count(*) from ${de};`, claims)));

/** O Gerente tem fator verificado; os outros, não. */
function comFator() {
  sql(`
    delete from public.mfa_trusted_devices where user_id = '${GOV_MANAGER}';
    insert into auth.mfa_factors (id, user_id, status, factor_type)
      values ('${FATOR}', '${GOV_MANAGER}', 'verified', 'totp') on conflict (id) do nothing;
  `);
}

beforeAll(() => {
  seedGov();
  comFator();
  sql(`
    update public.contacts set phone_number = '+5562999990001' where id = '${GOV_CONTACT_1}';
    insert into public.messages (organization_id, conversation_id, channel_session_id, direction, type, body, status, contact_id)
      select organization_id, id, channel_session_id, 'inbound', 'text', 'oi', 'received', contact_id
        from public.conversations where id = '${GOV_CONV_UNASSIGNED}';
    insert into storage.buckets (id, name) values ('lgpd-exports', 'lgpd-exports') on conflict do nothing;
    insert into storage.objects (bucket_id, name) values ('lgpd-exports', '${PDF_LGPD}');
    -- O harness cria storage.objects com a RLS desligada; no Supabase ela vem ligada.
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant select, insert, update, delete on storage.objects to authenticated;
  `);
});

describe("código de verificação pendente fecha os dados no banco", () => {
  const TABELAS = ["public.contacts", "public.conversations", "public.messages", "public.crm_leads"];

  it.each(TABELAS)("%s: com fator e sem o código, zero linha; com o código, lê", (tabela) => {
    expect(conta(GOV_MANAGER, tabela, { aal: "aal2" })).toBeGreaterThan(0);
    expect(conta(GOV_MANAGER, tabela)).toBe(0);
  });

  it("quem não cadastrou fator segue lendo como sempre", () => {
    expect(conta(GOV_ADMIN, "public.contacts")).toBeGreaterThan(0);
  });

  it("dispositivo confiável da sessão vale como o código", () => {
    sql(`insert into public.mfa_trusted_devices (user_id, factor_id, token_hash, session_id, expires_at)
         values ('${GOV_MANAGER}', '${FATOR}', 'h-9644', '${SESSAO}', now() + interval '1 day');`);
    try {
      expect(conta(GOV_MANAGER, "public.contacts")).toBeGreaterThan(0);
    } finally {
      comFator();
    }
  });

  it("sem o código também não grava", () => {
    const alterar = (claims?: Record<string, unknown>) =>
      Number(lastLine(como(GOV_MANAGER,
        `with w as (update public.contacts set display_name = 'x' where id = '${GOV_CONTACT_1}' returning 1) select count(*) from w;`, claims)));
    expect(alterar({ aal: "aal2" })).toBe(1);
    expect(alterar()).toBe(0);
  });

  it("o que o login precisa ler antes do código continua legível", () => {
    expect(conta(GOV_MANAGER, "public.user_organizations")).toBeGreaterThan(0);
    expect(conta(GOV_MANAGER, "public.organizations")).toBeGreaterThan(0);
  });

  it("a busca por telefone e o CPF em claro não contornam a regra", () => {
    const busca = (claims?: Record<string, unknown>) =>
      Number(lastLine(como(GOV_MANAGER, `select count(*) from public.fn_contatos_da_busca('${GOV_ORG}', '99999');`, claims)));
    expect(busca({ aal: "aal2" })).toBeGreaterThan(0);
    expect(busca()).toBe(0);
    for (const chamada of [`public.decrypt_cpf('${GOV_CONTACT_1}')`, `public.decrypt_cpf('${GOV_CONTACT_1}', 'teste')`]) {
      expect(() => como(GOV_MANAGER, `select ${chamada};`)).toThrow(/mfa_required/);
      expect(() => como(GOV_MANAGER, `select ${chamada};`, { aal: "aal2" })).not.toThrow();
    }
  });

  it("CATÁLOGO: toda tabela de empresa que a sessão alcança tem a trava", () => {
    const linhas = (filtro: string) => sql(`
      select c.relname from pg_class c
       where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relrowsecurity
         and c.relname <> 'user_organizations'
         and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'organization_id' and not a.attisdropped)
         and has_table_privilege('authenticated', c.oid, 'select, insert, update, delete')
         ${filtro}
       order by 1;`);
    const TRAVA = `exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'mfa_confirmado'
      and not p.polpermissive and p.polcmd = '*' and pg_get_expr(p.polqual, p.polrelid) ~ 'fn_session_mfa_proven'
      and pg_get_expr(p.polwithcheck, p.polrelid) ~ 'fn_session_mfa_proven')`;
    expect(linhas(`and not ${TRAVA}`)).toBe("");
    expect(linhas(`and ${TRAVA}`).split("\n").length).toBeGreaterThan(100);
  });
});

describe("Somente leitura não grava em dado de cliente", () => {
  const alterarContato = `update public.contacts set display_name = display_name where id = '${GOV_CONTACT_1}'`;
  const alterarMensagem = `update public.messages set body = body where conversation_id = '${GOV_CONV_UNASSIGNED}'`;
  const apagarMensagem = `delete from public.messages where conversation_id = '${GOV_CONV_UNASSIGNED}'`;
  const criarContato = `insert into public.contacts (organization_id, display_name) values ('${GOV_ORG}', 'novo')`;
  const criarAtividade = `insert into public.crm_lead_activities (organization_id, lead_id, source_module, type) values ('${GOV_ORG}', '${GOV_LEAD}', 'crm', 'note')`;

  it("contatos, mensagens e linha do tempo recusam o viewer", () => {
    expect(writeCountAs(GOV_VIEWER, criarContato)).toBe(0);
    expect(writeCountAs(GOV_VIEWER, alterarContato)).toBe(0);
    expect(writeCountAs(GOV_VIEWER, alterarMensagem)).toBe(0);
    expect(writeCountAs(GOV_VIEWER, apagarMensagem)).toBe(0);
    expect(writeCountAs(GOV_VIEWER, `delete from public.contacts where id = '${GOV_CONTACT_1}'`)).toBe(0);
    expect(writeCountAs(GOV_VIEWER, criarAtividade)).toBe(0);
  });

  it("o viewer continua lendo", () => {
    expect(conta(GOV_VIEWER, "public.contacts")).toBeGreaterThan(0);
    expect(conta(GOV_VIEWER, "public.messages")).toBeGreaterThan(0);
  });

  it("o Atendente continua gravando", () => {
    expect(writeCountAs(GOV_AGENT_A, criarContato)).toBe(1);
    expect(writeCountAs(GOV_AGENT_A, alterarContato)).toBe(1);
    expect(writeCountAs(GOV_AGENT_A, alterarMensagem)).toBeGreaterThan(0);
    expect(writeCountAs(GOV_AGENT_A, criarAtividade)).toBe(1);
  });
});

describe("arquivo de exportação da LGPD", () => {
  const le = (userId: string, claims?: Record<string, unknown>) =>
    conta(userId, `storage.objects where bucket_id = 'lgpd-exports'`, claims);

  it("só o Administrador da empresa lê", () => {
    expect(le(GOV_ADMIN)).toBe(1);
    expect(le(GOV_MANAGER, { aal: "aal2" })).toBe(0);
    expect(le(GOV_AGENT_A)).toBe(0);
    expect(le(GOV_VIEWER)).toBe(0);
  });
});

describe("tokens de quem sai da empresa", () => {
  const criar = (nome: string, escopos: string, extra = "") => `
    insert into public.api_tokens (organization_id, created_by, name, prefix, token_hash, scopes ${extra ? ", expires_at" : ""})
    values ('${GOV_ORG}', '${GOV_AGENT_A}', '${nome}', '${nome}', sha256('${nome}'::bytea), '${escopos}'::jsonb ${extra});`;
  const vivo = (nome: string) => sql(`select revoked_at is null from public.api_tokens where name = '${nome}';`);

  it("são cancelados junto com o acesso; os do sistema e os de colegas ficam", () => {
    sql(`
      ${criar("tok-pessoal", '["mcp:read","role:admin"]')}
      ${criar("tok-turno", '["mcp:read","agent_run:x"]')}
      ${criar("tok-parceiro", '["mcp:read","integration:parceiro"]')}
      insert into public.api_tokens (organization_id, created_by, name, prefix, token_hash, scopes)
      values ('${GOV_ORG}', '${GOV_ADMIN}', 'tok-colega', 'tok-colega', sha256('tok-colega'::bytea), '["mcp:read"]'::jsonb);
      update public.user_organizations set role = 'viewer' where organization_id = '${GOV_ORG}' and user_id = '${GOV_AGENT_A}';
    `);
    expect(vivo("tok-pessoal")).toBe("t"); // mudar de cargo não é sair

    sql(`update public.user_organizations set revoked_at = now() where organization_id = '${GOV_ORG}' and user_id = '${GOV_AGENT_A}';`);
    expect(vivo("tok-pessoal")).toBe("f");
    expect(vivo("tok-turno")).toBe("t");
    expect(vivo("tok-parceiro")).toBe("t");
    expect(vivo("tok-colega")).toBe("t");
  });
});
