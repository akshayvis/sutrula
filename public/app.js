import { samples } from './demo.js';
import { icon } from './icons.js';
import { clearMap, showMap } from './map.js';

const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const toast = document.querySelector('#toast');
const state = { user: null, trips: [], filter: 'all', route: null, picker: null, authNext: null };
let navigation = 0;
let toastTimer;
let dialogTrigger;
let submitting = false;

function e(value = '') {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const dateObject = value => new Date(value + 'T12:00:00Z');
const format = (value, options) => new Intl.DateTimeFormat('en', {timeZone: 'UTC', ...options}).format(dateObject(value));
const days = trip => Math.round((dateObject(trip.end) - dateObject(trip.start)) / 86400000) + 1;
const today = () => new Intl.DateTimeFormat('sv-SE').format(new Date());
const tripLink = (trip, tab = trip.journal ? 'journal' : 'plan') => `/trip/${trip.id}/${tab}`;
const dayLabel = (value, trip) => `Day ${Math.round((dateObject(value) - dateObject(trip.start)) / 86400000) + 1}`;
const dated = value => format(value, { weekday: 'long', month: 'long', day: 'numeric' });

function dateRange(trip) {
  const { start, end } = trip;
  const monthDay = value => format(value, {month:'short', day:'numeric'});
  const full = value => format(value, {month:'short', day:'numeric', year:'numeric'});
  if (start === end) return full(start);
  if (start.slice(0, 7) === end.slice(0, 7)) {
    return `${monthDay(start)}–${Number(end.slice(8))}, ${end.slice(0, 4)}`;
  }
  return `${start.slice(0, 4) === end.slice(0, 4) ? monthDay(start) : full(start)} – ${full(end)}`;
}

async function api(path, { method = 'GET', data, image } = {}) {
  const headers = {};
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  if (image) headers['Content-Type'] = 'image/jpeg';
  const response = await fetch('/api' + path, {method, headers, body: image || (data === undefined ? undefined : JSON.stringify(data))});
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), {status: response.status});
  return result;
}

function notify(message, error = false) {
  clearTimeout(toastTimer);
  toast.innerHTML = icon(error ? 'close' : 'check', 17) + '<span>' + e(message) + '</span>';
  toast.hidden = false;
  toast.classList.toggle('error', error);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3800);
}

function navLink(href, label, symbol, selected) {
  return `<a class="nav-link${selected ? ' current' : ''}" data-nav href="${href}" ${selected ? 'aria-current="page"' : ''}>
    ${icon(symbol, 19)} <span>${label}</span></a>`;
}

function brand() {
  return `<a class="brand" data-nav href="/" aria-label="Sutrula home">
    <img class="brand-mark" src="/img/sutrula-logo.png" alt=""><span>sutrula<span class="brand-period">.</span></span>
  </a>`;
}

function sidebar(active = 'home') {
  const user = state.user;
  return `<aside class="sidebar">
    ${brand()}
    <nav aria-label="Main navigation">
      ${navLink('/', 'My trips', 'grid', active === 'home')}
      ${navLink('/itineraries', 'Itineraries', 'map', active === 'plan')}
      ${navLink('/journals', 'Journals', 'book', active === 'journal')}
    </nav>
    <div class="sidebar-bottom">
      ${user ? `<div class="account">
        <span class="avatar" aria-hidden="true">${e(Array.from(user.name.trim())[0]?.toUpperCase())}</span>
        <div class="account-copy"><strong>${e(user.name)}</strong><span>Your workspace</span></div>
        <button class="icon-button signout" data-action="logout" title="Sign out" aria-label="Sign out">${icon('logOut', 19)}</button>
      </div>` : `<div class="sample-panel">
        <div class="sample-icon">${icon('compass', 19)}</div><strong>Sample workspace</strong>
        <p>Sign in to save your own trips.</p>
        <button class="text-button" data-action="auth">Sign in ${icon('arrow', 15)}</button>
      </div>`}
    </div>
  </aside>`;
}

function layout(content, active) {
  return `<div class="workspace">${sidebar(active)}<main class="main" id="main">${content}</main></div>`;
}

function empty(symbol, title, text, button = '') {
  return `<div class="empty"><div class="empty-icon">${icon(symbol, 28)}</div><h2>${title}</h2><p>${text}</p>${button}</div>`;
}

function status(trip) {
  return trip.journal ? 'Journaled' : 'Planning';
}

function coverFor(trip) {
  return trip.cover || trip.stops.find(stop => stop.visited && stop.photos.length)?.photos[0].url;
}

