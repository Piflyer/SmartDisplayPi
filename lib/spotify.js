// What Spotify is playing on any device, and remote control over Spotify
// Connect. Uses the sign-in that setup-spotify.js saves in spotify.json.
const fs = require('fs');
const { getJson } = require('./http');

const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1/me/player';
const SCOPES = ['user-read-playback-state', 'user-modify-playback-state'];
const DRIFT_MS = 2000;
// Errors from before the request was sent, so sending it again is always safe.
const NOT_SENT = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT'];

const basicAuth = ({ client_id: id, client_secret: secret }) => `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;
const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });

function save(file, data) {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}

// One more try after a network hiccup. A button press that may have reached
// Spotify is not repeated, or "next" could skip two songs.
async function send(url, options, retried = false) {
  const reading = options.method === 'GET';
  try {
    const res = await fetch(url, { ...options, signal: AbortSignal.timeout(reading ? 5000 : 8000) });
    return { res, text: await res.text() };
  } catch (error) {
    const code = error.cause?.code || error.cause?.errors?.[0]?.code || error.name;
    if (!retried && (reading || NOT_SENT.includes(code))) return send(url, options, true);
    if (error.name === 'TimeoutError') {
      throw fail(504, `Spotify took too long to answer.${reading ? '' : ' It may still have worked.'}`);
    }
    throw fail(502, `Could not reach Spotify (${code}).`);
  }
}

// Returns null when spotify.json does not exist yet.
function createSpotify(file) {
  if (!fs.existsSync(file)) return null;
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  let access = { token: null, expires: 0 };
  let refreshing = null;
  let blockedUntil = 0;
  let last = null;

  async function refreshAccessToken() {
    const data = await getJson(TOKEN_URL, {
      method: 'POST',
      headers: { Authorization: basicAuth(saved) },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: saved.refresh_token }),
    }).catch((error) => {
      throw error.message.includes('invalid_grant') ? fail(401, 'The Spotify sign-in expired. Run setup-spotify.js again.') : error;
    });
    access = { token: data.access_token, expires: Date.now() + (data.expires_in - 60) * 1000 };
    // Spotify sometimes replaces the refresh token, and the old one then stops working.
    if (data.refresh_token && data.refresh_token !== saved.refresh_token) {
      saved.refresh_token = data.refresh_token;
      save(file, saved);
    }
  }

  async function request(path, { method = 'GET', body } = {}, retried = false) {
    if (Date.now() < blockedUntil) throw fail(429, 'Spotify asked us to slow down. Try again later.');
    if (Date.now() >= access.expires) {
      refreshing ??= refreshAccessToken().finally(() => { refreshing = null; });
      await refreshing;
    }
    const { res, text } = await send(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${access.token}`, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    if (res.ok) return method === 'GET' && text ? JSON.parse(text) : null; // 204: nothing is playing
    if (res.status === 401 && !retried) {
      access.expires = 0;
      return request(path, { method, body }, true);
    }
    if (res.status === 429) blockedUntil = Date.now() + (Number(res.headers.get('retry-after')) || 30) * 1000;
    if (text.includes('PREMIUM_REQUIRED')) throw fail(403, 'Controlling Spotify needs Spotify Premium.');
    if (res.status === 404) throw fail(404, 'No active Spotify device. Choose one first.');
    if (res.status === 403) throw fail(403, 'Spotify does not allow that right now.');
    const error = new Error(`HTTP ${res.status} from Spotify: ${text.slice(0, 200).replace(/\s+/g, ' ')}`);
    throw Object.assign(error, { status: res.status });
  }

  async function getState() {
    const data = await request('?additional_types=track,episode');
    if (!data || (!data.item && data.currently_playing_type !== 'ad')) {
      last = null;
      return null;
    }
    const { item, device, actions } = data;
    const images = item?.album?.images || item?.images || [];
    const position = data.progress_ms || 0;
    const state = {
      id: item?.id || item?.uri || 'ad',
      playing: data.is_playing,
      title: item?.name || 'Advertisement',
      artist: item?.artists?.map((a) => a.name).join(', ') || item?.show?.name || '',
      // The smallest one that still looks sharp.
      art: images.filter((i) => i.width >= 300).sort((a, b) => a.width - b.width)[0]?.url || images[0]?.url || '',
      duration: item?.duration_ms || 0,
      position: data.is_playing ? null : position,
      startedAt: data.is_playing ? Date.now() - position : null,
      device: device?.name || '',
      volume: device?.supports_volume === false ? null : device?.volume_percent ?? null,
      canSkip: !actions?.disallows?.skipping_next,
      canGoBack: !actions?.disallows?.skipping_prev,
    };
    // Small timing differences would otherwise send an update on every poll.
    if (state.playing && last?.playing && last.id === state.id && Math.abs(last.startedAt - state.startedAt) < DRIFT_MS) {
      state.startedAt = last.startedAt;
    }
    last = state;
    return state;
  }

  async function getDevices() {
    const data = await request('/devices');
    return (data?.devices || []).filter((d) => d.id && !d.is_restricted)
      .map((d) => ({ id: d.id, name: d.name, type: d.type, active: d.is_active }));
  }

  const controls = {
    play: () => request('/play', { method: 'PUT' }),
    pause: () => request('/pause', { method: 'PUT' }),
    next: () => request('/next', { method: 'POST' }),
    previous: () => request('/previous', { method: 'POST' }),
    volume({ percent }) {
      if (!Number.isInteger(percent) || percent < 0 || percent > 100) throw fail(400, 'Volume must be 0 to 100');
      return request(`/volume?volume_percent=${percent}`, { method: 'PUT' });
    },
    device({ id }) {
      if (typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id)) throw fail(400, 'Invalid device');
      return request('', { method: 'PUT', body: { device_ids: [id], play: true } });
    },
  };

  async function control(action, options = {}) {
    if (!Object.hasOwn(controls, action)) throw fail(404, 'Unknown action');
    await controls[action](options);
  }

  return { getState, getDevices, control };
}

module.exports = { createSpotify, save, basicAuth, SCOPES, TOKEN_URL };
