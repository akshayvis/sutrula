import { useEffect, useState } from 'react';
import { Itinerary } from './Itinerary';
import { supabase, type ItineraryItem, type SharedTrip } from './supabase';

export function ShareControls({ tripId }: { tripId: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    void supabase!.rpc('get_trip_share', { p_trip_id: tripId }).then(({ data, error }) => {
      if (!active) return;
      if (error) setMessage('Sharing settings could not be loaded. Refresh to try again.');
      else setToken(data);
      setBusy(false);
    });
    return () => { active = false; };
  }, [tripId]);
  async function changeShare(enable: boolean) {
    if (!supabase || busy) return;
    setBusy(true);
    setMessage('');
    const result = enable
      ? await supabase.rpc('enable_trip_share', { p_trip_id: tripId })
      : await supabase.rpc('disable_trip_share', { p_trip_id: tripId });
    if (result.error) setMessage('Could not update sharing. Try again.');
    else setToken(enable ? result.data as string : null);
    setBusy(false);
  }
  const url = token ? `${window.location.origin}/share/${token}` : '';
  async function copyLink() {
    try { await navigator.clipboard.writeText(url); setMessage('Link copied.'); }
    catch { setMessage('Select and copy the link below.'); }
  }
  return <details className="share-panel">
    <summary>Share trip <span>{token ? 'Link active' : 'Create a link'}</span></summary>
    <div className="share-content">
    {token ? <>
      <p className="intro">Anyone with this link can view the itinerary and its notes.</p>
      <label className="share-url">Share link<input readOnly value={url} onFocus={event => event.currentTarget.select()} /></label>
      <div className="share-actions"><button type="button" onClick={() => void copyLink()}>Copy link</button><button type="button" disabled={busy} onClick={() => void changeShare(false)}>Turn off sharing</button></div>
    </> : <><p className="intro">Create a link for friends to view this itinerary.</p><button type="button" disabled={busy} onClick={() => void changeShare(true)}>Create share link</button></>}
    {message && <p className="intro" role="status">{message}</p>}
    </div>
  </details>;
}

export function SharedTripPage({ token }: { token: string }) {
  const [data, setData] = useState<{ trip: SharedTrip; items: ItineraryItem[] } | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token)) { setData(null); return; }
    void supabase!.rpc('read_shared_trip', { p_token: token }).then(result => {
      if (!active) return;
      if (result.error) setFailed(true);
      else setData(result.data);
    });
    return () => { active = false; };
  }, [token]);
  if (failed) return <p className="message error">The trip could not be loaded. Try again.</p>;
  if (data === undefined) return <p className="intro">Loading trip…</p>;
  if (!data) return <section className="surface unavailable"><h1>Trip unavailable</h1><p className="intro">This link may have been turned off. Ask the trip owner for a new link.</p><a href="/">Go to Sutrula</a></section>;
  return <><h1>{data.trip.title}</h1><p className="intro">{data.trip.destination} · {data.trip.starts_on} – {data.trip.ends_on}</p><Itinerary trip={data.trip} sharedItems={data.items} /></>;
}
