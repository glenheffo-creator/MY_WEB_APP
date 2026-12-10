-- ===========================================================================
-- Track3D: database setup for Supabase
-- Paste this whole file into Supabase → SQL Editor → New query → Run.
-- It is safe to run more than once.
-- ===========================================================================

-- One row per client. Workouts, check-ins, photo references, meal plan and
-- gym plan are stored together in the client's `data` column (JSON).
create table if not exists public.clients (
  owner      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id         text not null,
  data       jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (owner, id)
);

-- Booked sessions (the schedule).
create table if not exists public.sessions (
  owner      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id         text not null,
  client_id  text not null,
  data       jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (owner, id),
  foreign key (owner, client_id) references public.clients (owner, id) on delete cascade
);

-- Trainer preferences (name, kg/lb).
create table if not exists public.trainer_settings (
  owner      uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data       jsonb not null,
  updated_at timestamptz not null default now()
);

-- Table access: signed-in users may use the tables (the rules below limit them to
-- their own rows); visitors who are not signed in get nothing.
grant select, insert, update, delete on public.clients, public.sessions, public.trainer_settings to authenticated;
revoke all on public.clients, public.sessions, public.trainer_settings from anon;

-- Row Level Security: each signed-in user can only see and change their own rows.
alter table public.clients          enable row level security;
alter table public.sessions         enable row level security;
alter table public.trainer_settings enable row level security;

drop policy if exists "own clients"  on public.clients;
drop policy if exists "own sessions" on public.sessions;
drop policy if exists "own settings" on public.trainer_settings;
create policy "own clients"  on public.clients          for all to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
create policy "own sessions" on public.sessions         for all to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
create policy "own settings" on public.trainer_settings for all to authenticated using (owner = auth.uid()) with check (owner = auth.uid());

-- Private storage bucket for client and progress photos.
-- Files are stored as <user id>/<client id>/<photo id>.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'])
on conflict (id) do nothing;

drop policy if exists "own photos read"   on storage.objects;
drop policy if exists "own photos insert" on storage.objects;
drop policy if exists "own photos update" on storage.objects;
drop policy if exists "own photos delete" on storage.objects;
create policy "own photos read"   on storage.objects for select to authenticated using      (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own photos insert" on storage.objects for insert to authenticated with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own photos update" on storage.objects for update to authenticated using      (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own photos delete" on storage.objects for delete to authenticated using      (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ===========================================================================
-- Client app: clients sign in to see their own plan and progress.
-- ===========================================================================

-- Which sign-in belongs to which client. Rows are created only by the invite
-- function (netlify/functions/invite-client.mjs), which uses the secret key.
create table if not exists public.client_accounts (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  owner      uuid not null references auth.users (id) on delete cascade,
  client_id  text not null,
  email      text not null,
  invited_at timestamptz not null default now(),
  joined_at  timestamptz,
  unique (owner, client_id),
  foreign key (owner, client_id) references public.clients (owner, id) on delete cascade
);
alter table public.client_accounts enable row level security;
revoke all on public.client_accounts from anon;
grant select, delete on public.client_accounts to authenticated;
drop policy if exists "trainer sees client accounts"    on public.client_accounts;
drop policy if exists "client sees own account"         on public.client_accounts;
drop policy if exists "trainer removes client accounts" on public.client_accounts;
create policy "trainer sees client accounts"    on public.client_accounts for select to authenticated using (owner = auth.uid());
create policy "client sees own account"         on public.client_accounts for select to authenticated using (user_id = auth.uid());
create policy "trainer removes client accounts" on public.client_accounts for delete to authenticated using (owner = auth.uid());

-- True when the signed-in user is a client (not a trainer).
create or replace function public.is_client_user() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.client_accounts where user_id = auth.uid());
$$;

-- Clients can never create or change trainer data, even in their own name.
drop policy if exists "own clients"  on public.clients;
drop policy if exists "own sessions" on public.sessions;
drop policy if exists "own settings" on public.trainer_settings;
create policy "own clients"  on public.clients          for all to authenticated using (owner = auth.uid()) with check (owner = auth.uid() and not public.is_client_user());
create policy "own sessions" on public.sessions         for all to authenticated using (owner = auth.uid()) with check (owner = auth.uid() and not public.is_client_user());
create policy "own settings" on public.trainer_settings for all to authenticated using (owner = auth.uid()) with check (owner = auth.uid() and not public.is_client_user());

-- Everything a signed-in client may see, in one call. Coach notes, prices,
-- payments, photos and contact details are left out.
create or replace function public.client_portal() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  acc     public.client_accounts;
  c       jsonb;
  since   text;
  bought  int;
  used    int;
  sess    jsonb;
  trainer jsonb;
begin
  select * into acc from public.client_accounts where user_id = auth.uid();
  if not found then return null; end if;
  select data into c from public.clients where owner = acc.owner and id = acc.client_id;
  if c is null then return null; end if;

  -- Sessions left on their packages (sessions ticked off since the first package)
  select min(p->>'date'), coalesce(sum((p->>'sessions')::numeric), 0)::int
    into since, bought
    from jsonb_array_elements(coalesce(c->'packages', '[]'::jsonb)) p;
  select count(*) into used
    from public.sessions s
    where s.owner = acc.owner and s.client_id = acc.client_id
      and coalesce((s.data->>'done')::boolean, false) and s.data->>'date' >= since;

  -- Their sessions from yesterday onwards
  select coalesce(jsonb_agg(s.data - 'reminded' order by s.data->>'date', s.data->>'time'), '[]'::jsonb)
    into sess
    from public.sessions s
    where s.owner = acc.owner and s.client_id = acc.client_id
      and s.data->>'date' >= to_char(now() - interval '1 day', 'YYYY-MM-DD');

  select jsonb_build_object('name', data->>'trainerName', 'unit', coalesce(data->>'unit', 'kg'))
    into trainer from public.trainer_settings where owner = acc.owner;

  c := c - 'notes' - 'payments' - 'packages' - 'photos' - 'photo' - 'phone' - 'email';
  c := jsonb_set(c, '{checkins}', coalesce(
         (select jsonb_agg(x - 'coachNotes') from jsonb_array_elements(coalesce(c->'checkins', '[]'::jsonb)) x), '[]'::jsonb));

  return jsonb_build_object(
    'client', c,
    'entries', (select coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'data', e.data) order by e.created_at), '[]'::jsonb)
                from public.client_entries e where e.owner = acc.owner and e.client_id = acc.client_id),
    'photoFolder', acc.owner::text || '/' || acc.client_id,
    'sessions', sess,
    'trainer', coalesce(trainer, '{}'::jsonb),
    'sessionsLeft', case when since is null then null else bought - used end,
    'joined', acc.joined_at is not null
  );
