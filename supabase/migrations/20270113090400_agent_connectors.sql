create table if not exists public.agent_connectors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null,
  kind text not null check (kind in ('ag_ui', 'openai_compatible', 'anthropic', 'gemini')),
  transport text not null check (transport in ('approved_remote', 'local_bridge')),
  endpoint text not null,
  model text not null default '',
  allowed_data text[] not null default array['message']::text[]
    check (allowed_data @> array['message']::text[]
      and allowed_data <@ array['message','targets','totals']::text[]),
  consent_version text not null,
  enabled boolean not null default false,
  has_secret boolean not null default false,
  secret_ciphertext text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists agent_connectors_owner on public.agent_connectors(user_id, created_at);
alter table public.agent_connectors enable row level security;
revoke all on public.agent_connectors from public, anon, authenticated;
grant select (id, user_id, label, kind, transport, endpoint, model, allowed_data,
  consent_version, enabled, has_secret, created_at, updated_at)
  on public.agent_connectors to authenticated;
grant select, insert, update, delete on public.agent_connectors to service_role;
drop policy if exists agent_connectors_ro on public.agent_connectors;
create policy agent_connectors_ro on public.agent_connectors
  for select to authenticated using (user_id = (select auth.uid()));
