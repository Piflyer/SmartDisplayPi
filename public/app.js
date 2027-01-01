import { CARD_TYPES } from './cards.js';
import { deviceHtml, step } from './devices.js';
import { hourlyHtml } from './hourly.js';
import { Keyboard } from './keyboard.js';
import { skyAt } from './sky.js';
import { Timer } from './timer.js';
import {
    $, escapeHtml, formatDate, formatTime, icon, round, upcoming, weatherIcon,
} from './util.js';
import { bindWheels, openWheels, TIME_COLUMNS, timeToWheels, wheelsToTime } from './wheels.js';

const PHOTO_MS = 2 * 60 * 1000;
const SETTINGS = { photoQuery: '', userName: '', latitude: '', longitude: '', nightStart: '', nightEnd: '', idleMinutes: '5', summaryEnabled: true };
const SOON_MS = 60 * 60 * 1000;
const PAUSED_MS = 5 * 60 * 1000;
const MOVE_MS = 350;
const EASING = 'cubic-bezier(0.2, 0, 0, 1)'; // quick start, soft landing
const SIZES = { small: [1, 1], wide: [2, 1], large: [2, 2], full: [4, 2] }; // columns, rows
const SIZE_NAMES = { small: 'Small', wide: 'Wide', large: 'Large', full: 'Full page' };

// Fills pages of columns x rows in list order. A card goes in the first gap on
// the current page, or starts a new page.
function paginate(cards, columns, rows) {
    const pages = [];
    let taken;
    for (const card of cards) {
        const width = Math.min(SIZES[card.size][0], columns);
        const height = card.size === 'full' ? rows : SIZES[card.size][1];
        const find = () => {
            for (let y = 0; y + height <= rows; y++) {
                for (let x = 0; x + width <= columns; x++) {
                    let free = true;
                    for (let i = 0; i < width * height; i++) free &&= !taken.has(`${x + (i % width)},${y + Math.floor(i / width)}`);
                    if (free) return { x, y };
                }
            }
            return null;
        };
        let spot = pages.length ? find() : null;
        if (!spot) {
            pages.push([]);
            taken = new Set();
            spot = { x: 0, y: 0 };
        }
        for (let i = 0; i < width * height; i++) taken.add(`${spot.x + (i % width)},${spot.y + Math.floor(i / width)}`);
        pages.at(-1).push({ card, ...spot, width, height });
    }
    return pages.length ? pages : [[]];
}

class SmartDisplay {
    constructor() {
        this.settings = { ...SETTINGS, ...JSON.parse(localStorage.getItem('smartDisplaySettings') || '{}') };
        this.data = { config: {}, ok: {} };
        this.cards = [];
        this.pages = [[]];
        this.page = 0; // 0 is the photo screen, 1 and up are card pages
        this.editing = false;
        this.online = false;
        this.photoAt = 0;
        this.night = false;
        this.nightOverride = null;
        this.lastHour = new Date().getHours();
        this.touchedAt = Date.now();

        this.timer = new Timer((state) => this.onTimer(state), (text, seconds) => this.flash(text, seconds));
        this.keyboard = new Keyboard();
        bindWheels();
        this.bindEvents();
        this.connect();
        this.everyMinute();
        setInterval(() => { if (this.page && this.data.spotify?.playing) this.showProgress($('grid')); }, 1000);
    }

    // ---- Data: one EventSource instead of a polling loop per card ----

    locationQuery() {
        const { latitude, longitude } = this.settings;
        return latitude && longitude ? `lat=${latitude}&lon=${longitude}` : '';
    }

    connect() {
        clearTimeout(this.reconnect);
        this.source?.close();
        const source = this.source = new EventSource(`/api/events?${this.locationQuery()}`);
        source.onopen = () => this.setOnline(true);
        source.onmessage = (event) => {
            this.data = JSON.parse(event.data);
            // While our own edit is being saved, the server still has the old list.
            if (!this.saving && JSON.stringify(this.data.cards) !== JSON.stringify(this.cards)) this.setCards(this.data.cards);
            this.checkNight();
            this.setOnline(true);
            this.render();
        };
        source.onerror = () => {
            this.setOnline(false);
            // The browser retries dropped streams itself, but gives up on an HTTP error.
            if (source.readyState === EventSource.CLOSED) this.reconnect = setTimeout(() => this.connect(), 10000);
        };
    }

    setOnline(online) {
        this.online = online;
        const stale = Object.keys(this.data.ok).filter((name) => !this.data.ok[name]);
        const status = !online ? 'Offline, reconnecting' : stale.length ? `Not updating: ${stale.join(', ')}` : '';
        for (const element of document.querySelectorAll('.status')) element.textContent = status;
    }

    // ---- Clock, night mode, photo and hourly summary share one timer ----