end;
$$;

-- Called when a client finishes setting up their account.
create or replace function public.client_joined() returns void
language sql security definer set search_path = public as $$
  update public.client_accounts set joined_at = coalesce(joined_at, now()) where user_id = auth.uid();
$$;

revoke all on function public.is_client_user() from public, anon;
revoke all on function public.client_portal()  from public, anon;
revoke all on function public.client_joined()  from public, anon;
grant execute on function public.is_client_user() to authenticated;
grant execute on function public.client_portal()  to authenticated;
grant execute on function public.client_joined()  to authenticated;

-- ===========================================================================
-- Client app, phase 2: clients log workouts, check-ins, measurements, habit
-- ticks and photos. Entries wait here until the trainer app merges them into
-- the client's record (then deletes them). Clients add entries only through
-- client_log(), which checks them.
-- ===========================================================================
create table if not exists public.client_entries (
  owner      uuid not null references auth.users (id) on delete cascade,
  id         text not null,
  client_id  text not null,
  user_id    uuid not null references auth.users (id) on delete cascade,
  kind       text not null check (kind in ('workout', 'checkin', 'progress', 'habit', 'photo', 'remove')),
  data       jsonb not null,
  created_at timestamptz not null default now(),
  primary key (owner, id),
  foreign key (owner, client_id) references public.clients (owner, id) on delete cascade
);
create index if not exists client_entries_by_client on public.client_entries (owner, client_id, created_at);
create index if not exists client_entries_by_user   on public.client_entries (user_id, created_at);
alter table public.client_entries enable row level security;
revoke all on public.client_entries from anon, authenticated;
grant select, delete on public.client_entries to authenticated;
drop policy if exists "trainer reads entries"  on public.client_entries;
drop policy if exists "trainer clears entries" on public.client_entries;
create policy "trainer reads entries"  on public.client_entries for select to authenticated using (owner = auth.uid());
create policy "trainer clears entries" on public.client_entries for delete to authenticated using (owner = auth.uid());

create or replace function public.client_log(p_kind text, p_data jsonb) returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  acc public.client_accounts;
begin
  select * into acc from public.client_accounts where user_id = auth.uid();
  if not found then raise exception 'This login is not linked to a client'; end if;
  if p_kind not in ('workout', 'checkin', 'progress', 'habit', 'photo', 'remove') then raise exception 'Unknown entry type'; end if;
  if jsonb_typeof(p_data) <> 'object' or coalesce(p_data->>'id', '') !~ '^[A-Za-z0-9_-]{1,40}$' then raise exception 'Bad entry'; end if;
  if octet_length(p_data::text) > 20000 then raise exception 'Entry too large'; end if;
  if (select count(*) from public.client_entries where user_id = auth.uid() and created_at > now() - interval '1 hour') >= 300 then
    raise exception 'Too many entries. Try again later.';
  end if;
  insert into public.client_entries (owner, id, client_id, user_id, kind, data)
  values (acc.owner, p_data->>'id', acc.client_id, auth.uid(), p_kind, p_data)
  on conflict (owner, id) do nothing;
end;
$$;
revoke all on function public.client_log(text, jsonb) from public, anon;
grant execute on function public.client_log(text, jsonb) to authenticated;

-- Clients may upload progress photos into their trainer's folder for them,
-- named <trainer>/<client>/c-<id>.jpg. They can't read, replace or delete photos.
drop policy if exists "client uploads photos" on storage.objects;
create policy "client uploads photos" on storage.objects for insert to authenticated with check (
  bucket_id = 'photos'
  and split_part(name, '/', 3) like 'c-%'
  and split_part(name, '/', 4) = ''
  and exists (select 1 from public.client_accounts a
              where a.user_id = auth.uid()
                and split_part(name, '/', 1) = a.owner::text
                and split_part(name, '/', 2) = a.client_id)
);
