/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRelativeTimeStore } from '../src/store';
import type { RelativeTimeStoreOptions } from '../src/types';

const NOW = new Date('2024-03-15T12:00:00.000Z');

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const setHidden = (hidden: boolean) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
    Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: hidden ? 'hidden' : 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));
};

describe('createRelativeTimeStore', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('formats before anything subscribes', () => {
        const store = createRelativeTimeStore(NOW.getTime() - 3 * HOUR, { locale: 'en' });

        expect(store.getSnapshot()).toBe('3 hours ago');
    });

    it('returns a stable snapshot until a tick moves it', () => {
        const store = createRelativeTimeStore(NOW.getTime() - 3 * HOUR, { locale: 'en' });
        const first = store.getSnapshot();

        vi.advanceTimersByTime(MINUTE);

        expect(store.getSnapshot()).toBe(first);
    });

    it('steps a future target down into minutes on time', () => {
        const store = createRelativeTimeStore(NOW.getTime() + 61 * MINUTE, { locale: 'en' });
        const unsubscribe = store.subscribe(() => {});

        expect(store.getSnapshot()).toBe('in 1 hour');

        vi.advanceTimersByTime(89_999);
        expect(store.getSnapshot()).toBe('in 1 hour');

        vi.advanceTimersByTime(2);
        expect(store.getSnapshot()).toBe('in 59 minutes');

        unsubscribe();
    });

    it('advances through units as time passes', () => {
        const store = createRelativeTimeStore(NOW.getTime(), { locale: 'en' });
        const listener = vi.fn();
        const unsubscribe = store.subscribe(listener);

        expect(store.getSnapshot()).toBe('now');

        vi.advanceTimersByTime(5000);
        expect(store.getSnapshot()).toBe('5 seconds ago');

        vi.advanceTimersByTime(MINUTE);
        expect(store.getSnapshot()).toBe('1 minute ago');

        vi.advanceTimersByTime(HOUR);
        expect(store.getSnapshot()).toBe('1 hour ago');

        vi.advanceTimersByTime(DAY);
        expect(store.getSnapshot()).toBe('yesterday');

        unsubscribe();
    });

    it('notifies only when the text actually changes', () => {
        const store = createRelativeTimeStore(NOW.getTime() - 3 * DAY, { locale: 'en' });
        const listener = vi.fn();
        const unsubscribe = store.subscribe(listener);

        listener.mockClear();

        vi.advanceTimersByTime(6 * HOUR);
        expect(listener).not.toHaveBeenCalled();
        expect(store.getSnapshot()).toBe('3 days ago');

        vi.advanceTimersByTime(20 * HOUR);
        expect(listener).toHaveBeenCalledTimes(1);
        expect(store.getSnapshot()).toBe('4 days ago');

        unsubscribe();
    });

    describe('pacing', () => {
        const delayFor = (offsetMs: number, options: RelativeTimeStoreOptions = {}) => {
            const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

            const store = createRelativeTimeStore(NOW.getTime() + offsetMs, {
                locale: 'en',
                ...options,
            });
            const stop = store.subscribe(() => {});
            const calls = setTimeoutSpy.mock.calls;
            const delay = calls[calls.length - 1]?.[1];

            stop();
            setTimeoutSpy.mockRestore();

            return delay;
        };

        it('sleeps until the displayed number is due to change, not on a grid', () => {
            // 0s reads "now" and turns into "1 second ago" half a second later.
            expect(delayFor(0)).toBe(500);
            // 5 minutes becomes 6 at five and a half.
            expect(delayFor(-5 * MINUTE)).toBe(30_000);
            // 3 hours has a full half hour to run, not the 30 minutes of a grid.
            expect(delayFor(-3 * HOUR - 20 * MINUTE)).toBe(10 * MINUTE);
            // 5 days does not need checking again for twelve hours.
            expect(delayFor(-5 * DAY)).toBe(12 * HOUR);
        });

        it('paces the future the same way it paces the past', () => {
            expect(delayFor(3 * HOUR + 20 * MINUTE)).toBe(50 * MINUTE + 1);
        });

        it('wakes a future target when it drops into the finer unit', () => {
            expect(delayFor(61 * MINUTE)).toBe(90_001);
            expect(delayFor(25 * HOUR)).toBe(90 * MINUTE + 1);
            expect(delayFor(61 * MINUTE, { rounding: 'floor' })).toBe(MINUTE + 1);
            expect(delayFor(61 * MINUTE, { minUnit: 'hour' })).toBe(31 * MINUTE + 1);
            expect(delayFor(70_000, { justNowSeconds: 65 })).toBe(5_001);
        });

        it('polls a future calendar crossing hourly once the estimate has passed it', () => {
            vi.setSystemTime(new Date('2024-02-01T00:00:00.000Z'));
            const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
            const store = createRelativeTimeStore(new Date('2024-03-01T12:00:00.000Z'), {
                locale: 'en',
            });
            const stop = store.subscribe(() => {});

            expect(store.getSnapshot()).toBe('next month');
            expect(setTimeoutSpy.mock.calls[setTimeoutSpy.mock.calls.length - 1]?.[1]).toBe(HOUR);

            stop();
            setTimeoutSpy.mockRestore();
        });

        it('closes in on a future calendar unit from the right side', () => {
            const delay = delayFor(40 * DAY);

            expect(delay).toBeGreaterThan(0);
            expect(delay).toBeLessThan(5 * DAY);
        });

        it('closes in on the crossing for units of no fixed length', () => {
            const delay = delayFor(-40 * DAY);

            expect(delay).toBeGreaterThan(DAY);
            expect(delay).toBeLessThan(30 * DAY);
        });

        it('waits out the "just now" window in one sleep', () => {
            expect(delayFor(-10_000, { justNowSeconds: 45 })).toBe(35_000);
        });

        it('sleeps a whole unit out of a truncated zero, on either side of now', () => {
            expect(delayFor(0, { rounding: 'floor' })).toBe(1000);
            expect(delayFor(400, { rounding: 'floor' })).toBe(1400);
            expect(delayFor(-400, { rounding: 'floor' })).toBe(600);
        });

        it('honours a fixed refresh interval when asked for one', () => {
            expect(delayFor(-5 * DAY, { refreshMs: 5_000 })).toBe(5_000);
        });

        it('holds a fixed refresh interval to the same floor as its own pacing', () => {
            expect(delayFor(-5 * DAY, { refreshMs: 0 })).toBe(250);
            expect(delayFor(-5 * DAY, { refreshMs: -1 })).toBe(250);
            expect(delayFor(-5 * DAY, { refreshMs: Number.NaN })).toBe(250);
        });

        it('keeps a calendar unit off the floor when its average-length estimate overshoots', () => {
            const delay = delayFor(-6210 * HOUR);

            expect(delay).toBeGreaterThan(HOUR);
            expect(delay).toBeLessThan(DAY);
        });

        it('paces a quarter like the other units of no fixed length', () => {
            const delay = delayFor(-400 * DAY, { maxUnit: 'quarter' });

            expect(delay).toBeGreaterThan(DAY);
            expect(delay).toBeLessThan(30 * DAY);
        });

        it('ignores a "just now" window that is not a positive number', () => {
            expect(delayFor(-10_000, { justNowSeconds: Number.NaN })).toBe(delayFor(-10_000));
            expect(delayFor(-10_000, { justNowSeconds: -45 })).toBe(delayFor(-10_000));
        });

        it('caps a very distant timestamp below the setTimeout overflow', () => {
            expect(delayFor(-40 * 365 * DAY)).toBeLessThanOrEqual(2_147_483_647);
        });
    });

    it('stops all timers on unsubscribe', () => {
        const store = createRelativeTimeStore(NOW.getTime(), { locale: 'en' });
        const unsubscribe = store.subscribe(() => {});

        expect(vi.getTimerCount()).toBe(1);

        unsubscribe();

        expect(vi.getTimerCount()).toBe(0);
    });

    it('keeps ticking while any listener remains', () => {
        const store = createRelativeTimeStore(NOW.getTime(), { locale: 'en' });
        const first = vi.fn();
        const second = vi.fn();
        const stopFirst = store.subscribe(first);
        const stopSecond = store.subscribe(second);

        stopFirst();
        vi.advanceTimersByTime(5000);

        expect(second).toHaveBeenCalled();
        expect(store.getSnapshot()).toBe('5 seconds ago');

        stopSecond();
        expect(vi.getTimerCount()).toBe(0);
    });

    describe('background tabs', () => {
        it('suspends updates while hidden and catches up on return', () => {
            const store = createRelativeTimeStore(NOW.getTime(), { locale: 'en' });
            const listener = vi.fn();
            const unsubscribe = store.subscribe(listener);

            setHidden(true);
            expect(vi.getTimerCount()).toBe(0);

            vi.advanceTimersByTime(2 * HOUR);
            listener.mockClear();

            setHidden(false);

            expect(listener).toHaveBeenCalledTimes(1);
            expect(store.getSnapshot()).toBe('2 hours ago');
            expect(vi.getTimerCount()).toBe(1);

            unsubscribe();
        });

        it('attaches one document listener for all stores and detaches with the last', () => {
            const add = vi.spyOn(document, 'addEventListener');
            const remove = vi.spyOn(document, 'removeEventListener');
            const addWindow = vi.spyOn(window, 'addEventListener');
            const removeWindow = vi.spyOn(window, 'removeEventListener');

            const a = createRelativeTimeStore(NOW.getTime(), { locale: 'en' });
            const b = createRelativeTimeStore(NOW.getTime(), { locale: 'en' });
            const stopA = a.subscribe(() => {});
            const stopB = b.subscribe(() => {});

            expect(add.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(1);
            expect(addWindow.mock.calls.filter(([type]) => type === 'focus')).toHaveLength(1);
            expect(addWindow.mock.calls.filter(([type]) => type === 'pageshow')).toHaveLength(1);

            stopA();
            expect(remove).not.toHaveBeenCalled();

            stopB();
            expect(remove.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(
                1
            );

            expect(removeWindow.mock.calls.filter(([type]) => type === 'focus')).toHaveLength(1);
            expect(removeWindow.mock.calls.filter(([type]) => type === 'pageshow')).toHaveLength(1);

            add.mockRestore();
            remove.mockRestore();
            addWindow.mockRestore();
            removeWindow.mockRestore();
        });
    });

    it('catches up on a window focus, for a timer a sleeping machine never fired', () => {
        const store = createRelativeTimeStore(NOW.getTime(), { locale: 'en' });
        const listener = vi.fn();
        const unsubscribe = store.subscribe(listener);

        vi.setSystemTime(NOW.getTime() + 3 * HOUR);
        expect(store.getSnapshot()).toBe('now');

        window.dispatchEvent(new Event('focus'));

        expect(store.getSnapshot()).toBe('3 hours ago');
        expect(listener).toHaveBeenCalled();

        unsubscribe();
    });

    it('catches up on a restore from the back/forward cache', () => {
        const store = createRelativeTimeStore(NOW.getTime(), { locale: 'en' });
        const unsubscribe = store.subscribe(() => {});

        vi.setSystemTime(NOW.getTime() + 2 * DAY);
        window.dispatchEvent(new Event('pageshow'));

        expect(store.getSnapshot()).toBe('2 days ago');

        unsubscribe();
    });

    it('leaves the window alone when visibility tracking is off', () => {
        const add = vi.spyOn(window, 'addEventListener');

        const store = createRelativeTimeStore(NOW.getTime(), {
            locale: 'en',
            trackVisibility: false,
        });
        const unsubscribe = store.subscribe(() => {});

        expect(add.mock.calls.filter(([type]) => type === 'focus')).toHaveLength(0);

        unsubscribe();
        add.mockRestore();
    });

    it('never schedules anything for a pinned `now`', () => {
        const store = createRelativeTimeStore(NOW.getTime() - HOUR, {
            locale: 'en',
            now: NOW.getTime(),
        });
        const listener = vi.fn();
        const unsubscribe = store.subscribe(listener);

        expect(store.getSnapshot()).toBe('1 hour ago');
        expect(vi.getTimerCount()).toBe(0);

        vi.advanceTimersByTime(5 * HOUR);

        expect(store.getSnapshot()).toBe('1 hour ago');
        expect(listener).not.toHaveBeenCalled();

        unsubscribe();
    });

    it('does not watch visibility for a pinned `now`, having no timer to suspend', () => {
        const add = vi.spyOn(document, 'addEventListener');

        const store = createRelativeTimeStore(NOW.getTime() - HOUR, {
            locale: 'en',
            now: NOW.getTime(),
        });
        const unsubscribe = store.subscribe(() => {});

        expect(add.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(0);

        unsubscribe();
        add.mockRestore();
    });

    it('leaves the document alone when visibility tracking is off', () => {
        const add = vi.spyOn(document, 'addEventListener');

        const store = createRelativeTimeStore(NOW.getTime(), {
            locale: 'en',
            trackVisibility: false,
        });
        const listener = vi.fn();
        const unsubscribe = store.subscribe(listener);

        expect(add.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(0);

        setHidden(true);
        vi.advanceTimersByTime(5000);

        expect(store.getSnapshot()).toBe('5 seconds ago');
        expect(listener).toHaveBeenCalled();

        setHidden(false);
        unsubscribe();
    });

    it('ticks on a fixed interval when given one', () => {
        const store = createRelativeTimeStore(NOW.getTime(), { locale: 'en', refreshMs: 10_000 });
        const listener = vi.fn();
        const unsubscribe = store.subscribe(listener);

        vi.advanceTimersByTime(9_000);
        expect(store.getSnapshot()).toBe('now');

        vi.advanceTimersByTime(1_000);
        expect(store.getSnapshot()).toBe('10 seconds ago');

        unsubscribe();
    });

    describe('getParts', () => {
        it('exposes the decision behind the text', () => {
            const store = createRelativeTimeStore(NOW.getTime() - 3 * HOUR, { locale: 'en' });

            expect(store.getParts()).toEqual({ value: -3, unit: 'hour', text: '3 hours ago' });
        });

        it('keeps one object identity until the text moves', () => {
            const store = createRelativeTimeStore(NOW.getTime() - 3 * DAY, { locale: 'en' });
            const unsubscribe = store.subscribe(() => {});

            const first = store.getParts();

            vi.advanceTimersByTime(6 * HOUR);
            expect(store.getParts()).toBe(first);

            vi.advanceTimersByTime(20 * HOUR);
            expect(store.getParts()).not.toBe(first);
            expect(store.getParts()).toEqual({ value: -4, unit: 'day', text: '4 days ago' });

            unsubscribe();
        });
    });

    it('collapses a fresh timestamp to "now" for the length of the just-now window', () => {
        const store = createRelativeTimeStore(NOW.getTime(), {
            locale: 'en',
            justNowSeconds: 45,
        });
        const unsubscribe = store.subscribe(() => {});

        vi.advanceTimersByTime(30_000);
        expect(store.getSnapshot()).toBe('now');

        vi.advanceTimersByTime(20_000);
        expect(store.getSnapshot()).toBe('50 seconds ago');

        unsubscribe();
    });

    it('rejects an invalid date at creation, not at first read', () => {
        expect(() => createRelativeTimeStore('not a date')).toThrow(TypeError);
    });
});

describe('unsubscribed reads', () => {
    it('re-reads the clock while nothing drives the ticks', () => {
        vi.useFakeTimers();

        const store = createRelativeTimeStore(Date.now());

        expect(store.getSnapshot()).toBe('now');

        vi.advanceTimersByTime(120_000);

        expect(store.getSnapshot()).toBe('2 minutes ago');
    });

    it('keeps one object identity until the words move', () => {
        vi.useFakeTimers();

        const store = createRelativeTimeStore(Date.now());
        const first = store.getParts();

        vi.advanceTimersByTime(100);

        expect(store.getParts()).toBe(first);

        vi.advanceTimersByTime(120_000);

        expect(store.getParts()).not.toBe(first);
        expect(store.getParts().text).toBe('2 minutes ago');
    });

    it('a pinned `now` stays frozen', () => {
        vi.useFakeTimers();

        const store = createRelativeTimeStore(Date.now(), { now: Date.now() });
        const first = store.getParts();

        vi.advanceTimersByTime(120_000);

        expect(store.getParts()).toBe(first);
        expect(store.getSnapshot()).toBe('now');
    });
});

describe('just-now pacing', () => {
    it('wakes once, at the end of the window, for a future target', () => {
        vi.useFakeTimers();

        const now = Date.now();
        const store = createRelativeTimeStore(now + 4000, {
            justNowSeconds: 5,
            justNowText: 'just now',
        });

        const texts: string[] = [];

        const unsubscribe = store.subscribe(() => texts.push(store.getSnapshot()));

        expect(store.getSnapshot()).toBe('just now');

        vi.advanceTimersByTime(8_999);

        expect(texts).toEqual([]);

        vi.advanceTimersByTime(1);

        expect(texts).toEqual(['5 seconds ago']);

        unsubscribe();
    });

    it('wakes at the end of the window for a past target', () => {
        vi.useFakeTimers();

        const store = createRelativeTimeStore(Date.now() - 2000, {
            justNowSeconds: 5,
            justNowText: 'just now',
        });

        const texts: string[] = [];

        const unsubscribe = store.subscribe(() => texts.push(store.getSnapshot()));

        vi.advanceTimersByTime(2_999);

        expect(texts).toEqual([]);

        vi.advanceTimersByTime(1);

        expect(texts).toEqual(['5 seconds ago']);

        unsubscribe();
    });
});

describe('one timer for the page', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('keeps a single timer however many stores are live', () => {
        const count = 50;
        const stores = Array.from({ length: count }, (_, index) =>
            createRelativeTimeStore(NOW.getTime() - index * MINUTE, { locale: 'en' })
        );
        const stops = stores.map(store => store.subscribe(() => {}));

        expect(vi.getTimerCount()).toBe(1);

        vi.advanceTimersByTime(31 * MINUTE);

        expect(stores[0]!.getSnapshot()).toBe('31 minutes ago');
        expect(stores[count - 1]!.getSnapshot()).toBe('1 hour ago');
        expect(vi.getTimerCount()).toBe(1);

        for (const stop of stops) stop();

        expect(vi.getTimerCount()).toBe(0);
    });

    it('wakes each store at its own deadline, and only at its own deadline', () => {
        const order: string[] = [];

        const stops = [DAY, MINUTE, HOUR].map(offset => {
            const store = createRelativeTimeStore(NOW.getTime() - offset, { locale: 'en' });

            return store.subscribe(() => order.push(store.getSnapshot()));
        });

        vi.advanceTimersByTime(90_000);

        // The minute has moved twice; the hour and the day are still hours off.
        expect(order).toEqual(['2 minutes ago', '3 minutes ago']);

        vi.advanceTimersByTime(29 * MINUTE);

        expect(order).toContain('2 hours ago');
        expect(order.filter(text => text.includes('day'))).toHaveLength(0);

        for (const stop of stops) stop();
    });

    it("drops one store's timer without disarming the others", () => {
        const near = createRelativeTimeStore(NOW.getTime(), { locale: 'en' });
        const far = createRelativeTimeStore(NOW.getTime() - 3 * HOUR, { locale: 'en' });

        const stopNear = near.subscribe(() => {});
        const stopFar = far.subscribe(() => {});

        stopNear();

        expect(vi.getTimerCount()).toBe(1);

        vi.advanceTimersByTime(31 * MINUTE);

        expect(far.getSnapshot()).toBe('4 hours ago');

        stopFar();
    });
});

describe('setDate', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('moves the store to another timestamp and re-paces it', () => {
        const store = createRelativeTimeStore(NOW.getTime() - 3 * HOUR, { locale: 'en' });
        const listener = vi.fn();
        const unsubscribe = store.subscribe(listener);

        store.setDate(NOW.getTime() - 10_000);

        expect(store.getSnapshot()).toBe('10 seconds ago');
        expect(listener).toHaveBeenCalledTimes(1);

        vi.advanceTimersByTime(1000);

        expect(store.getSnapshot()).toBe('11 seconds ago');

        unsubscribe();
    });

    it('says nothing when the words come out the same', () => {
        const store = createRelativeTimeStore(NOW.getTime() - 3 * HOUR, { locale: 'en' });
        const listener = vi.fn();
        const unsubscribe = store.subscribe(listener);

        store.setDate(NOW.getTime() - 3 * HOUR - MINUTE);

        expect(store.getSnapshot()).toBe('3 hours ago');
        expect(listener).not.toHaveBeenCalled();

        unsubscribe();
    });

    it('is a no-op for the timestamp already in place', () => {
        const store = createRelativeTimeStore(NOW.getTime() - 3 * HOUR, { locale: 'en' });
        const parts = store.getParts();

        store.setDate(new Date(NOW.getTime() - 3 * HOUR));

        expect(store.getParts()).toBe(parts);
    });

    it('rejects a date the platform cannot parse', () => {
        const store = createRelativeTimeStore(NOW.getTime(), { locale: 'en' });

        expect(() => store.setDate('not a date')).toThrow(TypeError);
    });

    it('re-reads on demand while nothing is subscribed', () => {
        const store = createRelativeTimeStore(NOW.getTime() - 3 * HOUR, { locale: 'en' });

        expect(store.getSnapshot()).toBe('3 hours ago');

        store.setDate(NOW.getTime() - DAY);

        expect(store.getSnapshot()).toBe('yesterday');
        expect(vi.getTimerCount()).toBe(0);
    });
});

describe('setOptions', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('replaces the option set and notifies once', () => {
        const store = createRelativeTimeStore(NOW.getTime() - 3 * HOUR, { locale: 'en' });
        const listener = vi.fn();
        const unsubscribe = store.subscribe(listener);

        store.setOptions({ locale: 'ru' });

        expect(store.getSnapshot()).toBe('3 часа назад');
        expect(listener).toHaveBeenCalledTimes(1);

        unsubscribe();
    });

    it('keeps every subscription across the change', () => {
        const store = createRelativeTimeStore(NOW.getTime(), { locale: 'en' });
        const listener = vi.fn();
        const unsubscribe = store.subscribe(listener);

        store.setOptions({ locale: 'en', style: 'short' });
        listener.mockClear();

        vi.advanceTimersByTime(5000);

        expect(listener).toHaveBeenCalled();
        expect(store.getSnapshot()).toBe('5 sec. ago');

        unsubscribe();
    });

    it('re-paces on the new options', () => {
        const store = createRelativeTimeStore(NOW.getTime(), { locale: 'en' });
        const unsubscribe = store.subscribe(() => {});

        store.setOptions({ locale: 'en', refreshMs: 10_000 });

        vi.advanceTimersByTime(9_000);
        expect(store.getSnapshot()).toBe('now');

        vi.advanceTimersByTime(1_000);
        expect(store.getSnapshot()).toBe('10 seconds ago');

        unsubscribe();
    });

    it('stops watching and scheduling once `now` is pinned, and starts again when it is not', () => {
        const store = createRelativeTimeStore(NOW.getTime(), { locale: 'en' });
        const unsubscribe = store.subscribe(() => {});

        store.setOptions({ locale: 'en', now: NOW.getTime() - 5 * MINUTE });

        expect(store.getSnapshot()).toBe('in 5 minutes');
        expect(vi.getTimerCount()).toBe(0);

        vi.advanceTimersByTime(HOUR);
        expect(store.getSnapshot()).toBe('in 5 minutes');

        store.setOptions({ locale: 'en' });

        expect(store.getSnapshot()).toBe('1 hour ago');
        expect(vi.getTimerCount()).toBe(1);

        unsubscribe();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('suspends on visibility again after visibility tracking is turned back on', () => {
        const store = createRelativeTimeStore(NOW.getTime(), {
            locale: 'en',
            trackVisibility: false,
        });
        const unsubscribe = store.subscribe(() => {});

        store.setOptions({ locale: 'en' });

        setHidden(true);
        expect(vi.getTimerCount()).toBe(0);

        setHidden(false);
        unsubscribe();
    });
});