function tripCard(trip) {
  const cover = coverFor(trip);
  const count = trip.journal ? trip.stops.filter(stop => stop.visited).length : trip.stops.length;
  return `<a class="trip-card" data-nav href="${tripLink(trip)}">
    <div class="card-image ${cover ? '' : 'cover-placeholder'}">
      ${cover ? `<img src="${e(cover)}" alt="" loading="lazy">` : icon('map', 50)}
      <span class="badge ${trip.journal ? 'journaled' : 'planning'}"><i></i>${status(trip)}</span>
    </div>
    <div class="card-content">
      <p class="card-location">${icon('pin', 15)} ${e(trip.destination)}</p>
      <h3>${e(trip.title)}</h3>
      <p class="card-date">${e(dateRange(trip))}</p>
      <div class="card-footer"><span>${icon(trip.journal ? 'check' : 'pin', 15)} ${plural(count, 'place')}${trip.journal ? ' visited' : ' planned'}</span><span class="card-arrow">${icon('upRight', 17)}</span></div>
    </div>
  </a>`;
}

function feature(trip) {
  const cover = coverFor(trip);
  return `<section class="feature ${cover ? '' : 'feature-placeholder'}" aria-label="Upcoming trip">
    ${cover ? `<img class="feature-image" src="${e(cover)}" alt="">` : '<div class="feature-art"></div>'}
    <div class="feature-shade"></div>
    <div class="feature-content">
      <span class="feature-label">${icon('compass', 15)} UPCOMING TRIP</span>
      <h2>${e(trip.title)}</h2>
      <div class="feature-meta"><span>${icon('pin', 16)} ${e(trip.destination)}</span><span>${icon('calendar', 16)} ${e(dateRange(trip))}</span></div>
      <a data-nav class="button button-ivory" href="${tripLink(trip, 'plan')}">Open itinerary ${icon('arrow', 17)}</a>
    </div>
  </section>`;
}

function dashboard(page) {
  const allTrips = state.user ? state.trips : samples;
  const start = today();
  const upcoming = allTrips.filter(trip => !trip.journal && trip.end >= start);
  const featured = !state.user ? upcoming[0] : upcoming.slice().sort((a, b) => a.start.localeCompare(b.start))[0];
  const info = {
    home: ['My trips', 'Plan new adventures and revisit the places you’ve been.'],
    plan: ['Itineraries', 'Find places and organize each day of your trip.'],
    journal: ['Journals', 'Revisit your trips through maps, photos, and notes.']
  }[page];
  const collection = page === 'home' && featured ? allTrips.filter(trip => trip.id !== featured.id) : allTrips;
  const filter = page === 'plan' ? 'plan' : page === 'journal' ? 'journal' : state.filter;
  const shown = collection.filter(trip => filter === 'all' || trip.journal === (filter === 'journal'));
  const newButton = `<button class="button primary" data-action="new-trip">${icon('plus', 19)} New trip</button>`;
  return layout(`<header class="page-heading">
    <div><h1>${info[0]}</h1><p>${info[1]}</p></div>
    <div class="heading-actions">${!state.user ? '<button class="button subtle top-signin" data-action="auth">Sign in</button>' : ''}${newButton}</div>
    </header>
    ${page === 'home' && featured ? feature(featured) : ''}
    ${page === 'home' && allTrips.length ? `<div class="collection-heading">
      <h2>Trip collection</h2>
      <div class="filter" aria-label="Filter trips">
        ${[['all','All trips'],['plan','Planning'],['journal','Journaled']].map(([key, label]) =>
          `<button data-action="filter" data-value="${key}" aria-pressed="${state.filter === key}">${label}</button>`).join('')}
      </div>
    </div>` : ''}
    ${shown.length ? '<div class="trip-grid">' + shown.map(tripCard).join('') + '</div>' :
      page === 'journal' || filter === 'journal'
        ? empty('book', 'No journals yet', 'Check off the places you visited to create your first journal.', '<a class="button secondary" data-nav href="/itineraries">View itineraries</a>')
        : page === 'home' && featured && filter === 'all' ? ''
          : empty('suitcase', page === 'home' && featured ? 'No other trips to plan' : 'Plan your first trip', 'Give it a name, pick your dates, and start adding places.', featured ? '' : newButton)}
  `, page);
}

function mapPanel(title, points, subtitle, extra = '') {
  return `<section class="map-panel">
    <div class="map-header"><span class="map-heading-icon">${icon('map', 20)}</span>
      <div><h2>${title}</h2><p>${subtitle}</p></div>${extra}</div>
    <div class="map-wrap"><div class="trip-map" id="trip-map" aria-label="${title}"></div>
    <div class="tile-status" hidden>Map tiles unavailable. Place pins are still visible.</div></div>
    ${points.length ? '' : '<p class="map-empty-hint">Added places will appear here.</p>'}
  </section>`;
}

function groupStops(stops) {
  const groups = new Map();
  for (const stop of stops) {
    if (!groups.has(stop.day)) groups.set(stop.day, []);
    groups.get(stop.day).push(stop);
  }
  return groups;
}

