import { useEffect, useRef, useState } from 'react';
import { loadPlaces, mapsConfigured } from './googleMaps';

type Props = {
  placeId: string | null;
  disabled: boolean;
  onChange: (placeId: string | null) => void;
  onPending: (pending: boolean) => void;
};

export function PlacePicker({ placeId, disabled, onChange, onPending }: Props) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const host = useRef<HTMLDivElement>(null);
  const widget = useRef<google.maps.places.PlaceAutocompleteElement | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let element: google.maps.places.PlaceAutocompleteElement | undefined;
    let selection = 0;
    setLoading(true);
    setError('');

    async function selectPlace(event: Event) {
      const attempt = ++selection;
      setLoading(true);
      onPending(true);
      setError('');
      try {
        const { placePrediction } = event as google.maps.places.PlacePredictionSelectEvent;
        const place = placePrediction.toPlace();
        await place.fetchFields({ fields: ['location'] });
        if (cancelled || attempt !== selection) return;
        if (!place.location) throw new Error('This place has no map location');
        onChange(place.id);
        setOpen(false);
      } catch {
        if (!cancelled && attempt === selection) setError('This place could not be linked. Choose another result or try again.');
      } finally {
        if (!cancelled && attempt === selection) {
          setLoading(false);
          onPending(false);
        }
      }
    }

    const searchError = () => {
      if (!cancelled) setError('Google Places search is currently unavailable. You can still save the item manually.');
    };

    void loadPlaces().then(({ PlaceAutocompleteElement }) => {
      if (cancelled || !host.current) return;
      element = new PlaceAutocompleteElement();
      element.placeholder = 'Search for a place';
      element.description = 'Choose a Google Places search result to link it to this itinerary item.';
      element.addEventListener('gmp-select', selectPlace);
      element.addEventListener('gmp-error', searchError);
      host.current.appendChild(element);
      widget.current = element;
      setLoading(false);
    }).catch(() => {
      if (!cancelled) {
        setLoading(false);
        searchError();
      }
    });

    return () => {
      cancelled = true;
      onPending(false);
      element?.removeEventListener('gmp-select', selectPlace);
      element?.removeEventListener('gmp-error', searchError);
      element?.remove();
      widget.current = null;
    };
  }, [open, onChange, onPending]);

  useEffect(() => {
    if (widget.current) widget.current.disabled = disabled || loading;
  }, [disabled, loading]);

  return (
    <div className="place-picker" aria-label="Map location">
      <div className="place-picker-heading">
        <strong>Map location (optional)</strong>
        {placeId && <span className="place-linked">✓ Google place linked</span>}
      </div>
      <div className="place-picker-actions">
        {mapsConfigured && <button type="button" className="place-button" disabled={disabled} onClick={() => { setOpen(!open); setError(''); }}>
          {open ? 'Close search' : placeId ? 'Change place' : 'Search Google Places'}
        </button>}
        {placeId && <button type="button" className="place-button" disabled={disabled} onClick={() => { onChange(null); setOpen(false); }}>Unlink place</button>}
      </div>
      {!mapsConfigured && <p className="intro">Google Maps is awaiting its API key.</p>}
      {open && <div className="place-search" ref={host} />}
      {open && loading && <p className="intro" role="status">Loading Google Places…</p>}
      {error && <p className="message error" role="alert">{error}</p>}
    </div>
  );
}
