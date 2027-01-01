// In-memory cache plus Server-Sent Events. One 30 s tick drives every refresh,
// and only while a display is connected.
const TICK_MS = 30 * 1000;
const RETRY_MS = 2 * 60 * 1000;
const MAX_CLIENTS = 8;
const MAX_BACKLOG = 1024 * 1024;

const MINUTE = 60 * 1000;

// Holds the last good value; a failed refresh keeps it and retries later.
class Cached {
  constructor(name, ttl, load) {
    Object.assign(this, { name, ttl, load, value: null, ok: true, expires: 0, pending: null });
  }

  get() {
    if (Date.now() < this.expires) return Promise.resolve(this.value);
    this.pending ??= (async () => {
      try {
        this.value = await this.load(this.value);
        this.ok = true;
        this.expires = Date.now() + this.ttl;
      } catch (error) {
        if (this.ok) console.error(`${this.name} refresh failed: ${error.message}`);
        this.ok = false;
        this.expires = Date.now() + Math.min(this.ttl, RETRY_MS);
      }
      this.pending = null;
      return this.value;
    })();
    return this.pending;
  }

  set(value) {
    this.value = value;
    this.ok = true;
  }
}

function createHub({ sources, config, cards }) {
  const clients = new Set();
  const weather = new Map(); // "lat,lon" -> Cached
  const loadCalendar = async () => {
    const events = await sources.calendar();
    // Long titles show right away; their short versions follow when ready.
    sources.shorten?.(events).then((changed) => changed && pushAll());
    return events;
  };
  const shared = { calendar: new Cached('Calendar', 15 * MINUTE, loadCalendar) };
  if (sources.health) shared.health = new Cached('Health', 20 * MINUTE, sources.health);
  // Slightly under one tick, so every tick refreshes it.
  if (sources.ha) shared.ha = new Cached('Home Assistant', TICK_MS - 5000, sources.ha.getStates);

  if (sources.spotify) {
    shared.spotify = new Cached('Spotify', MINUTE, async () => {
      shared.spotify.ttl = MINUTE; // the wait after a failure
      const state = await sources.spotify.getState();
      const left = state?.playing ? state.startedAt + state.duration - Date.now() : Infinity;
      // Soon after a song should end, every 5 s while playing, else every 15 s.
      shared.spotify.ttl = state?.playing ? Math.min(5000, Math.max(1000, left + 300)) : 15000;
      return state;
    });
    setInterval(() => {
      if (clients.size && Date.now() >= shared.spotify.expires) shared.spotify.get().then(pushAll);
    }, 1000).unref();
  }

  function weatherFor(loc) {
    const key = `${loc.lat},${loc.lon}`;
    if (!weather.has(key)) {
      if (weather.size >= MAX_CLIENTS) weather.delete(weather.keys().next().value);
      weather.set(key, new Cached('Weather', 30 * MINUTE, () => sources.weather(loc)));
    }
    return weather.get(key);
  }

  function push(client) {
    const forecast = weatherFor(client.loc);
    const snapshot = { config, cards: cards.get(), weather: forecast.value, ok: { weather: forecast.ok } };
    for (const [name, entry] of Object.entries(shared)) {
      snapshot[name] = entry.value;
      snapshot.ok[name] = entry.ok;
    }
    const json = JSON.stringify(snapshot);
    if (json === client.last) return;
    client.last = json;
    client.res.write(`data: ${json}\n\n`);
  }

  function pushAll() {
    for (const client of clients) push(client);
  }

  function refresh() {
    const entries = new Set(Object.values(shared));
    for (const client of clients) entries.add(weatherFor(client.loc));
    for (const entry of entries) {
      if (Date.now() >= entry.expires) entry.get().then(pushAll);
    }
  }

  setInterval(() => {
    if (clients.size === 0) return;
    for (const { res } of clients) {
      // A client that stopped reading must not grow our heap.
      if (res.writableLength > MAX_BACKLOG) res.destroy();
      else res.write(': ping\n\n');
    }
    refresh();
  }, TICK_MS).unref();

  function connect(req, res, loc) {
    if (clients.size >= MAX_CLIENTS) return res.status(503).json({ error: 'Too many displays connected' });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    res.write('retry: 3000\n\n');
    const client = { res, loc, last: '' };
    clients.add(client);
    res.on('close', () => clients.delete(client));
    push(client);
    refresh();
  }

  return {
    connect,
    weather: (loc) => weatherFor(loc).get(),
    calendar: () => shared.calendar.get(),
    ha: () => shared.ha.get(),
    pushAll,
    async readSpotify() {
      await shared.spotify.pending; // may hold the state from before a button press
      shared.spotify.expires = 0;
      await shared.spotify.get();
      pushAll();
    },
    setHa(value) {
      shared.ha.set(value);
      pushAll();
    },
  };
}

module.exports = { createHub };