function dayGroups(trip, stops, row) {
  let index = 0;
  return Array.from(groupStops(stops), ([day, items]) => `<section class="day-group">
    <h3><span class="day-pill">${dayLabel(day, trip)}</span><span>${dated(day)}</span></h3>
    <div class="day-stops">${items.map(stop => row(stop, ++index)).join('')}</div>
  </section>`).join('');
}

function itinerary(trip, demo) {
  return `<div class="split-view">
    <div class="itinerary">
      <section class="panel planner">
        <div class="panel-heading"><div><h2>Add a place</h2><p>Search for a landmark, restaurant, or address.</p></div>${icon('search', 22)}</div>
        <form data-form="search" class="search-form">
          <label class="sr-only" for="place-query">Search for places</label>
          <div class="search-input">${icon('search', 18)}<input id="place-query" name="query" type="search" placeholder="Search for places" minlength="2" maxlength="160" required></div>
          <button type="submit" class="button primary">Search</button>
        </form>
        <div id="search-results" aria-live="polite"></div>
        ${!demo ? `<button class="text-button manual-link" data-action="manual">${icon('target', 16)} Pin a place manually</button>` : ''}
        <div id="add-place"></div>
      </section>
      <section class="panel day-panel">
        <div class="panel-heading"><div><h2>Day-by-day plan</h2><p>${plural(trip.stops.length, 'place')} planned</p></div></div>
        ${trip.stops.length ? dayGroups(trip, trip.stops, (stop, index) => `<div class="stop-row">
          <span class="stop-index">${index}</span><div class="stop-copy"><strong>${e(stop.name)}</strong><span>${e(stop.address)}</span></div>
          ${demo ? '' : `<button class="icon-button" data-action="stop-day" data-id="${stop.id}" aria-label="Change day for ${e(stop.name)}" title="Change date">${icon('calendar', 17)}</button>
          <button class="icon-button" data-action="remove-stop" data-id="${stop.id}" aria-label="Remove ${e(stop.name)}" title="Remove place">${icon('trash', 17)}</button>`}
        </div>`) : '<p class="empty-line">Search for a place above to start your itinerary.</p>'}
      </section>
    </div>
    ${mapPanel('Itinerary map', trip.stops, plural(trip.stops.length, 'place') + ' planned')}
  </div>`;
}

function review(trip, demo) {
  const visited = trip.stops.filter(stop => stop.visited).length;
  return `<div class="split-view">
    <div class="itinerary">
      <section class="panel day-panel review-panel">
        <div class="panel-heading"><div><h2>What did you visit?</h2><p>Check off the stops that belong in your journal.</p></div><span class="counter">${visited} of ${trip.stops.length}</span></div>
        ${trip.stops.length ? dayGroups(trip, trip.stops, stop => `<div class="stop-row review-row">
            <label class="check-label"><input type="checkbox" data-visited="${stop.id}" ${stop.visited ? 'checked' : ''} ${demo ? 'disabled' : ''}>
            <span class="stop-copy"><strong>${e(stop.name)}</strong><span>${e(stop.address)}</span></span></label></div>`) :
          '<p class="empty-line">Add your first place to start recording your trip.</p>'}
        <div class="review-actions">
          <button class="button secondary" data-action="extra-stop">${icon('plus', 16)} Add an unplanned stop</button>
          <button class="button primary" data-action="journal" ${!visited && !demo ? 'disabled' : ''}>${icon('book', 17)} ${trip.journal ? 'View journal' : 'Create journal'}</button>
        </div>
      </section>
    </div>
    ${mapPanel('Trip map', trip.stops, plural(trip.stops.length, 'place'))}
  </div>`;
}

function journal(trip, editable) {
  const visited = trip.stops.filter(stop => stop.visited);
  return `<div class="split-view journal-layout">
    <section class="panel day-panel journal-panel">
      <div class="panel-heading"><div><h2>Trip memories</h2><p>${plural(visited.length, 'place')} visited</p></div></div>
      ${visited.length ? dayGroups(trip, visited, (stop, index) => `<article class="memory">
          <header class="memory-header"><span class="stop-index">${index}</span><div class="stop-copy">
            <h4>${e(stop.name)}</h4><span>${e(stop.address)}</span></div>
            ${editable ? `<button class="icon-button" data-action="note" data-id="${stop.id}" aria-label="Edit note for ${e(stop.name)}" title="Edit note">${icon('edit', 18)}</button>` : ''}
          </header>
          ${stop.note ? `<p class="memory-note">${e(stop.note)}</p>` : ''}
          ${stop.photos.length ? `<div class="memory-photos">${stop.photos.map(photo => `<div class="photo">
            <button data-action="photo" data-url="${e(photo.url)}" data-name="${e(stop.name)}" class="photo-open" aria-label="View photo from ${e(stop.name)}"><img src="${e(photo.url)}" alt="Photo from ${e(stop.name)}" loading="lazy"></button>
            ${editable ? `<button class="photo-delete icon-button" data-action="remove-photo" data-id="${stop.id}" data-photo="${photo.id}" aria-label="Remove photo from ${e(stop.name)}" title="Remove photo">${icon('close', 15)}</button>` : ''}
          </div>`).join('')}</div>` : ''}
          ${editable && stop.photos.length < 8 ? `<label class="button secondary upload-button">${icon('camera', 16)} Add photo
            <input type="file" accept="image/*" data-upload="${stop.id}" class="sr-only" aria-label="Add photo to ${e(stop.name)}"></label>` : ''}
        </article>`) : '<p class="empty-line">Check off places in the trip review to add them here.</p>'}
    </section>
    ${mapPanel('Journal map', visited, plural(visited.length, 'place') + ' visited')}
  </div>`;
}

