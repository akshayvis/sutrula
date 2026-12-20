-- Collaborators are explicitly added to each trip by the owner.
create table public.trip_collaborators (
  trip_id uuid not null references public.trips(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and length(email) between 3 and 254),
  added_at timestamptz not null default now(),
  primary key (trip_id, email)
);
alter table public.trip_collaborators enable row level security;
revoke all on public.trip_collaborators from public, anon, authenticated;

create function public.can_edit_trip(p_trip_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.trips t where t.id=p_trip_id and (
    t.owner_id=auth.uid() or exists (
      select 1 from public.trip_collaborators c join auth.users u on u.id=auth.uid()
      where c.trip_id=t.id and u.email_confirmed_at is not null and c.email=lower(u.email)
    )
  ));
$$;
revoke all on function public.can_edit_trip(uuid) from public, anon, authenticated;
grant execute on function public.can_edit_trip(uuid) to authenticated;

create policy "Collaborators can read their trips" on public.trips for select to authenticated
  using (public.can_edit_trip(id));
create policy "Collaborators can read their itinerary" on public.itinerary_items for select to authenticated
  using (public.can_edit_trip(trip_id));

create function public.list_trip_collaborators(p_trip_id uuid) returns table(email text, added_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.trips where id=p_trip_id and owner_id=auth.uid()) then
    raise exception 'Trip unavailable' using errcode='42501';
  end if;
  return query select c.email,c.added_at from public.trip_collaborators c where c.trip_id=p_trip_id order by c.added_at;
