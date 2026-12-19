create table public.itinerary_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  planned_date date not null,
  title text not null check (char_length(btrim(title)) between 1 and 150),
  type text not null check (type in ('place', 'activity')),
  start_time time without time zone,
  end_time time without time zone,
  position integer not null check (position > 0),
  planning_notes text not null default '' check (char_length(planning_notes) <= 2000),
  google_place_id text,
  constraint itinerary_day_position unique (trip_id, planned_date, position) deferrable initially deferred
);

alter table public.itinerary_items enable row level security;
revoke all on public.itinerary_items from public, anon, authenticated;
grant select on public.itinerary_items to authenticated;

create policy "Owners can read their itinerary"
  on public.itinerary_items for select to authenticated
  using (exists (
    select 1 from public.trips
    where trips.id = itinerary_items.trip_id and trips.owner_id = (select auth.uid())
  ));

-- All writes lock the same parent trip, so simultaneous adds, moves and reorders
-- cannot assign overlapping positions. The owner check also protects RPC access.
create function public.save_itinerary_item(
  p_trip_id uuid,
  p_item_id uuid,
  p_planned_date date,
  p_title text,
  p_type text,
  p_start_time time without time zone,
  p_end_time time without time zone,
  p_planning_notes text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_trip public.trips%rowtype;
  v_item public.itinerary_items%rowtype;
  v_position integer;
  v_id uuid;
begin
  select * into v_trip from public.trips
    where id = p_trip_id and owner_id = auth.uid() for update;
  if not found then raise exception 'Trip unavailable' using errcode = '42501'; end if;
  if p_planned_date is null or p_planned_date not between v_trip.starts_on and v_trip.ends_on then
    raise exception 'Choose a date within the trip' using errcode = '22023';
  end if;

  if p_item_id is not null then
    select * into v_item from public.itinerary_items where id = p_item_id and trip_id = p_trip_id;
    if not found then raise exception 'Itinerary item unavailable' using errcode = '42501'; end if;
  end if;

  if p_item_id is not null and v_item.planned_date = p_planned_date then
    v_position := v_item.position;
  else
    select coalesce(max(position), 0) + 1 into v_position
      from public.itinerary_items where trip_id = p_trip_id and planned_date = p_planned_date;
  end if;

  if p_item_id is null then
    insert into public.itinerary_items (trip_id, planned_date, title, type, start_time, end_time, position, planning_notes)
      values (p_trip_id, p_planned_date, btrim(p_title), p_type, p_start_time, p_end_time, v_position, coalesce(btrim(p_planning_notes), ''))
      returning id into v_id;
  else
    update public.itinerary_items set planned_date = p_planned_date, title = btrim(p_title), type = p_type,
      start_time = p_start_time, end_time = p_end_time, position = v_position, planning_notes = coalesce(btrim(p_planning_notes), '')
      where id = p_item_id returning id into v_id;
  end if;
  return v_id;
end;
$$;

create function public.reorder_itinerary_item(p_trip_id uuid, p_item_id uuid, p_direction integer)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_item public.itinerary_items%rowtype;
  v_neighbor public.itinerary_items%rowtype;
begin
  perform 1 from public.trips where id = p_trip_id and owner_id = auth.uid() for update;
  if not found then raise exception 'Trip unavailable' using errcode = '42501'; end if;
  if p_direction is null or p_direction not in (-1, 1) then
    raise exception 'Invalid direction' using errcode = '22023';
  end if;
  select * into v_item from public.itinerary_items where id = p_item_id and trip_id = p_trip_id;
  if not found then raise exception 'Itinerary item unavailable' using errcode = '42501'; end if;

  select * into v_neighbor from public.itinerary_items
    where trip_id = p_trip_id and planned_date = v_item.planned_date
      and (position - v_item.position) * p_direction > 0
    order by abs(position - v_item.position) limit 1;
  if found then
    update public.itinerary_items set position = case when id = v_item.id then v_neighbor.position else v_item.position end
      where id in (v_item.id, v_neighbor.id);
  end if;
end;
$$;

create function public.delete_itinerary_item(p_trip_id uuid, p_item_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.trips where id = p_trip_id and owner_id = auth.uid() for update;
  if not found then raise exception 'Trip unavailable' using errcode = '42501'; end if;
  delete from public.itinerary_items where id = p_item_id and trip_id = p_trip_id;
  if not found then raise exception 'Itinerary item unavailable' using errcode = '42501'; end if;
end;
$$;

revoke all on function public.save_itinerary_item(uuid, uuid, date, text, text, time, time, text) from public, anon, authenticated;
revoke all on function public.reorder_itinerary_item(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.delete_itinerary_item(uuid, uuid) from public, anon, authenticated;
grant execute on function public.save_itinerary_item(uuid, uuid, date, text, text, time, time, text) to authenticated;
grant execute on function public.reorder_itinerary_item(uuid, uuid, integer) to authenticated;
grant execute on function public.delete_itinerary_item(uuid, uuid) to authenticated;
