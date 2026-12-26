# JADOS paired journey replay

Drives journeys A1, A2, A3 and A5 to A8 (plan "01 · Audit and repair") twice from the same starting state: once
as a person through the UI, once as an agent through the scoped MCP route. Then it compares the
saved rows. It reports defects; it does not fix them.

## Run

```sh
node scripts/readiness/jados-journey.mjs --baseline            # one run
node scripts/readiness/jados-journey.mjs --baseline --runs 2   # two runs, and checks that they agree
pnpm exec vitest run tests/readiness                           # pure logic, no server needed
```

Needs: the local Supabase stack running, port 3000 free, `psql`, `mise`, and Playwright with Chromium in
`~/.cache/jados-readiness` (or `PLAYWRIGHT_MODULE`). Other flags: `--port`, `--seed`.
The port must be one the local auth config accepts as a redirect, which today is 3000.

Output: `docs/audit/jados-replay/<date>-baseline.md`, `.json`, and `.run2.json` with `--runs 2`.
Screenshots go to `~/Inbox/screenshots/jados-2026-12-12/lane-a/`.
Exit code: 0 finished (findings included), 2 nothing could run, 3 fixture rows were left behind.

## Safety

- Every backend, database and mail address must be plain http on loopback; anything else stops the run.
- The runner starts its own dev server with an allowlisted environment, so no production address and no
  model key reaches it. It refuses a port that already answers, because it cannot see that server's backend.
- Fixture accounts are `jados-a-…@example.test`. They are deleted with their rows before and after each run.
- Receipts hold no token, link, email address or id.

## Results

| Status | Meaning |
|---|---|
| PASS | The expected result was seen |
| FAIL | The step ran and the result was not the expected one |
| GAP | The app or the agent path has no such capability |
| BLOCKED | The step could not be carried out |

The seed fixes request ids and account names. Ids, timestamps and addresses are removed before two
runs are compared, and dates become offsets from the run's day (`D0`, `D+1`).

## Files

`jados-journey.mjs` runner · `.cases.mjs` A1, A2, A6 · `.shopping.mjs` A3 · `.training.mjs` A5 · `.health.mjs` A7 · `.community.mjs` A8 · `.ui.mjs` what a person does · `.agent.mjs` the MCP
client · `.stack.mjs` local stack, server and cleanup · `.lib.mjs` pure helpers.

A3 makes the list without a store, because the store search needs the network, and writes its kitchen item
straight into the local stack. Shop has no control that pins a food, so A2-H5 is a GAP.

A5 leaves the page and comes back instead of locking a screen. A real lock, background time and Apple
Health itself need the phone. The watch's record is a synthetic payload sent to the local import route.

A7 cannot ask about fatigue or coffee: that needs a model, so the step is BLOCKED. A8 checks that joining is
refused while the text check has no model, then writes its profiles, posts and foods straight into the
local stack. The viewer's foods are their own: the local stack has no food catalogue and the food world
stays closed, so the open world is not covered here.