    everyMinute() {
        const now = new Date();
        for (const clock of document.querySelectorAll('[data-clock]')) clock.textContent = formatTime(now);
        $('date').textContent = formatDate(now, { weekday: 'long', month: 'long', day: 'numeric' });

        this.checkNight();
        if (this.night) this.moveNightClock();
        else {
            this.checkIdle();
            this.checkHourlySummary(now);
            this.render(); // keeps "15m left" current
            this.rotatePhoto();
        }
        setTimeout(() => this.everyMinute(), 60000 - (Date.now() % 60000) + 20);
    }

    // Left alone, the display goes back to being a photo frame.
    checkIdle() {
        const minutes = Number(this.settings.idleMinutes);
        const idle = minutes > 0 && Date.now() - this.touchedAt >= minutes * 60000;
        if (!idle || this.page === 0 || this.timer.running || this.timer.state.done) return;
        this.closeModals();
        this.setEditing(false);
        this.goTo(0);
    }

    checkHourlySummary(now) {
        const hour = now.getHours();
        if (hour === this.lastHour) return;
        this.lastHour = hour;
        const busy = this.editing || this.timer.running || document.querySelector('.modal:not([hidden])');
        if (this.settings.summaryEnabled && this.data.config.summary && !busy) this.goToType('summary');
    }

    isNightTime() {
        const start = this.settings.nightStart || this.data.config.nightStart;
        const end = this.settings.nightEnd || this.data.config.nightEnd;
        if (!start || !end || start === end) return false;
        const now = new Date().toTimeString().slice(0, 5);
        return start < end ? now >= start && now < end : now >= start || now < end;
    }

    // A tap overrides the schedule until the schedule next changes.
    checkNight() {
        const scheduled = this.isNightTime();
        if (scheduled !== this.scheduled) this.nightOverride = null;
        this.scheduled = scheduled;
        this.setNight(this.nightOverride ?? scheduled);
    }

    setNight(on) {
        if (on === this.night) return;
        this.night = on;
        $('night').hidden = !on;
        $('display').hidden = on;
        if (on) {
            this.closeModals();
            this.setEditing(false);
            this.clearPhoto();
            this.moveNightClock();
        } else {
            this.lastHour = new Date().getHours();
            this.goTo(0);
            this.finishMove();
            this.rotatePhoto();
        }
    }

    // Drifts a little every minute so no pixel stays lit all night.
    moveNightClock() {
        const shift = () => Math.round(Math.random() * 60 - 30);
        $('nightClock').style.transform = `translate(${shift()}px, ${shift()}px)`;
    }

    // ---- Pages ----

    setCards(cards) {
        this.cards = cards;
        const portrait = innerHeight > innerWidth;
        this.pages = paginate(cards, portrait ? 2 : 4, portrait ? 4 : 2);
        this.page = Math.min(this.page, this.pages.length);
        // Nothing could stop a timer whose card is gone.
        if (this.timer.running && !cards.some((c) => c.type === 'timer')) this.timer.reset();
        this.render();
    }

    goTo(page, direction = Math.sign(page - this.page)) {
        this.touchedAt = Date.now();
        this.haError = this.musicError = '';
        if (page === this.page) return this.render();
        this.startMove(page, direction);
        this.settleMove(true);
    }

    neighbour(direction) {
        const first = this.editing ? 1 : 0;
        const count = this.pages.length + 1 - first;
        return first + ((this.page - first + direction + count) % count);
    }

    step(direction) {
        this.goTo(this.neighbour(direction), direction);
    }

    // A move puts the next page beside this one. dragMove() then follows a finger
    // and settleMove() glides to the end, or back if the finger let go early.
    startMove(to, direction) {
        this.finishMove();
        const from = this.page;
        let ghost = null;
        if (from && to) {
            // Between card pages the old cards leave in a layer of their own.
            ghost = document.createElement('div');
            ghost.className = 'grid ghost';
            const scrolled = [...$('grid').querySelectorAll('.card-body')].map((body) => [body, body.scrollTop]);
            ghost.append(...$('grid').childNodes);
            $('pages').append(ghost);
            for (const [body, top] of scrolled) body.scrollTop = top;
            this.layout = null;
        }
        this.move = {
            from, direction, ghost, x: 0, commit: true,
            leaving: ghost || $(from ? 'board' : 'ambient'),
            arriving: $(ghost ? 'grid' : to ? 'board' : 'ambient'),
        };
        this.page = to;
        this.render();
        this.dragMove(0);
    }

    moveFrames(x) {
        const { leaving, arriving, direction } = this.move;
        const shown = Math.min(1, Math.abs(x) / innerWidth);
        const frame = (element, offset, visible) => ({
            transform: `translateX(${offset}px)`,
            opacity: element.id === 'ambient' ? visible : 1,
        });
        return [[leaving, frame(leaving, x, 1 - shown)], [arriving, frame(arriving, x + direction * innerWidth, shown)]];
    }

    dragMove(x) {
        // Only towards the page that is waiting there.
        this.move.x = this.move.direction > 0 ? Math.min(0, x) : Math.max(0, x);
        for (const [element, frame] of this.moveFrames(this.move.x)) Object.assign(element.style, frame, { willChange: 'transform' });
    }

