// The real app with mock data and a fake Home Assistant, so the SSE stream and
// the HA proxy can be checked without any keys. Reads no .env or token.json.
const http = require('http');
const { createApp } = require('./server');
const { createHomeAssistant } = require('./lib/home-assistant');

const PORT = process.env.PORT || 3000;
const TOKEN = 'mock-token';
const HOUR = 60 * 60 * 1000;
const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return localDate(d);
};

function calendar() {
  const event = (summary, startHours, hours, location) => ({
    summary,
    location,
    start: { dateTime: new Date(Date.now() + startHours * HOUR).toISOString() },
    end: { dateTime: new Date(Date.now() + (startHours + hours) * HOUR).toISOString() },
  });
  return [
    { summary: 'Recycling day', start: { date: day(0) }, end: { date: day(1) } },
    event('Morning Standup', -0.25, 0.5),
    event('Dentist: routine cleaning and check-up with Dr. Alvarez', 0.6, 0.5, 'Main Street Clinic'),
    event('Lunch with client', 4, 1, 'Café & Bar'),
    event('Weekly Planning', 26, 1),
    event('Team Building', 72, 3),
  ];
}

function weather() {
  const days = [0, 1, 2, 3, 4];
  const hours = days.flatMap((d) => Array.from({ length: 24 }, (_, h) => ({ d, h })));
  const now = new Date();
  return {
    current: {
      time: `${localDate(now)}T${pad(now.getHours())}:00`,
      temperature_2m: 72.5, weather_code: 0, relative_humidity_2m: 65,
      wind_speed_10m: 8.5, wind_direction_10m: 180, wind_gusts_10m: 12.3, uv_index: 4,
    },
    hourly: {
      time: hours.map(({ d, h }) => `${day(d)}T${pad(h)}:00`),
      temperature_2m: hours.map(({ h }) => 60 + Math.round(12 * Math.sin((h / 24) * Math.PI))),
      weather_code: hours.map(({ h }) => (h > 14 ? 61 : 1)),
      precipitation_probability: hours.map(({ h }) => h * 3),
      wind_speed_10m: hours.map(() => 8),
      uv_index: hours.map(({ h }) => (h > 8 && h < 17 ? 5 : 0)),
    },
    daily: {
      time: days.map(day),
      weather_code: [0, 2, 61, 71, 95],
      temperature_2m_max: [78, 75, 72, 38, 74],
      temperature_2m_min: [62, 58, 55, 25, 60],
      precipitation_probability_max: [5, 15, 45, 80, 10],
      wind_speed_10m_max: [12, 8, 15, 20, 6],
      wind_gusts_10m_max: [18, 12, 22, 28, 10],
      wind_direction_10m_dominant: [180, 225, 270, 315, 90],
      uv_index_max: [5, 6, 3, 1, 8],
      sunrise: days.map((d) => `${day(d)}T07:13`),
      sunset: days.map((d) => `${day(d)}T16:22`),
    },
  };
}

