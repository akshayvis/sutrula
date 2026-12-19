import { createServer } from 'node:http';
import { randomBytes, randomUUID, scrypt, createHash, timingSafeEqual } from 'node:crypto';
import { mkdirSync, createReadStream, statSync } from 'node:fs';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';

const root = dirname(fileURLToPath(import.meta.url));
const publicRoot = resolve(root, 'public');
const databasePath = resolve(process.env.DATABASE_PATH || resolve(root, 'data', 'sutrula.sqlite'));
mkdirSync(dirname(databasePath), { recursive: true });
const db = new DatabaseSync(databasePath);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    hash TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS trips (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    title TEXT NOT NULL, destination TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '', journal INTEGER NOT NULL DEFAULT 0, share TEXT UNIQUE
  );
  CREATE TABLE IF NOT EXISTS stops (
    id TEXT PRIMARY KEY, trip TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, name TEXT NOT NULL,
    address TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, day TEXT NOT NULL,
    visited INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY, stop TEXT NOT NULL REFERENCES stops(id) ON DELETE CASCADE, image BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS geocache (query TEXT PRIMARY KEY, results TEXT NOT NULL, updated INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS trips_owner ON trips(owner);
  CREATE INDEX IF NOT EXISTS stops_trip ON stops(trip);
  CREATE INDEX IF NOT EXISTS photos_stop ON photos(stop);
`);

const query = sql => db.prepare(sql);
const derive = promisify(scrypt);
const hash = token => createHash('sha256').update(token).digest('hex');
const token = () => randomBytes(32).toString('base64url');
const month = 30 * 24 * 60 * 60;
const origin = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN).origin : null;
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function body(req, limit = 32 * 1024) {
  if (Number(req.headers['content-length']) > limit) {
    req.resume();
    throw new HttpError(413, 'This upload is too large.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'This upload is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new HttpError(415, 'Send JSON for this request.');
  }
  try {
    const data = JSON.parse(await body(req));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected object');
    return data;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'This request could not be read.');
  }
}

function field(value, label, max, required = true) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text && required) throw new HttpError(400, `Enter ${label}.`);
  if (text.length > max) throw new HttpError(400, `${label} must be at most ${max} characters.`);
  return text;
}

function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, 'Choose a date.');
  }
  const parsed = new Date(value);
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, 'Choose a valid date.');
  }
  return value;
}

function cookie(req) {
  return (req.headers.cookie || '').match(/(?:^|;\s*)sutrula=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1];
}

function setCookie(res, value, age) {
  const secure = origin?.startsWith('https://') ? '; Secure' : '';
  res.setHeader('Set-Cookie', `sutrula=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${secure}`);
}

function account(req) {
  const session = cookie(req);
  return session && query(`SELECT a.id, a.name, a.email FROM sessions s
    JOIN accounts a ON s.account = a.id WHERE s.hash = ? AND s.expires > ?`).get(hash(session), Date.now());
}

function requireAccount(req) {
  const user = account(req);
  if (!user) throw new HttpError(401, 'Sign in to continue.');
  return user;
}

const authAttempts = new Map();
function rateAuth(req) {
  const now = Date.now();
  for (const [address, record] of authAttempts) {
    if (record.until <= now) authAttempts.delete(address);
  }
  const address = req.socket.remoteAddress;
  const record = authAttempts.get(address) || { until: now + 10 * 60_000, attempts: 0 };
  if (++record.attempts > 25) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  authAttempts.set(address, record);
}

async function authenticate(req, res, signUp) {
  rateAuth(req);
  const data = await readJson(req);
  const email = field(data.email, 'your email address', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address.');
  const password = data.password;
  if (typeof password !== 'string' || password.length > 128 || password.length < (signUp ? 12 : 1)) {
    throw new HttpError(400, signUp ? 'Use a password with 12 to 128 characters.' : 'Enter your password.');
  }
  let user;
  if (signUp) {
    const name = field(data.name, 'your name', 60);
    const salt = randomBytes(16).toString('hex');
    const key = await derive(password, salt, 64, scryptOptions);
    user = { id: randomUUID(), name, email };
    const result = query('INSERT INTO accounts VALUES (?, ?, ?, ?) ON CONFLICT(email) DO NOTHING')
      .run(user.id, user.name, user.email, `${salt}.${key.toString('hex')}`);
    if (!result.changes) throw new HttpError(409, 'An account already uses that email. Sign in instead.');
  } else {
    const row = query('SELECT * FROM accounts WHERE email = ?').get(email);
    const [salt, expected] = row ? row.password.split('.') : ['0'.repeat(32), '0'.repeat(128)];
    const actual = await derive(password, salt, 64, scryptOptions);
    if (!timingSafeEqual(actual, Buffer.from(expected, 'hex')) || !row) {
      throw new HttpError(401, 'That email and password did not match.');
    }
    user = { id: row.id, name: row.name, email: row.email };
  }
  const session = token();
  const now = Date.now();
  query('DELETE FROM sessions WHERE expires <= ? OR hash = ?').run(now, hash(cookie(req) || ''));
  query('INSERT INTO sessions VALUES (?, ?, ?)').run(hash(session), user.id, now + month * 1000);
  setCookie(res, session, month);
  json(res, { user }, signUp ? 201 : 200);
}

function getTrip(id, owner) {
  const trip = query('SELECT * FROM trips WHERE id = ? AND owner = ?').get(id, owner);
  if (!trip) throw new HttpError(404, 'This trip could not be found.');
  return trip;
}

function getStop(id, trip) {
  const stop = query('SELECT * FROM stops WHERE id = ? AND trip = ?').get(id, trip);
  if (!stop) throw new HttpError(404, 'This place could not be found.');
  return stop;
}

function serializeTrip(trip, share) {
  const stopFilter = share ? ' AND visited = 1' : '';
  const photoQuery = query('SELECT id FROM photos WHERE stop = ? ORDER BY rowid');
  const photos = stop => photoQuery.all(stop.id).map(({ id }) => ({
    id, url: share ? `/api/shared/${share}/photos/${id}` : `/api/photos/${id}`
  }));
  const stops = query(`SELECT id,name,address,lat,lon,day,visited,note FROM stops
    WHERE trip = ?${stopFilter} ORDER BY day, rowid`).all(trip.id)
    .map(stop => ({ ...stop, visited: Boolean(stop.visited), photos: photos(stop) }));
  const { id, title, destination, start, end, description } = trip;
  return { id, title, destination, start, end, description, journal: Boolean(trip.journal), stops, ...(share ? {} : { share: trip.share }) };
}

function inTrip(day, trip) {
  day = date(day);
  if (day < trip.start || day > trip.end) throw new HttpError(400, 'Choose a date within the trip.');
  return day;
}

const endpoint = process.env.GEOCODER_URL || 'https://nominatim.openstreetmap.org/search';
let searchQueue = Promise.resolve();
let lastSearch = 0;
let pendingSearches = 0;
const inFlight = new Map();

async function searchPlaces(input) {
  const text = field(input, 'a place to search for', 160);
  if (text.length < 2) throw new HttpError(400, 'Enter at least two characters to search.');
  const key = text.toLowerCase().replace(/\s+/g, ' ');
  const cached = query('SELECT results, updated FROM geocache WHERE query = ?').get(key);
  if (cached && Date.now() - cached.updated < 7 * 24 * 60 * 60_000) return JSON.parse(cached.results);
  if (inFlight.has(key)) return inFlight.get(key);
  if (pendingSearches >= 4) throw new HttpError(503, 'Place search is busy. Try again shortly.');
  pendingSearches++;
  const work = searchQueue.then(async () => {
    const wait = 1100 - (Date.now() - lastSearch);
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    lastSearch = Date.now();
    const url = new URL(endpoint);
    url.search = new URLSearchParams({ q: text, format: 'jsonv2', limit: '7', 'accept-language': 'en' });
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(12000),
        headers: { 'User-Agent': `Sutrula-Journal/1.0${origin ? ` (+${origin})` : ''}`, Accept: 'application/json' }
      });
      if (!response.ok) throw new Error(`Geocoder returned ${response.status}`);
      const results = (await response.json()).map(item => ({
        name: item.name || item.display_name?.split(',')[0], address: item.display_name, lat: Number(item.lat), lon: Number(item.lon)
      })).filter(item => item.name && Number.isFinite(item.lat) && Number.isFinite(item.lon));
      query('INSERT OR REPLACE INTO geocache VALUES (?, ?, ?)').run(key, JSON.stringify(results), Date.now());
      return results;
    } catch (error) {
      console.warn('Place search failed:', error.cause?.code || error.message);
      if (cached) return JSON.parse(cached.results);
      throw new HttpError(503, 'Place search is unavailable. Try again or add a place with coordinates.');
    }
  }).finally(() => {
    pendingSearches--;
    inFlight.delete(key);
  });
  inFlight.set(key, work);
  searchQueue = work.catch(() => {});
  return work;
}

function imageResponse(res, photo) {
  if (!photo) throw new HttpError(404, 'This photo could not be found.');
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' });
  res.end(Buffer.from(photo.image));
}

async function api(req, res, url) {
  const [section, id, action, subId, subAction, extraId, ...remaining] = url.pathname.split('/').slice(2);
  const method = req.method;
  if (remaining.length || (section !== 'trips' && subAction)) throw new HttpError(404, 'Page not found.');
  if (method !== 'GET' && (req.headers['sec-fetch-site'] === 'cross-site' ||
      (req.headers.origin && req.headers.origin !== (origin || `http://${req.headers.host}`)))) {
    throw new HttpError(403, 'Open the app directly to make changes.');
  }

  if (section === 'session' && !id) {
    if (method === 'GET') return json(res, { user: account(req) || null });
    if (method === 'DELETE') {
      const session = cookie(req);
      if (session) query('DELETE FROM sessions WHERE hash = ?').run(hash(session));
      setCookie(res, '', 0);
      return json(res, {});
    }
  }
  if (section === 'auth' && !action && method === 'POST' && ['login', 'signup'].includes(id)) {
    return authenticate(req, res, id === 'signup');
  }

  if (section === 'shared' && id && method === 'GET') {
    const trip = query('SELECT * FROM trips WHERE share = ? AND journal = 1').get(id);
    if (!trip) throw new HttpError(404, 'This journal link is no longer available.');
    if (!action) return json(res, { trip: serializeTrip(trip, id) });
    if (action === 'photos' && subId) {
      const photo = query(`SELECT p.image FROM photos p JOIN stops s ON p.stop = s.id
        WHERE p.id = ? AND s.trip = ? AND s.visited = 1`).get(subId, trip.id);
      return imageResponse(res, photo);
    }
  }

  const user = requireAccount(req);
  if (section === 'places' && !id && method === 'GET') {
    return json(res, { places: await searchPlaces(url.searchParams.get('q')) });
  }
  if (section === 'photos' && id && !action && method === 'GET') {
    const photo = query(`SELECT p.image FROM photos p JOIN stops s ON p.stop = s.id
      JOIN trips t ON t.id = s.trip WHERE p.id = ? AND t.owner = ?`).get(id, user.id);
    return imageResponse(res, photo);
  }
  if (section !== 'trips') throw new HttpError(404, 'Page not found.');

  if (!id && method === 'GET') {
    const trips = query('SELECT * FROM trips WHERE owner = ? ORDER BY start DESC, rowid DESC').all(user.id);
    return json(res, { trips: trips.map(trip => serializeTrip(trip)) });
  }
  if (!action && (method === 'POST' && !id || method === 'PATCH' && id)) {
    const data = await readJson(req);
    const title = field(data.title, 'a trip name', 100);
    const destination = field(data.destination, 'a destination', 120);
    const description = field(data.description, 'Description', 500, false);
    const start = date(data.start);
    const end = date(data.end);
    if (end < start) throw new HttpError(400, 'End date must be on or after the start date.');
    if (id) {
      getTrip(id, user.id);
      if (query('SELECT 1 FROM stops WHERE trip = ? AND (day < ? OR day > ?) LIMIT 1').get(id, start, end)) {
        throw new HttpError(400, 'Move your existing places inside the new date range first.');
      }
      query('UPDATE trips SET title=?, destination=?, start=?, end=?, description=? WHERE id=?')
        .run(title, destination, start, end, description, id);
      return json(res, { trip: serializeTrip(getTrip(id, user.id)) });
    }
    const tripId = randomUUID();
    query('INSERT INTO trips (id,owner,title,destination,start,end,description) VALUES (?,?,?,?,?,?,?)')
      .run(tripId, user.id, title, destination, start, end, description);
    return json(res, { trip: serializeTrip(getTrip(tripId, user.id)) }, 201);
  }

  const trip = getTrip(id || '', user.id);
  if (!action && method === 'GET') return json(res, { trip: serializeTrip(trip) });
  if (action === 'journal' && !subId && method === 'POST') {
    if (!query('SELECT 1 FROM stops WHERE trip = ? AND visited = 1').get(id)) {
      throw new HttpError(400, 'Check off at least one visited place to create your journal.');
    }
    query('UPDATE trips SET journal = 1 WHERE id = ?').run(id);
    return json(res, { trip: serializeTrip(getTrip(id, user.id)) });
  }
  if (action === 'share' && !subId && ['POST', 'DELETE'].includes(method)) {
    if (method === 'POST' && !trip.journal) throw new HttpError(400, 'Create your journal first.');
    const share = method === 'POST' ? trip.share || token() : null;
    query('UPDATE trips SET share = ? WHERE id = ?').run(share, id);
    return json(res, { share });
  }
  if (action === 'stops' && !subId && method === 'POST') {
    const data = await readJson(req);
    const name = field(data.name, 'a place name', 180);
    const address = field(data.address, 'Address', 500, false);
    const { lat, lon } = data;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      throw new HttpError(400, 'Enter valid latitude and longitude.');
    }
    const freshTrip = getTrip(id, user.id);
    const day = inTrip(data.day, freshTrip);
    const stopId = randomUUID();
    query('INSERT INTO stops (id,trip,name,address,lat,lon,day,visited) VALUES (?,?,?,?,?,?,?,?)')
      .run(stopId, id, name, address, lat, lon, day, Number(data.visited === true));
    return json(res, { trip: serializeTrip(freshTrip), stopId }, 201);
  }
  if (action === 'stops' && subId) {
    if (!subAction && method === 'PATCH') {
      const data = await readJson(req);
      const freshTrip = getTrip(id, user.id);
      const current = getStop(subId, id);
      const day = 'day' in data ? inTrip(data.day, freshTrip) : current.day;
      const note = 'note' in data ? field(data.note, 'Note', 1200, false) : current.note;
      const visited = 'visited' in data ? Number(data.visited === true) : current.visited;
      query('UPDATE stops SET day = ?, note = ?, visited = ? WHERE id = ?').run(day, note, visited, subId);
      return json(res, { trip: serializeTrip(freshTrip) });
    }
    if (!subAction && method === 'DELETE') {
      getStop(subId, id);
      query('DELETE FROM stops WHERE id = ?').run(subId);
      return json(res, { trip: serializeTrip(trip) });
    }
    if (subAction === 'photos' && !extraId && method === 'POST') {
      if (req.headers['content-type'] !== 'image/jpeg') throw new HttpError(415, 'Choose a photo.');
      const image = await body(req, 2 * 1024 * 1024);
      const stop = getStop(subId, id);
      if (!stop.visited) throw new HttpError(400, 'Mark this place as visited first.');
      if (image[0] !== 255 || image[1] !== 216 || image[2] !== 255) throw new HttpError(400, 'This photo could not be read.');
      if (query('SELECT count(*) AS n FROM photos WHERE stop = ?').get(subId).n >= 8) {
        throw new HttpError(400, 'Each place can hold up to eight photos.');
      }
      query('INSERT INTO photos VALUES (?, ?, ?)').run(randomUUID(), subId, image);
      return json(res, { trip: serializeTrip(getTrip(id, user.id)) }, 201);
    }
    if (subAction === 'photos' && extraId && method === 'DELETE') {
      getStop(subId, id);
      query('DELETE FROM photos WHERE id = ? AND stop = ?').run(extraId, subId);
      return json(res, { trip: serializeTrip(trip) });
    }
  }
  throw new HttpError(404, 'Page not found.');
}

