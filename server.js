const path = require('path');
const express = require('express');
const { createCardStore, defaultCards } = require('./lib/cards');
const { createHub } = require('./lib/hub');
const { nextDay } = require('./lib/google');

const clamp = (value, fallback, min, max) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n > 0 ? Math.min(Math.max(n, min), max) : fallback;
};

// sources: { weather, calendar, tasks, photo, summary, shorten?, health?, ha?, spotify? }
function createApp({ sources, config, location, cardsFile }) {
  const app = express();
  const cards = createCardStore({
    file: cardsFile,
    defaults: defaultCards({ ha: sources.ha, health: sources.health, summary: config.summary, spotify: sources.spotify }),
  });
  const hub = createHub({ sources, config, cards });

  // Coordinates from the display's settings, or the .env default.
  const locationOf = ({ lat, lon }) => {
    const valid = lat && lon && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
    return valid ? { lat: Number(lat), lon: Number(lon) } : location;
  };
  const route = (handler) => async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      console.error(`${req.method} ${req.path}: ${error.message}`);
      if (res.headersSent) return res.destroy();
      res.status(error.expose ? error.status : 502).json({ error: error.expose ? error.message : 'Upstream request failed' });
    }
  };

  // Requiring JSON makes other websites need a CORS preflight, which we never grant.
  const requireJson = (req, res, next) =>
    (req.is('json') ? next() : res.status(415).json({ error: 'Send Content-Type: application/json' }));

  app.disable('x-powered-by');
  app.use(express.static(path.join(__dirname, 'public')));

  app.get('/api/events', (req, res) => hub.connect(req, res, locationOf(req.query)));

  app.get('/api/weather', route(async (req, res) => {
    const weather = await hub.weather(locationOf(req.query));
    if (!weather) return res.status(502).json({ error: 'Failed to fetch weather data' });
    res.json(weather);
  }));
  app.get('/api/calendar/events', route(async (req, res) => res.json(nextDay(await hub.calendar() || []))));
  app.get('/api/calendar/agenda', route(async (req, res) => res.json(await hub.calendar() || [])));
  app.get('/api/tasks', route(async (req, res) => res.json(await sources.tasks())));

  app.get('/api/cards', (req, res) => res.json(cards.get()));
  app.put('/api/cards', requireJson, express.json({ limit: '200kb' }), route(async (req, res) => {
    cards.set(req.body);
    hub.pushAll(); // every connected display follows
    res.json({ ok: true });
  }));

  // The image itself; the photographer's name travels in a header.
  app.get('/api/photo', route(async (req, res) => {
    const photo = await sources.photo({
      query: String(req.query.q || 'nature landscape').slice(0, 100),
      width: clamp(req.query.w, 800, 160, 1920),
      height: clamp(req.query.h, 480, 160, 1200),
    });
    res.set({ 'Cache-Control': 'no-store', 'Content-Type': photo.type || 'image/jpeg', 'X-Photo-Credit': encodeURIComponent(photo.credit) });
    if (photo.body) return res.send(photo.body);
    res.sendFile(photo.file, { cacheControl: false, etag: false, lastModified: false });
  }));

  app.get('/api/summary', route(async (req, res) => {
    const [weather, events] = await Promise.all([hub.weather(locationOf(req.query)), hub.calendar()]);
    res.json(await sources.summary({
      userName: String(req.query.name || 'there').slice(0, 60),
      refresh: Boolean(req.query.refresh),
      weather,
      events: nextDay(events || []),
    }));
  }));

  const requireHa = (req, res, next) =>
    (sources.ha ? next() : res.status(503).json({ error: 'Set HA_URL and HA_TOKEN in .env' }));

  app.get('/api/ha/states', requireHa, route(async (req, res) => res.json(await hub.ha())));

  app.post('/api/ha/:domain/:service', requireHa, requireJson, express.json({ limit: '10kb' }), route(async (req, res) => {
    await hub.ha(); // makes sure the entity list is loaded
    await sources.ha.callService(req.params.domain, req.params.service, req.body);
    res.json({ ok: true });
    // Devices settle after the call returns, so read back now and twice more.
    const readBack = async () => hub.setHa(await sources.ha.getStates());
    await readBack();
    for (const wait of [1500, 5000]) setTimeout(readBack, wait).unref();
  }));

  const requireSpotify = (req, res, next) =>
    (sources.spotify ? next() : res.status(503).json({ error: 'Run setup-spotify.js first' }));

  app.get('/api/spotify/devices', requireSpotify, route(async (req, res) => res.json(await sources.spotify.getDevices())));

  app.post('/api/spotify/:action', requireSpotify, requireJson, express.json({ limit: '1kb' }), route(async (req, res) => {
    try {
      await sources.spotify.control(req.params.action, req.body);
      res.json({ ok: true });
    } finally {
      // Spotify takes a moment to report the change, so look twice. Also after
      // an error, because a press that timed out may still have worked.
      for (const wait of [400, 2000]) setTimeout(hub.readSpotify, wait).unref();
    }
  }));

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    res.status(error.status || 500).json({ error: 'Bad request' });
  });

  return app;
}