function tripPage(trip, tab, demo, shared = false) {
  const panel = tab === 'plan' ? itinerary(trip, demo)
    : tab === 'review' ? review(trip, demo) : journal(trip, !demo && !shared);
  const cover = coverFor(trip);
  const title = `<header class="trip-header">
    <div class="trip-title-wrap">
      ${shared ? '<span class="shared-label">Shared travel journal</span>' : `<a class="back-link" data-nav href="/">${icon('back', 17)} My trips</a>`}
      <h1>${e(trip.title)}</h1>
      <div class="trip-meta"><span>${icon('pin', 17)} ${e(trip.destination)}</span><span>${icon('calendar', 17)} ${e(dateRange(trip))}</span><span>${plural(days(trip), 'day')}</span></div>
      ${trip.description ? `<p>${e(trip.description)}</p>` : ''}
    </div>
    ${shared || demo ? '' : tab === 'journal' ? `<button class="button primary" data-action="share">${icon('share', 18)} Share journal</button>`
      : `<button class="button secondary" data-action="edit-trip">${icon('edit', 17)} Edit trip</button>`}
  </header>`;
  const tabs = `<nav class="trip-tabs" aria-label="Trip navigation">
    ${[['plan','Itinerary','map'],['review','Trip review','check'], ...(trip.journal ? [['journal','Journal','book']] : [])].map(([key, label, symbol]) =>
      `<a data-nav href="${tripLink(trip, key)}" ${key === tab ? 'aria-current="page"' : ''}>${icon(symbol, 18)} ${label}</a>`).join('')}
  </nav>`;
  if (shared) return `<main class="shared-page"><div class="shared-top">${brand()}</div>
    ${cover ? `<img class="shared-cover" src="${e(cover)}" alt="">` : ''}
    ${title}${panel}</main>`;
  return layout(title + tabs + panel, tab === 'journal' ? 'journal' : 'plan');
}

function render() {
  clearMap();
  const route = state.route;
  if (route.page === 'error') {
    const content = empty('compass', 'This page is unavailable', e(route.message),
      '<a class="button secondary" data-nav href="/">Back to my trips</a>');
    app.innerHTML = route.shared ? `<main class="shared-page"><div class="shared-top">${brand()}</div>${content}</main>` : layout(content);
  } else if (route.trip) {
    document.title = route.trip.title + ' · Sutrula';
    app.innerHTML = tripPage(route.trip, route.tab, route.demo, route.shared);
    const points = route.tab === 'journal' ? route.trip.stops.filter(stop => stop.visited) : route.trip.stops;
    showMap(document.querySelector('#trip-map'), points);
  } else {
    document.title = 'Sutrula · Travel journal';
    app.innerHTML = dashboard(route.page);
  }
}

async function openLocation({ keepScroll = false } = {}) {
  const turn = ++navigation;
  const path = window.location.pathname.replace(/\/$/, '');
  const shared = path.match(/^\/shared\/([A-Za-z0-9_-]+)$/);
  const detail = path.match(/^\/trip\/([A-Za-z0-9_-]+)(?:\/(plan|review|journal))?$/);
  state.picker = null;
  try {
    let route;
    if (shared) {
      const { trip } = await api('/shared/' + shared[1]);
      route = { trip, tab: 'journal', shared: true };
    } else if (detail) {
      const demo = samples.find(trip => trip.id === detail[1]);
      if (!demo && !state.user) {
        if (turn !== navigation) return;
        state.route = { page: 'home' };
        render();
        openAuth('login', path);
        return;
      }
      const trip = demo || (await api('/trips/' + detail[1])).trip;
      const tab = detail[2] || (trip.journal ? 'journal' : 'plan');
      route = { trip, tab: tab === 'journal' && !trip.journal ? 'review' : tab, demo: Boolean(demo) };
    } else {
      route = { page: path === '/itineraries' ? 'plan' : path === '/journals' ? 'journal' : 'home' };
    }
    if (turn !== navigation) return;
    state.route = route;
  } catch (error) {
    if (turn !== navigation) return;
    state.route = { page: 'error', message: error.message, shared: Boolean(shared) };
  }
  render();
  if (!keepScroll) window.scrollTo(0, 0);
}

