const POMODORO = { work: 25, rest: 5 };

// Countdown and Pomodoro. Counts to a deadline, and only ticks while running.
export class Timer {
    // onAlarm(text, seconds) asks for the screen to flash.
    constructor(onChange, onAlarm) {
        Object.assign(this, { onChange, onAlarm });
        this.phase = null; // 'work' or 'rest' during a Pomodoro
        this.set(5);
    }

    get running() { return this.deadline !== null; }

    set(minutes) {
        this.stop();
        this.phase = null;
        this.length = this.remaining = minutes * 60000;
        this.emit();
    }

    startPomodoro(phase = 'work') {
        this.set(POMODORO[phase]);
        this.phase = phase;
        this.start();
    }

    start() {
        this.stop();
        this.deadline = Date.now() + this.remaining;
        this.interval = setInterval(() => this.tick(), 1000);
        this.emit();
    }

    // Also ends the alarm.
    stop() {
        if (this.deadline) this.remaining = Math.max(0, this.deadline - Date.now());
        clearInterval(this.interval);
        this.deadline = null;
        this.done = false;
    }

    toggle() {
        if (this.done) return this.reset();
        if (this.running) this.stop();
        else return this.start();
        this.emit();
    }

    add(minutes) {
        if (this.done) this.reset();
        this.remaining += minutes * 60000;
        if (this.deadline) this.deadline += minutes * 60000;
        this.emit();
    }

    reset() {
        this.stop();
        this.remaining = this.length;
        this.emit();
    }

    tick() {
        if (Date.now() < this.deadline) return this.emit();
        const { phase } = this;
        if (phase) {
            this.startPomodoro(phase === 'work' ? 'rest' : 'work');
            return this.onAlarm(phase === 'work' ? 'Time for a break' : 'Back to focus', 10);
        }
        this.stop();
        this.remaining = 0;
        this.done = true;
        this.emit();
        this.onAlarm('Time is up', 300);
    }

    emit() {
        const left = this.deadline ? this.deadline - Date.now() : this.remaining;
        const seconds = Math.max(0, Math.round(left / 1000));
        const pad = (n) => String(n).padStart(2, '0');
        this.state = {
            label: this.done ? 'Time is up' : { work: 'Focus', rest: 'Break' }[this.phase] || 'Timer',
            text: `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`,
            running: this.running,
            done: Boolean(this.done),
        };
        this.onChange(this.state);
    }
}