    settleMove(commit) {
        const { move } = this;
        move.commit = commit;
        if (!commit) $('backdrop').classList.toggle('on', move.from !== 0);
        const end = commit ? -move.direction * innerWidth : 0;
        const from = this.moveFrames(move.x);
        move.animations = this.moveFrames(end).map(([element, frame], i) =>
            element.animate([from[i][1], frame], { duration: MOVE_MS, easing: EASING, fill: 'forwards' }));
        move.animations[0].onfinish = () => this.finishMove();
    }

    finishMove() {
        const { move } = this;
        if (!move) return;
        this.move = null;
        for (const animation of move.animations || []) {
            animation.onfinish = null;
            animation.cancel();
        }
        for (const element of [move.leaving, move.arriving]) element.removeAttribute('style');
        move.ghost?.remove();
        if (!move.commit) this.page = move.from;
        this.render();
    }

    pageOf(match) {
        return this.pages.findIndex((page) => page.some(({ card }) => match(card))) + 1;
    }

    goToType(type) {
        const page = this.pageOf((card) => card.type === type);
        if (page) this.goTo(page);
    }

    // ---- Rendering: only the page on screen exists in the document ----

    render() {
        if (this.night) return;
        // Both are visible while one slides over the other.
        const crossing = this.move && !this.move.ghost;
        $('ambient').hidden = this.page !== 0 && !crossing;
        $('board').hidden = this.page === 0 && !crossing;
        $('backdrop').classList.toggle('on', this.page !== 0);
        const { sunrise, sunset } = this.data.weather?.daily || {};
        const sky = skyAt(new Date(), sunrise?.[0], sunset?.[0]);
        document.body.classList.toggle('day', sky.day);
        $('backdrop').style.background = sky.color;
        for (const dots of document.querySelectorAll('.dots')) {
            this.fill(dots, Array.from({ length: this.pages.length + 1 }, (_, i) => `<i class="${i === this.page ? 'on' : ''}"></i>`).join(''));
        }
        this.renderHomePanel();
        this.renderLive();
        if (this.page === 0) return this.renderAmbient();
        this.renderGreeting();

        const placed = this.pages[this.page - 1];
        const layout = JSON.stringify([placed, this.editing]);
        if (layout !== this.layout) {
            this.layout = layout;
            $('grid').replaceChildren(...placed.map((spot) => this.createCard(spot)));
            $('emptyBoard').hidden = placed.length > 0;
        }
        for (const { card } of placed) this.renderCard(card);
    }

    createCard({ card, x, y, width, height }) {
        const type = CARD_TYPES[card.type];
        const element = document.createElement('article');
        element.className = 'card';
        element.dataset.id = card.id;
        element.style.gridArea = `${y + 1} / ${x + 1} / span ${height} / span ${width}`;
        element.innerHTML = `<h3>${icon(type?.icon || 'note')}<span>${escapeHtml(card.title || type?.name || card.type)}</span></h3>
            <div class="card-body"></div>
            ${this.editing ? `<div class="edit-bar">
                <button data-edit="earlier" aria-label="Move earlier">${icon('back')}</button>
                <button data-edit="change" aria-label="Change">${icon('pencil')}</button>
                <button data-edit="later" aria-label="Move later">${icon('back', 'flip')}</button></div>` : ''}`;
        return element;
    }

    renderCard(card) {
        const type = CARD_TYPES[card.type];
        const element = $('grid').querySelector(`[data-id="${card.id}"].card`);
        element.className = `card size-${card.size} ${type?.tone?.(this) || ''}`;
        const body = element.querySelector('.card-body');
        this.fill(body, type ? type.render(card, this) : '<p class="empty">This card type no longer exists.</p>');
        type?.update?.(body, this);
    }

    // Skips identical markup so a tap never lands on a button being replaced.
    fill(element, html) {
        if (element.lastHtml === html) return;
        element.lastHtml = html;
        const { scrollTop } = element;
        element.innerHTML = html;
        element.scrollTop = scrollTop;
    }

    renderAmbient() {
        const now = this.data.weather?.current;
        $('weatherNow').hidden = !now;
        if (now) this.fill($('weatherNow'), `${weatherIcon(now.weather_code)} ${round(now.temperature_2m)}°`);

        // One line only: the photo is the point. A timed event beats an all-day one.
        const soon = this.renderSoon();
        const events = upcoming(this.data.calendar, 24).filter((e) => !soon.some((s) => s.summary === e.summary && +s.from === +e.from));
        const next = events.find((e) => !e.allDay) || events[0];
        this.renderNowPlaying();
        $('nextEvent').hidden = !next;
        if (next) {
            const when = next.allDay ? 'Today' : next.from <= new Date() ? 'Now' : formatTime(next.from);
            this.fill($('nextEvent'), `${icon('calendar')}<span>${when} · ${escapeHtml(next.short || next.summary || 'Untitled event')}</span>`);
        }
    }

