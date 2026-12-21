import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase, type HistoryItem, type TripHistory } from './supabase';

type Collaborator = { email: string; added_at: string };

export function Collaboration({ tripId, isOwner }: { tripId: string; isOwner: boolean }) {
  const [collaborators, setCollaborators] = useState<Collaborator[]>([]);
  const [history, setHistory] = useState<TripHistory[]>([]);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!supabase) return;
    const [historyResult, collaboratorsResult] = await Promise.all([
      supabase.rpc('list_trip_history', { p_trip_id: tripId }),
      isOwner ? supabase.rpc('list_trip_collaborators', { p_trip_id: tripId }) : Promise.resolve(null),
    ]);
    if (historyResult.error || collaboratorsResult?.error) {
      setError('Could not load collaboration settings. Refresh to try again.');
      return;
    }
    setHistory(historyResult.data ?? []);
    if (collaboratorsResult) setCollaborators(collaboratorsResult.data ?? []);
  }, [tripId, isOwner]);

  useEffect(() => {
    void load();
    function onChange(event: Event) {
      if ((event as CustomEvent<string>).detail === tripId) void load();
    }
    window.addEventListener('sutrula-itinerary-updated', onChange);
    return () => window.removeEventListener('sutrula-itinerary-updated', onChange);
  }, [load, tripId]);

  async function addCollaborator(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const { error: problem } = await supabase.rpc('add_trip_collaborator', { p_trip_id: tripId, p_email: email });
      if (problem) throw problem;
      setEmail('');
      setNotice('Access added. Send your friend the trip URL and ask them to sign in with this email.');
      await load();
    } catch {
      setError('Could not add access. Check the email address and try again.');
    } finally { setBusy(false); }
  }

  async function removeCollaborator(address: string) {
    if (!supabase || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const { error: problem } = await supabase.rpc('remove_trip_collaborator', { p_trip_id: tripId, p_email: address });
      if (problem) throw problem;
      await load();
      setNotice('Collaborator access removed.');
    } catch { setError('Could not remove access. Try again.'); }
    finally { setBusy(false); }
  }

  async function copyTripLink() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/trips/${tripId}`);
      setNotice('Trip link copied. Only collaborators can edit it.');
    } catch {
      setNotice('Copy the trip URL from your browser’s address bar.');
    }
  }

  async function revert(change: TripHistory) {
    if (!supabase || busy) return;
    if (!window.confirm(`Revert the ${change.action} change to “${change.item_title}”?`)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const { error: problem } = await supabase.rpc('revert_trip_edit', { p_trip_id: tripId, p_history_id: change.id });
      if (problem) throw problem;
      window.location.reload();
    } catch (problem) {
      const message = problem && typeof problem === 'object' && 'message' in problem ? String(problem.message) : '';
      setError(message.includes('later edit') || message.includes('original position') ? message : 'Could not revert this change. Try again.');
      setBusy(false);
    }
  }

  return <section className="collaboration" aria-label="Trip collaboration">
    {isOwner && <details className="share-panel">
      <summary>Collaborators <span>{collaborators.length} added</span></summary>
      <div className="share-content">
        <p className="intro">Add the email your friend uses to sign in. They can edit this itinerary. Send them the trip link separately.</p>
        <form className="collaborator-form" onSubmit={event => void addCollaborator(event)}>
          <label>Email<input type="email" value={email} onChange={event => setEmail(event.target.value)} required maxLength={254} disabled={busy} /></label>
          <button type="submit" disabled={busy}>Add collaborator</button>
        </form>
        <button type="button" onClick={() => void copyTripLink()}>Copy collaborator link</button>
        {collaborators.length > 0 && <ul className="collaborator-list">{collaborators.map(person => <li key={person.email}><span>{person.email}</span><button type="button" disabled={busy} onClick={() => void removeCollaborator(person.email)}>Remove</button></li>)}</ul>}
      </div>
    </details>}
    <details className="share-panel">
      <summary>Activity <span>{history.length} {history.length === 1 ? 'change' : 'changes'}</span></summary>
      <div className="share-content">
        {history.length === 0 ? <p className="intro">New itinerary changes will appear here.</p> : <ol className="history-list">{history.map(change => <li key={change.id}>
          <p><strong>{change.actor_email}</strong> {change.action} <strong>{change.item_title}</strong></p>
          <time dateTime={change.created_at}>{new Date(change.created_at).toLocaleString()}</time>
          <ChangeDetails change={change} />
          {isOwner && <button type="button" disabled={busy} onClick={() => void revert(change)}>Revert change</button>}
        </li>)}</ol>}
      </div>
    </details>
    {notice && <p className="message" role="status">{notice}</p>}
    {error && <p className="message error" role="alert">{error}</p>}
  </section>;
}

const labels: Partial<Record<keyof HistoryItem, string>> = {
  title: 'Title', planned_date: 'Day', type: 'Type', start_time: 'Start', end_time: 'End',
  position: 'Order', planning_notes: 'Notes', notes: 'Notes', google_place_id: 'Google place', time_locked: 'Time locked',
};

function ChangeDetails({ change }: { change: TripHistory }) {
  const before = new Map(change.before_items.map(item => [item.id, item]));
  const after = new Map(change.after_items.map(item => [item.id, item]));
  const ids = new Set([...before.keys(), ...after.keys()]);
  const differences = [...ids].flatMap(id => {
    const previous = before.get(id);
    const current = after.get(id);
    const describe = (item: HistoryItem) => (Object.keys(labels) as (keyof HistoryItem)[])
      .filter(key => item[key] !== undefined && item[key] !== null && item[key] !== '')
      .map(key => `${labels[key]}: ${String(item[key])}`).join(' · ');
    if (!previous && current) return [`Added ${describe(current)}`];
    if (!current && previous) return [`Removed ${describe(previous)}`];
    if (!previous || !current) return [];
    return (Object.keys(labels) as (keyof HistoryItem)[]).flatMap(key => {
      if (previous[key] === current[key]) return [];
      const display = (value: unknown) => value === null || value === '' ? '—' : String(value);
      return [`${previous.title} · ${labels[key]}: ${display(previous[key])} → ${display(current[key])}`];
    });
  });
  return <details className="history-details"><summary>View details</summary><ul>{differences.map((difference, index) => <li key={index}>{difference}</li>)}</ul></details>;
}
