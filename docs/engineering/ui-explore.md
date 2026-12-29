# Random exploration of the signed-in app

`pnpm test:explore` builds the app, signs fresh test accounts in and lets
[Bombadil](https://github.com/antithesishq/bombadil) (pinned 0.9.0) tap and type at random on each main
screen, at 390×844 and 1280×800, for 60 seconds each. After every step it checks the rules in
`tests/explore/jados.spec.ts`.

**It runs on this machine only.** It needs the local Supabase stack (`supabase start`) and port 3000 free.

- The database must answer on a loopback address or the run stops (`scripts/readiness/jados-journey.lib.mjs`).
- The app gets an allowlisted environment: no model, mail, push or shop keys.
- `scripts/readiness/loopback-only.mjs` makes the app server refuse every outside host and lists what it refused.
- The browser resolves `localhost` only.
- Accounts are `jados-a-…@example.test` fixtures, removed at the end.

| Need | Command |
|---|---|
| Every screen, both widths | `pnpm test:explore` |
| One screen | `pnpm test:explore --only /shop --width phone` |
| Reuse the last build | `pnpm test:explore --no-build` |
| Look at a run | `pnpm exec bombadil browser inspect --no-open .work/bombadil/<run>/<screen>-<width>/trace.jsonl` |
| List its states | `pnpm exec bombadil trace .work/bombadil/<run>/<screen>-<width>/trace.jsonl` |

Output goes to `.work/bombadil/<run>/` (git-ignored): one folder per screen with `trace.jsonl`, plus
`summary.json`. The trace is a binary file that holds the screenshots too; `pnpm exec bombadil trace
<file> --screenshots <folder>` writes them out. The exit code is 0 only when every run recorded states and broke no rule.

`summary.json` also lists, per screen, every answer of 400 or above the app's own server gave (`refused`).
A 5xx breaks the rule `no_request_fails`. The exceptions are the answers named in `SWITCHED_OFF`: the coach
with no model connected, and "Connect Oura" with no Oura client id. A 4xx is listed and judged by hand: random taps reach the request limits (429).

Not a CI check. A violation is judged, reproduced from its trace, and fixed with an ordinary deterministic
test. Sign out, account deletion and taps on the avoided food are left out of the exploration.
