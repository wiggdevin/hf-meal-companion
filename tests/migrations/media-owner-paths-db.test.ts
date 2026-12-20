/** W019 (A055, P08): 20261230091900 / 091901 media owner paths on a throwaway Postgres. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasPg, PG_BIN, startTempPg, type TempPg } from "./_pg-harness";
import { readMig } from "./_sql-read";

const [A, B] = ["aaaaaaaa-0000-4000-8000-00000000000a", "bbbbbbbb-0000-4000-8000-00000000000b"];
const FILE = "3f1b1a2c-0000-4000-8000-000000000030";
const [N1, N2] = ["20261230091900_media_owner_paths.sql", "20261230091901_media_owner_paths_validate.sql"];
const [D1, D2] = [N1, N2].map((n) => `supabase/migrations/down/${n.replace(".sql", ".down.sql")}`);
const PRELUDE = String.raw`
do $roles$ begin if not exists (select 1 from pg_roles where rolname = 'authenticated') then
  create role authenticated nologin; create role anon nologin; create role service_role nologin bypassrls;
end if; end $roles$;
create schema auth; create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
insert into auth.users values ('${A}'), ('${B}'); create table log_entries (id uuid primary key, user_id uuid);
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean,
  file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id bigserial primary key, bucket_id text, name text, owner uuid, unique (bucket_id, name));
create function storage.foldername(name text) returns text[] language sql immutable as
  $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
alter table storage.objects enable row level security; grant usage on schema storage to authenticated;
grant all on storage.objects to authenticated; grant usage, select on sequence storage.objects_id_seq to authenticated;`;
const media = (owner: string, file = FILE, ext = "jpg") => `media/${owner}/${file}.${ext}`;

describe("20261230091900 / 091901 media owner paths (text)", () => {
  it("keeps authenticated select/delete only and splits NOT VALID -> validate", () => {
    const up = readMig(N1);
    for (const re of [/drop policy if exists media_own_folder on storage\.objects/, /for select to authenticated/,
      /for delete to authenticated/, /set local lock_timeout = '3s'/, /\) not valid;/]) expect(up).toMatch(re);
    expect(up).not.toMatch(/for (all|insert|update) to authenticated/);
    expect(readMig(N2)).toMatch(/validate constraint media_objects_owner_path/);
  });
});

describe.skipIf(!hasPg(PG_BIN))("20261230091900 / 091901 media owner paths (database)", () => {
  let pg: TempPg;
  const ins = (p: string, owner: string, as?: string) =>
    pg.sql(`insert into public.media_objects (path, user_id, kind, bytes) values ('${p}', '${owner}', 'image', 1)`, as);
  const put = (name: string, as?: string) =>
    pg.sql(`insert into storage.objects (bucket_id, name, owner) values ('media', '${name}', '${as ?? A}')`, as);
  const eq = (q: string, v: string, as?: string) => expect(pg.must(q, as)).toBe(v);
  beforeAll(() => {
    pg = startTempPg("media-paths-pg-", { prelude: PRELUDE, files: ["20260920090100_phase4_media_bucket.sql"] });
  }, 60_000);
  afterAll(() => pg?.stop());

  it("shows prior defect, validates, locks storage writes, checks path regex, and round-trips down", () => {
    expect(put(`${A}/${FILE}.jpg`, A).ok).toBe(true);
    expect(ins(media(B), A, A).ok).toBe(true);
    pg.must(`delete from storage.objects; delete from public.media_objects;
      insert into public.media_objects (path, user_id, kind, bytes) values ('${media(B)}', '${A}', 'image', 1)`);
    pg.mustApply(N1);
    const refused = pg.applyFile(N2);
    expect([refused.ok, /media_objects_owner_path/.test(refused.err)]).toEqual([false, true]);
    pg.must("delete from public.media_objects");
    pg.mustApply(N2);
    eq("select convalidated from pg_constraint where conname = 'media_objects_owner_path'", "t");
    const direct = put(`${A}/${crypto.randomUUID()}.jpg`, A);
    expect([direct.ok, /row-level security/.test(direct.err)]).toEqual([false, true]);
    pg.must(`insert into storage.objects (bucket_id, name, owner) values
      ('media', '${A}/${FILE}.jpg', '${A}'), ('media', '${B}/${FILE}.jpg', '${B}')`);
    eq(`update storage.objects set name = '${A}/x.jpg' where name = '${A}/${FILE}.jpg' returning 1`, "", A);
    eq(`select name from storage.objects where name = '${A}/${FILE}.jpg'`, `${A}/${FILE}.jpg`);
    eq("select name from storage.objects order by name", `${A}/${FILE}.jpg`, A);
    eq(`delete from storage.objects where name = '${B}/${FILE}.jpg' returning 1`, "", A);
    eq(`delete from storage.objects where name = '${A}/${FILE}.jpg' returning 1`, "1", A);
    eq("select count(*) from storage.objects", "1");
    pg.must("delete from storage.objects");
    expect([ins(media(A), A, A).ok, ins(media(A, FILE, "m4a"), A).ok]).toEqual([true, true]);
    for (const bad of [media(B), `media/${A}/../${B}/${FILE}.jpg`, `${A}/${FILE}.jpg`, `media/${A}/tenancy-${FILE}.jpg`,
      `media/${A}/${FILE}.bin`, `media/${A}/sub/${FILE}.jpg`, `media/${A}/${FILE.toUpperCase()}.jpg`]) {
      for (const as of [A, undefined]) {
        const r = ins(bad, A, as);
        expect(r.ok, `${bad} as ${as ?? "postgres"}`).toBe(false);
        expect(r.err).toMatch(/media_objects_owner_path/);
      }
    }
    const moved = pg.sql(`update public.media_objects set path = '${media(B)}' where path = '${media(A)}'`, A);
    expect([moved.ok, /media_objects_owner_path/.test(moved.err)]).toEqual([false, true]);
    expect(pg.sql(`update public.media_objects set user_id = '${B}' where path = '${media(A)}'`).ok).toBe(false);
    pg.must("delete from public.media_objects");
    pg.mustApply(D2);
    pg.mustApply(D1);
    eq("select count(*) from pg_constraint where conname = 'media_objects_owner_path'", "0");
    expect(put(`${A}/${FILE}.jpg`, A).ok).toBe(true);
    pg.must("delete from storage.objects");
    pg.mustApply(N1);
    pg.mustApply(N2);
    expect(put(`${A}/${FILE}.jpg`, A).ok).toBe(false);
    eq("select string_agg(policyname, ',' order by policyname) from pg_policies" +
      " where schemaname = 'storage' and tablename = 'objects'", "media_own_delete,media_own_read");
  });
});
