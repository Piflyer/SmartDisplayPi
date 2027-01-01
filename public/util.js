export const $ = (id) => document.getElementById(id);
export const escapeHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const icon = (name, extra = '') => `<svg class="icon ${extra}"><use href="#i-${name}"/></svg>`;
export const formatTime = (date) => date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
export const formatDate = (date, options) => date.toLocaleDateString('en-US', options);
export const formatMinutes = (m) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`);
export const round = (n) => (n == null ? '–' : Math.round(n));

// Weather

const CONDITIONS = {
    0: 'Clear sky', 1: 'Partly cloudy', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Foggy', 48: 'Depositing rime fog',
    51: 'Light drizzle', 53: 'Moderate drizzle', 55: 'Dense drizzle', 56: 'Light freezing drizzle', 57: 'Dense freezing drizzle',
    61: 'Slight rain', 63: 'Moderate rain', 65: 'Heavy rain', 66: 'Light freezing rain', 67: 'Heavy freezing rain',
    71: 'Slight snow', 73: 'Moderate snow', 75: 'Heavy snow', 77: 'Snow grains',
    80: 'Slight rain showers', 81: 'Moderate rain showers', 82: 'Violent rain showers', 85: 'Slight snow showers', 86: 'Heavy snow showers',
    95: 'Thunderstorm', 96: 'Thunderstorm with slight hail', 99: 'Thunderstorm with heavy hail',
};
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

export const condition = (code) => CONDITIONS[code] || 'Unknown';
export const compass = (degrees) => COMPASS[Math.round(degrees / 22.5) % 16];

export function weatherIcon(code) {
    if (code === 0) return icon('sun', 'sunny');
    if (code >= 95) return icon('bolt', 'storm');
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return icon('snow', 'snowy');
    if (code >= 51) return icon('rain', 'rainy');
    if (code >= 45) return icon('fog', 'cloudy');
    return icon('cloud', 'cloudy');
}

// Wind directions say where it comes from; the arrow shows where it goes.
export const windArrow = (degrees) => `<svg class="icon wind" style="transform:rotate(${Number(degrees) + 180}deg)"><use href="#i-arrow"/></svg>`;

export function uvClass(uv) {
    if (uv <= 2) return 'uv-low';
    if (uv <= 5) return 'uv-moderate';
    if (uv <= 7) return 'uv-high';
    return uv <= 10 ? 'uv-very-high' : 'uv-extreme';
}

// Calendar

// All-day events carry a bare date, which must be read as local time.
const eventTime = (t) => new Date(t.dateTime || `${t.date}T00:00:00`);

export function upcoming(events, hours) {
    const now = Date.now();
    return (events || [])
        .map((e) => ({ ...e, allDay: !e.start.dateTime, from: eventTime(e.start), to: eventTime(e.end) }))
        .filter((e) => e.to > now && e.from <= now + hours * 60 * 60 * 1000)
        .sort((a, b) => a.from - b.from);
}

function eventHtml(e) {
    const now = new Date();
    const current = e.from <= now;
    let when = 'All day';
    if (!e.allDay) {
        when = `${formatTime(e.from)} · ${current
            ? `${formatMinutes(Math.ceil((e.to - now) / 60000))} left`
            : formatMinutes(Math.round((e.to - e.from) / 60000))}`;
    }
    const place = e.location ? `<div class="event-place">${icon('pin')} ${escapeHtml(e.location)}</div>` : '';
    return `<div class="event ${e.allDay ? 'all-day' : ''} ${current ? 'current' : ''}">
        <div class="event-title">${escapeHtml(e.summary || 'Untitled event')}</div><div class="event-time">${when}</div>${place}</div>`;
}

// Events under day headings: Today, Tomorrow, then dates.
export function agendaHtml(events) {
    const midnight = new Date().setHours(0, 0, 0, 0);
    const days = new Map();
    for (const e of events) {
        // Events that began earlier belong under today.
        const day = new Date(Math.max(e.from, midnight)).toDateString();
        days.set(day, [...(days.get(day) || []), e]);
    }
    const today = new Date();
    const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
    const label = (day) => (day === today.toDateString() ? 'Today' : day === tomorrow.toDateString() ? 'Tomorrow'
        : formatDate(new Date(day), { weekday: 'long', month: 'short', day: 'numeric' }));
    return [...days].map(([day, list]) => `<h4>${label(day)}</h4>${list
        .sort((a, b) => b.allDay - a.allDay || a.from - b.from).map(eventHtml).join('')}`).join('');
}

// The summary is generated from calendar text other people can write, so only
// plain formatting tags survive.
export function sanitize(html) {
    const allowed = new Set(['H1', 'H2', 'H3', 'P', 'UL', 'LI', 'STRONG', 'EM', 'SPAN', 'BR']);
    const { body } = new DOMParser().parseFromString(html, 'text/html');
    for (const node of [...body.querySelectorAll('*')]) {
        if (!allowed.has(node.tagName)) node.remove();
        else for (const { name } of [...node.attributes]) if (name !== 'class') node.removeAttribute(name);
    }
    return body.innerHTML;
}
