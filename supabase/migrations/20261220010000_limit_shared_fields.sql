create or replace function public.read_shared_trip(p_token uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'trip', jsonb_build_object('id', t.id, 'title', t.title, 'destination', t.destination, 'starts_on', t.starts_on, 'ends_on', t.ends_on),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
      'id', i.id, 'trip_id', i.trip_id, 'planned_date', i.planned_date,
      'title', i.title, 'type', i.type, 'start_time', i.start_time,
      'end_time', i.end_time, 'position', i.position, 'planning_notes', i.planning_notes,
      'google_place_id', i.google_place_id, 'time_locked', i.time_locked
    ) order by i.planned_date, i.position) from public.itinerary_items i where i.trip_id = t.id), '[]'::jsonb)
  ) from public.trip_shares s join public.trips t on t.id = s.trip_id where s.token = p_token;
$$;
