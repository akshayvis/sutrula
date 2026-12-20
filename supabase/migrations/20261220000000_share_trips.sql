create table public.trip_shares (
  trip_id uuid primary key references public.trips(id) on delete cascade,
  token uuid not null unique default gen_random_uuid()
);
alter table public.trip_shares enable row level security;
revoke all on public.trip_shares from public, anon, authenticated;

create function public.enable_trip_share(p_trip_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare result uuid;
begin
  perform 1 from public.trips where id = p_trip_id and owner_id = auth.uid() for update;
  if not found then raise exception 'Trip unavailable' using errcode = '42501'; end if;
  insert into public.trip_shares (trip_id) values (p_trip_id)
    on conflict (trip_id) do update set trip_id = excluded.trip_id
    returning token into result;
  return result;
end;
$$;

create function public.disable_trip_share(p_trip_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.trips where id = p_trip_id and owner_id = auth.uid() for update;
  if not found then raise exception 'Trip unavailable' using errcode = '42501'; end if;
  delete from public.trip_shares where trip_id = p_trip_id;
end;
$$;

create function public.read_shared_trip(p_token uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'trip', jsonb_build_object('id', t.id, 'title', t.title, 'destination', t.destination, 'starts_on', t.starts_on, 'ends_on', t.ends_on),
    'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.planned_date, i.position) from public.itinerary_items i where i.trip_id = t.id), '[]'::jsonb)
  ) from public.trip_shares s join public.trips t on t.id = s.trip_id where s.token = p_token;
$$;
revoke all on function public.enable_trip_share(uuid) from public, anon, authenticated;
revoke all on function public.disable_trip_share(uuid) from public, anon, authenticated;
revoke all on function public.read_shared_trip(uuid) from public, anon, authenticated;
grant execute on function public.enable_trip_share(uuid), public.disable_trip_share(uuid) to authenticated;
grant execute on function public.read_shared_trip(uuid) to anon, authenticated;
create function public.get_trip_share(p_trip_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select s.token from public.trip_shares s join public.trips t on t.id = s.trip_id
  where t.id = p_trip_id and t.owner_id = auth.uid();
$$;
revoke all on function public.get_trip_share(uuid) from public, anon, authenticated;
grant execute on function public.get_trip_share(uuid) to authenticated;
