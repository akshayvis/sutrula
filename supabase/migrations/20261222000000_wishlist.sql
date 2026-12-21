create table public.trip_wishlist (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 150),
  type text not null check (type in ('place', 'activity')),
  notes text not null default '' check (char_length(notes) <= 2000),
  created_at timestamptz not null default now()
);
alter table public.trip_wishlist enable row level security;
revoke all on public.trip_wishlist from public, anon, authenticated;

-- A soft reference preserves the relationship when a wishlist idea is removed
-- and later restored from history. The edit functions control all writes.
alter table public.itinerary_items add column wishlist_item_id uuid;
alter table public.trip_edit_history add column resource text not null default 'itinerary'
  check (resource in ('itinerary', 'wishlist'));

-- Older snapshots were made before this column existed. Normalizing them keeps
-- old history comparable with the current itinerary representation.
update public.trip_edit_history h set
  before_items = (select coalesce(jsonb_agg(value || '{"wishlist_item_id":null}'::jsonb order by ord),'[]'::jsonb) from jsonb_array_elements(h.before_items) with ordinality a(value,ord)),
  after_items = (select coalesce(jsonb_agg(value || '{"wishlist_item_id":null}'::jsonb order by ord),'[]'::jsonb) from jsonb_array_elements(h.after_items) with ordinality a(value,ord));

