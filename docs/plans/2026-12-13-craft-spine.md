# Meal Companion internal prototype

The first proof is a lift logged on Train, saved once, and read back on the same local day after reload. Use one slice per Craft run. The first server projection reads saved plates and training. Production cutover requires separate work on generated meals, freshness and parity across Today, coach and MCP.

```mermaid
flowchart TD
  A[Pin base] --> B[Verify day read]
  B --> C[Build lift review]
  C --> D{Retry, reload and second account pass?}
  D -->|No| C
  D -->|Yes| E[Internal walkthrough]
  E --> F[Choose next slice]
```

## Pin base

Use the same Git history on both Macs. The Studio owns `feat/craft-spine`. The builder uses the sibling `hf-craft-builder` worktree on the Studio. Its `feat/craft-routines` branch starts at the handoff commit tagged locally as `craft-base-routines`. The MacBook checkout is a mirror. Run Craft from the MacBook desktop session to use its existing Claude Max sign-in. A plain SSH shell can incorrectly report that the account is signed out. Use the Studio build for edits. Craft Anything 0.7.0 opens the existing folder with the Meal Companion Opus backend. Run it with an allowlisted environment and no production environment files. Use the current High Frequency theme in DESIGN.md through existing components. Only original code and public product behavior are inputs.

```mermaid
flowchart LR
  subgraph Craft on Studio
    C[Craft project] --> L[feat/craft-routines]
  end
  subgraph Integration on Studio
    B[feat/craft-spine] -->|Pinned commit| C
    L -->|Reviewed source diff| B
    B --> T[Local test accounts]
  end
```

Check all tracked and untracked changes against the active slice. Stage only its allowed paths. Keep project state, env files, generated output, and dependencies on the machine that created them. Review the staged diff and verify the base is an ancestor. Commit the accepted source on the builder branch, inspect `git diff craft-base-routines...feat/craft-routines` and merge only the reviewed branch into the prototype worktree. Fast-forward the builder to the accepted code before starting a new slice. Mirror accepted commits to the MacBook by Git. A new slice gets a fresh base. Keep production deployment separate.

## Verify day read

The Studio runs a dedicated local Supabase project `hf-craft-spine` in `.work/craft`, API 57321, database 57322, Mailpit 57324. Use synthetic accounts only. Docker may publish these ports on all interfaces. Run the stack on a trusted machine and network. The local launcher uses the CLI status, checks that the app uses loopback URLs, and starts Next at 127.0.0.1:3524 with an allowlisted environment. Use Node 22 and the pinned pnpm, Docker, Python 3 and psql. Install with `pnpm install --frozen-lockfile`. From the isolated worktree with no local environment files, run these commands in order. The first start applies the repo migrations to a new stack. Run start again after adding routines. It installs the local-only routines table without clearing the demo. Restarting reuses its data. This procedure assumes that the migration set stays fixed for this slice.

```sh
python3 scripts/readiness/craft-prototype.py start
python3 scripts/readiness/craft-prototype.py test
python3 scripts/readiness/craft-prototype.py dev
```

Keep dev server output in the terminal or outside the worktree. Writing logs under the project coincided with a continuous refresh loop during the MacBook test.

Use the same address each time. A plan saved on localhost stays there if you open the numeric address instead. If the preview offers an update, finish your edits and choose Reload to pick up the latest controls.

