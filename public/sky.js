// The solid colour behind the cards: black at night, white at midday, blended
// through the colours of the sky in between.
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const minutes = (time) => Number(time.slice(11, 13)) * 60 + Number(time.slice(14, 16));

// sunrise and sunset look like "2027-01-01T07:13". Without them, 7 AM and 7 PM.
export function skyAt(now, sunrise, sunset) {
    let rise = sunrise ? minutes(sunrise) : NaN;
    let set = sunset ? minutes(sunset) : NaN;
    if (!(set - rise >= 360)) [rise, set] = [420, 1140]; // also for polar days and nights
    const noon = (rise + set) / 2;
    const time = now.getHours() * 60 + now.getMinutes();
    const day = time >= rise && time < set;

    // Text turns dark at sunrise and light at sunset, so the colour jumps from
    // one side to the other there and only blends within each list.
    const stops = day ? [
        [rise, '#ffdcc7'], // sunrise peach
        [rise + 75, '#fff3d1'], // morning yellow
        [noon, '#ffffff'],
        [(noon + set) / 2, '#e3f0ff'], // afternoon blue
        [set - 60, '#ffebc2'], // golden hour
        [set, '#ffd0bd'], // sunset
    ] : [
        [0, '#000000'],
        [rise - 90, '#000000'],
        [rise, '#3b2a4d'], // dawn violet
        [set, '#4a2440'], // dusk plum
        [set + 60, '#16213f'], // evening blue
        [set + 150, '#000000'],
    ];
    const next = stops.findIndex(([at]) => at > time);
    if (next < 1) return { day, color: stops.at(next < 0 ? -1 : 0)[1] };
    const [[from, a], [to, b]] = [stops[next - 1], stops[next]];
    return { day, color: `rgb(${mix(rgb(a), rgb(b), (time - from) / (to - from)).join(', ')})` };
}