function start() {
  require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });
  const { env } = process;
  // Node gives up on each address after 250 ms, too short for slow Wi-Fi.
  require('net').setDefaultAutoSelectFamilyAttemptTimeout?.(1000);
  const { createGoogle } = require('./lib/google');
  const { createHomeAssistant } = require('./lib/home-assistant');
  const { createPhotos } = require('./lib/photos');
  const { createSpotify } = require('./lib/spotify');
  const { createSummary } = require('./lib/summary');
  const { createShortener } = require('./lib/titles');
  const { getWeather } = require('./lib/weather');

  let google = null;
  try {
    google = createGoogle(path.join(__dirname, 'token.json'));
  } catch (error) {
    console.error('Could not read token.json:', error.message);
  }
  let spotify = null;
  try {
    spotify = createSpotify(path.join(__dirname, 'spotify.json'));
  } catch (error) {
    console.error('Could not read spotify.json:', error.message);
  }
  const ha = createHomeAssistant({ url: env.HA_URL, token: env.HA_TOKEN, entities: env.HA_ENTITIES });
  const health = google && env.GOOGLE_HEALTH_ENABLED === 'true' ? google.health : null;

  const gemini = { apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || 'gemini-2.5-flash-lite' };

  const app = createApp({
    cardsFile: path.join(__dirname, 'cards.json'),
    location: { lat: Number(env.DEFAULT_LATITUDE || 40.7128), lon: Number(env.DEFAULT_LONGITUDE || -74.006) },
    config: {
      summary: Boolean(env.GEMINI_API_KEY),
      nightStart: env.NIGHT_START || '',
      nightEnd: env.NIGHT_END || '',
    },
    sources: {
      weather: getWeather,
      calendar: google ? google.calendar : async () => [],
      tasks: google ? google.tasks : async () => [],
      photo: createPhotos({ accessKey: env.UNSPLASH_ACCESS_KEY }),
      summary: createSummary(gemini),
      shorten: gemini.apiKey ? createShortener(gemini) : null,
      health,
      ha,
      spotify,
    },
  });

  const port = env.PORT || 3000;
  // Calendar, health and home controls have no login, so stay local by default.
  const host = env.HOST || '127.0.0.1';
  app.listen(port, host, () => {
    const state = (on) => (on ? 'on' : 'off');
    console.log(`Smart Display on http://${host}:${port}`);
    console.log(`Google ${state(google)}, Health ${state(health)}, Home Assistant ${state(ha)}, Spotify ${state(spotify)}, Gemini ${state(env.GEMINI_API_KEY)}, Unsplash ${state(env.UNSPLASH_ACCESS_KEY)}`);
  });
}

if (require.main === module) start();

module.exports = { createApp };
