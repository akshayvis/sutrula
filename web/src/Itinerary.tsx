import { IonButton } from '@ionic/react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { supabase, type ItineraryFields, type ItineraryItem, type SharedTrip } from './supabase';
import { PlacePicker } from './PlacePicker';
import { ItineraryMap } from './ItineraryMap';
import { mapsConfigured } from './googleMaps';

const dayHeading = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const dayChip = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });

function asDate(date: string) {
  return new Date(`${date}T00:00:00Z`);
}

function tripDays(trip: SharedTrip) {
  const days: string[] = [];
  const date = asDate(trip.starts_on);
  const end = asDate(trip.ends_on);
  while (date <= end) {
    days.push(date.toISOString().slice(0, 10));
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return days;
}

function formatTime(time: string) {
  return clock.format(new Date(`2000-01-01T${time.slice(0, 5)}:00Z`));
}

function itemTime(item: ItineraryItem) {
  if (!item.start_time) return item.end_time ? `By ${formatTime(item.end_time)}` : '';
  if (!item.end_time) return formatTime(item.start_time);
  const nextDay = item.end_time < item.start_time ? ' (+1 day)' : '';
  return `${formatTime(item.start_time)} – ${formatTime(item.end_time)}${nextDay}`;
}

function scheduleEnd(start: string | null, end: string | null): number | null {
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  if (!end) return start ? minutes(start) : null;
  const endMinutes = minutes(end);
  return start && endMinutes < minutes(start) ? endMinutes + 1440 : endMinutes;
}

function shiftLabel(minutes: number) {
  const hours = Math.floor(Math.abs(minutes) / 60);
  const remainder = Math.abs(minutes) % 60;
  const duration = [hours ? `${hours} hr` : '', remainder ? `${remainder} min` : ''].filter(Boolean).join(' ');
  return `${duration} ${minutes > 0 ? 'later' : 'earlier'}`;
}

const januaryFirstOptions = [
  {
    id: 'midday',
    label: 'Plan A',
    title: '12:15 PM swamp tour',
    summary: 'Swamp first, then New Orleans for food and exploring.',
    stops: [
      ['10:45 AM', 'Leave Waveland Airbnb'],
      ['11:45 AM', 'Swamp tour check-in'],
      ['12:15–2:15 PM', 'Honey Island Swamp tour'],
      ['3:00–7:00 PM', 'New Orleans food and relaxed exploring'],
      ['7:00 PM', 'Return to Waveland Airbnb'],
    ],
  },
  {
    id: 'afternoon',
    label: 'Plan B',
    title: '2:45 PM swamp tour',
    summary: 'A slower morning, then the swamp before an evening in New Orleans.',
    stops: [
      ['1:15 PM', 'Leave Waveland Airbnb'],
      ['2:15 PM', 'Swamp tour check-in'],
      ['2:45–4:45 PM', 'Honey Island Swamp tour'],
      ['5:30–9:00 PM', 'New Orleans food and relaxed exploring'],
      ['9:00 PM', 'Return to Waveland Airbnb'],
    ],
  },
] as const;

function DayPlanOptions({ date }: { date: string }) {
  const [selected, setSelected] = useState<(typeof januaryFirstOptions)[number]['id']>('midday');
  if (date !== '2027-01-01') return null;
  const option = januaryFirstOptions.find(item => item.id === selected) ?? januaryFirstOptions[0];
  return (
    <section className="day-plan-options" aria-labelledby="day-plan-options-title">
      <div className="day-plan-options-heading">
        <div>
          <h3 id="day-plan-options-title">January 1 plan options</h3>
          <p className="intro">Choose the swamp-tour timing that fits the group’s energy.</p>
        </div>
      </div>
      <div className="day-plan-tabs" role="tablist" aria-label="January 1 plan options">
        {januaryFirstOptions.map(item => (
          <button key={item.id} type="button" role="tab" aria-selected={item.id === selected}
            className={item.id === selected ? 'day-plan-tab active' : 'day-plan-tab'} onClick={() => setSelected(item.id)}>
            <span>{item.label}</span><strong>{item.title}</strong>
          </button>
        ))}
      </div>
      <div className="day-plan-option-panel" role="tabpanel">
        <p className="day-plan-option-summary">{option.summary}</p>
        <ol className="day-plan-option-list">
          {option.stops.map(([time, title]) => <li key={`${time}-${title}`}><span>{time}</span><strong>{title}</strong></li>)}
        </ol>
      </div>
    </section>
  );
}

async function readItems(tripId: string, signal?: AbortSignal) {
  if (!supabase) throw new Error('Supabase is unavailable');
  const query = supabase.from('itinerary_items').select('*').eq('trip_id', tripId)
    .order('planned_date').order('position');
  const result = await (signal ? query.abortSignal(signal) : query);
  if (result.error) throw result.error;
  return result.data;
}

type Editor = { mode: 'new' } | { mode: 'edit'; item: ItineraryItem };

export function Itinerary({ trip, sharedItems }: { trip: SharedTrip; sharedItems?: ItineraryItem[] }) {
  const [items, setItems] = useState<ItineraryItem[] | null>(sharedItems ?? null);
  const [selectedDate, setSelectedDate] = useState(trip.starts_on);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [error, setError] = useState('');
  const days = tripDays(trip);

  useEffect(() => {
    if (sharedItems) { setItems(sharedItems); return; }
    const controller = new AbortController();
    readItems(trip.id, controller.signal).then(data => {
      if (!controller.signal.aborted) setItems(data);
    }).catch(() => {
      if (!controller.signal.aborted) setLoadError(true);
    });
    return () => controller.abort();
  }, [trip.id, sharedItems]);

  useEffect(() => {
    if (sharedItems) return;
    function onWishlistScheduled(event: Event) {
      const detail = (event as CustomEvent<{ tripId: string; date: string }>).detail;
      if (detail.tripId === trip.id) {
        setSelectedDate(detail.date);
        void refreshItems();
      }
    }
    window.addEventListener('sutrula-wishlist-scheduled', onWishlistScheduled);
    return () => window.removeEventListener('sutrula-wishlist-scheduled', onWishlistScheduled);
  }, [trip.id, sharedItems]);

  async function refreshItems() {
    setLoadError(false);
    try {
      setItems(await readItems(trip.id));
      window.dispatchEvent(new CustomEvent('sutrula-itinerary-updated', { detail: trip.id }));
    } catch {
      setLoadError(true);
    }
  }

  async function saveItem(fields: ItineraryFields, shiftFollowing: boolean) {
    if (!supabase || busy || !editor) return;
    setBusy(true);
    setError('');
    try {
      const result = await supabase.rpc('save_itinerary_item', {
        p_trip_id: trip.id,
        p_item_id: editor.mode === 'edit' ? editor.item.id : null,
        p_planned_date: fields.planned_date,
        p_title: fields.title,
        p_type: fields.type,
        p_start_time: fields.start_time,
        p_end_time: fields.end_time,
        p_planning_notes: fields.planning_notes,
        p_google_place_id: fields.google_place_id,
        p_time_locked: fields.time_locked,
        p_shift_following: shiftFollowing,
      });
      if (result.error) {
        setError(result.error.code === '22023' ? result.error.message : 'The item could not be saved. Check the details and try again.');
        return;
      }
      setSelectedDate(fields.planned_date);
      setEditor(null);
      await refreshItems();
    } catch {
      setError('The item could not be saved. Check the details and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function changeOrder(item: ItineraryItem, direction: -1 | 1) {
    if (!supabase || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await supabase.rpc('reorder_itinerary_item', {
        p_trip_id: trip.id, p_item_id: item.id, p_direction: direction,
      });
      if (result.error) throw result.error;
      await refreshItems();
    } catch {
      setError('The item could not be moved. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function removeItem(item: ItineraryItem) {
    if (!supabase || busy) return;
    if (!window.confirm(`Remove “${item.title}” from your itinerary?`)) return;
    setBusy(true);
    setError('');
    try {
      const result = await supabase.rpc('delete_itinerary_item', { p_trip_id: trip.id, p_item_id: item.id });
      if (result.error) throw result.error;
      await refreshItems();
    } catch {
      setError('The item could not be removed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const dayItems = useMemo(() => items?.filter(item => item.planned_date === selectedDate) ?? [], [items, selectedDate]);
  const editing = editor !== null;
  const blocked = busy || editing || loadError;

  return (
    <section className="itinerary" aria-labelledby="itinerary-title">
      <div className="itinerary-heading">
        <h2 id="itinerary-title">Itinerary</h2>
        <span>{days.length} {days.length === 1 ? 'day' : 'days'}{items ? ` · ${items.length} ${items.length === 1 ? 'item' : 'items'}` : ''}</span>
      </div>
      <p className="day-scroll-hint">Swipe to see more days <span aria-hidden="true">→</span></p>
      <nav className="itinerary-days" aria-label="Itinerary days">
        {days.map((date, index) => (
          <button key={date} type="button" className="day-button" aria-pressed={date === selectedDate}
            disabled={busy || editing} onClick={() => { setSelectedDate(date); setError(''); }}>
            <span>Day {index + 1}</span>
            <strong>{dayChip.format(asDate(date))}</strong>
          </button>
        ))}
      </nav>

      <section className="surface itinerary-day" aria-label={dayHeading.format(asDate(selectedDate))}>
        <div className="day-heading">
          <div>
            <h2>{dayHeading.format(asDate(selectedDate))}</h2>
            <p className="intro">{dayItems.length} {dayItems.length === 1 ? 'item' : 'items'} planned</p>
          </div>
          {!sharedItems && !editing && <IonButton className="action" disabled={blocked || !items} onClick={() => { setError(''); setEditor({ mode: 'new' }); }}>+ Add item</IonButton>}
        </div>

        {loadError && <div className="message error" role="alert">The itinerary could not be loaded. <button className="text-button" onClick={() => void refreshItems()}>Retry</button></div>}
        {!items && !loadError && <p className="intro" role="status">Loading itinerary…</p>}
        {error && !editing && <p className="message error" role="alert">{error}</p>}

        {items && mapsConfigured && <ItineraryMap items={items} dayItems={dayItems} />}

        <DayPlanOptions date={selectedDate} />

        {editor && <ItemForm key={editor.mode === 'edit' ? editor.item.id : 'new'} days={days} dayItems={dayItems} selectedDate={selectedDate}
          item={editor.mode === 'edit' ? editor.item : undefined} busy={busy} error={error}
          onSave={saveItem} onCancel={() => { setEditor(null); setError(''); }} />}

        {items && dayItems.length === 0 && !editing && !loadError && <p className="itinerary-empty">No plans yet for this day.</p>}
        <ol className="itinerary-list" aria-label="Planned items">
          {dayItems.map((item, index) => (
            <li className="itinerary-item" key={item.id}>
              <div className="item-details">
                <div className="item-meta">{itemTime(item) && <span className="item-time">{itemTime(item)}</span>}<span>{item.type === 'place' ? 'Place' : 'Activity'}</span>{item.time_locked && <span className="time-locked">Fixed time</span>}</div>
                <h3>{item.title}</h3>
                {item.planning_notes && <p className="item-notes">{item.planning_notes}</p>}
                {item.type === 'place' && <a className="maps-link" href={`https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: `${item.title}, ${trip.destination}`, ...(item.google_place_id ? { query_place_id: item.google_place_id } : {}) })}`} target="_blank" rel="noopener noreferrer">Open in Google Maps ↗</a>}
              </div>
              {!sharedItems && <details className="item-menu"><summary aria-label={`Actions for ${item.title}`}>Actions <span aria-hidden="true">⌄</span></summary><div className="item-actions">
                <button type="button" disabled={blocked || index === 0} aria-label={`Move ${item.title} up`} onClick={() => void changeOrder(item, -1)}>↑</button>
                <button type="button" disabled={blocked || index === dayItems.length - 1} aria-label={`Move ${item.title} down`} onClick={() => void changeOrder(item, 1)}>↓</button>
                <button type="button" disabled={blocked} aria-label={`Edit ${item.title}`} onClick={() => { setError(''); setEditor({ mode: 'edit', item }); }}>Edit</button>
                <button type="button" className="remove-item" disabled={blocked} aria-label={`Remove ${item.title}`} onClick={() => void removeItem(item)}>Remove</button>
              </div></details>}
            </li>
          ))}
        </ol>
      </section>
    </section>
  );
}

type ItemFormProps = {
  days: string[];
  dayItems: ItineraryItem[];
  selectedDate: string;
  item?: ItineraryItem;
  busy: boolean;
  error: string;
  onSave: (fields: ItineraryFields, shiftFollowing: boolean) => Promise<void>;
  onCancel: () => void;
};

function ItemForm({ days, dayItems, selectedDate, item, busy, error, onSave, onCancel }: ItemFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [type, setType] = useState<ItineraryFields['type']>(item?.type ?? 'place');
  const [placeId, setPlaceId] = useState(item?.google_place_id ?? null);
  const [placePending, setPlacePending] = useState(false);
  const [plannedDate, setPlannedDate] = useState(item?.planned_date ?? selectedDate);
  const [startTime, setStartTime] = useState(item?.start_time?.slice(0, 5) ?? '');
  const [endTime, setEndTime] = useState(item?.end_time?.slice(0, 5) ?? '');
  const [timeLocked, setTimeLocked] = useState(item?.time_locked ?? false);
  const [shiftFollowing, setShiftFollowing] = useState(true);
  useEffect(() => { formRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, []);

  const oldEnd = scheduleEnd(item?.start_time ?? null, item?.end_time ?? null);
  const newEnd = scheduleEnd(startTime, endTime);
  const canShift = Boolean(item && plannedDate === item.planned_date && oldEnd !== null && newEnd !== null);
  const shiftBy = canShift ? newEnd! - oldEnd! : 0;
  const following = item ? dayItems.filter(entry => entry.position > item.position) : [];
  const nextLocked = following.find(entry => entry.time_locked);
  const affected = following.filter(entry => (!nextLocked || entry.position < nextLocked.position) && (entry.start_time || entry.end_time)).length;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || placePending) return;
    const values = new FormData(event.currentTarget);
    const title = String(values.get('title')).trim();
    if (!title) return;
    void onSave({
      title,
      planned_date: plannedDate,
      type,
      start_time: startTime || null,
      end_time: endTime || null,
      planning_notes: String(values.get('planning_notes') || '').trim(),
      google_place_id: type === 'place' ? placeId : null,
      time_locked: Boolean(timeLocked && (startTime || endTime)),
    }, canShift && shiftFollowing);
  }

  return (
    <form ref={formRef} className="fields item-form" onSubmit={submit}>
      <h3>{item ? 'Edit item' : 'Add itinerary item'}</h3>
      <label>Title<input name="title" defaultValue={item?.title} maxLength={150} required disabled={busy} /></label>
      <div className="date-fields">
        <label>Day<select name="planned_date" value={plannedDate} onChange={event => setPlannedDate(event.target.value)} disabled={busy}>
          {days.map(date => <option key={date} value={date}>{dayHeading.format(asDate(date))}</option>)}
        </select></label>
        <label>Type<select name="type" value={type} onChange={event => setType(event.target.value === 'activity' ? 'activity' : 'place')} disabled={busy}>
          <option value="place">Place</option><option value="activity">Activity</option>
        </select></label>
      </div>
      {type === 'place' && mapsConfigured && <PlacePicker placeId={placeId} disabled={busy} onChange={setPlaceId} onPending={setPlacePending} />}
      <div className="date-fields">
        <label>Start time (optional)<input type="time" name="start_time" value={startTime} onChange={event => setStartTime(event.target.value)} disabled={busy} /></label>
        <label>End time (optional)<input type="time" name="end_time" value={endTime} onChange={event => setEndTime(event.target.value)} disabled={busy} /></label>
      </div>
      {(startTime || endTime) && <label className="schedule-toggle">
        <input type="checkbox" checked={timeLocked} onChange={event => setTimeLocked(event.target.checked)} disabled={busy} />
        <span>Lock scheduled time<small>Keep this activity fixed when other times change.</small></span>
      </label>}
      {canShift && <div className="schedule-shift">
        <label className="schedule-toggle">
          <input type="checkbox" checked={shiftFollowing} onChange={event => setShiftFollowing(event.target.checked)} disabled={busy} />
          <span>Shift following activities<small>Preserve durations and gaps until the next fixed-time activity.</small></span>
        </label>
        {shiftFollowing && shiftBy !== 0 && <p className="shift-preview" role="status">{affected > 0 ? `${affected} timed ${affected === 1 ? 'activity' : 'activities'} will move ${shiftLabel(shiftBy)}.` : 'No following timed activities to move.'}{nextLocked && ` ${nextLocked.title} stays fixed.`}</p>}
      </div>}
      <label>Planning notes (optional)<textarea name="planning_notes" rows={3} maxLength={2000} defaultValue={item?.planning_notes} disabled={busy} /></label>
      {error && <p className="message error" role="alert">{error}</p>}
      <div className="form-actions">
        <IonButton className="action" fill="outline" disabled={busy} onClick={onCancel}>Cancel</IonButton>
        <IonButton type="submit" className="action" disabled={busy || placePending}>{busy ? 'Saving…' : 'Save item'}</IonButton>
      </div>
    </form>
  );
}
