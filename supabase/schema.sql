-- ===========================================================================
-- PT Client Manager: database setup for Supabase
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
