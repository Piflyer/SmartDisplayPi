import { $, escapeHtml, icon } from './util.js';

// A row is a list of keys; names longer than one character are special.
const LAYOUTS = {
    letters: [[...'qwertyuiop'], [...'asdfghjkl'], ['shift', ...'zxcvbnm', 'delete'], ['symbols', ',', 'space', '.', 'enter', 'hide']],
    symbols: [[...'1234567890'], [...'@#$%&*-+()'], [...'!"\':;/?_=', 'delete'], ['letters', ',', 'space', '.', 'enter', 'hide']],
    numbers: [[...'123'], [...'456'], [...'789'], ['-', '0', '.'], ['delete', 'hide']],
};
const LABELS = {
    shift: icon('arrow'), delete: icon('delete'), symbols: '?123', letters: 'abc', space: 'space', enter: 'Enter', hide: 'Done',
};

// Slides up when a text box is tapped. A real keyboard keeps working alongside.
export class Keyboard {
    constructor() {
        this.element = $('keyboard');
        this.input = null;
        document.addEventListener('focusin', ({ target }) => {
            if (target.matches('textarea, input:not([type=checkbox])')) this.show(target);
        });
        // Late enough that a button being tapped does not move away first.
        document.addEventListener('focusout', () => {
            clearTimeout(this.leaving);
            this.leaving = setTimeout(() => this.hide(), 300);
        });
        // The text box must keep the focus while keys are pressed.
        this.element.addEventListener('mousedown', (event) => event.preventDefault());
        this.element.addEventListener('pointerdown', (event) => {
            const key = event.target.closest('button')?.dataset.key;
            if (!key) return;
            this.press(key);
            if (key === 'delete') this.repeat = setTimeout(() => { this.repeat = setInterval(() => this.press(key), 80); }, 450);
        });
        for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => this.stopRepeat());
    }

    stopRepeat() {
        clearInterval(this.repeat); // also clears a timeout
    }

    show(input) {
        clearTimeout(this.leaving);
        this.input = input;
        this.shift = !input.value && !input.inputMode;
        this.draw(input.inputMode ? 'numbers' : 'letters');
        this.element.hidden = false;
        document.body.classList.add('typing');
        input.scrollIntoView({ block: 'center' });
    }

    hide() {
        clearTimeout(this.leaving);
        this.stopRepeat();
        this.input = null;
        this.element.hidden = true;
        document.body.classList.remove('typing');
    }

    draw(layout = this.layout) {
        this.layout = layout;
        const label = (key) => LABELS[key] || escapeHtml(this.shift ? key.toUpperCase() : key);
        this.element.className = layout;
        this.element.innerHTML = LAYOUTS[layout].map((row) => `<div>${row.map((key) =>
            `<button tabindex="-1" data-key="${escapeHtml(key)}" aria-label="${escapeHtml(key)}" class="${key.length > 1 ? `special ${key}` : ''} ${key === 'shift' && this.shift ? 'on' : ''}">${label(key)}</button>`).join('')}</div>`).join('');
    }

    press(key) {
        const { input } = this;
        if (!input) return;
        if (key === 'hide') return input.blur();
        if (key === 'symbols' || key === 'letters') return this.draw(key);
        if (key === 'shift') {
            this.shift = !this.shift;
            return this.draw();
        }
        if (key === 'enter' && input.tagName !== 'TEXTAREA') return input.blur();

        let { selectionStart: from, selectionEnd: to } = input;
        let text = { space: ' ', enter: '\n', delete: '' }[key] ?? (this.shift ? key.toUpperCase() : key);
        if (key === 'delete' && from === to) from = Math.max(0, from - 1);
        // setRangeText ignores maxlength.
        if (input.maxLength >= 0) text = text.slice(0, input.maxLength - input.value.length + to - from);
        input.setRangeText(text, from, to, 'end');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        if (this.shift && key !== 'delete') {
            this.shift = false;
            this.draw();
        }
    }
}