const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'
};

function staticFile(res, pathname, method) {
  const file = /^\/(?:trip\/[^/]+(?:\/(?:plan|review|journal))?|shared\/[^/]+|itineraries|journals)?\/?$/.test(pathname)
    ? resolve(publicRoot, 'index.html') : resolve(publicRoot, `.${decodeURIComponent(pathname)}`);
  if (!file.startsWith(publicRoot + sep)) throw new HttpError(404, 'Page not found.');
  const info = statSync(file, { throwIfNoEntry: false });
  if (!info?.isFile()) throw new HttpError(404, 'Page not found.');
  const ext = extname(file);
  res.writeHead(200, {
    'Content-Type': types[ext] || 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600'
  });
  if (method === 'HEAD') return res.end();
  return createReadStream(file).pipe(res);
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tile.openstreetmap.org; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else if (['GET', 'HEAD'].includes(req.method)) staticFile(res, url.pathname, req.method);
    else throw new HttpError(404, 'Page not found.');
  } catch (error) {
    if (!error.status) console.error(error);
    if (!res.headersSent) json(res, { error: error.status ? error.message : 'Something went wrong. Try again.' }, error.status || 500);
    else res.end();
  }
});

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
server.listen(port, host, () => console.log(`Sutrula is ready at http://${host}:${server.address().port}`));
