# relative-time-lite

## 1.5.2

### Patch Changes

- 7c4ea5e: The development toolchain moves to Vitest 5, tsup 9, size-limit 14 and Changesets 3, with minor updates across ESLint, Prettier and typescript-eslint. TypeScript stays on 6.0 because typescript-eslint does not support 6.1 and later yet.
  
  npm audit reports no vulnerabilities.

## 1.5.1

### Patch Changes

- c5e01d7: A live future timestamp steps down into the finer unit on time: "in 1 hour" at 61 minutes becomes "in 59 minutes" a minute and a half later instead of half an hour later, and "tomorrow" at 25 hours becomes "in 23 hours" an hour and a half later instead of thirteen hours later. Future calendar units (weeks, months, years) are checked hourly once their average-length estimate has passed, so they are never more than an hour late. Time zone formatters are kept for up to eight zones, dropping the oldest when a ninth arrives, so a list mixing zones no longer rebuilds one on every call.

## 1.5.0

### Minor Changes

- d3b9510: Hydration without a mismatch: `hydrationText`, `serverNow` and `<RelativeTimeProvider>`.

    - Both hooks take `hydrationText`, rendered by the server pass and the hydration pass; the live text arrives on the frame after. It is the cheapest answer to the clock moving between the two renders, and it puts nothing in the HTML to disagree about.
    - Both hooks take `serverNow`, the moment those two passes measure from, for markup that has to carry real words for a crawler. Neither option freezes the clock — `now` is still the one that does that.
    - New `<RelativeTimeProvider now={requestTime} hydrationText="…">` in `relative-time-lite/react` supplies either default to a subtree. A hook that names either option ignores the provider rather than merging with it, and `hydrationText` wins when a call names both.

    This retires the "server rendering" limitation the README documented.

    The React entry grows to 2.79 kB gzipped; the root entry is unchanged.

## 1.4.0

### Minor Changes

- dc2120b: A `timeZone` option and a `quarter` unit.

    - New `timeZone` option, accepted everywhere a distance is measured — `relativeTime`, `relativeTimeParts`, `selectUnit`, the store and both hooks. It names the IANA calendar that months, quarters and years are measured against, following that zone's offset and DST rules at each instant. Left out, the behaviour is unchanged: the runtime's own zone, which is the reader's in a browser. Passing the same zone on the server and the client removes the calendar half of the hydration mismatch the README used to document as a limitation.
    - `quarter` joins `RelativeTimeUnit`, between `month` and `year`. The unclamped ladder never picks it — it still steps from months straight to years — so it is reachable only by naming it in `minUnit` or `maxUnit`, and `maxUnit: 'quarter'` now says "4 quarters ago" where the ladder would have said "last year".

    `timeZone` costs about 200 B gzipped on every entry point, so the quoted sizes move: `selectUnit` alone to 909 B, `relativeTime` to 1.39 kB, the root entry to 2.38 kB, and the React entry to 2.67 kB. It reads the offset through `timeZoneName: 'longOffset'`, which wants Node 18+, Chrome 95+, Safari 15.4+ or Firefox 91+; nothing else in the package touches it.

## 1.3.0

### Minor Changes

- 2a4d712: One timer for the page, stores that can be moved, and wording of your own.

    - Every live store now shares a single `setTimeout`, always aimed at the earliest deadline any of them is waiting for. A feed of two hundred live timestamps arms one timer instead of two hundred; the pacing each store gets is unchanged.
    - `store.setDate(date)` and `store.setOptions(options)` point a store that is already subscribed at another timestamp or another option set. Both keep every subscription, re-pace the timer, and notify only if the text actually changed. `useRelativeTime` and `useRelativeTimeParts` use them: a changed date or option no longer tears down the store and re-subscribes.
    - New `format` option, everywhere a distance is formatted: `({ value, unit, date, now }) => string | undefined`. It is consulted first, and returning `undefined` hands the decision back to `justNowText` and then to `Intl.RelativeTimeFormat` — so it covers "yesterday at 14:00", a "just now" without a `justNowSeconds` window, or replacing the platform formatter outright.
    - A runtime without `Intl.RelativeTimeFormat` now throws a `TypeError` naming the package instead of failing inside the constructor.

## 1.2.1

### Patch Changes

