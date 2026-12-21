import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase, type SharedTrip, type WishlistItem } from './supabase';

export function Wishlist({ trip }: { trip: SharedTrip }) {
  const [items, setItems] = useState<WishlistItem[]>([]);
  const [editing, setEditing] = useState<WishlistItem | 'new' | null>(null);
  const [scheduling, setScheduling] = useState<WishlistItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    if (!supabase) return;
    try {
      const result = await supabase.rpc('list_trip_wishlist', { p_trip_id: trip.id });
      if (result.error) throw result.error;
      setItems(result.data ?? []);
      setLoaded(true);
    } catch { setError('Could not load the wishlist. Refresh to try again.'); }
  }, [trip.id]);

  useEffect(() => {
    void load();
    function onItineraryChange(event: Event) {
      if ((event as CustomEvent<string>).detail === trip.id) void load();
    }
    window.addEventListener('sutrula-itinerary-updated', onItineraryChange);
    return () => window.removeEventListener('sutrula-itinerary-updated', onItineraryChange);
  }, [load, trip.id]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || busy || !editing) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      const { error: problem } = await supabase.rpc('save_wishlist_item', {
        p_trip_id: trip.id, p_id: editing === 'new' ? null : editing.id,
        p_title: String(fields.get('title') ?? '').trim(),
        p_type: fields.get('type') === 'activity' ? 'activity' : 'place',
        p_notes: String(fields.get('notes') ?? '').trim(),
      });
      if (problem) throw problem;
      setEditing(null);
      await load();
      window.dispatchEvent(new CustomEvent('sutrula-itinerary-updated', { detail: trip.id }));
    } catch { setError('Could not save this item. Check its details and try again.'); }
    finally { setBusy(false); }
  }

  async function remove(item: WishlistItem) {
    if (!supabase || busy || !window.confirm(`Remove “${item.title}” from the wishlist?`)) return;
    setBusy(true); setError('');
    try {
      const { error: problem } = await supabase.rpc('delete_wishlist_item', { p_trip_id: trip.id, p_id: item.id });
      if (problem) throw problem;
      await load();
      window.dispatchEvent(new CustomEvent('sutrula-itinerary-updated', { detail: trip.id }));
    } catch { setError('Could not remove this item. Try again.'); }
    finally { setBusy(false); }
  }

  async function schedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || busy || !scheduling) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      const { error: problem } = await supabase.rpc('schedule_wishlist_item', {
        p_trip_id: trip.id, p_id: scheduling.id, p_date: String(fields.get('day')),
        p_start: String(fields.get('start') || '') || null, p_end: String(fields.get('end') || '') || null,
      });
      if (problem) throw problem;
      setScheduling(null);
      await load();
      window.dispatchEvent(new CustomEvent('sutrula-wishlist-scheduled', { detail: { tripId: trip.id, date: String(fields.get('day')) } }));
    } catch (problem) {
      const message = problem && typeof problem === 'object' && 'message' in problem ? String(problem.message) : '';
      setError(message.includes('already on the itinerary') ? message : 'Could not add this item to the itinerary. Try again.');
      void load();
    } finally { setBusy(false); }
  }

  return <section className="wishlist" aria-labelledby="wishlist-heading">
    <div className="wishlist-heading"><div><h2 id="wishlist-heading">Wishlist</h2><p className="intro">Places and activities to consider for this trip.</p></div>
      {!editing && <button type="button" className="wishlist-primary" disabled={!loaded || busy} onClick={() => { setScheduling(null); setEditing('new'); setError(''); }}>+ Add to wishlist</button>}
    </div>
    {error && <p className="message error" role="alert">{error}</p>}
    {editing && <form className="surface fields wishlist-form" key={editing === 'new' ? 'new' : editing.id} onSubmit={event => void save(event)}>
      <h3>{editing === 'new' ? 'Add to wishlist' : 'Edit wishlist item'}</h3>
      <label>Name<input name="title" defaultValue={editing === 'new' ? '' : editing.title} required maxLength={150} disabled={busy} /></label>
      <label>Type<select name="type" defaultValue={editing === 'new' ? 'place' : editing.type} disabled={busy}><option value="place">Place or restaurant</option><option value="activity">Activity</option></select></label>
      <label>Notes (optional)<textarea name="notes" defaultValue={editing === 'new' ? '' : editing.notes} maxLength={2000} rows={3} disabled={busy} /></label>
      <div className="wishlist-actions"><button type="button" disabled={busy} onClick={() => setEditing(null)}>Cancel</button><button className="wishlist-primary" type="submit" disabled={busy}>Save</button></div>
    </form>}
    {!loaded && !error && <p className="intro">Loading wishlist…</p>}
    {loaded && !items.length && !editing && <p className="wishlist-empty">Add a restaurant, place, or activity to save it for later.</p>}
    {items.length > 0 && <ul className="wishlist-list">{items.map(item => <li className="surface wishlist-item" key={item.id}>
      <div className="wishlist-item-heading"><div><p className="wishlist-type">{item.type === 'place' ? 'Place' : 'Activity'}</p><h3>{item.title}</h3></div>{item.added && <span className="wishlist-added">Added to itinerary</span>}</div>
      {item.notes && <p className="item-notes">{item.notes}</p>}
      <div className="wishlist-actions"><button type="button" disabled={busy} onClick={() => { setScheduling(null); setEditing(item); setError(''); }}>Edit</button><button type="button" disabled={busy} onClick={() => void remove(item)}>Remove</button>{!item.added && <button type="button" className="wishlist-primary" disabled={busy || !!editing} onClick={() => { setScheduling(item); setError(''); }}>Add to itinerary</button>}</div>
      {scheduling?.id === item.id && <form className="fields wishlist-schedule" onSubmit={event => void schedule(event)}>
        <label>Day<input type="date" name="day" min={trip.starts_on} max={trip.ends_on} defaultValue={trip.starts_on} required disabled={busy} /></label>
        <div className="date-fields"><label>Start time (optional)<input type="time" name="start" disabled={busy} /></label><label>End time (optional)<input type="time" name="end" disabled={busy} /></label></div>
        <div className="wishlist-actions"><button type="button" disabled={busy} onClick={() => setScheduling(null)}>Cancel</button><button type="submit" className="wishlist-primary" disabled={busy}>Add to day</button></div>
      </form>}
    </li>)}</ul>}
  </section>;
}