The MacBook browser needs both the app on 3524 and the local Supabase API on 57321 for account setup and sync. If T3 already forwards 3524, run this from the MacBook while testing. Skip it if 57321 is already forwarded to this stack.

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:57321:127.0.0.1:57321 studio-ts
```

If T3 is not forwarding the app, add `-L 127.0.0.1:3524:127.0.0.1:3524` before `studio-ts`. Reconnect after a restart.

Open [local preview](http://localhost:3524/sign-in) in a dedicated browser profile and select **Open demo account**. The preview uses a shared synthetic account. Real Google and email sign-in are disabled here. On a new database the first sign-in can create the account and report an expired link. Return to the preview and select the button again. Skip profile setup to exercise the missing-target case. Verify Today opens, then visit [Train](http://localhost:3524/train), reload and open Routines. The integration tests use two other accounts. Run them again after importing changes.

The development-only `GET /api/prototype/day?date=YYYY-MM-DD` reads the signed-in account and requires its account header. Use `accountFetch` and `accountJson` with the current account handle. The requested date controls the target revision. Each training session belongs to the local date of its start in its recorded zone. The response includes the existing day preview and training summaries with stable session and set IDs and revisions. Re-read on demand and compare IDs and revisions before showing advice. This is a point-in-time comparison across separate reads. A server preview can leave a plate to the phone. Never fill that gap, turn unknown intake into zero, or infer a target from a workout.

Use two local accounts. A 04:00 UTC lift in Los Angeles belongs to the preceding local date. Retrying its finish with the same IDs produces one workout. The other date and account show none. A missing revision gives `needs_profile`. Reject a skipped integration suite as evidence. Preserve the one-live-session constraint and the current transaction that writes a finished session and its workout.

## Build lift review

Use the following prompt for the first Craft run.

> Build only the first slice in this existing Meal Companion checkout. Read AGENTS.md, DESIGN.md, the relevant training rows of docs/code-map.md and the local Next guide. Reuse the current Train screen, session storage, sync and authentication. Use Hevy's fast review and MacroFactor Workouts' explained progression as behavioral references. Use our own shared components, layout and wording. Work locally with installed packages. Keep Git operations, dependency changes, deployment, migrations and paid services outside this run.
>
> In the development build, let the owner of a finished, synced lift open a “Next time” action in SessionReview. Read the prototype day as described above. Match this session ID and rev and require the same owner, date and finished lift. Invalidate the result on session, revision or account change. On a changed or missing record, failed read or offline state, explain what is pending and allow a retry. No automatic reads on mount. Keep actual results unchanged.
>
> For this usability experiment use a simple, deterministic example rule. Per exercise, take the last completed, nonremoved set in session order. Support bilateral weighted sets with a positive load and unit, 1–99 reps and recorded effort. At effort 8 or lower, preview one extra rep with the same load. Above 8, preview the same reps and load. Show the reason and make incomplete, bodyweight or unilateral sets explicitly ineligible. These are prototype rules we chose. They do not describe a competitor's algorithm. A suggestion is advisory and never writes to an account.
>
> Writable paths are components/training/SessionReview.tsx, components/training/NextTime.tsx, lib/training/next-time.ts and tests/health/next-time.test.ts or .tsx. Use type-only imports for server types. Verify the pure rule, stale data, account changes, availability and failure states. Run the new tests, tests/health/training-client.test.ts, tests/design/inline-style.test.ts, and pnpm exec tsc --noEmit. Return the changed paths, exact results and pending checks. The Studio runs live database tests. Stop after this slice.

## Internal walkthrough

In the local app, sign in with a synthetic account. Open Train, start a lift, enter a Row at 20 kg, eight reps, effort seven. Complete, finish and wait for sync. Reopen after reload and request Next time. Expect nine reps at 20 kg with the original eight preserved. Correct the effort to nine and sync. Expect eight on the next read. Repeat offline, reconnect, and switch accounts. Check one landed workout and no leaked advice. Record each discrepancy with the commit, device, fixture, steps, expected and observed result. Review before inviting testers.

## Saved routines

Open Train → Routines → New routine. Name it Upper body. Add Row and Bench press, save, reload and start it. Enter eight reps of Row at 20 kg and six of Bench press at 25 kg. Finish and reload. Check the two completed first sets. Replace Bench press with Overhead press in the routine. Reload and start again. The new lift opens on Row, set 1, with Overhead press second. The first lift still shows Bench press.

Routine reads and saves need connectivity. Once loaded, a routine can start offline through the usual training queue. The new lift gets a snapshot of the name and exercises. Retrying a save keeps its ID and revision. A conflicting edit requires a fresh read. The `GET` and `POST` endpoints at `/api/prototype/routines` use the signed-in account and its header. Use 1–12 distinct exercises. Training history and nutrition targets stay independent.

### Phone check

In a temporary iPhone WebKit test app on iOS 27.0.1, the actual TrainingArea, device account handles and IndexedDB ran with synthetic responses. After A opened Next time, hold a second response, switch to B, release A’s response and verify no lift or advice appears. Switch back to A, fail a request and retry. The retry must show nine reps for the eight-rep Row at effort seven. This checked the device boundary. Live sign-in and database isolation are separate checks.

## Strength program walkthrough

Open Train → Strength program in the local preview. Choose two days and dumbbells. Review both days and save. Change a movement, decline the change and reload. Check that the original movement is back, no extra equipment appears and the account's nutrition targets are unchanged. Repeat with a saved swap. Start the first day offline and check the exercise order after reopening. Reconnect and finish the lift. Use Next time on the saved session to review progression.

The program belongs to the current account on this device. Starting a day copies its movements into a regular lift. Changes to the program leave that lift, saved routines, the separate training calendar and nutrition targets alone.

## Endurance walkthrough

Open Train → Endurance plan. Preview four weeks of running with a sample pace of 6:00 per km. Move the first long run to an empty day in its week, ease a steady session and save. Reopen and check both edits. Log an unusually slow run, then reload. The saved reference pace should still be 6:00 per km. Only an explicit plan change can change that pace.

Save a cycling plan and confirm the running plan stays intact. Choose **Start ride** on a cycling day or in Train now. Pause, resume, enter the distance and finish. Reopen Train and check that one ride has that distance. **Log ride** is for an earlier ride. For GPS, use **Start ride** in Craft Routes instead. Recording both creates two activities. The [phone preview](../../apple/CraftPreview/README.md) connects to the Studio demo. A ride must never be logged as a run. Neither plan changes the account's strength program or nutrition targets.

## Private route walkthrough

The local demo account is shared. Use sample data only. A file from a real walk can identify a home or workplace. Keep such files off the shared demo. This prototype uses an explicit JSON transfer between the separate CraftRoutes iPhone app and Train.

The local launcher's `start` creates a sample Apple Health source. It has no ingest credentials. Open Train → Private routes. Preview a sample, save it and reload. Import the identical sample again. Check that its workout ID and count stay the same. A changed file with the same identity must be refused. A pause splits the line and excludes the gap from the distance. Verify the second account cannot read the points.

The file has a stable recording ID or Apple workout UUID, source, sport, start and end instants, time zone and ordered segments of timestamped coordinates. A file can cover at most 24 hours, 128 segments and 10,000 points within 2 MiB. Each segment needs at least two points. A list or save response includes no coordinates.

On a physical iPhone, decline location permission on the first recording attempt. Check the app gives a recovery path without saving a workout. With permission, start a test recording, lock the screen during movement, unlock it, pause, move again, resume and finish. Verify points continued while locked and the paused interval was omitted. Discard any personal test route on the device. Record these results separately from simulator and fixture tests.

The recorder-only build in [the phone guide](../../apple/CraftRoutes/README.md) supports the GPS checks with a wildcard development profile. The full phone build needs HealthKit signing. A simulator build does not verify either physical check.

Soft-deleting an existing workout hides the points from the API and the owner’s database reads. They remain stored with the workout. Apple deletions that arrive before the first workout leave no record in the current ingest path. A later file can create an activity in that case.

## Private sharing walkthrough

Run the local launcher's `start` after updating. It adds three synthetic adult accounts with matching local profiles. The viewer and outsider start with setup complete. They have no nutrition targets. Switching accounts is easiest in separate browser profiles. Anyone with access to this demo can open all three accounts. Use synthetic data only.

As @craft_owner, open Train and preview a completed lift with Row for @craft_viewer. Decline and check the viewer sees nothing. Preview again and confirm. Only completed catalog movements appear. The lift title, notes, weights and times stay private. As the viewer, refresh, send kudos, copy the routine and edit it. Check the original lift stays unchanged. The outsider @craft_outside sees no card.

Try the sample private route. Its shared outline hides the first and last 250 m of travel and any return within 250 m of either endpoint. A route under 1 km has no outline. A recognizable shape may still reveal the route. Stop sharing, then refresh the viewer's feed and check the old card directly. The original is unavailable on a new read. A routine the viewer already copied remains theirs. Use **Find older or hidden shares** to withdraw a card missing from the 30 most recent entries, even after blocking someone or leaving the community. This list shows only card identifiers, newest first.

## Nutrition walkthrough

The launcher prepares a separate synthetic history on first start. Open **Open nutrition demo** from the local sign-in screen. No real health source or scheduled job is needed. The sample starts with 56 daily totals and scale readings. Each start fills missing days through yesterday while the proposal is pending. Existing food logs and weigh-ins stay intact. Today uses the demo account's own derived revision.

On Today, choose **Log what you ate** and search for Banana. Add one medium banana at 118 g, let it sync, then tap **Add note** on the logged item. Enter 100 in **Correct the amount (grams)** and tap **Correct**. Expect one entry at 89 kcal after a reload. Today's unfinished intake is excluded from the expenditure estimate.

On Train, open **Nutrition review**. Compare the current estimate with a 14-day food gap and a 28-day gap in both inputs. The simulations omit observations in memory. No missing day contributes zero calories, and neither simulation can change a target.

Return to the current view. **Use these** accepts a pending proposal. **Keep mine** rejects it. The original proposal is consumed by either decision and restarting the launcher preserves that decision. Only approval advances the target revision. Automated tests use separate sample accounts to exercise both outcomes.

## Local coach walkthrough

Open [Coach](http://localhost:3524/coach) in the local demo. Use the buttons or type **craft help** in Ask JADOS. This is a deterministic English demo. It uses no model credentials and saves no conversation. Unrecognized requests show examples. A reload clears the selection.

1. As the owner, finish two lifts with the same title and different sets. Ask **show my lifts**. Pick one by date and ID. **That lift** reads the same session again in its own time zone. **Show my lifts** starts a new selection. Try **that run** with a logged run and the sample route. The coach reads up to 20 recent finished sessions and 30 saved route summaries. It never needs private route points.
2. Ask **share that lift with @craft_viewer**. Decline and verify no card appears. Ask again and confirm. As the viewer, ask **show that shared card**. After the owner withdraws it in Train, **Check again** removes it. The outsider sees no card. Switch accounts with a preview open and check that it disappears.
3. Ask **make a two day dumbbell program**. Decline once and check the previous program in Train. Save on the second try. The change is local to this account on this browser. As the nutrition demo, ask **review my targets**. Only **Use these** can approve the proposal.

## Choose next slice

Each row is a separate follow-up brief. Use the existing authorization and write path. Run the stated check before expanding the scope.

| Reference and flow | Observable result | Check |
|---|---|---|
| [MacroFactor Workouts](https://macrofactor.com/workouts/) programs | Generate a plan from days and equipment. Swap a movement and review suggested progression. | A two-day dumbbell plan uses only available equipment. Decline a change and verify the original program and nutrition targets. |
| [Runna](https://www.runna.com/) endurance | Preview a run plan, move the long run and choose an easier session. Add cycling after running. | Reload the new schedule. An outlier alone leaves future paces intact. |
| [Strava](https://www.strava.com/features) recording | Attach a private track to an imported or recorded activity. Use Apple Health and our own recorder. | Replay an import twice. Verify one activity. Test denied permission, screen lock, pause and resume on a real iPhone before claiming GPS works. |
| [Strava map controls](https://support.strava.com/en-us/articles/15402012-how-do-i-edit-my-map-visibility-on-strava) and [Hevy social](https://www.hevyapp.com/features/social-features/) | Explicit sharing produces one activity card with a safe map, kudos and a routine copy when applicable. | Check owner, allowed viewer and outsider. Hide endpoints, suppress short routes, exclude private notes, revoke access and verify feed, direct read and agent. An edited routine copy leaves the source intact. |
| [MacroFactor Nutrition](https://macrofactor.com/macrofactors-algorithms-and-core-philosophy/) | Quick log and correct a food. Explain the estimate, gaps and proposed target through the current engine. | Replay complete, partial and stale histories. Missing intake remains unknown. Only approval changes the effective revision. |
| Shared agent actions | Resolve “that lift” and “that run” by reference through the same reads as the UI. | Use duplicate titles and switch accounts. Ask when ambiguous and confirm proposed program, sharing and target changes before applying. |