- 7aec978: Fix a live store serving a frozen text to callers that read `getSnapshot()`/`getParts()` without subscribing: with no listeners there are no ticks to refresh it, so the reads now consult the clock themselves and keep the cached object only while the words are unchanged.

    Fix the just-now window waking early for a future timestamp: the window ends `justNowSeconds + diff` from now, not `justNowSeconds - |diff|`, so a target still ahead of now no longer costs a run of no-op ticks on the way out.

## 1.2.0

### Minor Changes

- cbe7dae: `justNowText` gives the `justNowSeconds` window its own wording ("just now") instead of leaving it to the locale's "now".

    Fixes: a `refreshMs` of `0`, a negative or a `NaN` one no longer re-arms the timer on every drain of the queue; a `justNowSeconds` that is not a positive number is ignored instead of skewing the pacing; a calendar unit whose average-length estimate reads as overdue sleeps a fraction of that unit rather than dropping to the 250 ms floor; live stores catch up on `focus` and `pageshow` as well as `visibilitychange`, so a timer a sleeping machine never fired cannot leave a stale timestamp on screen; and an unparsable date passed to the React hooks renders an empty string instead of throwing through the render.

## 1.1.0

### Minor Changes

- 68e67b0: Unit control, parts output, and a live updater that wakes when it has to

    **Unit options everywhere.** `relativeTime`, `relativeTimeParts`, `selectUnit`, the store and both hooks now take `minUnit`, `maxUnit`, `rounding` and `justNowSeconds`, so the ladder can be clamped at either end, truncated instead of rounded, or fronted with a flat "now" window.

    **`relativeTimeParts` and `useRelativeTimeParts`.** The formatted text together with the `value` and `unit` behind it, so markup that needs the decision — a `<time>` that falls back to an absolute date past a certain unit — no longer has to derive it twice. The store exposes the same thing as `getParts()`, and both keep one object identity until the words change.

    **Live timestamps now sleep to the edge, not to a grid.** Each tick is scheduled for the moment the displayed number is actually due to change: a "2 hours ago" wakes when it becomes three, where it used to check every half hour and could show the wrong hour for up to thirty minutes. Weeks, months and years have no fixed length, so those close in on the crossing instead, trading a handful of silent checks for never being late.

    **Store options.** `refreshMs` replaces the self-paced schedule with a fixed interval, and `trackVisibility: false` opts out of suspending on a hidden tab.

    **`useRelativeTime` accepts `null` and `undefined`,** rendering an empty string, so a timestamp that may not have arrived yet no longer forces a conditional hook. `useRelativeTimeParts` returns `null` for the same input, and TypeScript narrows that away when the date is certainly there.

    **Fixes.** A store with a pinned `now` no longer registers a `visibilitychange` watcher it can never use. The formatter cache evicts least-recently-used rather than oldest-first, so a hot locale survives a busy cache. `selectUnit` rejects non-finite timestamps with a `TypeError` instead of returning `NaN`, and its calendar-month correction is a single step rather than a loop.

## 1.0.1

### Patch Changes

- 83725c2: Reject an invalid `locale` consistently, whatever was formatted before it

    Two paths could quietly accept a locale the runtime should have rejected, so the
    same argument threw a `RangeError` or did not depending on call order and on
    which entry point it went through.

    - `useRelativeTime` reduced `locale` to a primitive by joining a fallback list
      with a comma, then split it back apart. A single tag containing a comma
      survived the round trip as a list, so `useRelativeTime(d, { locale: 'de,en' })`
      rendered German while `relativeTime(d, { locale: 'de,en' })` threw. The hook
      now keeps a lone tag and a list apart and matches the core exactly.
    - The formatter cache keyed `undefined`, `''`, `[]` and `['']` identically, so an
      empty tag returned the cached default formatter instead of throwing once
      anything had been formatted without a locale. Each distinct input now gets its
      own key; `undefined` and `[]` still share one, since both mean the runtime
      default.

    The `{ relativeTime }` bundle grows from 778 B to 795 B gzipped.

## 1.0.0

### Major Changes

- Initial release.
- `relativeTime()` on top of the platform's `Intl.RelativeTimeFormat`, with no bundled locale data.
- Calendar-correct unit selection: unequal month lengths, leap years and DST.
- Self-pacing auto-update store that suspends in background tabs.
- `relative-time-lite/react` — `useRelativeTime` via `useSyncExternalStore`.
- TypeScript support.
- Documentation.
