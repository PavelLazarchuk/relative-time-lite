import { formatAt, toMs } from './format';
import { cancel, schedule } from './schedule';
import { UNITS } from './selectUnit';
import type { ScheduledTask } from './schedule';
import type {
    DateInput,
    RelativeTimeParts,
    RelativeTimeResult,
    RelativeTimeStoreOptions,
    RelativeTimeUnit,
} from './types';

export interface RelativeTimeStore {
    subscribe: (listener: () => void) => () => void;
    getSnapshot: () => string;
    getParts: () => RelativeTimeResult;
    setDate: (date: DateInput) => void;
    setOptions: (options: RelativeTimeStoreOptions) => void;
}

const MIN_DELAY = 250;

const MAX_DELAY = 2_147_483_647;

const STEP: Record<RelativeTimeUnit, number> = {
    second: 1_000,
    minute: 60_000,
    hour: 3_600_000,
    day: 86_400_000,
    week: 604_800_000,
    month: 2_629_746_000,
    quarter: 7_889_238_000,
    year: 31_556_952_000,
};

const clamp = (ms: number) =>
    Number.isFinite(ms) ? Math.min(Math.max(ms, MIN_DELAY), MAX_DELAY) : MIN_DELAY;

const LIMIT = [60, 60, 24, 7, 4.348125, 12, 4];

/**
 * How long the current text is still going to be the right one.
 *
 * The displayed number changes when `diff` crosses the rounding edge below it:
 * halfway to the next value when rounding, the value itself when truncating.
 * For the fixed-length units that edge is exact — a "2 hours ago" sleeps until
 * the very moment it becomes "3 hours ago", not until the next slot on a
 * half-hourly grid.
 *
 * For a past target that edge doubles as the ladder's own boundary, since the
 * distance only grows and the switch to a coarser unit happens at the same
 * crossing. A future target shrinks towards now instead, so it also has to
 * wake when the distance drops below the bound of the finer unit — "in 1 hour"
 * at 61 minutes turns into "in 59 minutes" a minute and a half later, long
 * before the hour value itself would round down. Every one of those bounds is
 * exclusive on the way down, so a future wake-up lands a millisecond past it.
 *
 * Weeks, months, quarters and years have no fixed length, so the same
 * arithmetic on an average-length unit is an estimate rather than an edge.
 * Sleeping half of it converges on the crossing from below instead of risking
 * a late wake-up: a handful of no-op checks per transition, none of which
 * notifies anyone. Once the estimate has passed but the calendar has not, a
 * future target checks hourly, so it is never more than an hour late.
 */
function nextDelay(
    diff: number,
    { value, unit }: RelativeTimeParts,
    options: RelativeTimeStoreOptions
): number {
    const { rounding = 'round', justNowSeconds = 0, minUnit = 'second' } = options;
    const justNowMs = justNowSeconds * 1000;
    const floor = rounding === 'floor';

    // The window ends once the distance grows back to `justNowSeconds`, which is
    // `justNowMs + diff` away whichever side of now the target sits on: a target
    // still `diff` in the future has to reach now first, and only then drift out.
    if (Math.abs(diff) < justNowMs) return clamp(justNowMs + diff);

    const step = STEP[unit];
    const edge = floor ? (value > 0 ? value : value - 1) : value - 0.5;
    let delay = diff - edge * step;

    if (diff > 0) {
        const lo = UNITS.indexOf(minUnit);
        const index = UNITS.indexOf(unit);

        if (index > lo) {
            const finer = unit === 'year' && lo < 6 ? 5 : index - 1;
            const bound = (LIMIT[finer]! - (floor || finer === 4 ? 0 : 0.5)) * STEP[UNITS[finer]!];

            delay = Math.min(delay, diff - bound);
        }

        if (justNowMs > 0) delay = Math.min(delay, diff - justNowMs);
        if (diff - delay > 0) delay += 1;
    }

    if (step < STEP.week) return clamp(delay);

    return clamp(delay > 0 ? delay / 2 : diff > 0 ? STEP.hour : step / 64);
}

const watchers = new Set<() => void>();
let listening = false;

const notifyWatchers = () => {
    for (const watcher of [...watchers]) watcher();
};

const RESYNC_EVENTS = ['focus', 'pageshow'] as const;