async function go(path) {
  if (path !== location.pathname) history.pushState(null, '', path);
  if (dialog.open) dialog.close();
  await openLocation();
}

function updateTrip(trip, { draw = true } = {}) {
  const index = state.trips.findIndex(item => item.id === trip.id);
  if (index === -1) state.trips.unshift(trip);
  else state.trips[index] = trip;
  if (state.route?.trip?.id === trip.id) state.route.trip = trip;
  if (draw) render();
}

function openDialog(title, content, className = '') {
  if (!dialog.open) dialogTrigger = document.activeElement;
  dialog.className = className;
  dialog.innerHTML = `<div class="dialog-top"><h2 id="dialog-title">${e(title)}</h2>
    <button class="icon-button" data-action="close" aria-label="Close dialog">${icon('close', 21)}</button></div>${content}`;
  dialog.setAttribute('aria-labelledby', 'dialog-title');
  if (!dialog.open) dialog.showModal();
}

function openAuth(mode = 'login', next = state.authNext) {
  state.authNext = next;
  const signup = mode === 'signup';
  openDialog(signup ? 'Create your account' : 'Sign in to Sutrula', `
    <p class="dialog-intro">${signup ? 'Start planning trips and saving your travel memories.' : 'Open your private travel workspace.'}</p>
    <form data-form="auth" data-mode="${mode}" class="form-stack">
      ${signup ? '<label>Name<input name="name" autocomplete="name" maxlength="60" required></label>' : ''}
      <label>Email<input name="email" type="email" autocomplete="email" maxlength="254" required></label>
      <label>Password<input name="password" type="password" maxlength="128" ${signup ? 'minlength="12" autocomplete="new-password"' : 'autocomplete="current-password"'} required></label>
      ${signup ? '<small>Use at least 12 characters.</small>' : ''}
      <p class="form-error" role="alert" hidden></p>
      <button class="button primary" type="submit">${signup ? 'Create account' : 'Sign in'}</button>
    </form>
    <p class="dialog-switch">${signup ? 'Already registered?' : 'New to Sutrula?'}
      <button data-action="auth-mode" data-value="${signup ? 'login' : 'signup'}" class="text-button">${signup ? 'Sign in' : 'Create an account'}</button></p>
  `);
}

function tripDialog(trip) {
  openDialog(trip ? 'Edit trip' : 'Plan a new trip', `
    <form data-form="trip" data-edit="${Boolean(trip)}" class="form-stack">
      <label>Trip name<input name="title" value="${e(trip?.title)}" placeholder="A long weekend in Lisbon" maxlength="100" required></label>
      <label>Destination<input name="destination" value="${e(trip?.destination)}" placeholder="Lisbon, Portugal" maxlength="120" required></label>
      <div class="form-columns"><label>Start date<input type="date" name="start" value="${e(trip?.start || today())}" required></label>
      <label>End date<input type="date" name="end" value="${e(trip?.end || today())}" required></label></div>
      <label>Description <span class="optional">optional</span><textarea name="description" maxlength="500" rows="3">${e(trip?.description)}</textarea></label>
      <p class="form-error" role="alert" hidden></p>
      <button class="button primary" type="submit">${trip ? 'Save trip' : 'Create trip'}</button>
    </form>`);
}

function editStop(stop, trip, editDay) {
  openDialog(editDay ? 'Change visit date' : 'Edit journal note', `
    <p class="dialog-intro">${e(stop.name)}</p>
    <form data-form="${editDay ? 'stop-day' : 'note'}" data-id="${stop.id}" class="form-stack">
    ${editDay ? `<label>Date<input name="day" type="date" value="${stop.day}" min="${trip.start}" max="${trip.end}" required></label>`
      : `<label>What do you want to remember?<textarea name="note" maxlength="1200" rows="5" placeholder="A detail you’ll want to remember…">${e(stop.note)}</textarea></label>`}
    <p class="form-error" role="alert" hidden></p><button type="submit" class="button primary">Save ${editDay ? 'date' : 'note'}</button>
    </form>`);
}

