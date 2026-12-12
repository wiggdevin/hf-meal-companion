-- Change only the vocabulary. api_tokens_ro and the table grants remain intact.
alter table public.api_tokens drop constraint if exists api_tokens_scopes_known;
alter table public.api_tokens add constraint api_tokens_scopes_known check (
  scopes <@ array['read','log:write','constraints:write','foods:write',
                  'shopping:read','shopping:write','health:read','health:write']::text[]
);

-- Serialize concurrent mints, including the CLI. Existing tokens are never invalidated.
create or replace function public._mcp_token_limit() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.revoked_at is null and (new.expires_at is null or new.expires_at > now()) then
    perform pg_advisory_xact_lock(hashtextextended('mcp-token:' || new.user_id::text, 0));
    if (select count(*) from public.api_tokens where user_id = new.user_id
        and revoked_at is null and (expires_at is null or expires_at > now())) >= 10 then
      raise exception 'active_token_limit' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public._mcp_token_limit() from public, anon, authenticated;
grant execute on function public._mcp_token_limit() to service_role;
drop trigger if exists mcp_token_limit on public.api_tokens;
create trigger mcp_token_limit before insert on public.api_tokens
  for each row execute function public._mcp_token_limit();
