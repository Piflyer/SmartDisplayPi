// The hourly forecast: the days across the top, then temperature as a curve and
// the chance of rain as bars. Tap an hour for its details.
import {
    compass, condition, formatDate, formatTime, icon, round, uvClass, weatherIcon,
} from './util.js';

const LABEL_EVERY = 3;
const hourName = (time) => new Date(time).toLocaleTimeString('en-US', { hour: 'numeric' });

const falling = (code) => ((code >= 71 && code <= 77) || code === 85 || code === 86 ? 'snow' : 'rain');

// A smooth line through every point (Catmull-Rom, drawn as Bezier curves).
function curve(points) {
    const at = (i) => points[Math.max(0, Math.min(points.length - 1, i))];
    return points.map(([x, y], i) => {
        if (!i) return `M${x} ${y}`;
        const [a, b, c] = [at(i - 2), at(i - 1), at(i + 1)];
        return `C${[b[0] + (x - a[0]) / 6, b[1] + (y - a[1]) / 6, x - (c[0] - b[0]) / 6, y - (c[1] - b[1]) / 6, x, y].map((n) => n.toFixed(2)).join(' ')}`;
    }).join('');
}

// "hour" is the hour tapped; undefined means now, or the whole day on other days.
export function hourlyHtml({ current, hourly, daily }, day, hour) {
    const date = daily.time[day];
    const hours = hourly.time.flatMap((time, i) => (time.startsWith(date) ? [{
        time,
        temp: hourly.temperature_2m[i],
        code: hourly.weather_code[i],
        rain: hourly.precipitation_probability[i] ?? 0,
        wind: hourly.wind_speed_10m[i],
        uv: hourly.uv_index[i],
        night: time < daily.sunrise[day] || time > daily.sunset[day],
    }] : []));
    // The forecast is in the time of its place, and so is "current".
    const now = hours.findIndex((h) => h.time.slice(0, 13) === current?.time?.slice(0, 13));
    const chosen = hour === undefined ? now : hour;
    const symbol = (h) => (h.code === 0 && h.night ? icon('moon', 'cloudy') : weatherIcon(h.code));

    const days = daily.time.map((d, i) => `<button data-do="day" data-day="${i}" class="${i === day ? 'on' : ''}">
        <strong>${i === 0 ? 'Today' : formatDate(new Date(`${d}T00:00:00`), { weekday: 'short' })}</strong>
        <span>${round(daily.temperature_2m_max[i])}° <small>${round(daily.temperature_2m_min[i])}°</small></span></button>`).join('');

    const uv = (value) => `UV <span class="${uvClass(value)}">${round(value)}</span>`;
    const h = hours[chosen];
    const details = h
        ? `<strong>${round(h.temp)}°</strong><span>${chosen === now ? 'Now' : hourName(h.time)} · ${condition(h.code)}</span>
            <small>${h.rain}% ${falling(h.code)} · ${round(h.wind)} mph wind · ${uv(h.uv)}</small>`
        : `<strong>${round(daily.temperature_2m_max[day])}°</strong><span>${condition(daily.weather_code[day])}</span>
            <small>${daily.precipitation_probability_max[day] ?? 0}% ${falling(daily.weather_code[day])} · ${round(daily.wind_speed_10m_max[day])} mph ${compass(daily.wind_direction_10m_dominant[day])} · ${uv(daily.uv_index_max[day])}
            · Daylight ${formatTime(new Date(daily.sunrise[day]))} – ${formatTime(new Date(daily.sunset[day]))}</small>`;

    const temps = hours.map((x) => x.temp);
    const low = Math.min(...temps);
    const range = Math.max(...temps) - low || 1;
    const x = (i) => ((i + 0.5) / hours.length) * 100;
    const y = (temp) => 88 - ((temp - low) / range) * 56; // leaves room for the labels above
    const line = curve(hours.map((hr, i) => [x(i), y(hr.temp)]));
    const labels = (html) => hours.map((hr, i) => (i % LABEL_EVERY === 1 ? `<span style="left:${x(i)}%;${html(hr)}</span>` : '')).join('');

    return `<div class="forecast-days">${days}</div>
        <div class="forecast-details">${details}</div>
        <div class="forecast-chart">
            <div class="chart-row times">${labels((hr) => `">${hourName(hr.time)}`)}</div>
            <div class="chart-row symbols">${labels((hr) => `">${symbol(hr)}`)}</div>
            <div class="chart-row temps">
                <svg viewBox="0 0 100 100" preserveAspectRatio="none"><path class="area" d="${line}V100H${x(0)}Z"/><path class="line" d="${line}"/></svg>
                ${labels((hr) => `top:${y(hr.temp)}%">${round(hr.temp)}°`)}
                ${h ? `<i style="left:${x(chosen)}%;top:${y(h.temp)}%"></i>` : ''}</div>
            <div class="chart-row rain">${hours.map((hr, i) => `<i style="left:${x(i)}%;height:${hr.rain * 0.6}%"></i>`).join('')}
                ${labels((hr) => `bottom:${hr.rain * 0.6}%">${hr.rain}%`)}</div>
            ${now > 0 ? `<div class="past" style="width:${(now / hours.length) * 100}%"></div>` : ''}
            <div class="chart-hours">${hours.map((hr, i) => `<button data-do="hour" data-hour="${i}" class="${i === chosen ? 'on' : ''}" aria-label="${hourName(hr.time)}, ${round(hr.temp)} degrees, ${hr.rain}% rain"></button>`).join('')}</div>
        </div>
        <p class="credit">Temperature and chance of rain · Weather by Open-Meteo.com</p>`;
}