    // Shown while music plays, and for a few minutes after a pause.
    renderNowPlaying() {
        const song = this.data.ok.spotify && this.data.spotify;
        if (song?.playing) this.playedAt = Date.now();
        const shown = song && Date.now() - (this.playedAt || 0) < PAUSED_MS;
        $('nowPlaying').hidden = !shown;
        if (!shown) return;
        this.fill($('nowPlaying'), `<button class="song" data-command="music">${song.art ? `<img src="${escapeHtml(song.art)}" alt="">` : ''}
            <span><small>Spotify</small><strong>${escapeHtml(song.title)}</strong><small>${escapeHtml(song.artist)}</small></span></button>
            <button data-command="playPause" aria-label="${song.playing ? 'Pause' : 'Play'}">${icon(song.playing ? 'pause' : 'play')}</button>`);
    }

    // Events that start within the hour, on a card in the corner.
    renderSoon() {
        const now = Date.now();
        const soon = upcoming(this.data.calendar, 1).filter((e) => !e.allDay && e.from > now && e.from - now <= SOON_MS);
        $('soon').hidden = soon.length === 0;
        if (soon.length) {
            const shown = soon.slice(0, 2);
            this.fill($('soon'), `${shown.map((e) => `<span class="soon-event">
                <small>In ${Math.ceil((e.from - now) / 60000)} min · ${formatTime(e.from)}</small>
                <strong>${escapeHtml(e.short || e.summary || 'Untitled event')}</strong>
                ${e.location ? `<small>${escapeHtml(e.location)}</small>` : ''}</span>`).join('')}
                ${soon.length > 2 ? `<small>+${soon.length - 2} more</small>` : ''}`);
        }
        return soon;
    }

    renderGreeting() {
        const hour = new Date().getHours();
        const part = hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'afternoon' : 'evening';
        $('greeting').textContent = `Good ${part}${this.settings.userName ? `, ${this.settings.userName}` : ''}`;
    }

    // The same buttons as a Home controls card, for everything that is allowed.
    renderHomePanel() {
        if (!$('homePanel').hidden) this.fill($('homeBody'), CARD_TYPES.home.render({ options: {} }, this));
    }

    openPanel(id) {
        if (id === 'homePanel' && !this.data.ha) return;
        this.closeModals();
        $('quickHome').hidden = !this.data.ha;
        $('quickTimer').hidden = !this.cards.some((card) => card.type === 'timer');
        $(id).hidden = false;
        this.renderHomePanel();
    }

    // ---- Editing ----

    setEditing(on) {
        this.editing = on;
        document.body.classList.toggle('editing', on);
        if (on && this.page === 0) this.page = 1;
        this.render();
    }

    // Shows the change at once, then saves it. "keep" is a card to stay with.
    edit(cards, keep) {
        this.setCards(cards);
        if (keep) this.goTo(this.pageOf((card) => card.id === keep) || this.page);
        this.save();
    }

