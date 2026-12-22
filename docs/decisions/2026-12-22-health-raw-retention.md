# Raw Apple Health steps and energy are kept for 400 days

Date: 2026-12-22. Status: in force.

## Rule
- `POST /api/health/ingest` skips a raw HealthKit `step_count`, `active_energy` or `basal_energy` reading that
  ended more than 400 days ago (`HEALTHKIT_BULK_WINDOW_DAYS`). It counts in `skipped`, never in `rejected`, so
  the phone moves on. Weight, sleep, heart readings and workouts have no age limit. Other sources are unchanged.
- The iPhone app sends steps and energy as hourly totals and starts 100 days before the first connection.
- A daily read further back returns empty days for these three metrics.
- Rows already stored are not deleted by this rule.

## Why
One account's first sync tried to upload years of raw readings, 2,000 at a time, and today's steps waited behind
them. Most stored rows of these types were older than 400 days. The longest window any screen or estimate asks for
is 90 days; 400 keeps a full year back for comparison.