function confirmRemove(stop, photo) {
  openDialog(photo ? 'Remove this photo?' : 'Remove this place?', `
    <p class="dialog-intro">${photo ? 'This photo will be removed from your journal.' : `${e(stop.name)} and any notes or photos for it will be removed from this trip.`}</p>
    <form class="form-stack" data-form="remove" data-id="${stop.id}" data-photo="${photo || ''}">
      <p class="form-error" role="alert" hidden></p>
      <div class="dialog-actions"><button type="button" class="button secondary" data-action="close">Cancel</button>
      <button type="submit" class="button primary">${photo ? 'Remove photo' : 'Remove place'}</button></div>
    </form>`);
}

function showShare(trip) {
  const share = trip.share ? location.origin + '/shared/' + trip.share : '';
  openDialog('Share your journal', `
    <p class="dialog-intro">${share ? 'Anyone with this link can view the checked-off places and their photos and notes.' :
      'Create a read-only link for friends and family to open without an account.'}</p>
    ${share ? `<div class="form-stack share-controls">
       <label>Journal link<input id="share-link" value="${e(share)}" readonly></label>
       <button class="button primary" data-action="copy">${icon('link', 18)} Copy link</button>
       <a data-nav class="button secondary" href="${e(share)}">Open shared journal ${icon('upRight', 17)}</a>
       <button class="text-button" data-action="revoke">Turn off sharing</button>
    </div>` : `<button class="button primary" data-action="enable-share">${icon('link', 18)} Create share link</button>`}
  `);
}

function enterPersonal(action) {
  if (state.user) return true;
  openAuth('signup', action);
  return false;
}

function activeStop(id) {
  return state.route.trip?.stops.find(stop => stop.id === id);
}

function searchResultList(places) {
  return places.length ? `<ul class="place-results">${places.map((place, index) => `
    <li><button data-action="choose-place" data-value="${index}" class="place-result">
      <span class="result-icon">${icon('pin', 18)}</span><span><strong>${e(place.name)}</strong><small>${e(place.address)}</small></span>${icon('chevron', 17)}
    </button></li>`).join('')}</ul><div class="search-credit">Data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a></div>` :
    '<p class="empty-line">No places found. Try including a city or country.</p>';
}

function fillAddPlace(place, manual = false) {
  const { trip } = state.route;
  const picker = state.picker ||= {};
  const panel = document.querySelector('#add-place');
  const previousDay = panel.querySelector('[name=day]')?.value;
  const previousName = panel.querySelector('[name=name]')?.value;
  panel.innerHTML = `<form data-form="add-place" class="form-stack add-place-form">
     <label>Place name<input name="name" value="${e(place?.name || previousName)}" maxlength="180" required></label>
     ${manual ? `<p class="field-hint">Tap the map to set coordinates, or enter them below.</p>
      <div class="form-columns">
        <label>Latitude<input type="number" name="lat" step="any" min="-90" max="90" value="${e(place?.lat)}" required></label>
        <label>Longitude<input type="number" name="lon" step="any" min="-180" max="180" value="${e(place?.lon)}" required></label>
      </div>` : ''}
     <label>${picker.extra ? 'Date visited' : 'Scheduled date'}<input name="day" type="date" min="${trip.start}" max="${trip.end}" value="${e(previousDay || trip.start)}" required></label>
     <p class="form-error" role="alert" hidden></p>
     <button type="button" class="text-button" data-action="show-map">${icon('map', 16)} ${manual ? 'Go to the map to drop a pin' : 'Show this place on the map'}</button>
     <div class="dialog-actions"><button type="button" class="button secondary" data-action="cancel-place">Cancel</button>
     <button class="button primary" type="submit">${icon('plus', 17)} ${picker.extra ? 'Add visited stop' : 'Add to itinerary'}</button></div>
  </form>`;
  picker.place = place;
  picker.manual = manual;
  drawPickerMap();
}

function drawPickerMap() {
  clearMap();
  const { place, manual } = state.picker || {};
  const points = state.route.trip.stops.slice();
  if (place) points.push({ ...place, preview: true, name: place.name || 'New place' });
  showMap(document.querySelector('#trip-map'), points, { onPick: manual ? coords => {
    const panel = document.querySelector('#add-place');
    panel.querySelector('[name=lat]').value = coords.lat.toFixed(6);
    panel.querySelector('[name=lon]').value = coords.lng.toFixed(6);
    state.picker.place = { lat: coords.lat, lon: coords.lng, name: panel.querySelector('[name=name]').value };
    drawPickerMap();
  } : undefined });
}