end $$;
create function public.add_trip_collaborator(p_trip_id uuid,p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare normalized text := lower(btrim(p_email));
begin
  perform 1 from public.trips where id=p_trip_id and owner_id=auth.uid() for update;
  if not found then raise exception 'Trip unavailable' using errcode='42501'; end if;
  if normalized is null or length(normalized)>254 or normalized !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Enter a valid email address' using errcode='22023';
  end if;
  insert into public.trip_collaborators(trip_id,email) values(p_trip_id,normalized) on conflict do nothing;
end $$;
create function public.remove_trip_collaborator(p_trip_id uuid,p_email text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.trips where id=p_trip_id and owner_id=auth.uid() for update;
  if not found then raise exception 'Trip unavailable' using errcode='42501'; end if;
  delete from public.trip_collaborators where trip_id=p_trip_id and email=lower(btrim(p_email));
end $$;
revoke all on function public.list_trip_collaborators(uuid), public.add_trip_collaborator(uuid,text), public.remove_trip_collaborator(uuid,text) from public,anon,authenticated;
grant execute on function public.list_trip_collaborators(uuid), public.add_trip_collaborator(uuid,text), public.remove_trip_collaborator(uuid,text) to authenticated;

create table public.trip_edit_history (
  id bigint generated always as identity primary key,
  trip_id uuid not null references public.trips(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  actor_email text not null,
  action text not null,
  item_title text not null,
  created_at timestamptz not null default now(),
  before_items jsonb not null,
  after_items jsonb not null
);
create index trip_edit_history_trip_id_idx on public.trip_edit_history(trip_id,id desc);
alter table public.trip_edit_history enable row level security;
revoke all on public.trip_edit_history from public, anon, authenticated;

create function public.itinerary_snapshot(p_trip_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(i) order by i.id),'[]'::jsonb) from public.itinerary_items i where i.trip_id=p_trip_id;
$$;
create function public.record_trip_edit(p_trip_id uuid,p_action text,p_title text,p_before jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare after_state jsonb; actor text;
begin
  after_state := public.itinerary_snapshot(p_trip_id);
  if after_state = p_before then return; end if;
  select coalesce(u.email,'Unknown user') into actor from auth.users u where u.id=auth.uid();
  insert into public.trip_edit_history(trip_id,actor_id,actor_email,action,item_title,before_items,after_items)
  values(p_trip_id,auth.uid(),coalesce(actor,'Unknown user'),p_action,p_title,p_before,after_state);
end $$;
revoke all on function public.itinerary_snapshot(uuid),public.record_trip_edit(uuid,text,text,jsonb) from public,anon,authenticated;

create or replace function public.save_itinerary_item_internal(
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
  select * into v_trip from public.trips where id = p_trip_id and public.can_edit_trip(p_trip_id) for update;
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

create or replace function public.reorder_itinerary_item_internal(p_trip_id uuid, p_item_id uuid, p_direction integer)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_item public.itinerary_items%rowtype;
  v_neighbor public.itinerary_items%rowtype;
begin
  perform 1 from public.trips where id = p_trip_id and public.can_edit_trip(p_trip_id) for update;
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

create or replace function public.delete_itinerary_item_internal(p_trip_id uuid, p_item_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.trips where id = p_trip_id and public.can_edit_trip(p_trip_id) for update;
  if not found then raise exception 'Trip unavailable' using errcode = '42501'; end if;
  delete from public.itinerary_items where id = p_item_id and trip_id = p_trip_id;
  if not found then raise exception 'Itinerary item unavailable' using errcode = '42501'; end if;
end;
$$;


revoke all on function public.save_itinerary_item_internal(uuid,uuid,date,text,text,time,time,text,text,boolean,boolean), public.reorder_itinerary_item_internal(uuid,uuid,integer), public.delete_itinerary_item_internal(uuid,uuid) from public,anon,authenticated;

create or replace function public.save_itinerary_item(p_trip_id uuid,p_item_id uuid,p_planned_date date,p_title text,p_type text,p_start_time time,p_end_time time,p_planning_notes text,p_google_place_id text default '',p_time_locked boolean default null,p_shift_following boolean default false) returns uuid
language plpgsql security definer set search_path = '' as $$
declare before_state jsonb; result uuid;
begin
  perform 1 from public.trips where id=p_trip_id and public.can_edit_trip(p_trip_id) for update;
  if not found then raise exception 'Trip unavailable' using errcode='42501'; end if;
  before_state := public.itinerary_snapshot(p_trip_id);
  result := public.save_itinerary_item_internal(p_trip_id,p_item_id,p_planned_date,p_title,p_type,p_start_time,p_end_time,p_planning_notes,p_google_place_id,p_time_locked,p_shift_following);
  perform public.record_trip_edit(p_trip_id,case when p_item_id is null then 'added' else 'edited' end,btrim(p_title),before_state);
  return result;
end $$;
create or replace function public.reorder_itinerary_item(p_trip_id uuid,p_item_id uuid,p_direction integer) returns void
language plpgsql security definer set search_path = '' as $$
declare before_state jsonb; title text;
begin
  perform 1 from public.trips where id=p_trip_id and public.can_edit_trip(p_trip_id) for update;
  if not found then raise exception 'Trip unavailable' using errcode='42501'; end if;
  before_state := public.itinerary_snapshot(p_trip_id);
  select i.title into title from public.itinerary_items i where i.trip_id=p_trip_id and i.id=p_item_id;
  perform public.reorder_itinerary_item_internal(p_trip_id,p_item_id,p_direction);
  perform public.record_trip_edit(p_trip_id,'moved',title,before_state);
end $$;
create or replace function public.delete_itinerary_item(p_trip_id uuid,p_item_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare before_state jsonb; title text;
begin
  perform 1 from public.trips where id=p_trip_id and public.can_edit_trip(p_trip_id) for update;
  if not found then raise exception 'Trip unavailable' using errcode='42501'; end if;
  before_state := public.itinerary_snapshot(p_trip_id);
  select i.title into title from public.itinerary_items i where i.trip_id=p_trip_id and i.id=p_item_id;
  perform public.delete_itinerary_item_internal(p_trip_id,p_item_id);
  perform public.record_trip_edit(p_trip_id,'removed',title,before_state);
end $$;

-- Revert only the rows changed by the selected operation. Refuse if a later
-- operation changed those rows, so reverting never silently overwrites work.
create function public.revert_trip_edit(p_trip_id uuid,p_history_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare entry public.trip_edit_history%rowtype; current_state jsonb; affected uuid[]; item public.itinerary_items%rowtype;
begin
  perform 1 from public.trips where id=p_trip_id and owner_id=auth.uid() for update;
  if not found then raise exception 'Trip unavailable' using errcode='42501'; end if;
  select * into entry from public.trip_edit_history where id=p_history_id and trip_id=p_trip_id;
  if not found then raise exception 'History entry unavailable' using errcode='22023'; end if;
  current_state := public.itinerary_snapshot(p_trip_id);
  select array_agg(coalesce(b.id,a.id)::uuid) into affected
  from (select value->>'id' id,value from jsonb_array_elements(entry.before_items)) b
  full join (select value->>'id' id,value from jsonb_array_elements(entry.after_items)) a using(id)
  where b.value is distinct from a.value;
  if exists (
    select 1 from unnest(affected) x(id)
    where (select value from jsonb_array_elements(entry.after_items) where value->>'id'=x.id::text)
      is distinct from (select value from jsonb_array_elements(current_state) where value->>'id'=x.id::text)
  ) then raise exception 'This change overlaps with a later edit. Review the newer changes first.' using errcode='22023'; end if;
  set constraints public.itinerary_day_position deferred;
  delete from public.itinerary_items where trip_id=p_trip_id and id=any(affected);
  for item in select i.* from jsonb_populate_recordset(null::public.itinerary_items,entry.before_items) i
    where i.id=any(affected) order by i.planned_date,i.position
  loop
    if exists (select 1 from public.itinerary_items where trip_id=p_trip_id and planned_date=item.planned_date and position=item.position) then
      update public.itinerary_items set position=position+1
        where trip_id=p_trip_id and planned_date=item.planned_date and position>=item.position;
    end if;
    insert into public.itinerary_items(id,trip_id,planned_date,title,type,start_time,end_time,position,planning_notes,google_place_id,time_locked)
    values(item.id,item.trip_id,item.planned_date,item.title,item.type,item.start_time,item.end_time,item.position,item.planning_notes,item.google_place_id,item.time_locked);
  end loop;
  set constraints public.itinerary_day_position immediate;
  perform public.record_trip_edit(p_trip_id,'reverted',entry.item_title,current_state);
exception when unique_violation then
  raise exception 'The original position is occupied by another item. Move it before reverting.' using errcode='22023';
end $$;

create function public.list_trip_history(p_trip_id uuid) returns table(id bigint,actor_email text,action text,item_title text,created_at timestamptz,before_items jsonb,after_items jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_edit_trip(p_trip_id) then raise exception 'Trip unavailable' using errcode='42501'; end if;
  return query select h.id,h.actor_email,h.action,h.item_title,h.created_at,h.before_items,h.after_items
    from public.trip_edit_history h where h.trip_id=p_trip_id order by h.id desc;
end $$;
revoke all on function public.revert_trip_edit(uuid,bigint), public.list_trip_history(uuid) from public,anon,authenticated;
grant execute on function public.revert_trip_edit(uuid,bigint), public.list_trip_history(uuid) to authenticated;
