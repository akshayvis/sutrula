create table public.trips (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 100),
  destination text not null check (char_length(btrim(destination)) between 1 and 120),
  starts_on date not null,
  ends_on date not null,
  created_at timestamptz not null default now(),
  constraint trips_valid_date_range check (ends_on >= starts_on)
);

create index trips_owner_starts_on_idx on public.trips (owner_id, starts_on desc, id);

alter table public.trips enable row level security;

revoke all on public.trips from public, anon, authenticated;
grant select on public.trips to authenticated;
grant insert (title, destination, starts_on, ends_on) on public.trips to authenticated;

create policy "Owners can read their trips"
  on public.trips for select to authenticated
  using (owner_id = (select auth.uid()));

create policy "Owners can create their trips"
  on public.trips for insert to authenticated
  with check (owner_id = (select auth.uid()));
