import { $ } from './util.js';

const ITEM = 52; // height of one value, as in styles.css
let current = null;

// Scroll wheels for picking a time.
//   columns   lists of labels, one wheel each
//   selected  index to start on, per wheel
//   onSet     called with the chosen index per wheel
//   reset     optional { label, action } for a second button
export function openWheels({ title, columns, selected, onSet, reset }) {
    current = { onSet, reset };
    $('wheelsTitle').textContent = title;
    $('wheels').innerHTML = columns.map((labels) =>
        `<div class="wheel">${labels.map((label) => `<div>${label}</div>`).join('')}</div>`).join('');
    $('wheelsReset').hidden = !reset;
    $('wheelsReset').textContent = reset?.label || '';
    $('wheelsPanel').hidden = false;
    [...$('wheels').children].forEach((wheel, i) => { wheel.scrollTop = selected[i] * ITEM; });
}

export function bindWheels() {
    $('wheels').addEventListener('click', ({ target }) => {
        const wheel = target.closest('.wheel');
        if (wheel && target !== wheel) wheel.scrollTo({ top: [...wheel.children].indexOf(target) * ITEM, behavior: 'smooth' });
    });
    $('wheelsSet').onclick = () => {
        $('wheelsPanel').hidden = true;
        current.onSet([...$('wheels').children].map((wheel) => Math.round(wheel.scrollTop / ITEM)));
    };
    $('wheelsReset').onclick = () => {
        $('wheelsPanel').hidden = true;
        current.reset.action();
    };
}

// "22:05" <-> wheel positions: hour 12, 1 ... 11; minutes in fives; AM, PM
export const TIME_COLUMNS = [
    Array.from({ length: 12 }, (_, i) => i || 12),
    Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0')),
    ['AM', 'PM'],
];
export const timeToWheels = (time) => {
    const [hour, minute] = time.split(':').map(Number);
    return [hour % 12, Math.min(11, Math.round(minute / 5)), hour < 12 ? 0 : 1];
};
export const wheelsToTime = ([hour, minute, pm]) =>
    `${String(hour + pm * 12).padStart(2, '0')}:${String(minute * 5).padStart(2, '0')}`;
