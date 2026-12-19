-- Google Place IDs can be retained. Place coordinates and provider details are
-- fetched from Google when the map is displayed.
alter table public.itinerary_items add constraint itinerary_google_place_type
  check (google_place_id is null or (type = 'place' and char_length(btrim(google_place_id)) > 0));

drop function public.save_itinerary_item(uuid, uuid, date, text, text, time, time, text);

create function public.save_itinerary_item(
  p_trip_id uuid, p_item_id uuid, p_planned_date date, p_title text, p_type text,
  p_start_time time without time zone, p_end_time time without time zone, p_planning_notes text,
  p_google_place_id text default ''
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_trip public.trips%rowtype;
  v_item public.itinerary_items%rowtype;
  v_position integer;
  v_place_id text;
  v_id uuid;
begin
  select * into v_trip from public.trips where id = p_trip_id and owner_id = auth.uid() for update;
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
    select coalesce(max(position), 0) + 1 into v_position from public.itinerary_items
      where trip_id = p_trip_id and planned_date = p_planned_date;
  end if;

  -- An omitted argument preserves an existing link for older clients; null
  -- explicitly removes it. Activity items never carry a place link.
  if p_type = 'place' then
    v_place_id := case when p_google_place_id = '' then v_item.google_place_id else nullif(btrim(p_google_place_id), '') end;
  end if;

  if p_item_id is null then
    insert into public.itinerary_items (trip_id, planned_date, title, type, start_time, end_time, position, planning_notes, google_place_id)
      values (p_trip_id, p_planned_date, btrim(p_title), p_type, p_start_time, p_end_time, v_position, coalesce(btrim(p_planning_notes), ''), v_place_id)
      returning id into v_id;
  else
    update public.itinerary_items set planned_date = p_planned_date, title = btrim(p_title), type = p_type,
      start_time = p_start_time, end_time = p_end_time, position = v_position, planning_notes = coalesce(btrim(p_planning_notes), ''),
      google_place_id = v_place_id where id = p_item_id returning id into v_id;
  end if;
  return v_id;
end;
$$;

revoke all on function public.save_itinerary_item(uuid, uuid, date, text, text, time, time, text, text) from public, anon, authenticated;
grant execute on function public.save_itinerary_item(uuid, uuid, date, text, text, time, time, text, text) to authenticated;