async function action(element) {
  const {action, id, value} = element.dataset;
  const trip = state.route?.trip;
  switch (action) {
    case 'auth': openAuth('login', null); break;
    case 'auth-mode': openAuth(value); break;
    case 'close': dialog.close(); break;
    case 'filter':
      state.filter = value;
      render();
      document.querySelector(`[data-action="filter"][data-value="${value}"]`)?.focus();
      break;
    case 'new-trip':
      if (enterPersonal('new-trip')) tripDialog();
      break;
    case 'edit-trip': tripDialog(trip); break;
    case 'logout':
      await api('/session', {method:'DELETE'});
      state.user = null;
      state.trips = [];
      state.filter = 'all';
      await go('/');
      notify('Signed out.');
      break;
    case 'stop-day': editStop(activeStop(id), trip, true); break;
    case 'remove-stop': confirmRemove(activeStop(id)); break;
    case 'remove-photo': confirmRemove(activeStop(id), element.dataset.photo); break;
    case 'note': editStop(activeStop(id), trip, false); break;
    case 'extra-stop':
      if (state.route.demo) { if (enterPersonal('new-trip')) tripDialog(); break; }
      await go(tripLink(trip, 'plan'));
      state.picker = { extra: true };
      document.querySelector('.planner h2').textContent = 'Add an unplanned stop';
      document.querySelector('#place-query').focus();
      break;
    case 'journal':
      if (state.route.demo && trip.journal) { await go(tripLink(trip, 'journal')); break; }
      if (state.route.demo) { if (enterPersonal('new-trip')) tripDialog(); break; }
      if (!trip.journal) {
        const result = await api('/trips/' + trip.id + '/journal', {method:'POST'});
        updateTrip(result.trip, {draw:false});
        notify('Your journal is ready.');
      }
      await go(tripLink(trip, 'journal'));
      break;
    case 'manual': fillAddPlace(null, true); document.querySelector('#add-place input').focus(); break;
    case 'show-map': {
      const map = document.querySelector('#trip-map');
      map.scrollIntoView({block:'center'});
      map.focus({preventScroll:true});
      break;
    }
    case 'choose-place':
      fillAddPlace(state.picker.places[Number(value)]);
      document.querySelector('#add-place input').focus();
      break;
    case 'cancel-place':
      document.querySelector('#add-place').replaceChildren();
      state.picker.place = null;
      state.picker.manual = false;
      drawPickerMap();
      document.querySelector('#place-query').focus();
      break;
    case 'share': showShare(trip); break;
    case 'enable-share':
    case 'revoke': {
      const { share } = await api('/trips/' + trip.id + '/share', {method: action === 'revoke' ? 'DELETE' : 'POST'});
      updateTrip({...trip, share}, {draw:false});
      showShare(state.route.trip);
      if (!share) notify('Sharing is turned off.');
      break;
    }
    case 'copy': {
      const input = document.querySelector('#share-link');
      try { await navigator.clipboard.writeText(input.value); }
      catch {
        input.focus();
        input.select();
        if (!document.execCommand('copy')) { notify('Select and copy the journal link.'); break; }
      }
      notify('Journal link copied.');
      break;
    }
    case 'photo':
      openDialog(element.dataset.name, `<img class="large-photo" src="${e(element.dataset.url)}" alt="Photo from ${e(element.dataset.name)}">`, 'lightbox');
      break;
  }
}

async function submit(form) {
  const name = form.dataset.form;
  const trip = state.route?.trip;
  const path = trip && '/trips/' + trip.id;
  const data = Object.fromEntries(new FormData(form).entries());
  switch (name) {
    case 'auth': {
      const mode = form.dataset.mode;
      const result = await api('/auth/' + mode, {method:'POST', data});
      state.user = result.user;
      state.trips = (await api('/trips')).trips;
      const next = state.authNext;
      state.authNext = null;
      dialog.close();
      await go(next && next.startsWith('/') ? next : '/');
      notify(mode === 'signup' ? 'Your account is ready.' : 'Signed in.');
      if (next === 'new-trip') tripDialog();
      break;
    }
    case 'trip': {
      const editing = form.dataset.edit === 'true';
      const result = await api(editing ? path : '/trips', {method: editing ? 'PATCH' : 'POST', data});
      updateTrip(result.trip, {draw:false});
      if (editing) {
        dialog.close();
        render();
      } else await go(tripLink(result.trip, 'plan'));
      notify(editing ? 'Trip updated.' : 'Trip created.');
      break;
    }
    case 'search': {
      const panel = document.querySelector('#search-results');
      const turn = navigation;
      if (state.route.demo) {
        const value = data.query.trim().toLowerCase();
        const places = samples.flatMap(trip => trip.stops).filter(stop =>
          (stop.name + ' ' + stop.address).toLowerCase().includes(value));
        state.picker = { places };
        panel.innerHTML = searchResultList(places) + '<p class="field-hint">This preview searches sample places.</p>';
        break;
      }
      panel.innerHTML = '<p class="empty-line">Searching for places…</p>';
      try {
        const { places } = await api('/places?q=' + encodeURIComponent(data.query));
        if (turn !== navigation) break;
        state.picker ||= {};
        state.picker.places = places;
        panel.innerHTML = searchResultList(places);
      } catch (error) {
        panel.innerHTML = '<p class="form-error">' + e(error.message) + '</p>';
      }
      break;
    }
    case 'add-place': {
      if (state.route.demo) {
        if (enterPersonal('new-trip')) tripDialog();
        break;
      }
      const picker = state.picker;
      const selected = picker.place || {};
      const location = picker.manual ? {lat: Number(data.lat), lon: Number(data.lon)} :
        {lat: selected.lat, lon: selected.lon, address: selected.address};
      const result = await api(path + '/stops', {method:'POST', data: { ...location, name:data.name, day:data.day, visited: Boolean(picker.extra) }});
      const extra = picker.extra;
      state.picker = null;
      updateTrip(result.trip, {draw: !extra});
      if (extra) await go(tripLink(result.trip, 'review'));
      notify(extra ? 'Visited stop added.' : 'Place added to itinerary.');
      break;
    }
    case 'note':
    case 'stop-day': {
      const result = await api(path + '/stops/' + form.dataset.id, {method:'PATCH', data});
      dialog.close();
      updateTrip(result.trip);
      notify(name === 'note' ? 'Note saved.' : 'Date updated.');
      break;
    }
    case 'remove': {
      const photo = form.dataset.photo;
      const result = await api(path + '/stops/' + form.dataset.id + (photo ? '/photos/' + photo : ''), {method:'DELETE'});
      dialog.close();
      updateTrip(result.trip);
      notify(photo ? 'Photo removed.' : 'Place removed.');
      break;
    }
  }
}