create function public.wishlist_snapshot(p_trip_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(w) order by w.id),'[]'::jsonb) from public.trip_wishlist w where w.trip_id=p_trip_id;
$$;
create function public.record_wishlist_edit(p_trip_id uuid,p_action text,p_title text,p_before jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare after_state jsonb; actor text;
begin
  after_state := public.wishlist_snapshot(p_trip_id);
  if after_state=p_before then return; end if;
  select coalesce(u.email,'Unknown user') into actor from auth.users u where u.id=auth.uid();
  insert into public.trip_edit_history(trip_id,actor_id,actor_email,action,item_title,before_items,after_items,resource)
  values(p_trip_id,auth.uid(),coalesce(actor,'Unknown user'),p_action,p_title,p_before,after_state,'wishlist');
end $$;
revoke all on function public.wishlist_snapshot(uuid),public.record_wishlist_edit(uuid,text,text,jsonb) from public,anon,authenticated;

create function public.list_trip_wishlist(p_trip_id uuid)
returns table(id uuid,trip_id uuid,title text,type text,notes text,created_at timestamptz,added boolean)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.can_edit_trip(p_trip_id) then raise exception 'Trip unavailable' using errcode='42501'; end if;
  return query select w.id,w.trip_id,w.title,w.type,w.notes,w.created_at,
    exists(select 1 from public.itinerary_items i where i.trip_id=w.trip_id and i.wishlist_item_id=w.id)
    from public.trip_wishlist w where w.trip_id=p_trip_id order by w.created_at,w.id;
end $$;

create function public.save_wishlist_item(p_trip_id uuid,p_id uuid,p_title text,p_type text,p_notes text) returns uuid
language plpgsql security definer set search_path='' as $$
declare before_state jsonb; result uuid;
begin
  perform 1 from public.trips where id=p_trip_id and public.can_edit_trip(p_trip_id) for update;
  if not found then raise exception 'Trip unavailable' using errcode='42501'; end if;
  before_state := public.wishlist_snapshot(p_trip_id);
  if p_id is null then
    insert into public.trip_wishlist(trip_id,title,type,notes) values(p_trip_id,btrim(p_title),p_type,coalesce(btrim(p_notes),'')) returning id into result;
  else
    update public.trip_wishlist set title=btrim(p_title),type=p_type,notes=coalesce(btrim(p_notes),'') where id=p_id and trip_id=p_trip_id returning id into result;
    if not found then raise exception 'Wishlist item unavailable' using errcode='42501'; end if;
  end if;
  perform public.record_wishlist_edit(p_trip_id,case when p_id is null then 'added to wishlist' else 'edited wishlist item' end,btrim(p_title),before_state);
  return result;
end $$;

create function public.delete_wishlist_item(p_trip_id uuid,p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare before_state jsonb; item_title text;
begin
  perform 1 from public.trips where id=p_trip_id and public.can_edit_trip(p_trip_id) for update;
  if not found then raise exception 'Trip unavailable' using errcode='42501'; end if;
  before_state := public.wishlist_snapshot(p_trip_id);
  delete from public.trip_wishlist where id=p_id and trip_id=p_trip_id returning title into item_title;
  if not found then raise exception 'Wishlist item unavailable' using errcode='42501'; end if;
  perform public.record_wishlist_edit(p_trip_id,'removed from wishlist',item_title,before_state);
end $$;

create function public.schedule_wishlist_item(p_trip_id uuid,p_id uuid,p_date date,p_start time,p_end time) returns uuid
language plpgsql security definer set search_path='' as $$
declare before_state jsonb; idea public.trip_wishlist%rowtype; result uuid;
begin
  perform 1 from public.trips where id=p_trip_id and public.can_edit_trip(p_trip_id) for update;
  if not found then raise exception 'Trip unavailable' using errcode='42501'; end if;
  select * into idea from public.trip_wishlist where id=p_id and trip_id=p_trip_id;
  if not found then raise exception 'Wishlist item unavailable' using errcode='42501'; end if;
  if exists(select 1 from public.itinerary_items where trip_id=p_trip_id and wishlist_item_id=p_id) then
    raise exception 'This item is already on the itinerary' using errcode='22023';
  end if;
  before_state := public.itinerary_snapshot(p_trip_id);
  result := public.save_itinerary_item_internal(p_trip_id,null,p_date,idea.title,idea.type,p_start,p_end,idea.notes,null,false,false);
  update public.itinerary_items set wishlist_item_id=p_id where id=result and trip_id=p_trip_id;
  perform public.record_trip_edit(p_trip_id,'added from wishlist',idea.title,before_state);
  return result;
end $$;
revoke all on function public.list_trip_wishlist(uuid),public.save_wishlist_item(uuid,uuid,text,text,text),public.delete_wishlist_item(uuid,uuid),public.schedule_wishlist_item(uuid,uuid,date,time,time) from public,anon,authenticated;
grant execute on function public.list_trip_wishlist(uuid),public.save_wishlist_item(uuid,uuid,text,text,text),public.delete_wishlist_item(uuid,uuid),public.schedule_wishlist_item(uuid,uuid,date,time,time) to authenticated;

create function public.revert_wishlist_history(p_trip_id uuid,p_history_id bigint) returns void
language plpgsql security definer set search_path='' as $$
declare entry public.trip_edit_history%rowtype; current_state jsonb; affected uuid[];
begin
  select * into entry from public.trip_edit_history where id=p_history_id and trip_id=p_trip_id and resource='wishlist';
  if not found then raise exception 'History entry unavailable' using errcode='22023'; end if;
  current_state := public.wishlist_snapshot(p_trip_id);
  select array_agg(coalesce(b.id,a.id)::uuid) into affected
    from (select value->>'id' id,value from jsonb_array_elements(entry.before_items)) b
    full join (select value->>'id' id,value from jsonb_array_elements(entry.after_items)) a using(id)
    where b.value is distinct from a.value;
  if exists (select 1 from unnest(affected) x(id)
    where (select value from jsonb_array_elements(entry.after_items) where value->>'id'=x.id::text)
      is distinct from (select value from jsonb_array_elements(current_state) where value->>'id'=x.id::text)) then
    raise exception 'This change overlaps with a later edit. Review the newer changes first.' using errcode='22023';
  end if;
  delete from public.trip_wishlist where trip_id=p_trip_id and id=any(affected);
  insert into public.trip_wishlist(id,trip_id,title,type,notes,created_at)
    select i.id,i.trip_id,i.title,i.type,i.notes,i.created_at from jsonb_populate_recordset(null::public.trip_wishlist,entry.before_items) i where i.id=any(affected);
  perform public.record_wishlist_edit(p_trip_id,'reverted wishlist change',entry.item_title,current_state);
end $$;
revoke all on function public.revert_wishlist_history(uuid,bigint) from public,anon,authenticated;

create or replace function public.revert_trip_edit(p_trip_id uuid,p_history_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare entry public.trip_edit_history%rowtype; current_state jsonb; affected uuid[]; item public.itinerary_items%rowtype;
begin
  perform 1 from public.trips where id=p_trip_id and owner_id=auth.uid() for update;
  if not found then raise exception 'Trip unavailable' using errcode='42501'; end if;
  select * into entry from public.trip_edit_history where id=p_history_id and trip_id=p_trip_id;
  if not found then raise exception 'History entry unavailable' using errcode='22023'; end if;
  if entry.resource = 'wishlist' then
    perform public.revert_wishlist_history(p_trip_id,p_history_id);
    return;
  end if;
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
    insert into public.itinerary_items(id,trip_id,planned_date,title,type,start_time,end_time,position,planning_notes,google_place_id,time_locked,wishlist_item_id)
    values(item.id,item.trip_id,item.planned_date,item.title,item.type,item.start_time,item.end_time,item.position,item.planning_notes,item.google_place_id,item.time_locked,item.wishlist_item_id);
  end loop;
  set constraints public.itinerary_day_position immediate;
  perform public.record_trip_edit(p_trip_id,'reverted',entry.item_title,current_state);
exception when unique_violation then
  raise exception 'The original position is occupied by another item. Move it before reverting.' using errcode='22023';
end $$;

