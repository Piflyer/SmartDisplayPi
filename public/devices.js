// Thermostats and robot vacuums need more than one tap, so their Home controls
// button opens a panel. This file is that panel's HTML; app.js does the sending.
import { escapeHtml, icon } from './util.js';

// Bits of supported_features in Home Assistant's VacuumEntityFeature.
const CAN = { pause: 4, stop: 8, return_to_base: 16, fan: 32, locate: 512, start: 8192 };
const MODES = { off: 'Off', heat: 'Heat', cool: 'Cool', heat_cool: 'Heat/Cool', auto: 'Auto', dry: 'Dry', fan_only: 'Fan' };
const DOING = { heating: 'Heating', preheating: 'Heating', cooling: 'Cooling', drying: 'Drying', fan: 'Fan on', defrosting: 'Defrosting' };
const VACUUM = { cleaning: 'Cleaning', docked: 'Docked', idle: 'Stopped', paused: 'Paused', returning: 'Going to the dock', error: 'Needs help' };

const degrees = (n) => `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })}°`;
const words = (text) => String(text).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const unavailable = (e) => ['unavailable', 'unknown'].includes(e.state);

export const hasPanel = (e) => Boolean(e.climate || e.vacuum);

export const isBusy = (e) => (e.climate ? e.climate.action in DOING : e.state === 'cleaning');

// The temperatures that can be set now: one, or a low and a high, or none.
export function targets({ state, climate: c }) {
    if (state === 'off' || !c) return [];
    if (c.low != null && c.high != null) return [['low', 'Heat to', c.low], ['high', 'Cool to', c.high]];
    return c.target != null ? [['target', 'Set to', c.target]] : [];
}

// One press of + or - on a thermostat, kept within what it accepts.
export function step(entity, name, direction) {
    const c = entity.climate;
    const size = c.step || (c.max > 50 ? 1 : 0.5); // °F or °C
    const lowest = name === 'high' ? c.low + size : c.min ?? -Infinity;
    const highest = name === 'low' ? c.high - size : c.max ?? Infinity;
    const next = Math.round((c[name] + direction * size) / size) * size;
    return Number(Math.max(lowest, Math.min(highest, next)).toFixed(2));
}

export function deviceState(e) {
    if (e.state === 'unavailable') return 'Unavailable';
    if (e.vacuum) return `${VACUUM[e.state] || words(e.state)}${e.vacuum.battery == null ? '' : ` · ${e.vacuum.battery}%`}`;
    const set = targets(e).map(([, , value]) => degrees(value)).join('–');
    const doing = DOING[e.climate.action] || MODES[e.state] || words(e.state);
    return [e.climate.current != null && degrees(e.climate.current), `${doing}${set && ` to ${set}`}`].filter(Boolean).join(' · ');
}

const action = (service, label, { symbol, style = '', data } = {}) => `<button class="${style}" data-do="device" data-service="${service}"
    ${data ? `data-body="${escapeHtml(JSON.stringify(data))}"` : ''}>${symbol ? `${icon(symbol)} ` : ''}${escapeHtml(label)}</button>`;

const choices = (label, service, key, values, selected, names = {}) => `<label>${label}</label><div class="segments wrap">${values.map((value) =>
    action(service, names[value] || words(value), { style: value === selected ? 'on' : '', data: { [key]: value } })).join('')}</div>`;

function thermostat(e) {
    const c = e.climate;
    const now = [c.current != null && `Now ${degrees(c.current)}`, c.humidity != null && `${Math.round(c.humidity)}% humidity`, DOING[c.action]];
    return `<p class="device-state">${now.filter(Boolean).join(' · ')}</p>
        ${targets(e).map(([name, label, value]) => `<div class="thermostat">
            <button data-do="warmer" data-name="${name}" data-direction="-1" aria-label="${label}: lower" ${step(e, name, -1) < value ? '' : 'disabled'}>${icon('minus')}</button>
            <span><small>${label}</small><strong>${degrees(value)}</strong></span>
            <button data-do="warmer" data-name="${name}" data-direction="1" aria-label="${label}: higher" ${step(e, name, 1) > value ? '' : 'disabled'}>${icon('plus')}</button></div>`).join('')}
        ${c.modes.length ? choices('Mode', 'set_hvac_mode', 'hvac_mode', c.modes, e.state, MODES) : ''}`;
}

function vacuum(e) {
    const { features, speeds, speed } = e.vacuum;
    const can = (name) => (features & CAN[name]) !== 0;
    const moving = ['cleaning', 'returning'].includes(e.state);
    const buttons = [
        e.state !== 'cleaning' && can('start') && action('start', e.state === 'paused' ? 'Resume' : 'Start', { symbol: 'play', style: 'primary' }),
        moving && can('pause') && action('pause', 'Pause', { symbol: 'pause', style: e.state === 'cleaning' ? 'primary' : '' }),
        moving && !can('pause') && can('stop') && action('stop', 'Stop', { symbol: 'pause' }),
        !['docked', 'returning'].includes(e.state) && can('return_to_base') && action('return_to_base', 'Dock', { symbol: 'home' }),
        can('locate') && action('locate', 'Find it', { symbol: 'speaker' }),
    ].filter(Boolean);
    return `<p class="device-state">${escapeHtml(deviceState(e))}</p><div class="row">${buttons.join('')}</div>
        ${can('fan') && speeds.length ? choices('Suction', 'set_fan_speed', 'fan_speed', speeds, speed) : ''}`;
}

export function deviceHtml(entity, ha, error) {
    const notice = ha.online ? error : `${ha.error}. Showing the last known state.`;
    const gone = !entity || (entity.state === 'unavailable' || (entity.climate && unavailable(entity)));
    return `${notice ? `<p class="notice">${escapeHtml(notice)}</p>` : ''}
        ${gone ? '<p class="empty">This device is not available right now.</p>'
        : `<fieldset ${ha.online ? '' : 'disabled'}>${entity.climate ? thermostat(entity) : vacuum(entity)}</fieldset>`}`;
}
