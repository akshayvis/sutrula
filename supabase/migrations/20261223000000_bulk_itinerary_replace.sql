-- Replace a trip's itinerary atomically and record one revertible change.
-- Wishlist rows are intentionally not touched by this function.
create or replace function public.replace_trip_itinerary(p_trip_id uuid, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip public.trips%rowtype;
  v_before jsonb;
  v_item record;
  v_count integer := 0;
begin
  select * into v_trip
    from public.trips
    where id = p_trip_id and public.can_edit_trip(p_trip_id)
    for update;
  if not found then
    raise exception 'Trip unavailable' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 100 then
    raise exception 'Invalid itinerary payload' using errcode = '22023';
  end if;

  v_before := public.itinerary_snapshot(p_trip_id);

  for v_item in
    select * from jsonb_to_recordset(p_items) as x(
      planned_date date,
      title text,
      type text,
      start_time time,
      end_time time,
      position integer,
      planning_notes text,
      google_place_id text,
      time_locked boolean,
      wishlist_item_id uuid
    )
  loop
    v_count := v_count + 1;
    if v_item.planned_date is null or v_item.planned_date not between v_trip.starts_on and v_trip.ends_on then
      raise exception 'Every item must use a date within the trip' using errcode = '22023';
    end if;
    if v_item.title is null or char_length(btrim(v_item.title)) not between 1 and 150 then
      raise exception 'Every item needs a title of 1–150 characters' using errcode = '22023';
    end if;
    if v_item.type not in ('place', 'activity') then
      raise exception 'Every item needs a valid type' using errcode = '22023';
    end if;
    if coalesce(v_item.planning_notes, '') is not null and char_length(v_item.planning_notes) > 2000 then
      raise exception 'Planning notes are limited to 2000 characters' using errcode = '22023';
    end if;
  end loop;

  delete from public.itinerary_items where trip_id = p_trip_id;

  for v_item in
    select * from jsonb_to_recordset(p_items) as x(
      planned_date date,
      title text,
      type text,
      start_time time,
      end_time time,
      position integer,
      planning_notes text,
      google_place_id text,
      time_locked boolean,
      wishlist_item_id uuid
    )
  loop
    insert into public.itinerary_items(
      id, trip_id, planned_date, title, type, start_time, end_time, position,
      planning_notes, google_place_id, time_locked, wishlist_item_id
    ) values (
      gen_random_uuid(), p_trip_id, v_item.planned_date, btrim(v_item.title), v_item.type,
      v_item.start_time, v_item.end_time, coalesce(v_item.position, v_count),
      coalesce(btrim(v_item.planning_notes), ''), nullif(btrim(v_item.google_place_id), ''),
      coalesce(v_item.time_locked, false), v_item.wishlist_item_id
    );
  end loop;

  perform public.record_trip_edit(
    p_trip_id,
    'replaced itinerary plan',
    'New Orleans itinerary plan',
    v_before
  );
end;
$$;

revoke all on function public.replace_trip_itinerary(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.replace_trip_itinerary(uuid, jsonb) to authenticated;
