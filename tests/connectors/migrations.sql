-- Standalone regression check for an EMPTY, disposable PostgreSQL database.
\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as
  $$ select '11111111-1111-4111-8111-111111111111'::uuid $$;
create table public.api_tokens (user_id uuid, scopes text[], revoked_at timestamptz, expires_at timestamptz);
alter table public.api_tokens enable row level security;
create policy api_tokens_rw on public.api_tokens to authenticated using (user_id = auth.uid());
grant select, insert, update, delete on public.api_tokens to authenticated, service_role;
\ir ../../supabase/migrations/20261003000000_phase7_token_scopes.sql
\ir ../../supabase/migrations/20261015000000_lock_api_tokens_writes.sql
\ir ../../supabase/migrations/20270113090300_mcp_scopes.sql
\ir ../../supabase/migrations/20270113090400_agent_connectors.sql
insert into auth.users values (auth.uid()), ('22222222-2222-4222-8222-222222222222');
set local role service_role;
insert into api_tokens (user_id, scopes)
  select '11111111-1111-4111-8111-111111111111', array['read','log:write','constraints:write',
    'foods:write','shopping:read','shopping:write','health:read','health:write'] from generate_series(1,10);
do $$
begin
  begin
    insert into api_tokens values ('11111111-1111-4111-8111-111111111111', '{read}');
    raise exception 'allowed token 11' using errcode = 'XX000';
  exception when raise_exception then assert sqlerrm = 'active_token_limit'; end;
  begin
    insert into api_tokens values ('22222222-2222-4222-8222-222222222222', '{admin}');
    raise exception 'allowed invalid scope';
  exception when check_violation then null; end;
end $$;
insert into api_tokens values ('22222222-2222-4222-8222-222222222222', '{read}');
insert into agent_connectors(user_id,label,kind,transport,endpoint,consent_version)
  select distinct user_id, 'test', 'ag_ui', 'local_bridge', 'http://localhost', '1.0' from api_tokens;
set local role authenticated;
do $$
begin
  assert (select count(id) from agent_connectors) = 1;
  assert (select count(*) from api_tokens) = 10;
  assert not has_table_privilege('authenticated','api_tokens','INSERT, UPDATE, DELETE');
  assert not has_table_privilege('authenticated','agent_connectors','INSERT, UPDATE, DELETE');
  assert not has_column_privilege('authenticated','agent_connectors','secret_ciphertext','SELECT');
  assert not has_table_privilege('anon','agent_connectors','INSERT, UPDATE, DELETE, SELECT');
end $$;
rollback;
