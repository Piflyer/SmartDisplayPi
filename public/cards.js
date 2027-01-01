// Every card type, one entry each. To add one, copy "note" and change it: the
// picker, editor, pages and saving all work from this list.
//
//   name, icon, about   shown in the picker (icons are the symbols in index.html)
//   sizes               sizes it supports, the default first
//   render(card, app)   returns the card's HTML; app.data is the live snapshot
//   tone(app)           optional, a CSS class that colours the card
//   update(el, app)     optional, for parts that change too often to re-render
//   actions             optional, { name(element, card, app) } for data-do="name"
//   fields              optional settings: kind is "choice", "text" or "entities" (only: which ones to offer)
//   setup(app)          optional, returns a hint when the card needs .env settings
//   once                true if a second copy makes no sense
import {
    agendaHtml, compass, condition, escapeHtml, formatDate, formatMinutes, formatTime, icon,
    round, sanitize, upcoming, uvClass, weatherIcon, windArrow,
} from './util.js';
import { openWheels } from './wheels.js';

const HA_ICONS = { light: 'bulb', scene: 'spark', script: 'spark', cover: 'home', sensor: 'note', binary_sensor: 'note' };
const SENSOR_ICONS = { temperature: 'thermometer', humidity: 'drop', moisture: 'drop' };

const isSensor = (e) => e.id.startsWith('sensor.');
const isControl = (e) => !isSensor(e);

// The entities picked for a card, or every one of its kind when none are.
const shownEntities = (card, ha, kind) => (card.options.entities?.length
    ? card.options.entities.map((id) => ha.entities.find((e) => e.id === id) || { id, name: id, state: 'unavailable' })
    : ha.entities.filter(kind));

// "21.4837" and "°C" become "21.5°C". Words such as "charging" stay as they are.
function reading({ state, unit = '' }) {
    if (['unavailable', 'unknown', ''].includes(state)) return '–';
    const value = unit && Number.isFinite(Number(state)) ? Number(state).toLocaleString('en-US', { maximumFractionDigits: 1 }) : state;
    return `${value}${/^[°%]/.test(unit) ? '' : ' '}${unit}`.trim();
}

const STAGES = { awake: 'Awake', rem: 'REM', light: 'Light', deep: 'Deep' };

// The night as four rows, awake on top and deep sleep at the bottom. A thin
// line joins each stage to the next, and the corner it leaves from is square.
function sleepChart({ start, end, chart, stages, efficiency }) {
    const names = Object.keys(STAGES);
    const total = (end - start) / 60000;
    const x = (minutes) => `${((minutes / total) * 100).toFixed(2)}%`;
    const row = chart.map(([stage]) => names.indexOf(stage));
    // Rows between segment i and the next: above 0 goes down, 0 means no line.
    const step = (i) => (chart[i] && chart[i + 1] && chart[i + 1][1] - chart[i][1] - chart[i][2] < 1 ? row[i + 1] - row[i] : 0);
    const bars = chart.map(([stage, from, length], i) => {
        const before = step(i - 1);
        const after = step(i);
        const square = [before > 0 && 'tl', after < 0 && 'tr', after > 0 && 'br', before < 0 && 'bl'].filter(Boolean).join(' ');
        const line = after ? `<i class="link" style="left:${x(from + length)};top:${Math.min(row[i], row[i + 1]) * 25 + 12.5}%;height:${Math.abs(after) * 25}%;
            background:linear-gradient(${after > 0 ? 'to bottom' : 'to top'},var(--${stage}) 30%,var(--${chart[i + 1][0]}) 70%)"></i>` : '';
        return `${line}<i class="stage ${square}" style="left:${x(from)};width:${x(length)};top:${row[i] * 25 + 5}%;background:var(--${stage})"></i>`;
    });
    return `<div class="sleep-chart" role="img" aria-label="Sleep stages through the night">
        <div class="sleep-names">${names.map((s) => `<small>${STAGES[s]}<span> ${formatMinutes(stages[s] ?? 0)}</span></small>`).join('')}</div>
        <div class="sleep-plot">${bars.join('')}</div>
        <div class="sleep-times"><small>${formatTime(new Date(start))}</small>
            ${efficiency ? `<small class="efficiency">${efficiency}% asleep</small>` : ''}<small>${formatTime(new Date(end))}</small></div></div>`;
}