async function photoBlob(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const factor = Math.min(1, 1600 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * factor));
    canvas.height = Math.max(1, Math.round(img.height * factor));
    const ctx = canvas.getContext('2d', {alpha:false});
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const photo = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.84));
    if (!photo || photo.size > 2 * 1024 * 1024) throw new Error('Please choose a smaller photo.');
    return photo;
  } finally {
    URL.revokeObjectURL(url);
  }
}

document.addEventListener('click', async event => {
  const link = event.target.closest('a[data-nav]');
  if (link && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    await go(link.pathname);
    return;
  }
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled) return;
  button.disabled = true;
  try { await action(button); }
  catch (error) { notify(error.message, true); }
  finally { button.disabled = false; }
});

document.addEventListener('submit', async event => {
  const form = event.target;
  if (!form.dataset.form) return;
  event.preventDefault();
  if (submitting) return;
  submitting = true;
  const button = form.querySelector('button[type=submit]');
  const errorLine = form.querySelector('.form-error');
  if (errorLine) errorLine.hidden = true;
  if (button) button.disabled = true;
  try { await submit(form); }
  catch (error) {
    if (errorLine) {
      errorLine.textContent = error.message;
      errorLine.hidden = false;
    } else notify(error.message, true);
  } finally {
    if (button) button.disabled = false;
    submitting = false;
  }
});

let updatingVisit = false;
document.addEventListener('change', async event => {
  const input = event.target;
  const trip = state.route?.trip;
  if (input.dataset.visited) {
    const checked = input.checked;
    if (updatingVisit) { input.checked = !checked; return; }
    updatingVisit = true;
    input.disabled = true;
    try {
      const result = await api('/trips/' + trip.id + '/stops/' + input.dataset.visited, {
        method:'PATCH', data:{visited: checked}
      });
      updateTrip(result.trip);
      document.querySelector(`[data-visited="${input.dataset.visited}"]`)?.focus({preventScroll:true});
    } catch (error) {
      input.checked = !checked;
      notify(error.message, true);
    } finally {
      input.disabled = false;
      updatingVisit = false;
    }
  }
  if (input.dataset.upload && input.files.length) {
    input.disabled = true;
    const file = input.files[0];
    notify('Preparing photo…');
    try {
      let image;
      try { image = await photoBlob(file); }
      catch { throw new Error('This photo could not be opened. Try a JPEG, PNG, or WebP image.'); }
      const result = await api('/trips/' + trip.id + '/stops/' + input.dataset.upload + '/photos', {method:'POST', image});
      updateTrip(result.trip);
      notify('Photo added.');
    } catch (error) { notify(error.message, true); }
    finally { input.value = ''; input.disabled = false; }
  }
  if (input.name === 'start' && input.form?.dataset.form === 'trip') {
    const end = input.form.elements.end;
    end.min = input.value;
    if (input.value && end.value < input.value) end.value = input.value;
  }
});

dialog.addEventListener('close', () => {
  if (dialogTrigger?.isConnected) dialogTrigger.focus();
});
window.addEventListener('popstate', () => {
  if (dialog.open) dialog.close();
  openLocation();
});

try {
  state.user = (await api('/session')).user;
  if (state.user) state.trips = (await api('/trips')).trips;
  await openLocation();
} catch (error) {
  state.route = { page:'error', message:error.message };
  render();
}
