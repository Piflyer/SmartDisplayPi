// Home Assistant over REST. The token stays on the server, and only entities
// shown on the display can be controlled through the proxy.
const { getJson } = require('./http');

const DISCOVER = new Set(['light', 'switch', 'fan', 'input_boolean', 'scene', 'script', 'cover', 'media_player', 'climate', 'vacuum']);
// Listed first, so a house full of lights cannot push them out.
const FIRST = new Set(['climate', 'vacuum']);
const MAX_DISCOVERED = 24;
const READINGS = new Set(['temperature', 'humidity']);
const MAX_READINGS = 12;
const NAME = /^[a-z0-9_]+$/;
const ENTITY = /^[a-z0-9_]+\.[a-z0-9_]+$/;
const GENERIC = new Set(['turn_on', 'turn_off', 'toggle']);
// Home Assistant would widen the call beyond entity_id if these got through.
const TARGETS = ['area_id', 'device_id', 'floor_id', 'label_id', 'target'];

const domainOf = (s) => s.entity_id.split('.')[0];

// What the thermostat and vacuum panels need on top of the state.
const DETAILS = {
  climate: (a) => ({
    current: a.current_temperature,
    humidity: a.current_humidity,
    target: a.temperature,
    low: a.target_temp_low,
    high: a.target_temp_high,
    min: a.min_temp,
    max: a.max_temp,
    step: a.target_temp_step,
    modes: a.hvac_modes || [],
    action: a.hvac_action,
  }),
  vacuum: (a) => ({
    features: a.supported_features || 0,
    battery: a.battery_level,
    speed: a.fan_speed,
    speeds: a.fan_speed_list || [],
  }),
};

const compact = (s) => ({
  id: s.entity_id,
  name: s.attributes?.friendly_name || s.entity_id,
  state: s.state,
  unit: s.attributes?.unit_of_measurement,
  kind: s.attributes?.device_class,
  ...(DETAILS[domainOf(s)] && { [domainOf(s)]: DETAILS[domainOf(s)](s.attributes || {}) }),
});

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400, expose: true });
}

// Returns null when HA_URL or HA_TOKEN is missing.
function createHomeAssistant({ url, token, entities = '' }) {
  if (!url || !token) return null;
  const base = url.replace(/\/+$/, '');
  const configured = entities.split(',').map((s) => s.trim()).filter((s) => ENTITY.test(s));
  let ids = configured.length ? configured : null;
  let last = [];
  let wasOnline = true;

  const request = (path, options = {}) => getJson(`${base}/api/${path}`, {
    timeout: 8000,
    ...options,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });

  async function readStates() {
    if (!ids) {
      // The full list can be megabytes, so read it once and then poll by id.
      const all = await request('states');
      const found = [
        ...all.filter((s) => DISCOVER.has(domainOf(s)))
          .sort((a, b) => FIRST.has(domainOf(b)) - FIRST.has(domainOf(a))).slice(0, MAX_DISCOVERED),
        ...all.filter((s) => s.entity_id.startsWith('sensor.') && READINGS.has(s.attributes?.device_class)).slice(0, MAX_READINGS),
      ];
      ids = found.map((s) => s.entity_id);
      return found.map(compact);
    }
    return Promise.all(ids.map((id) => request(`states/${id}`).then(compact, (error) => {
      if (error.status !== 404) throw error;
      return { id, name: id, state: 'unavailable' };
    })));
  }

  // Never throws: an unreachable Home Assistant is a normal state to display.
  async function getStates() {
    try {
      last = await readStates();
      wasOnline = true;
      return { online: true, entities: last };
    } catch (error) {
      if (wasOnline) console.error('Home Assistant unavailable:', error.cause?.code || error.message);
      wasOnline = false;
      return {
        online: false,
        error: error.status === 401 ? 'Home Assistant rejected HA_TOKEN' : 'Home Assistant is unreachable',
        entities: last,
      };
    }
  }

  async function callService(domain, service, body) {
    const { entity_id: id, ...data } = body || {};
    if (!NAME.test(domain) || !NAME.test(service)) throw badRequest('Invalid domain or service');
    if (typeof id !== 'string' || !ids?.includes(id)) throw badRequest('entity_id must be an entity shown on this display');
    const allowed = domain === 'homeassistant' ? GENERIC.has(service) : domain === id.split('.')[0];
    if (!allowed) throw badRequest('Service does not match the entity');
    for (const key of TARGETS) delete data[key];
    await request(`services/${domain}/${service}`, {
      method: 'POST',
      timeout: 15000, // answers only once the device has
      body: JSON.stringify({ ...data, entity_id: id }),
    });
  }

  return { getStates, callService };
}

module.exports = { createHomeAssistant };
