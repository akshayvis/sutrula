import { IonButton } from '@ionic/react';
import { useEffect, useState, type FormEvent } from 'react';
import { supabase, type Trip, type TripFields } from './supabase';
import { Itinerary } from './Itinerary';
import { destinationPhoto, type DestinationPhoto } from './destinationPhotos';
import { ShareControls } from './Sharing';
import { Collaboration } from './Collaboration';
import { Wishlist } from './Wishlist';

const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const dateFormat = new Intl.DateTimeFormat(undefined, {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
const localDate = (date: string) => new Date(date + 'T00:00:00Z');
const dates = (trip: Trip) => dateFormat.formatRange(localDate(trip.starts_on), localDate(trip.ends_on));

type LoadingState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; trips: Trip[] };

export function Trips({ tripId, userId }: { tripId: string | null; userId: string }) {
  const [state, setState] = useState<LoadingState>({ status: 'loading' });
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const client = supabase;
    if (!client) return;
    if (tripId && !idPattern.test(tripId)) {
      setState({ status: 'ready', trips: [] });
      return;
    }
    const query = client.from('trips').select('*').abortSignal(controller.signal);
    async function loadTrips() {
      try {
        const result = tripId
          ? await query.eq('id', tripId)
          : await query.order('starts_on', { ascending: false }).order('id');
        if (controller.signal.aborted) return;
        if (result.error) throw result.error;
        setState({ status: 'ready', trips: result.data });
      } catch {
        if (!controller.signal.aborted) setState({ status: 'error' });
      }
    }
    void loadTrips();
    return () => controller.abort();
  }, [tripId]);

  if (state.status === 'loading') return <p className="intro" role="status">Loading your trips…</p>;
  if (state.status === 'error') return <p className="message error" role="alert">Trips could not be loaded. Refresh to try again.</p>;
  if (tripId) {
    const trip = state.trips[0];
    return (
      <div>
        <a className="back" href="/">← All trips</a>
        {trip ? (
          <>
            <h1>{trip.title}</h1>
            <p className="intro">{trip.destination} · {dates(trip)}</p>
            {trip.owner_id === userId && <ShareControls tripId={trip.id} />}
            <Collaboration tripId={trip.id} isOwner={trip.owner_id === userId} />
            <Wishlist trip={trip} />
            <Itinerary key={trip.id} trip={trip} />
          </>
        ) : (
          <>
            <h1>Trip unavailable</h1>
            <p className="intro">Open one of your trips from your workspace.</p>
          </>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="section-heading">
        <div>
          <h1>My trips</h1>
          <p className="intro">Your private travel workspace.</p>
        </div>
        {!creating && <IonButton className="action" onClick={() => setCreating(true)}>New trip</IonButton>}
      </div>
      {creating && <TripForm onCancel={() => setCreating(false)} />}
      {!creating && state.trips.length > 0 ? (
        <ul className="trip-grid" aria-label="Saved trips">
          {state.trips.map(trip => (
            <TripCard trip={trip} key={trip.id} />
          ))}
        </ul>
      ) : !creating && (
        <section className="surface empty">
          <h2>Plan your first trip</h2>
          <p className="intro">Give it a name, a destination, and dates.</p>
        </section>
      )}
    </>
  );
}

function TripCard({ trip }: { trip: Trip }) {
  const [photo, setPhoto] = useState<DestinationPhoto | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setPhoto(null);
    setImageFailed(false);
    void destinationPhoto(trip.destination).then(result => {
      if (!cancelled) setPhoto(result);
    });
    return () => { cancelled = true; };
  }, [trip.destination]);

  const cover = imageFailed ? null : photo;
  return (
    <li className="surface trip-card">
      <a className="trip-card-link" href={`/trips/${trip.id}`}>
        <div className={`trip-thumbnail${cover ? '' : ' trip-thumbnail-placeholder'}`}>
          {cover ? <img src={cover.url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setImageFailed(true)} />
            : <img src="/sutrula-logo.png" alt="" />}
        </div>
        <div className="trip-card-details">
          <p className="trip-card-dates">{dates(trip)}</p>
          <h2>{trip.title}</h2>
          <p className="trip-card-destination">{trip.destination}</p>
        </div>
      </a>
      {cover && <p className="trip-photo-credit"><a href={cover.source} target="_blank" rel="noreferrer">Photo by {cover.author}</a> · <a href={cover.licenseUrl} target="_blank" rel="noreferrer">{cover.license}</a></p>}
    </li>
  );
}

function TripForm({ onCancel }: { onCancel: () => void }) {
  const [start, setStart] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function createTrip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || busy) return;
    const values = new FormData(event.currentTarget);
    const fields: TripFields = {
      title: String(values.get('title')).trim(),
      destination: String(values.get('destination')).trim(),
      starts_on: String(values.get('starts_on')),
      ends_on: String(values.get('ends_on')),
    };
    if (!fields.title || !fields.destination) {
      setError('Enter a trip name and destination.');
      return;
    }
    if (fields.ends_on < fields.starts_on) {
      setError('Choose an end date on or after the start date.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await supabase.from('trips').insert(fields).select('id').single();
      if (result.error) throw result.error;
      window.location.assign(`/trips/${result.data.id}`);
    } catch {
      setError('The trip could not be saved. Try again.');
      setBusy(false);
    }
  }

  return (
    <section className="surface trip-form" aria-labelledby="trip-form-title">
      <h2 id="trip-form-title">New trip</h2>
      <form className="fields" onSubmit={createTrip}>
        <label>Trip name<input name="title" maxLength={100} required /></label>
        <label>Destination<input name="destination" maxLength={120} required /></label>
        <div className="date-fields">
          <label>Start date<input name="starts_on" type="date" required onChange={event => setStart(event.target.value)} /></label>
          <label>End date<input name="ends_on" type="date" min={start || undefined} required /></label>
        </div>
        {error && <p className="message error" role="alert">{error}</p>}
        <div className="form-actions">
          <IonButton fill="outline" className="action" onClick={onCancel} disabled={busy}>Cancel</IonButton>
          <IonButton type="submit" className="action" disabled={busy}>{busy ? 'Saving…' : 'Create trip'}</IonButton>
        </div>
      </form>
    </section>
  );
}
