---
'relative-time-lite': patch
---

A live future timestamp steps down into the finer unit on time: "in 1 hour" at 61 minutes becomes "in 59 minutes" a minute and a half later instead of half an hour later, and "tomorrow" at 25 hours becomes "in 23 hours" an hour and a half later instead of thirteen hours later. Future calendar units (weeks, months, years) are checked hourly once their average-length estimate has passed, so they are never more than an hour late. Time zone formatters are kept for up to eight zones, dropping the oldest when a ninth arrives, so a list mixing zones no longer rebuilds one on every call.
