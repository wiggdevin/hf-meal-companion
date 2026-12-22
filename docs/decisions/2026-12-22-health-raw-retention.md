# Raw Apple Health steps and energy are kept for 400 days

Date: 2026-12-22. Status: in force.

## Rule
- `POST /api/health/ingest` skips a raw HealthKit `step_count`, `active_energy` or `basal_energy` reading that
  ended more than 400 days ago (`HEALTHKIT_BULK_WINDOW_DAYS`). It counts in `skipped`, never in `rejected`, so
  the phone moves on. Weight, sleep, heart readings and workouts have no age limit. Other sources are unchanged.
- The iPhone app sends steps and energy as hourly totals and starts 100 days before the first connection.
- The rule applies on arrival. Rows already stored stay, and a daily read that far back still shows them.

## Known limits
- If every reading in the last three days is deleted in Apple Health, the change arrives with the weekly full
  resend. If a type is emptied completely, Apple Health answers exactly as it does when access is off, so the last
  totals stay.
- Two sources can hold a total for one hour: a reconnected phone is a new source, and an account can have two
  phones. The larger total counts, once. So a reading deleted after a reconnect can still show through the old
  source's total until that source is revoked and its rows are gone.
- A phone zeroes only the hours it sent itself. After a reinstall it no longer knows which those were.
- A zero hides every raw reading in its hour, including one an older app build sent from a second phone.
- Shortcut and Health Auto Export rows are still added together when their times do not overlap, as before.
- One raw reading that crosses into an hour with a total is left out whole.

## Why
One account's first sync tried to upload years of raw readings, 2,000 at a time, and today's steps waited behind
them. Most stored rows of these types were older than 400 days. The longest window any screen or estimate asks for
is 90 days; 400 keeps a full year back for comparison.
