import { useEffect, useMemo, useRef, useState } from 'react';
import { loadMapLibraries, mapId, mapsConfigured } from './googleMaps';
import type { ItineraryItem } from './supabase';

type MapStop = { placeId: string; title: string; date: string };
type Libraries = Awaited<ReturnType<typeof loadMapLibraries>>;
const mapDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

function linkedStops(items: ItineraryItem[]) {
  return items.flatMap(item => item.type === 'place' && item.google_place_id
    ? [{ placeId: item.google_place_id, title: item.title, date: item.planned_date }] : []);
}

export function ItineraryMap({ items, dayItems }: { items: ItineraryItem[]; dayItems: ItineraryItem[] }) {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<'day' | 'trip'>('day');
  const stops = useMemo(() => linkedStops(scope === 'day' ? dayItems : items), [scope, dayItems, items]);
  const allLinked = linkedStops(items).length;
  const dayPlaces = dayItems.filter(item => item.type === 'place').length;
  const dayLinked = linkedStops(dayItems).length;

  return (
    <section className="itinerary-map-section" aria-label="Itinerary map">
      <div className="map-heading">
        <div>
          <h3>Map</h3>
          <p className="intro">{dayLinked} of {dayPlaces} places linked on this day</p>
        </div>
        {mapsConfigured && allLinked > 0 && <button type="button" className="place-button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide map' : 'Show map'}
        </button>}
      </div>
      {!mapsConfigured ? <p className="intro">Google Maps is awaiting its API key.</p>
        : allLinked === 0 ? <p className="intro">Edit a place and link it through Google Places to add a map pin.</p> : null}
      {open && allLinked > 0 && <>
        <div className="map-scope" aria-label="Map range">
          <button type="button" aria-pressed={scope === 'day'} onClick={() => setScope('day')}>Selected day</button>
          <button type="button" aria-pressed={scope === 'trip'} onClick={() => setScope('trip')}>Entire trip</button>
        </div>
        <GoogleItineraryMap stops={stops} />
      </>}
    </section>
  );
}

function GoogleItineraryMap({ stops }: { stops: MapStop[] }) {
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState<{ map: google.maps.Map; libraries: Libraries } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const container = host.current;
    void loadMapLibraries().then(libraries => {
      if (cancelled || !container) return;
      const map = new libraries.maps.Map(container, {
        center: { lat: 0, lng: 0 }, zoom: 2, mapId,
        mapTypeControl: false, streetViewControl: false, fullscreenControl: true,
        gestureHandling: 'cooperative',
      });
      setReady({ map, libraries });
    }).catch(() => {
      if (!cancelled) { setError('Google Maps could not load. Close the map and try again.'); setLoading(false); }
    });
    return () => { cancelled = true; container?.replaceChildren(); };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const { map, libraries } = ready;
    let cancelled = false;
    const markers: google.maps.marker.AdvancedMarkerElement[] = [];
    const info = new libraries.maps.InfoWindow();
    setError('');
    setLoading(stops.length > 0);

    if (!stops.length) {
      setLoading(false);
    } else {
      const groups = new Map<string, MapStop[]>();
      for (const stop of stops) {
        const group = groups.get(stop.placeId) ?? [];
        group.push(stop);
        groups.set(stop.placeId, group);
      }
      const places = [...groups.entries()];
      const locations = places.map(async ([id]) => {
        const place = new libraries.places.Place({ id });
        await place.fetchFields({ fields: ['location'] });
        return place.location;
      });
      void Promise.allSettled(locations).then(results => {
        if (cancelled) return;
        const bounds = new libraries.core.LatLngBounds();
        results.forEach((result, index) => {
          if (result.status !== 'fulfilled' || !result.value) return;
          const group = places[index][1];
          const marker = new libraries.marker.AdvancedMarkerElement({ map, position: result.value, title: group[0].title, gmpClickable: true });
          marker.addEventListener('gmp-click', () => {
            const content = document.createElement('div');
            for (const stop of group) {
              const line = document.createElement('p');
              line.textContent = `${mapDay.format(new Date(`${stop.date}T00:00:00Z`))} · ${stop.title}`;
              content.appendChild(line);
            }
            info.setContent(content);
            info.open({ map, anchor: marker });
          });
          markers.push(marker);
          bounds.extend(result.value);
        });
        if (markers.length === 1) { map.setCenter(bounds.getCenter()); map.setZoom(15); }
        if (markers.length > 1) map.fitBounds(bounds, 48);
        const unavailable = places.length - markers.length;
        if (unavailable) setError(`${unavailable} linked ${unavailable === 1 ? 'place could' : 'places could'} not be located. You can relink them by editing the items.`);
        setLoading(false);
      }).catch(() => {
        if (!cancelled) { setError('The map could not display the linked places. Try again.'); setLoading(false); }
      });
    }

    return () => {
      cancelled = true;
      info.close();
      markers.forEach(marker => { marker.map = null; });
    };
  }, [ready, stops]);

  return <div className="map-view">
    <div className="map-canvas" ref={host} aria-label="Google map of linked itinerary places" hidden={!stops.length} />
    {loading && <p className="intro" role="status">Loading map locations…</p>}
    {!stops.length && <p className="intro">No places are linked for the selected day.</p>}
    {error && <p className="message error" role="alert">{error}</p>}
  </div>;
}