const startListening = () => {
    if (listening) return;

    document.addEventListener('visibilitychange', notifyWatchers);

    const view = document.defaultView;

    if (view) for (const event of RESYNC_EVENTS) view.addEventListener(event, notifyWatchers);

    listening = true;
};

const stopListening = () => {
    if (!listening) return;

    document.removeEventListener('visibilitychange', notifyWatchers);

    const view = document.defaultView;

    if (view) for (const event of RESYNC_EVENTS) view.removeEventListener(event, notifyWatchers);

    listening = false;
};

/**
 * A live view of one timestamp: re-formats on its own schedule and notifies
 * only when the text actually changes.
 *
 * Each tick schedules the next one for the moment the text is due to change,
 * so a "5 seconds ago" wakes every second while a "3 days ago" sleeps for
 * twelve hours. Ticks are suspended while the tab is hidden and caught up on
 * return, on a window focus, and on a restore from the back/forward cache.
 *
 * Nothing is retained after the last unsubscribe: the timer is cleared and the
 * store is dropped by the caller. (A `WeakRef` around listeners was considered
 * and rejected: GC timing would decide when a visible timestamp stops
 * updating, which is worse than an explicit unsubscribe.)
 */
export function createRelativeTimeStore(
    date: DateInput,
    options: RelativeTimeStoreOptions = {}
): RelativeTimeStore {
    const listeners = new Set<() => void>();

    let opts = options;
    let target = toMs(date);
    let base = opts.now === undefined ? undefined : toMs(opts.now);
    let live = base === undefined;

    let current: RelativeTimeResult | undefined;
    let task: ScheduledTask | undefined;
    let watching = false;

    const hidden = () =>
        opts.trackVisibility !== false &&
        typeof document !== 'undefined' &&
        document.hidden === true;

    const stop = () => {
        cancel(task);
        task = undefined;
    };

    const scheduleNext = (diff: number, parts: RelativeTimeParts) => {
        stop();

        if (hidden()) return;

        const { refreshMs } = opts;

        task = schedule(
            tick,
            refreshMs === undefined ? nextDelay(diff, parts, opts) : clamp(refreshMs)
        );
    };

    function tick() {
        task = undefined;

        const now = base ?? Date.now();
        const result = formatAt(target, now, opts);

        if (live) scheduleNext(target - now, result);

        if (current?.text === result.text) return;

        const notify = current !== undefined;
        current = result;

        if (notify) for (const listener of [...listeners]) listener();
    }

    /**
     * While nothing is subscribed there are no ticks to keep `current` honest,
     * so a live store re-reads the clock on demand rather than serving the text
     * it happened to compute first. The cached object survives whenever the
     * words are unchanged, which is the identity `getParts` promises and the
     * stability `useSyncExternalStore` requires between a render and its
     * subscription.
     */
    const read = () => {
        if (current === undefined) return (current = formatAt(target, base ?? Date.now(), opts));

        if (live && !listeners.size) {
            const next = formatAt(target, Date.now(), opts);

            if (next.text !== current.text) current = next;
        }

        return current;
    };

    const resync = () => {
        if (hidden()) {
            stop();
        } else if (listeners.size) {
            tick();
        }
    };

    const syncWatcher = () => {
        const wanted =
            listeners.size > 0 &&
            live &&
            opts.trackVisibility !== false &&
            typeof document !== 'undefined';

        if (wanted === watching) return;

        watching = wanted;

        if (wanted) {
            watchers.add(resync);
            startListening();
        } else if (watchers.delete(resync) && !watchers.size) {
            stopListening();
        }
    };

    const reset = () => {
        stop();
        syncWatcher();

        const previous = current?.text;

        current = undefined;

        if (!listeners.size) return;

        tick();

        if (current!.text !== previous) for (const listener of [...listeners]) listener();
    };

    return {
        subscribe(listener) {
            listeners.add(listener);

            if (listeners.size === 1) {
                syncWatcher();
                tick();
            }

            return () => {
                listeners.delete(listener);

                if (listeners.size) return;

                stop();
                syncWatcher();
            };
        },

        getSnapshot() {
            return read().text;
        },

        getParts() {
            return read();
        },

        setDate(next) {
            const ms = toMs(next);

            if (ms === target) return;

            target = ms;
            reset();
        },

        setOptions(next) {
            opts = next;
            base = next.now === undefined ? undefined : toMs(next.now);
            live = base === undefined;

            reset();
        },
    };
}
