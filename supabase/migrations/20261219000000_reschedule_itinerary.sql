alter table public.itinerary_items add column time_locked boolean not null default false;
alter table public.itinerary_items add constraint itinerary_lock_has_time
  check (not time_locked or start_time is not null or end_time is not null);

-- Express the end of a timed item relative to its itinerary day, including an
-- overnight end time. An item with just one time uses that time as its anchor.
create function public.itinerary_end_seconds(p_start time, p_end time)
returns numeric language sql immutable set search_path = ''
as $$
  select coalesce(extract(epoch from p_end), extract(epoch from p_start))
    + case when p_end < p_start then 86400 else 0 end;
$$;
revoke all on function public.itinerary_end_seconds(time, time) from public, anon, authenticated;

drop function public.save_itinerary_item(uuid, uuid, date, text, text, time, time, text, text);

create function public.save_itinerary_item(
  p_trip_id uuid, p_item_id uuid, p_planned_date date, p_title text, p_type text,
  p_start_time time, p_end_time time, p_planning_notes text,
  p_google_place_id text default '', p_time_locked boolean default null, p_shift_following boolean default false
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_trip public.trips%rowtype;
  v_item public.itinerary_items%rowtype;
  v_position integer;
  v_place_id text;
  v_time_locked boolean;
  v_id uuid;
  v_delta numeric;
  v_next_locked public.itinerary_items%rowtype;
  v_previous_locked public.itinerary_items%rowtype;
  v_following public.itinerary_items%rowtype;
  v_new_start numeric;
  v_new_end numeric;
  v_latest_end numeric;
  v_interval interval;
begin
  -- Use the same parent lock as the other itinerary mutations. A conflicting
  -- shift raises an exception, rolling back both the edit and every shifted row.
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

  if p_type = 'place' then
    v_place_id := case when p_google_place_id = '' then v_item.google_place_id else nullif(btrim(p_google_place_id), '') end;
  end if;
  v_time_locked := coalesce(p_time_locked, v_item.time_locked, false)
    and (p_start_time is not null or p_end_time is not null);

  if p_shift_following and p_item_id is not null and v_item.planned_date = p_planned_date then
    v_delta := public.itinerary_end_seconds(p_start_time, p_end_time)
      - public.itinerary_end_seconds(v_item.start_time, v_item.end_time);

    if v_delta <> 0 then
      v_interval := make_interval(secs => v_delta::double precision);
      v_latest_end := public.itinerary_end_seconds(p_start_time, p_end_time);

      select * into v_previous_locked from public.itinerary_items
        where trip_id = p_trip_id and planned_date = p_planned_date and position < v_position and time_locked
        order by position desc limit 1;
      if found and extract(epoch from coalesce(p_start_time, p_end_time)) < public.itinerary_end_seconds(v_previous_locked.start_time, v_previous_locked.end_time) then
        raise exception 'This change would overlap the locked activity “%”. Adjust its time or turn off shifting.', v_previous_locked.title using errcode = '22023';
      end if;

      select * into v_next_locked from public.itinerary_items
        where trip_id = p_trip_id and planned_date = p_planned_date and position > v_position and time_locked
        order by position limit 1;

      for v_following in select * from public.itinerary_items
        where trip_id = p_trip_id and planned_date = p_planned_date and position > v_position
          and (v_next_locked.id is null or position < v_next_locked.position)
          and (start_time is not null or end_time is not null)
        order by position
      loop
        v_new_start := extract(epoch from v_following.start_time) + v_delta;
        v_new_end := public.itinerary_end_seconds(v_following.start_time, v_following.end_time) + v_delta;

        -- A start on another calendar day needs an explicit day reassignment.
        -- An overnight end remains valid when there is a start on this day.
        if coalesce(v_new_start, v_new_end) < 0 or coalesce(v_new_start, v_new_end) >= 86400 then
          raise exception 'Shifting would move “%” to another day. Change its day manually or turn off shifting.', v_following.title using errcode = '22023';
        end if;

        update public.itinerary_items set start_time = start_time + v_interval, end_time = end_time + v_interval
          where id = v_following.id;
        v_latest_end := greatest(v_latest_end, v_new_end);
      end loop;

      if v_next_locked.id is not null and v_latest_end > extract(epoch from coalesce(v_next_locked.start_time, v_next_locked.end_time)) then
        raise exception 'Shifting would overlap the locked activity “%”. Adjust its time or turn off shifting.', v_next_locked.title using errcode = '22023';
      end if;
    end if;
  end if;

  if p_item_id is null then
    insert into public.itinerary_items (trip_id, planned_date, title, type, start_time, end_time, position, planning_notes, google_place_id, time_locked)
      values (p_trip_id, p_planned_date, btrim(p_title), p_type, p_start_time, p_end_time, v_position, coalesce(btrim(p_planning_notes), ''), v_place_id, v_time_locked)
      returning id into v_id;
  else
    update public.itinerary_items set planned_date = p_planned_date, title = btrim(p_title), type = p_type,
      start_time = p_start_time, end_time = p_end_time, position = v_position, planning_notes = coalesce(btrim(p_planning_notes), ''),
      google_place_id = v_place_id, time_locked = v_time_locked where id = p_item_id returning id into v_id;
  end if;
  return v_id;
end;
$$;

revoke all on function public.save_itinerary_item(uuid, uuid, date, text, text, time, time, text, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.save_itinerary_item(uuid, uuid, date, text, text, time, time, text, text, boolean, boolean) to authenticated;
