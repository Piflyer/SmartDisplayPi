// Google Calendar, Tasks and Health over plain REST, using the refresh token
// that setup-oauth.js saves in token.json.
const fs = require('fs');
const { getJson } = require('./http');

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const HEALTH_SCOPES = [
  'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly',
  'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly',
  'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
];

const CHART_STAGES = ['awake', 'rem', 'light', 'deep'];

const DAY = 24 * 60 * 60 * 1000;
const pad = (n) => String(n).padStart(2, '0');
const civilDate = (d) => ({ year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() });
const isoDate = ({ year, month, day }) => `${year}-${pad(month)}-${pad(day)}`;

function startOfDay(offsetDays = 0) {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetDays);
}

// Returns null when token.json does not exist yet.
function createGoogle(tokenPath) {
  if (!fs.existsSync(tokenPath)) return null;
  const saved = JSON.parse(fs.readFileSync(tokenPath, 'utf8'));
  const calendarApi = createApi(null);
  // Google Health refuses tokens that can also read the calendar, so it gets
  // tokens of its own, limited to its scopes, from the same sign-in.
  const healthApi = createApi(HEALTH_SCOPES.join(' '));

  function createApi(scope) {
    let access = { token: null, expires: 0 };
    let refreshing = null;

    async function refreshAccessToken() {
      const data = await getJson(TOKEN_URL, {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: saved.client_id,
          client_secret: saved.client_secret,
          refresh_token: saved.refresh_token,
          ...(scope && { scope }),
        }),
      });
      access = { token: data.access_token, expires: Date.now() + (data.expires_in - 60) * 1000 };
    }

    return async function api(url, options = {}, retried = false) {
      if (Date.now() >= access.expires) {
        refreshing ??= refreshAccessToken().finally(() => { refreshing = null; });
        await refreshing;
      }
      try {
        return await getJson(url, {
          ...options,
          headers: { ...options.headers, Authorization: `Bearer ${access.token}` },
        });
      } catch (error) {
        if (error.status !== 401 || retried) throw error;
        access.expires = 0;
        return api(url, options, true);
      }
    };
  }

  // Today plus the next 7 days, from the start of today so all-day events count.
  async function calendar() {
    const params = new URLSearchParams({
      timeMin: startOfDay().toISOString(),
      timeMax: new Date(Date.now() + 7 * DAY).toISOString(),
      singleEvents: true,
      orderBy: 'startTime',
      maxResults: 50,
      fields: 'items(summary,location,start(date,dateTime),end(date,dateTime))',
    });
    const data = await calendarApi(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`);
    return data.items || [];
  }

  async function tasks() {
    const base = 'https://tasks.googleapis.com/tasks/v1';
    const lists = await calendarApi(`${base}/users/@me/lists?maxResults=1`);
    if (!lists.items?.length) return [];
    const data = await calendarApi(`${base}/lists/${encodeURIComponent(lists.items[0].id)}/tasks?showCompleted=false&maxResults=20`);
    return (data.items || []).map((t) => ({ title: t.title, notes: t.notes || '', due: t.due || null }));
  }

  const healthUrl = (type, suffix = '') =>
    `https://health.googleapis.com/v4/users/me/dataTypes/${type}/dataPoints${suffix}`;

  async function steps() {
    const data = await healthApi(healthUrl('steps', ':dailyRollUp'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        range: { start: { date: civilDate(startOfDay()) }, end: { date: civilDate(startOfDay(1)) } },
        windowSizeDays: 1,
      }),
    });
    // int64 values arrive as JSON strings.
    return Number(data.rollupDataPoints?.[0]?.steps?.countSum ?? 0);
  }

  async function restingHeartRate() {
    const filter = `daily_resting_heart_rate.date >= "${isoDate(civilDate(startOfDay(-7)))}"`;
    const data = await healthApi(`${healthUrl('daily-resting-heart-rate')}?${new URLSearchParams({ filter })}`);
    const days = (data.dataPoints || []).map((p) => p.dailyRestingHeartRate).filter((p) => p?.date);
    days.sort((a, b) => isoDate(b.date).localeCompare(isoDate(a.date)));
    return days.length ? Number(days[0].beatsPerMinute) : null;
  }

  async function sleep() {
    const filter = `sleep.interval.civil_end_time >= "${isoDate(civilDate(startOfDay()))}"`;
    const data = await healthApi(`${healthUrl('sleep')}?${new URLSearchParams({ filter })}`);
    // The longest session is the night; anything shorter is a nap or a duplicate source.
    const [night] = (data.dataPoints || [])
      .map((p) => p.sleep)
      .filter((s) => s?.summary)
      .sort((a, b) => Number(b.summary.minutesAsleep || 0) - Number(a.summary.minutesAsleep || 0));
    if (!night) return null;
    const stages = {};
    for (const s of night.summary.stagesSummary || []) stages[s.type.toLowerCase()] = Number(s.minutes || 0);
    const minutes = Number(night.summary.minutesAsleep || 0);
    const period = Number(night.summary.minutesInSleepPeriod || 0);
    // The share of the night spent asleep. Google does not share its sleep score.
    const efficiency = period ? Math.min(100, Math.round((minutes / period) * 100)) : null;
    return { minutes, efficiency, stages, ...sleepChart(night) };
  }

  // When each stage began and how long it lasted, in minutes from the start.
  // Devices that only know "asleep" and "restless" get no chart.
  function sleepChart({ interval, stages = [] }) {
    const start = Date.parse(interval?.startTime);
    const end = Date.parse(interval?.endTime);
    const chart = stages
      .map((s) => [s.type?.toLowerCase(), (Date.parse(s.startTime) - start) / 60000, (Date.parse(s.endTime) - Date.parse(s.startTime)) / 60000])
      .filter(([stage, from, length]) => CHART_STAGES.includes(stage) && from >= 0 && length > 0);
    return end > start && chart.length ? { start, end, chart } : {};
  }

  // One missing metric (no device, no scope) must not hide the others.
  async function health(previous) {
    const date = isoDate(civilDate(new Date()));
    const old = previous?.date === date ? previous : {};
    const results = await Promise.allSettled([steps(), restingHeartRate(), sleep()]);
    if (results.every((r) => r.status === 'rejected')) throw results[0].reason;
    for (const r of results) if (r.status === 'rejected') console.error('Health metric failed:', r.reason.message);
    const pick = (i, name) => (results[i].status === 'fulfilled' ? results[i].value : old[name] ?? null);
    return { date, steps: pick(0, 'steps'), restingHeartRate: pick(1, 'restingHeartRate'), sleep: pick(2, 'sleep') };
  }

  return { calendar, tasks, health };
}

// Events still running or starting within 24 hours, from the cached week.
function nextDay(events) {
  const now = Date.now();
  const at = (t) => new Date(t.dateTime || `${t.date}T00:00:00`).getTime();
  return events.filter((e) => at(e.start) <= now + DAY && at(e.end) > now);
}

module.exports = { createGoogle, nextDay, CALENDAR_SCOPE, HEALTH_SCOPES, TOKEN_URL };