const empty = (text) => `<p class="empty">${text}</p>`;

// What one tap does in Home Assistant. Anything not listed is read-only.
const HA_ACTIONS = {
    light: 'toggle', switch: 'toggle', fan: 'toggle', input_boolean: 'toggle', cover: 'toggle',
    scene: 'turn_on', script: 'turn_on', button: 'press', media_player: 'media_play_pause',
};

export const CARD_TYPES = {
    clock: {
        name: 'Clock',
        icon: 'clock',
        about: 'Time and date',
        sizes: ['wide', 'small', 'large'],
        render: () => `<div class="big-clock">${formatTime(new Date())}</div>
            <div>${formatDate(new Date(), { weekday: 'long', month: 'long', day: 'numeric' })}</div>`,
    },

    weather: {
        name: 'Weather',
        icon: 'sun',
        about: 'Conditions right now',
        sizes: ['wide', 'small'],
        tone({ data }) {
            const code = data.weather?.current?.weather_code;
            if (code === undefined) return '';
            return code <= 2 ? 'tone-clear' : code >= 51 ? 'tone-wet' : 'tone-grey';
        },
        render(card, { data }) {
            const now = data.weather?.current;
            if (!now) return empty('No weather yet');
            return `<div class="weather-main">${weatherIcon(now.weather_code)}<strong>${round(now.temperature_2m)}°</strong></div>
                <div>${condition(now.weather_code)}</div>
                <small class="not-small">${round(now.relative_humidity_2m)}% humidity · ${windArrow(now.wind_direction_10m)}
                ${round(now.wind_speed_10m)} mph ${compass(now.wind_direction_10m)} · gusts to ${round(now.wind_gusts_10m)} mph</small>`;
        },
    },

    forecast: {
        name: 'Forecast',
        icon: 'cloud',
        about: '5 days, tap one for hours',
        sizes: ['wide', 'full', 'large'],
        render(card, { data }) {
            const daily = data.weather?.daily;
            if (!daily) return empty('No forecast yet');
            return `<div class="forecast">${daily.time.map((date, i) => {
                const uv = daily.uv_index_max[i];
                return `<button data-do="hours" data-day="${i}">
                    <strong>${formatDate(new Date(`${date}T00:00:00`), { weekday: 'short' })}</strong>
                    ${weatherIcon(daily.weather_code[i])}
                    <span class="high">${round(daily.temperature_2m_max[i])}°</span>
                    <span class="low">${round(daily.temperature_2m_min[i])}°</span>
                    <small class="not-wide">${icon('rain')} ${daily.precipitation_probability_max[i] ?? '–'}%</small>
                    <small class="only-full">${windArrow(daily.wind_direction_10m_dominant[i])} ${round(daily.wind_speed_10m_max[i])} mph</small>
                    <small class="only-full">Gusts ${round(daily.wind_gusts_10m_max[i])} mph</small>
                    <small class="only-full">UV <span class="${uvClass(uv)}">${uv ?? '–'}</span></small></button>`;
            }).join('')}</div>`;
        },
        actions: {
            hours(element, card, app) {
                const { daily, hourly } = app.data.weather;
                const date = daily.time[element.dataset.day];
                app.openSheet(formatDate(new Date(`${date}T00:00:00`), { weekday: 'long', month: 'long', day: 'numeric' }),
                    `<div class="hourly-grid">${hourly.time.map((time, i) => (time.startsWith(date) ? `<div class="hour">
                        <small>${formatTime(new Date(time))}</small>${weatherIcon(hourly.weather_code[i])}
                        <strong>${round(hourly.temperature_2m[i])}°F</strong>
                        <small>${hourly.precipitation_probability[i] ?? '–'}% rain</small>
                        <small class="${uvClass(hourly.uv_index[i])}">UV ${hourly.uv_index[i] ?? '–'}</small>
                        <small>${round(hourly.wind_speed_10m[i])} mph</small></div>` : '')).join('')}</div>
                    <p class="credit">Weather by Open-Meteo.com</p>`, 'wide');
            },
        },
    },

    agenda: {
        name: 'Calendar',
        icon: 'calendar',
        about: 'Upcoming Google Calendar events',
        sizes: ['large', 'wide', 'full'],
        fields: [{ name: 'range', label: 'Show', kind: 'choice', choices: { week: 'Next 7 days', day: 'Next 24 hours' } }],
        render: (card, { data }) => agendaHtml(upcoming(data.calendar, card.options.range === 'day' ? 24 : 7 * 24)) || empty('Nothing coming up'),
    },

    home: {
        name: 'Home controls',
        icon: 'home',
        about: 'Home Assistant buttons you pick',
        sizes: ['wide', 'small', 'large', 'full'],
        fields: [{ name: 'entities', label: 'Buttons (none selected shows all)', kind: 'entities', only: isControl }],
        setup: ({ data }) => !data.ha && 'Needs HA_URL and HA_TOKEN in .env',
        render(card, app) {
            const { ha } = app.data;
            if (!ha) return empty('Set HA_URL and HA_TOKEN in .env to control your home from here.');
            const shown = shownEntities(card, ha, isControl);
            const notice = ha.online ? app.haError : `${ha.error}. Showing the last known state.`;
            return `${notice ? `<p class="notice">${escapeHtml(notice)}</p>` : ''}
                ${ha.online && !shown.length ? empty('No entities found. List some in HA_ENTITIES.') : ''}
                <div class="ha-grid">${shown.map((e) => {
                    const action = HA_ACTIONS[e.id.split('.')[0]];
                    const on = ['on', 'open', 'playing'].includes(e.state);
                    const state = ['turn_on', 'press'].includes(action) && e.state !== 'unavailable' ? 'Tap to run' : isSensor(e) ? reading(e) : e.state;
                    return `<button class="ha-button ${on ? 'on' : ''} ${action ? '' : 'readonly'}" data-do="call" data-id="${escapeHtml(e.id)}"
                        data-service="${action || ''}" ${!action || !ha.online || e.state === 'unavailable' ? 'disabled' : ''}>
                        ${icon(HA_ICONS[e.id.split('.')[0]] || 'power')}
                        <span><strong>${escapeHtml(e.name)}</strong><small>${escapeHtml(state)}</small></span></button>`;
                }).join('')}</div>`;
        },
        actions: { call: (element, card, app) => app.callHa(element) },
    },

    sensors: {
        name: 'Sensors',
        icon: 'thermometer',
        about: 'Temperature, humidity and other readings',
        sizes: ['wide', 'small', 'large', 'full'],
        fields: [{ name: 'entities', label: 'Sensors (none selected shows all)', kind: 'entities', only: isSensor }],
        setup: ({ data }) => !data.ha && 'Needs HA_URL and HA_TOKEN in .env',
        render(card, { data: { ha } }) {
            if (!ha) return empty('Set HA_URL and HA_TOKEN in .env to see your sensors here.');
            const shown = shownEntities(card, ha, isSensor);
            return `${ha.online ? '' : `<p class="notice">${escapeHtml(ha.error)}. Showing the last known readings.</p>`}
                ${ha.online && !shown.length ? empty('No sensors found. List some in HA_ENTITIES.') : ''}
                <div class="readings">${shown.map((e) => `<div class="reading">${icon(SENSOR_ICONS[e.kind] || 'note')}
                    <span><strong>${escapeHtml(reading(e))}</strong><small>${escapeHtml(e.name)}</small></span></div>`).join('')}</div>`;
        },
    },

    timer: {
        name: 'Timer',
        icon: 'timer',
        about: 'Countdown and Pomodoro',
        sizes: ['large', 'full'],
        once: true,
        render: () => `<div class="timer">
            <div class="timer-label"></div><button class="timer-value" data-do="pick" aria-label="Set the timer"></button>
            <div class="row">${[1, 5, 15, 30].map((m) => `<button data-do="set" data-minutes="${m}">${m}m</button>`).join('')}
                <button data-do="pomodoro">25/5</button></div>
            <div class="row"><button class="primary" data-do="toggle"></button>
                <button data-do="add">+1m</button><button data-do="reset">Reset</button></div></div>`,
        update(element, { timer: { state } }) {
            element.querySelector('.timer-label').textContent = state.label;
            element.querySelector('.timer-value').textContent = state.text;
            element.querySelector('.timer-value').classList.toggle('done', state.done);
            element.querySelector('.timer-value').classList.toggle('long', state.text.length > 5);
            element.querySelector('[data-do=toggle]').textContent = state.done ? 'Stop' : state.running ? 'Pause' : 'Start';
        },
        actions: {
            set: (element, card, { timer }) => timer.set(Number(element.dataset.minutes)),
            pick: (element, card, { timer }) => openWheels({
                title: 'Set the timer',
                columns: [Array.from({ length: 13 }, (_, h) => `${h} h`), Array.from({ length: 60 }, (_, m) => `${m} min`)],
                selected: [Math.floor(timer.length / 3600000), Math.floor(timer.length / 60000) % 60],
                onSet: ([hours, minutes]) => { if (hours || minutes) timer.set(hours * 60 + minutes); },
            }),
            pomodoro: (element, card, { timer }) => timer.startPomodoro(),
            toggle: (element, card, { timer }) => timer.toggle(),
            add: (element, card, { timer }) => timer.add(1),
            reset: (element, card, { timer }) => timer.reset(),
        },
    },

    music: {
        name: 'Spotify',
        icon: 'music',
        about: 'See and control what is playing',
        sizes: ['wide', 'large', 'small'],
        once: true,
        setup: ({ data }) => !('spotify' in data) && 'Run setup-spotify.js first',
        render(card, { data, musicError }) {
            const song = data.spotify;
            if (!('spotify' in data)) return empty('Run setup-spotify.js to connect Spotify.');
            if (!data.ok.spotify) return empty('Spotify is not responding');
            const button = (action, symbol, label, disabled = false, style = '') =>
                `<button data-do="${action}" class="${style}" aria-label="${label}" ${disabled ? 'disabled' : ''}>${icon(symbol, action === 'previous' ? 'flip' : '')}</button>`;
            const notice = musicError ? `<p class="notice">${escapeHtml(musicError)}</p>` : '';
            if (!song) return `${notice}${empty('Nothing is playing')}<div class="row"><button data-do="devices">${icon('speaker')} Choose a device</button></div>`;
            return `${notice}<div class="music">
                ${song.art ? `<img class="not-small" src="${escapeHtml(song.art)}" alt="">` : ''}
                <div class="music-info"><strong>${escapeHtml(song.title)}</strong><small>${escapeHtml(song.artist)}</small>
                    <div class="music-progress"><i></i></div></div>
                <div class="music-buttons">
                    <span class="not-small">${button('previous', 'next', 'Previous', !song.canGoBack)}</span>
                    ${button('toggle', song.playing ? 'pause' : 'play', song.playing ? 'Pause' : 'Play', false, 'primary')}
                    ${button('next', 'next', 'Next', !song.canSkip)}
                    <span class="not-small">${button('devices', 'speaker', 'Choose a device')}</span>
                </div>
                <div class="music-volume only-large">${song.volume === null ? '' : `${button('quieter', 'minus', 'Quieter', song.volume === 0)}
                    <small>Volume ${song.volume}%</small>${button('louder', 'plus', 'Louder', song.volume === 100)}`}</div>
                <small class="music-device only-large">${song.device ? `Playing on ${escapeHtml(song.device)}` : ''}</small></div>`;
        },
        update: (element, app) => app.showProgress(element),
        actions: {
            toggle: (element, card, app) => app.playPause(),
            next: (element, card, app) => app.spotify('next'),
            previous: (element, card, app) => app.spotify('previous'),
            quieter: (element, card, app) => app.spotify('volume', { percent: Math.max(0, app.data.spotify.volume - 10) }),
            louder: (element, card, app) => app.spotify('volume', { percent: Math.min(100, app.data.spotify.volume + 10) }),
            devices: (element, card, app) => app.openDevices(),
        },
    },

    health: {
        name: 'Health',
        icon: 'heart',
        about: 'Steps, heart rate and sleep',
        sizes: ['wide', 'small', 'large', 'full'],
        fields: [{ name: 'show', label: 'Show', kind: 'choice', choices: { all: 'Everything', steps: 'Steps', heart: 'Heart rate', sleep: 'Sleep' } }],
        setup: ({ data }) => !('health' in data) && 'Needs GOOGLE_HEALTH_ENABLED in .env',
        render(card, { data }) {
            const { health } = data;
            if (!health) return empty('No health data yet');
            const { sleep } = health;
            const stages = ['deep', 'light', 'rem', 'awake'].filter((s) => sleep?.stages[s])
                .map((s) => `${s === 'rem' ? 'REM' : s} ${formatMinutes(sleep.stages[s])}`).join(' · ');
            const stats = {
                steps: ['Steps today', health.steps?.toLocaleString('en-US') ?? '–', ''],
                heart: ['Resting pulse', health.restingHeartRate ?? '–', 'bpm'],
                sleep: ['Last night', sleep ? formatMinutes(sleep.minutes) : '–', stages],
            };
            const show = stats[card.options.show] ? [card.options.show] : Object.keys(stats);
            // The chart sits under the numbers, or beside them on a wide sleep card.
            const night = sleep?.chart && show.includes('sleep');
            const inline = night && (['large', 'full'].includes(card.size) || (card.size === 'wide' && show.length === 1));
            return `<div class="stats ${inline ? 'with-chart' : ''}">${show.map((key) => {
                const [label, value, note] = stats[key];
                const tap = key === 'sleep' && night && !inline;
                return `<${tap ? 'button data-do="chart"' : 'div'} class="stat"><small>${label}</small><strong>${value}</strong>
                    ${inline ? (card.size === 'wide' && sleep.efficiency ? `<small>${sleep.efficiency}% asleep</small>` : '') : `<small class="stat-note">${note}</small>`}</${tap ? 'button' : 'div'}>`;
            }).join('')}${inline ? sleepChart(sleep) : ''}</div>`;
        },
        actions: {
            chart(element, card, app) {
                const { sleep } = app.data.health;
                app.openSheet(`Last night: ${formatMinutes(sleep.minutes)} asleep`, sleepChart(sleep), 'wide');
            },
        },
    },

    summary: {
        name: 'Daily summary',
        icon: 'spark',
        about: 'Written by Gemini every hour',
        sizes: ['full', 'large'],
        once: true,
        setup: ({ data }) => !data.config.summary && 'Needs GEMINI_API_KEY in .env',
        render(card, app) {
            app.loadSummary();
            return `<div class="summary">${app.summary === undefined ? empty('Writing your summary...') : sanitize(app.summary)}</div>`;
        },
    },

    note: {
        name: 'Note',
        icon: 'note',
        about: 'Your own text',
        sizes: ['small', 'wide', 'large', 'full'],
        fields: [{ name: 'text', label: 'Text', kind: 'text' }],
        render: (card) => `<div class="note">${escapeHtml(card.options.text) || empty('Empty note')}</div>`,
    },
};