    // One request at a time; edits made meanwhile go out together afterwards.
    async save() {
        this.unsaved = true;
        if (this.saving) return;
        this.saving = true;
        while (this.unsaved) {
            this.unsaved = false;
            try {
                const response = await fetch('/api/cards', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(this.cards),
                });
                if (!response.ok) throw new Error((await response.json()).error);
            } catch (error) {
                console.error('Save failed:', error);
                this.toast('Could not save your cards');
            }
        }
        this.saving = false;
    }

    findCard(id) {
        return this.cards.find((card) => card.id === id);
    }

    moveCard(id, direction) {
        const from = this.cards.findIndex((card) => card.id === id);
        const to = from + direction;
        if (to < 0 || to >= this.cards.length) return;
        const cards = [...this.cards];
        [cards[from], cards[to]] = [cards[to], cards[from]];
        this.edit(cards, id);
    }

    changeCard(id, change) {
        this.edit(this.cards.map((card) => (card.id === id ? { ...card, ...change } : card)), id);
    }

    removeCard(id) {
        const before = this.cards;
        const { title, type } = this.findCard(id);
        this.edit(before.filter((card) => card.id !== id));
        this.toast(`Removed ${title || CARD_TYPES[type]?.name || 'card'}`, () => this.edit(before, id));
    }

    openPicker() {
        this.openSheet('Add a card', `<div class="picker">${Object.entries(CARD_TYPES).map(([type, { name, icon: symbol, about, once, setup }]) => {
            const added = once && this.cards.some((card) => card.type === type);
            return `<button data-add="${type}" ${added ? 'disabled' : ''}>${icon(symbol)}
                <span><strong>${name}</strong><small>${added ? 'Already added' : setup?.(this) || about}</small></span></button>`;
        }).join('')}</div>`, 'wide');
    }

    addCard(type) {
        // randomUUID needs HTTPS or localhost, and this may be opened over the network.
        const id = `${type}-${Math.random().toString(36).slice(2, 10)}`;
        this.edit([...this.cards, { id, type, size: CARD_TYPES[type].sizes[0], title: '', options: {} }], id);
        this.openEditor(id);
    }

    openEditor(id) {
        const card = this.findCard(id);
        const type = CARD_TYPES[card.type] || { name: card.type, sizes: [card.size] };
        const segment = (field, choices, selected) => `<div class="segments">${Object.entries(choices).map(([value, label]) =>
            `<button data-field="${field}" data-value="${escapeHtml(value)}" class="${value === selected ? 'on' : ''}">${escapeHtml(label)}</button>`).join('')}</div>`;

        const fields = (type.fields || []).map(({ name, label, kind, choices, only }) => {
            const value = card.options[name];
            if (kind === 'choice') return `<label>${label}</label>${segment(name, choices, value || Object.keys(choices)[0])}`;
            if (kind === 'text') return `<label>${label}<textarea data-field="${name}" rows="3" maxlength="1000">${escapeHtml(value)}</textarea></label>`;
            const entities = (this.data.ha?.entities || []).filter((e) => only(e) || value?.includes(e.id));
            return `<label>${label}</label><div class="segments wrap">${entities.map((e) =>
                `<button data-entity="${escapeHtml(e.id)}" data-field="${name}" class="${value?.includes(e.id) ? 'on' : ''}">${escapeHtml(e.name)}</button>`).join('') || `<small>${this.data.ha?.online ? 'Nothing found. List some in HA_ENTITIES.' : 'Home Assistant is not connected.'}</small>`}</div>`;
        }).join('');

        // Opens beside the card, so changes are visible as they are made.
        const spot = this.pages[this.pageOf((c) => c.id === id) - 1].find((s) => s.card.id === id);
        const sizes = Object.fromEntries(Object.keys(SIZES).filter((size) => type.sizes.includes(size)).map((size) => [size, SIZE_NAMES[size]]));
        this.openSheet(type.name, `<label>Size</label>${segment('size', sizes, card.size)}${fields}
            <label>Title<input data-field="title" maxlength="60" placeholder="${escapeHtml(type.name)}" value="${escapeHtml(card.title)}"></label>
            <div class="row"><button class="danger" data-remove>${icon('trash')} Remove</button><button class="primary" data-close>Done</button></div>`,
        spot.x >= 2 ? 'side left' : 'side');
        this.editingId = id;
    }

    onEditorInput({ dataset, value }) {
        const card = this.findCard(this.editingId);
        const { field, entity } = dataset;
        if (!card || !field) return;
        let next = dataset.value ?? value;
        if (entity) {
            const picked = card.options[field] || [];
            next = picked.includes(entity) ? picked.filter((id) => id !== entity) : [...picked, entity];
        }
        this.changeCard(card.id, field === 'size' || field === 'title' ? { [field]: next } : { options: { ...card.options, [field]: next } });
        if (dataset.value !== undefined || entity) {
            const { scrollTop } = $('sheetBody');
            this.openEditor(card.id);
            $('sheetBody').scrollTop = scrollTop;
        }
    }

    // ---- Input ----

    bindEvents() {
        $('night').onclick = () => {
            this.nightOverride = false;
            this.checkNight();
        };
        $('flash').onclick = () => {
            this.stopFlash();
            if (this.timer.state.done) this.timer.reset();
        };
        $('settingsForm').onsubmit = (event) => { event.preventDefault(); this.saveSettings(); };

        const commands = {
            ambient: () => this.goTo(0),
            quick: () => this.openPanel('quickPanel'),
            home: () => this.openPanel('homePanel'),
            agenda: () => this.goTo(this.pageOf((card) => card.type === 'agenda') || 1),
            timer: () => this.goToType('timer'),
            music: () => this.goTo(this.pageOf((card) => card.type === 'music') || 1),
            playPause: () => this.playPause(),
            edit: () => this.setEditing(true),
            done: () => this.setEditing(false),
            add: () => this.openPicker(),
            settings: () => this.openSettings(),
            night: () => { this.nightOverride = true; this.checkNight(); },
            reload: () => location.reload(),
        };
        let pressed = null;
        document.addEventListener('click', (event) => {
            const { target } = event;
            // Pressed there too, so a page that moved up for the keyboard stays open.
            if (target.matches('.modal')) return target === pressed && this.closeModal(target);
            const card = target.closest('.card');
            if (card && this.editing) {
                const action = target.closest('[data-edit]')?.dataset.edit;
                if (action === 'earlier' || action === 'later') this.moveCard(card.dataset.id, action === 'later' ? 1 : -1);
                else this.openEditor(card.dataset.id);
                return;
            }
            const button = target.closest('button');
            if (!button) {
                if (target.closest('#ambient')) this.goTo(1);
                return;
            }
            const { command, add, close, remove, field, time, device, do: action } = button.dataset;
            if (command) { this.closeModals(); commands[command](); }
            else if (close !== undefined) this.closeModal(button.closest('.modal'));
            else if (time) this.pickTime(time);
            else if (device) { this.closeModals(); this.spotify('device', { id: device }); }
            else if (add) this.addCard(add);
            else if (remove !== undefined) { this.closeModals(); this.removeCard(this.editingId); }
            else if (field) this.onEditorInput(button);
            else if (action && card) {
                const item = this.findCard(card.dataset.id);
                CARD_TYPES[item.type].actions[action](button, item, this);
            } else if (action === 'call') this.callHa(button); // home panel
            else if (action === 'panel') this.openDevice(button.dataset.id);
            else if (action === 'device') this.deviceAction(button);
            else if (action === 'warmer') this.warmer(button.dataset);
            else if (action === 'day') this.pickForecast({ day: Number(button.dataset.day), hour: undefined });
            else if (action === 'hour') this.pickForecast({ hour: Number(button.dataset.hour) });
        });
        $('sheetBody').addEventListener('input', ({ target }) => this.onEditorInput(target));

        // Sideways drags the page along, up opens quick settings, down opens home
        // control. Lists that scroll keep their vertical drags (see touch-action
        // in the CSS).
        let start = null;
        let swipedAt = 0;
        document.addEventListener('pointerdown', (event) => {
            this.touchedAt = Date.now();
            pressed = event.target;
            const modal = event.target.closest('.modal');
            const panel = modal?.matches('.top, .bottom');
            start = this.night || !event.isPrimary || event.target.closest('#keyboard, #flash') || (modal && !panel) ? null
                : { x: event.clientX, y: event.clientY, at: Date.now(), panel };
        });
        document.addEventListener('pointermove', (event) => {
            if (!start || !event.isPrimary) return;
            const dx = event.clientX - start.x;
            const dy = event.clientY - start.y;
            if (!start.axis) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) < 12) return;
                start.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
                if (start.axis === 'x' && !start.panel) {
                    const direction = dx < 0 ? 1 : -1;
                    const page = this.neighbour(direction);
                    if (page === this.page) return;
                    // The touched card is about to move to another layer.
                    $('display').setPointerCapture(event.pointerId);
                    this.startMove(page, direction);
                    start.move = this.move;
                }
            }
            if (start.move) {
                if (start.move === this.move) this.dragMove(dx);
            } else if (!start.opened && Math.abs(dy) >= 50 && start.axis === 'y') {
                start.opened = true;
                if (start.panel) this.closeModals();
                else if (!this.editing) this.openPanel(dy < 0 ? 'quickPanel' : 'homePanel');
            }
        });
        const release = (event) => {
            if (!start || !event.isPrimary) return;
            const { axis, move, x, at } = start;
            start = null;
            if (axis) swipedAt = Date.now();
            if (!move || move !== this.move) return;
            const travelled = (x - event.clientX) * move.direction;
            const flicked = travelled > 30 && travelled / (Date.now() - at) > 0.3; // px per ms
            this.settleMove(event.type === 'pointerup' && (flicked || travelled > innerWidth / 4));
        };
        document.addEventListener('pointerup', release);
        document.addEventListener('pointercancel', release);
        // A swipe that ends on a button must not also press it.
        document.addEventListener('click', (event) => {
            if (Date.now() - swipedAt < 300) event.stopPropagation();
        }, true);

        document.addEventListener('keydown', (event) => {
            this.touchedAt = Date.now();
            if (event.key === 'Escape') this.closeModals();
            if (this.night || document.querySelector('.modal:not([hidden])')) return;
            if (event.key === 'ArrowLeft') this.step(-1);
            if (event.key === 'ArrowRight') this.step(1);
            if (event.key === 'ArrowUp') this.openPanel('quickPanel');
            if (event.key === 'ArrowDown') this.openPanel('homePanel');
        });
        window.addEventListener('resize', () => this.setCards(this.cards));
    }

    openSheet(title, html, style = '') {
        this.editingId = null;
        this.deviceId = null;
        this.liveHtml = null;
        $('sheet').className = `modal ${style}`;
        $('sheetTitle').textContent = title;
        $('sheetBody').innerHTML = html;
        $('sheet').hidden = false;
        this.keyboard.hide();
    }

    // The time wheels open on top of the settings, which stay open.
    closeModal(modal) {
        if (modal.id === 'wheelsPanel') modal.hidden = true;
        else this.closeModals();
    }

    closeModals() {
        for (const modal of document.querySelectorAll('.modal')) modal.hidden = true;
        this.keyboard.hide();
        // Emptied once they have slid away.
        clearTimeout(this.emptyTimer);
        this.emptyTimer = setTimeout(() => {
            if ($('sheet').hidden) $('sheetBody').replaceChildren();
            if ($('homePanel').hidden) this.fill($('homeBody'), '');
        }, MOVE_MS);
    }

    toast(message, undo) {
        clearTimeout(this.toastTimer);
        $('toastText').textContent = message;
        $('toastUndo').hidden = !undo;
        $('toastUndo').onclick = () => { $('toast').hidden = true; undo(); };
        $('toast').hidden = false;
        this.toastTimer = setTimeout(() => { $('toast').hidden = true; }, 7000);
    }

    // ---- Used by cards ----

    async callHa(button) {
        const { id, service } = button.dataset;
        button.classList.add('busy');
        await this.callService(id, service);
        button.classList.remove('busy');
    }

    async callService(id, service, data = {}) {
        try {
            const response = await fetch(`/api/ha/${id.split('.')[0]}/${service}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...data, entity_id: id }),
            });
            this.haError = response.ok ? '' : `Could not control ${this.data.ha?.entities.find((e) => e.id === id)?.name || id}.`;
        } catch {
            this.haError = 'The display server is not responding.';
        }
        this.render();
        return !this.haError;
    }

    // The panel for one thermostat or vacuum. It follows the device while open.
    openDevice(id) {
        const entity = this.findDevice(id);
        if (!entity) return;
        this.closeModals();
        this.haError = '';
        this.openLive(entity.name, () => deviceHtml(this.findDevice(id), this.data.ha, this.haError));
        this.deviceId = id;
    }

    // With the temperature being dialled in, until the thermostat reports it.
    findDevice(id) {
        const entity = this.data.ha?.entities.find((e) => e.id === id);
        const dialled = this.dialled?.id === id && entity?.climate;
        return dialled ? { ...entity, climate: { ...entity.climate, ...this.dialled.values } } : entity;
    }

    // Hour by hour, for the day picked. It moves on with the time while open.
    openForecast(day, hour) {
        if (!this.data.weather) return;
        this.forecast = { day, hour };
        this.openLive('Forecast', () => hourlyHtml(this.data.weather, this.forecast.day, this.forecast.hour), 'wide');
    }

    pickForecast(change) {
        Object.assign(this.forecast, change);
        this.renderLive();
    }

    // A sheet whose content is drawn again whenever new data arrives.
    openLive(title, html, style) {
        this.openSheet(title, '<div class="live"></div>', style);
        this.liveHtml = html;
        this.renderLive();
    }

    renderLive() {
        if (this.liveHtml && !$('sheet').hidden) this.fill($('sheetBody').firstElementChild, this.liveHtml());
    }

    // Several presses in a row become one request.
    warmer({ name, direction }) {
        const id = this.deviceId;
        const entity = this.findDevice(id);
        const values = { ...(this.dialled?.id === id && this.dialled.values), [name]: step(entity, name, Number(direction)) };
        if (this.dialled?.id === id) clearTimeout(this.dialled.timer);
        const dialled = { id, values };
        this.dialled = dialled;
        dialled.timer = setTimeout(async () => {
            const { low, high, target } = { ...entity.climate, ...values };
            const sent = await this.callService(id, 'set_temperature', name === 'target' ? { temperature: target } : { target_temp_low: low, target_temp_high: high });
            // Some thermostats take a few seconds to report the new setting.
            dialled.timer = setTimeout(() => this.forgetDialled(dialled), sent ? 6000 : 0);
        }, 800);
        this.renderLive();
    }

    forgetDialled(dialled) {
        if (this.dialled !== dialled) return;
        clearTimeout(dialled?.timer);
        this.dialled = null;
        this.render();
    }

    async deviceAction(button) {
        const { service, body } = button.dataset;
        if (service === 'set_hvac_mode') this.forgetDialled(this.dialled); // it belonged to the old mode
        button.classList.add('busy');
        await this.callService(this.deviceId, service, body ? JSON.parse(body) : {});
        button.classList.remove('busy');
    }

    async spotify(action, options = {}) {
        try {
            const response = await fetch(`/api/spotify/${action}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(options),
            });
            this.musicError = response.ok ? '' : (await response.json()).error;
        } catch {
            this.musicError = 'The display server is not responding.';
        }
        if (this.musicError && this.page === 0) this.toast(this.musicError);
        this.render();
    }

    playPause() {
        this.spotify(this.data.spotify?.playing ? 'pause' : 'play');
    }

    async openDevices() {
        this.openSheet('Play on', '<p class="empty">Looking for devices...</p>');
        const open = $('sheetBody').firstElementChild;
        let html = '<p class="empty">Could not reach Spotify.</p>';
        try {
            const response = await fetch('/api/spotify/devices');
            if (response.ok) {
                html = (await response.json()).map((d) => `<button data-device="${escapeHtml(d.id)}" class="device ${d.active ? 'primary' : ''}">
                    ${icon('speaker')} <span>${escapeHtml(d.name)}</span></button>`).join('')
                    || '<p class="empty">No devices found. Open Spotify on your phone or speaker first.</p>';
            }
        } catch { /* shown below */ }
        if (open.isConnected) $('sheetBody').innerHTML = html;
    }

    showProgress(element) {
        const song = this.data.spotify;
        const bar = element.querySelector('.music-progress i');
        if (!bar || !song) return;
        const position = song.playing ? Date.now() - song.startedAt : song.position;
        bar.style.transform = `scaleX(${song.duration ? Math.min(1, position / song.duration) : 0})`;
    }

    // Once per hour, and only when a summary card is on screen.
    async loadSummary() {
        const key = `${new Date().toDateString()} ${new Date().getHours()} ${this.settings.userName}`;
        if (this.summaryKey === key) return;
        this.summaryKey = key;
        try {
            const response = await fetch(`/api/summary?name=${encodeURIComponent(this.settings.userName)}&${this.locationQuery()}`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            this.summary = (await response.json()).summary
                .replace(/^```(?:html)?|```$/gm, '')
                .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
        } catch (error) {
            console.error('Summary failed:', error);
            this.summary = '<p>Sorry, I couldn\'t generate your daily summary right now.</p>';
        }
        this.render();
    }

    // There is no speaker, so the whole screen blinks, once a second: faster
    // flashing can trigger seizures. An alarm nobody stopped stays on screen.
    flash(text, seconds) {
        this.stopFlash();
        $('flashText').textContent = text;
        $('flash').hidden = false;
        $('flash').classList.add('lit');
        let left = seconds * 2;
        this.flashTimer = setInterval(() => {
            $('flash').classList.toggle('lit');
            if (--left > 0) return;
            clearInterval(this.flashTimer);
            if (!this.timer.state.done) this.stopFlash();
        }, 500);
    }

    stopFlash() {
        clearInterval(this.flashTimer);
        $('flash').hidden = true;
    }

    onTimer({ label, text, running, done }) {
        $('nightNote').textContent = running || done ? `${label} ${text}` : '';
        if (done && !this.night && !this.editing) this.goToType('timer');
        else if (this.timer) this.render();
    }

    // ---- Photo: the background of every page, one image in memory at a time ----

    async rotatePhoto() {
        if (this.night || this.photoLoading || Date.now() - this.photoAt < PHOTO_MS - 1000) return;
        this.photoLoading = true;
        const scale = window.devicePixelRatio || 1;
        const params = new URLSearchParams({
            w: Math.round(innerWidth * scale),
            h: Math.round(innerHeight * scale),
            q: this.settings.photoQuery || 'nature landscape',
        });
        try {
            const response = await fetch(`/api/photo?${params}`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const credit = decodeURIComponent(response.headers.get('X-Photo-Credit') || '');
            const url = URL.createObjectURL(await response.blob());
            const image = new Image();
            image.src = url;
            try {
                await image.decode();
            } catch (error) {
                URL.revokeObjectURL(url);
                throw error;
            }
            if (this.night) return URL.revokeObjectURL(url);
            // Two photos exist only while one fades over the other.
            const old = [...$('photos').children];
            const oldUrl = this.photoUrl;
            this.photoUrl = url;
            $('photos').append(image);
            const fade = image.animate({ opacity: [0, 1] }, { duration: 1200, easing: 'ease-in-out' });
            fade.onfinish = () => {
                for (const photo of old) photo.remove();
                if (oldUrl) URL.revokeObjectURL(oldUrl);
            };
            $('photoCredit').textContent = credit && `Photo by ${credit} on Unsplash`;
            this.photoAt = Date.now();
        } catch (error) {
            console.error('Photo failed:', error); // tried again next minute
        } finally {
            this.photoLoading = false;
        }
    }

    clearPhoto() {
        $('photos').replaceChildren();
        $('photoCredit').textContent = '';
        if (this.photoUrl) URL.revokeObjectURL(this.photoUrl);
        this.photoUrl = null;
        this.photoAt = 0;
    }

    // ---- Settings ----

    openSettings() {
        const form = $('settingsForm').elements;
        for (const name of Object.keys(SETTINGS)) {
            if (form[name].type === 'checkbox') form[name].checked = this.settings[name];
            else form[name].value = this.settings[name];
        }
        this.showTimes();
        $('settingsModal').hidden = false;
    }

    showTimes() {
        for (const button of document.querySelectorAll('[data-time]')) {
            const name = button.dataset.time;
            const label = (time) => formatTime(new Date(`2000-01-01T${time}`));
            const own = $('settingsForm').elements[name].value;
            const preset = this.data.config[name];
            button.textContent = own ? label(own) : preset ? `${label(preset)} (.env)` : 'Off';
        }
    }

    pickTime(name) {
        const input = $('settingsForm').elements[name];
        const save = (value) => { input.value = value; this.showTimes(); };
        openWheels({
            title: name === 'nightStart' ? 'Night mode starts' : 'Night mode ends',
            columns: TIME_COLUMNS,
            selected: timeToWheels(input.value || this.data.config[name] || (name === 'nightStart' ? '22:00' : '07:00')),
            onSet: (wheels) => save(wheelsToTime(wheels)),
            reset: { label: this.data.config[name] ? 'Use .env' : 'Off', action: () => save('') },
        });
    }

    saveSettings() {
        const form = $('settingsForm').elements;
        const saved = {};
        for (const name of Object.keys(SETTINGS)) {
            saved[name] = form[name].type === 'checkbox' ? form[name].checked : form[name].value.trim();
        }
        localStorage.setItem('smartDisplaySettings', JSON.stringify(saved));
        const newPhotos = saved.photoQuery !== this.settings.photoQuery;
        this.settings = saved;
        this.closeModals();
        this.connect(); // the stream carries the location
        this.checkNight();
        if (newPhotos) {
            this.photoAt = 0;
            this.rotatePhoto();
        }
    }
}

document.documentElement.classList.toggle('kiosk', new URLSearchParams(location.search).has('kiosk'));
window.smartDisplay = new SmartDisplay();