// A drawn landscape, so text contrast over a photo can be judged offline.
function landscape(width, height) {
  const hue = Math.floor(Math.random() * 360);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 800 480" preserveAspectRatio="xMidYMid slice">
    <rect width="800" height="480" fill="hsl(${hue} 55% 78%)"/><circle cx="590" cy="130" r="46" fill="#fff6d8"/>
    <path d="M0 300L160 150l130 120 120-90 170 150 110-80 110 90v140H0z" fill="hsl(${hue} 30% 52%)"/>
    <path d="M0 370q200-90 420-20t380-30v160H0z" fill="hsl(${hue + 40} 30% 34%)"/></svg>`);
}

// Matches the totals of the mock sleep below.
function sleepNight() {
  const stages = [['awake', 6], ['light', 30], ['deep', 50], ['light', 28], ['rem', 14], ['awake', 10], ['light', 20], ['deep', 40],
    ['light', 40], ['rem', 25], ['awake', 15], ['deep', 24], ['light', 45], ['rem', 30], ['awake', 1], ['light', 35], ['rem', 25], ['awake', 24]];
  let at = 0;
  const chart = stages.map(([stage, length]) => [stage, (at += length) - length, length]);
  const start = new Date(`${day(-1)}T23:10:00`).getTime();
  return { start, end: start + at * 60000, chart };
}

// Just enough of the Home Assistant REST API for the proxy to talk to.
function startFakeHomeAssistant() {
  const states = new Map([
    ['light.bedroom', 'Bedroom Light', 'off'],
    ['light.desk', 'Desk Lamp', 'on'],
    ['switch.fan', 'Fan', 'off'],
    ['scene.movie', 'Movie Night', 'unknown'],
    ['sensor.temperature', 'Living Room Temperature', '21.4837', '°C', 'temperature'],
    ['sensor.humidity', 'Living Room Humidity', '45.2', '%', 'humidity'],
    ['sensor.nursery', 'Nursery Temperature', 'unavailable', '°C', 'temperature'],
    ['sensor.co2', 'Office CO2', '1012', 'ppm', 'carbon_dioxide'],
  ].map(([id, name, state, unit, kind]) => [id, { entity_id: id, state, attributes: { friendly_name: name, unit_of_measurement: unit, device_class: kind } }]));
  const add = (id, state, attributes) => states.set(id, { entity_id: id, state, attributes });
  add('climate.hall', 'heat', {
    friendly_name: 'Hallway', hvac_modes: ['off', 'heat', 'cool', 'heat_cool'], hvac_action: 'heating', min_temp: 45, max_temp: 95,
    current_temperature: 68, current_humidity: 41, temperature: 70, target_temp_low: null, target_temp_high: null,
  });
  add('vacuum.robo', 'docked', {
    friendly_name: 'Robot Vacuum', supported_features: 4 + 8 + 16 + 32 + 512 + 8192, fan_speed: 'standard', fan_speed_list: ['quiet', 'standard', 'max'],
  });
  const setMode = (a, mode) => Object.assign(a, mode === 'heat_cool' ? { temperature: null, target_temp_low: 66, target_temp_high: 74 }
    : { temperature: mode === 'off' ? null : 70, target_temp_low: null, target_temp_high: null }, { hvac_action: mode === 'off' ? 'off' : 'idle' });
  const VACUUM = { start: 'cleaning', pause: 'paused', stop: 'idle', return_to_base: 'returning' };

  const server = http.createServer(async (req, res) => {
    const send = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, {});
    const [, , kind, a, service] = req.url.split('/');
    if (kind === 'states') return a ? send(states.has(a) ? 200 : 404, states.get(a) || {}) : send(200, [...states.values()]);
    let body = '';
    for await (const chunk of req) body += chunk;
    const { entity_id: id, ...data } = JSON.parse(body);
    const entity = states.get(id);
    if (process.env.MOCK_LOG) console.log('HA', a, service, JSON.stringify(data));
    if (a === 'vacuum') entity.state = VACUUM[service] || entity.state;
    if (service === 'set_fan_speed') entity.attributes.fan_speed = data.fan_speed;
    if (service === 'set_temperature') Object.assign(entity.attributes, data);
    if (service === 'set_hvac_mode') { entity.state = data.hvac_mode; setMode(entity.attributes, data.hvac_mode); }
    if (service === 'turn_on') entity.state = 'on';
    if (service === 'turn_off') entity.state = 'off';
    if (service === 'toggle') entity.state = entity.state === 'on' ? 'off' : 'on';
    send(200, [entity]);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function fakeSpotify() {
  const songs = [['Morning Light', 'The Placeholders'], ['A Rather Long Song Title That Keeps Going (Live)', 'Mock Ensemble, Sample Singer']];
  const devices = [{ id: 'kitchen', name: 'Kitchen speaker', type: 'Speaker' }, { id: 'phone', name: 'Phone', type: 'Smartphone' }];
  const art = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#e4572e"/><circle cx="150" cy="150" r="90" fill="#ffc914"/></svg>')}`;
  const now = { index: 0, playing: true, startedAt: Date.now() - 60000, position: 0, volume: 40, device: 'kitchen' };
  const skip = (by) => Object.assign(now, { index: (now.index + by + songs.length) % songs.length, startedAt: Date.now(), position: 0 });
  const actions = {
    play: () => Object.assign(now, { playing: true, startedAt: Date.now() - now.position }),
    pause: () => Object.assign(now, { playing: false, position: Date.now() - now.startedAt }),
    next: () => skip(1),
    previous: () => skip(-1),
    volume: ({ percent }) => { now.volume = percent; },
    device: ({ id }) => { now.device = id; },
  };
  return {
    getState: async () => ({
      id: String(now.index), playing: now.playing, title: songs[now.index][0], artist: songs[now.index][1], art, duration: 200000,
      startedAt: now.playing ? now.startedAt : null, position: now.playing ? null : now.position,
      device: devices.find((d) => d.id === now.device).name, volume: now.volume, canSkip: true, canGoBack: true,
    }),
    getDevices: async () => devices.map((d) => ({ ...d, active: d.id === now.device })),
    control: async (action, options) => actions[action](options),
  };
}

startFakeHomeAssistant().then((haPort) => {
  // MOCK_HA_URL=http://127.0.0.1:1 shows how an unreachable HA looks.
  const url = process.env.MOCK_HA_URL || `http://127.0.0.1:${haPort}`;
  const app = createApp({
    location: { lat: 40.7128, lon: -74.006 },
    config: { summary: true, nightStart: process.env.NIGHT_START || '', nightEnd: process.env.NIGHT_END || '' },
    sources: {
      weather: async () => weather(),
      calendar: async () => calendar(),
      shorten: async (events) => {
        for (const e of events) if (e.summary.startsWith('Dentist')) e.short = 'Dentist check-up';
        return true;
      },
      tasks: async () => [{ title: 'Water the plants', notes: '', due: null }],
      health: async () => ({
        date: day(0), steps: 8430, restingHeartRate: 58,
        sleep: { minutes: 407, efficiency: 88, stages: { deep: 114, light: 198, rem: 94, awake: 56 }, ...sleepNight() },
      }),
      summary: async ({ userName }) => ({
        summary: `<h1>Hey ${userName},</h1><h2>Today's Events:</h2><ul><li><strong>All day</strong> : Recycling day</li></ul><img src=x onerror="document.title='unsafe'">`,
        timestamp: new Date().toISOString(),
      }),
      photo: async ({ width, height }) => ({
        type: 'image/svg+xml',
        credit: 'Mock Photographer',
        body: landscape(width, height),
      }),
      spotify: fakeSpotify(),
      ha: createHomeAssistant({ url, token: TOKEN, entities: 'light.bedroom,light.desk,switch.fan,scene.movie,sensor.temperature,sensor.humidity,sensor.nursery,sensor.co2,climate.hall,vacuum.robo' }),
    },
  });
  app.listen(PORT, '127.0.0.1', () => console.log(`Test server with mock data on http://localhost:${PORT}`));
});
