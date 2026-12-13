# JADOS Round-3 Baseline Visual & Code Review

**Audit wave:** 01 · Audit and repair (Lane B)  
**Branch / commit baseline:** `feat/meal-companion-upgrade` at `90136a9`  
**Audit date:** 2026-12-12  

> **Verification boundary:** The supplied Round 3 baseline screenshots (`round-3/shots/{c,b,a,onboarding,agent,demos}-390.png` and `round-3/shots/strips/{demo-today,demo-basket,demo-plan,demo-swap,onboarding-1,onboarding-2}.png`) are **sample-data design references**, not proof of the live signed-in application. Each finding below cross-references the baseline visual against the current production React/CSS implementation on this branch.

---

## Summary Table

| ID | Surface | Severity | Category | Proposed Gate |
| --- | --- | --- | --- | --- |
| JB-001 | Community dock (`/community`) | S1 | Dock obstruction & missing persistent Dash | 02 |
| JB-002 | Today / primary routes bottom clearance | S1 | Dock clearance & overlay overlap | 02 |
| JB-003 | Today Pass card safe area | S2 | Safe-area / top-edge clipping | 02 |
| JB-004 | Today above-the-fold density | S1 | Too many controls before scroll | 02 |
| JB-005 | Today dual-UI stacking (`/`) | S2 | Duplicate Today surfaces on one route | 02 |
| JB-006 | Primary navigation (`TabCapsule`) | S1 | Legacy 4 destinations (`Today/Body/Foods/Settings`) | 02 |
| JB-007 | Persistent Dash entry (`AssistantField` & `AskDash`) | S2 | Sparkles icon at rest; `AskDash` leaves page & lacks backdrop dismiss | 02 / 03 |
| JB-008 | Community header actions (`CommunityTop`) | S2 | Duplicate DMs/Bell action handlers | 02 |
| JB-009 | Touch targets (`Nutrition`, `Widgets`, `Today`) | S2 | `<44px` target reset (`min-height: 0`) & mixed button chrome | 02 |
| JB-010 | Today numerals & `MacroRing` semantics | S2 | `.00` currency-like kcal formatting & `<svg>` missing `role="img"` | 02 / 06 |
| JB-011 | Community `Discover` masonry cards | S3 | Accessible button name omits dish/post title | 02 |
| JB-012 | Community `#feed-filters` ARIA roles | S3 | `role="tablist"` wraps `aria-pressed` chips instead of `role="tab"` | 02 |
| JB-013 | Nested cards & mixed elevation/themes | S2 | 3 visual idioms stacked on Today & Settings | 02 |
| JB-014 | Clipped text & hidden nutrition specs | S2 | `MacroRing` badge viewBox overflow; `RecipeArt`/`RecipeLabel` hidden & overlapping | 02 / 06 |
| JB-015 | Forgotten screens outside Round 3 | S2 | `/body`, `/foods`, `/week`, `/settings`, `/privacy`, `/sign-in` un-unified | 02 |
| JB-016 | Duplicate & fragmented Settings | S2 | Split Look vs Ground, duplicate Health & Profile triggers, static prototype link | 02 |
| JB-017 | Legacy redirects & orphaned routes | S3 | `/scan` vs `/log?mode=barcode` divergence; orphaned `/week` | 02 |
| JB-018 | `/sign-in` animated SVG wordmark (`Splash compact`) | S3 | Wordmark letters invisible/partial (`jad`) during staggered SVG launch animation | 02 |

---

## Detailed Findings

### JB-001 · Community hides the global dock, removes Dash, and floats a second dock over Discover cards
- **Severity:** S1
- **Baseline reference:** `c-390.png` §01, `b-390.png` §01, `a-390.png` §01 (Community)
- **Code evidence:** `app/jados.css:81-82`, `components/jados/CommunityTop.tsx:51-60`, `components/AppChrome.tsx:8`
- **Expected:** Once introduced, the four approved destinations (`Today`, `Shop`, `Train`, `Community`) and one persistent Dash entry remain fixed across every destination (Master Plan §02), and floating chrome does not cover interactive Discover card controls.
- **Actual:** `app/jados.css:81` executes `body:has(.community-top) .morphing-dock { display:none }`, hiding `TabBar` and its persistent Dash entry on `/community` for signed-in members. `CommunityTop` mounts a separate fixed 6-button `.jados .kit .dock` (`Home`, `Discover`, `Create`, `Saved`, `Private Today`, `Profile`) that omits Dash, Shop, Train, and Settings and floats directly over the upper masonry cards in the Community baseline (`c-390.png` §01).
- **Proposed gate:** 02

### JB-002 · Today `<main>` resets bottom padding to `--safe-bottom`, relying on `body` clearance and failing to hide dock for `DashPicker`
- **Severity:** S1
- **Baseline reference:** `c-390.png` §02 (Today), `c-390.png` §01 (Community)
- **Code evidence:** `app/jados.css:28,47,65`, `app/globals.css:329`, `app/page.tsx:1007-1009`, `components/dash/DashPicker.tsx:100`
- **Expected:** Primary routes provide explicit dock clearance (`>= 92px + safe-area-inset-bottom`) so bottom actions (`+ Add a meal`, `DayCompleteControl`, `ShoppingTodayCard`, Community opt-in submit button) cannot be obstructed by the 64px fixed dock (`bottom: safe + 12px`), and full-screen modal dialogs never leave the dock competing underneath.
- **Actual:** `app/jados.css:47` sets `main:has(.today-surface) { padding:0 15px var(--safe-bottom); max-width:448px }` and `.jados .todayScroll { padding-bottom:0 }` (`app/jados.css:28`). `app/page.tsx:1007` adds no bottom padding to `<main>`, leaving clearance dependent solely on `body` (`app/globals.css:329`). On `/community` before opt-in (`!isMember`), `.community-top` is absent so `main` has neither the `100px` rule from `app/jados.css:75` nor hidden dock, leaving the fixed dock over the viewport bottom. Additionally, `app/jados.css:65` hides `.morphing-dock` for `.pass-sheet[open]`, but not for `.dash-dialog[open]`.
- **Proposed gate:** 02

### JB-003 · Today notched Pass card assumes a 47px Dynamic Island inset and clips top edge at `safe-top: 0`
- **Severity:** S2
- **Baseline reference:** `c-390.png` §02, `b-390.png` §02, `a-390.png` §02
- **Code evidence:** `components/jados/Today.tsx:97-103`, `app/jados-kit.css:118-123`, `app/jados.css:36`
- **Expected:** Top hero controls sit cleanly inside the safe area across notched iPhones, non-notched phones, and desktop browsers without overlapping the status bar or clipping off the viewport top.
- **Actual:** `.passButton` is positioned at `top: -5px` (`app/jados-kit.css:122`) inside `.passArea` whose `margin-top` is `max(0px, calc(var(--safe) - 47px))` (`app/jados.css:36`). On standard web/mobile browsers where `--safe-top` is `0px`, the top 5px of the Pass button clips off the top edge of the viewport; in the Round 3 phone reference, the Dynamic Island sits directly inside the pass notch.
- **Proposed gate:** 02

### JB-004 · Today renders 10–12 interactive controls above the fold before scrolling
- **Severity:** S1
- **Baseline reference:** `c-390.png` §02 (Today), `strips/demo-today.png` frame 1
- **Code evidence:** `components/jados/Today.tsx:97-125`, `app/page.tsx:1014-1026`, `components/TabBar.tsx:184-198`
- **Expected:** Per Master Plan §What changes for a member: "Today has one primary action, a persistent way to ask Dash and at most two secondary suggestions before scrolling. Extra detail opens in context."
- **Actual:** Before scrolling on Today, the user is confronted with 10–12 interactive controls inside `TodaySurface` alone: (1) Profile avatar link, (2) Pass card button, (3) Live widgets bell, (4) `Log`, (5) `Scan` (when enabled), (6) `Cook`, (7) `Share`, (8) `Daily score` button, (9) `Next meal` button, (10) `Ask Dash` button, (11) `Water` tile button, and (12) `Day / Week / Month` range buttons — plus the 5-control global dock at the bottom. Even in `strips/demo-today.png`, Score, Nutrition ring, Water, 3 range buttons, Next meal, Context chip, and Ask Dash all crowd the first screen.
- **Proposed gate:** 02

### JB-005 · Today stacks two complete, overlapping Today interfaces on `/`
- **Severity:** S2
- **Baseline reference:** `c-390.png` §02 vs `app/page.tsx`
- **Code evidence:** `app/page.tsx:1014-1244`, `components/jados/Today.tsx:37-126`
- **Expected:** One cohesive Today hierarchy with no duplicated summaries, logs, or water controls.
- **Actual:** `app/page.tsx` renders the Round 3 `TodaySurface` (Calories left, Score, Next meal, MacroRing/tiles/Water, Meals logged) directly above `<details id="day-controls">` (which expands `TodayHeader`, `DayTypeToggle`, `Week`, and `DayCard` containing its own Calendar/Overview cockpit, macros, next meal, and `CupSlot` water control), followed by `CommunityEntryLink`, `DayNutrients` (a third macro breakdown), and `Your suggested meal plan` (`SlotCard`s + `LoggedExtraCard`s duplicating `MealRows`).
- **Proposed gate:** 02

### JB-006 · Global dock still ships legacy four destinations (`Today / Body / Foods / Settings`)
- **Severity:** S1
- **Baseline reference:** `strips/onboarding-2.png` frame 5 vs `components/dock/TabCapsule.tsx`
- **Code evidence:** `components/dock/TabCapsule.tsx:18-23`, `components/social/CommunityEntryLink.tsx:6-39`, `components/FoodsTabs.tsx:31-35`
- **Expected:** Approved JQ1 navigation (Master Plan §02): four fixed destinations (`Today`, `Shop`, `Train`, `Community`), with `Settings` moved into a consistent `Profile` action on every screen.
- **Actual:** `TabCapsule.tsx:18-23` defines `Today (/)`, `Body (/body)`, `Foods (/foods)`, `Settings (/settings)`. There are no `/shop` or `/train` routes; Shopping is nested under `/foods#shopping` behind `RECIPE_PLANNING_USER_IDS`; `/community` is absent from the dock and advertised via `CommunityEntryLink` cards duplicated across `/`, `/body`, and `/settings`; and the `Profile` avatar link (`Today.tsx:99`) exists only on Today.
- **Proposed gate:** 02

### JB-007 · Dock shows `<Sparkles />` at rest instead of Dash face; `AskDash` navigates away to `/coach` and lacks backdrop dismiss
- **Severity:** S2
- **Baseline reference:** `agent-390.png`, `demos-390.png`, `strips/demo-today.png` frames 1–5
- **Code evidence:** `components/dock/AssistantField.tsx:394-396`, `components/jados/AskDash.tsx:39,55-59`, `DESIGN.md:537`, `docs/design/jados-round-3-parity.md:23`
- **Expected:** One persistent Dash entry displaying the user's chosen companion face (never a spark logo), opening Dash contextually in place while preserving draft/subject, with consistent dialog dismissal.
- **Actual:**
  1. `AssistantField.tsx:394` renders `<Sparkles size={22} />` whenever `dockState.expression` is unset or `"idle"`, contradicting both `DESIGN.md` ("No ask field carries the spark logo") and `jados-round-3-parity.md` ("Confirm to refresh the dock, coach header and welcome art").
  2. `AskDash.tsx:55-59` queues text and navigates away via `<Link href="/coach">` instead of opening the contextual in-page `ChatOverlay`.
  3. `AskDash.tsx:39` `<dialog className="pass-sheet">` omits the backdrop click-to-dismiss handler that `Today.tsx:128` provides.
- **Proposed gate:** 02 / 03

### JB-008 · Community top bar maps both `DMs` (send icon) and `Community messages` (bell icon) to the same DMs sheet
- **Severity:** S2
- **Baseline reference:** `c-390.png` §01 (Community top header)
- **Code evidence:** `components/jados/CommunityTop.tsx:24-28`
- **Expected:** Distinct top-bar icons perform distinct actions; if notifications are unsupported, do not display a bell icon pretending to open notifications.
- **Actual:** Both `<button aria-label="DMs" onClick={messages}>` (paper-plane icon) and `<button aria-label="Community messages" onClick={messages}>` (bell icon) call the exact same `messages` prop (`setDmOpen(true)`).
- **Proposed gate:** 02

### JB-009 · JADOS CSS overrides reduce interactive touch targets below 44 px and mix button chrome in Today round actions
- **Severity:** S2
- **Baseline reference:** `c-390.png` §02 (Today)
- **Code evidence:** `app/jados.css:23,166,194`, `components/jados/Nutrition.tsx:46-48`, `components/jados/Today.tsx:109-114`, `components/today/LogNowButton.tsx:32-38`
- **Expected:** Every interactive tap target meets the ≥ 44 × 44 px design contract (`DESIGN.md` §Layout), and controls within one action row share consistent visual geometry.
- **Actual:**
  1. `app/jados.css:23` sets `.jados .kit .tiles button { display:block; min-height:0; text-align:left; width:100% }`, explicitly cancelling the `min-height: 44px` floor from `app/jados-kit.css:4` on the `Open water controls` button in `Nutrition.tsx:46`.
  2. `app/jados.css:194` similarly resets `.jados .kit .widget-sheet .pill .row { min-height:0 }`.
  3. `Today.tsx:109-114` places `LogNowButton` (a Tailwind pill with `border-hairline rounded-full px-4`) inside `.roundActions` alongside raw circular `<button>`/`<Link>` elements (`Scan`, `Cook`, `Share`) while `app/jados.css:166` overrides `height:auto; border:none`.
- **Proposed gate:** 02

### JB-010 · Currency-style `.00` calorie display and missing `role="img"` on `MacroRing` SVG
- **Severity:** S2
- **Baseline reference:** `c-390.png` §02 (`760.00` Calories left)
- **Code evidence:** `components/jados/Today.tsx:68-70,105-107`, `components/jados/Nutrition.tsx:13-14`, `components/jados/CartProgress.tsx:13`
- **Expected:** Calorie figures display whole-number nutrition units (no fake `.00` wallet cents), and informative inline `<svg>` charts carry `role="img"` alongside `aria-label` so assistive technology announces them reliably.
- **Actual:** `Today.tsx:68-70` formats calories with `minimumFractionDigits: 2, maximumFractionDigits: 2`, rendering `760.00` (a leftover from the wallet-pass visual reference). In `Nutrition.tsx:13-14`, `MacroRing`'s `<svg aria-label=…>` omits `role="img"` (unlike `CartProgress.tsx:13`).
- **Proposed gate:** 02 / 06

### JB-011 · Discover masonry card buttons expose only price or author name to screen readers
- **Severity:** S3
- **Baseline reference:** `c-390.png` §01 (Discover grid)
- **Code evidence:** `components/jados/Discover.tsx:23-29`
- **Expected:** Every interactive card control has an accessible name that identifies the dish or post it scrolls to.
- **Actual:** Each button renders `<img alt="" />` and `<span>$7.40</span>` (or author name when unpriced), giving screen readers an uninformative accessible name like `"$7.40"` with no recipe title or caption.
- **Proposed gate:** 02

### JB-012 · Community feed filter uses `role="tablist"` over `aria-pressed` `<Chip>` buttons
- **Severity:** S3
- **Baseline reference:** N/A (live Community workspace)
- **Code evidence:** `components/social/CommunityWorkspace.tsx:590-610`
- **Expected:** A `role="tablist"` container owns `role="tab"` children with `aria-selected` (or, for toggle chips, uses `role="group"`).
- **Actual:** `CommunityWorkspace.tsx:590` sets `role="tablist" aria-label="Feed filter"`, but renders `<Chip>` elements (`<button aria-pressed={selected}>`) without `role="tab"` or `aria-selected`, violating WAI-ARIA role ownership.
- **Proposed gate:** 02

### JB-013 · Nested cards and three conflicting visual systems stacked within a single scroll
- **Severity:** S2
- **Baseline reference:** `c-390.png` §02 (Today) vs `app/page.tsx` & `app/settings/page.tsx`
- **Code evidence:** `app/jados.css:49,138-162`, `components/jados/Today.tsx:95-126`, `app/page.tsx:1014-1222`, `app/settings/page.tsx:74-206`
- **Expected:** Consistent elevation hierarchy with alternating contrast steps (max 2 levels) and one cohesive look per screen (`DESIGN.md` §Elevation).
- **Actual:** On default White ground (`data-ground="white"`), Today renders a forced `#070708` `.today-surface` containing a white `.nutrition.light` card containing recessed `.tiles > div` sub-cards, immediately followed by light `.surface` cards, `CardFrame` overview blocks, and dark `.meal-card-in.matte` cards. Settings similarly alternates dark Round 3 panels (`CompanionPicker`, `Try Ask Dash`, `CommunityEntryLink`) with light `SettingsSection` cards, and `TargetsSection` nests `CaloriesCard`, `MacroList`, `Disclosure`, and `ProteinLockCard` inside one card.
- **Proposed gate:** 02

### JB-014 · Clipped text, SVG viewBox overflow in `MacroRing`, and `aria-hidden` recipe nutrition ticket
- **Severity:** S2
- **Baseline reference:** `onboarding-390.png`, `agent-390.png`, `c-390.png` §02 & §04
- **Code evidence:** `components/jados/Nutrition.tsx:13-26`, `components/jados/Recipe.tsx:16-41`, `app/jados-kit.css:231-234`, `components/jados/Today.tsx:105-107`
- **Expected:** Labels, percentage pills, and nutrition specs remain readable and unclipped at 320 px and 390 px, and nutrition readouts remain exposed to assistive tech.
- **Actual:**
  1. In `Nutrition.tsx:13-26`, `MacroRing` draws percentage badges (`rect x="-22" width="44"`) at radius `92` around center `(105, 105)` inside `viewBox="0 0 210 210"`. At horizontal angles (0°/180°), the outer edge reaches `105 + 92 + 22 = 219 > 210` (and `-9 < 0`), clipping badges at the SVG boundary.
  2. In `Recipe.tsx:16-41` (`c-390.png` §04), rotated `.bigType` intentionally crops letters and collides with the `JADOS / 07 RUN CLUB KITCHEN` tag at `left:54%; top:51%` on multi-word titles; both `RecipeArt` and the foil `RecipeLabel` (containing kcal/protein/carbs/fat) are marked `aria-hidden="true"`.
  3. In `onboarding-390.png` and `agent-390.png`, horizontal step/state pill strips clip mid-word at the right edge (`03 Training goa…`, `… Tl…`) without scroll affordance.
- **Proposed gate:** 02 / 06

### JB-015 · Core product screens have no Round-3 design parity and mix legacy layouts
- **Severity:** S2
- **Baseline reference:** `round-3/README.md`, `docs/design/jados-round-3-parity.md:17-18`
- **Code evidence:** `app/body/page.tsx`, `app/foods/page.tsx`, `app/week/page.tsx`, `app/settings/page.tsx`, `app/privacy/page.tsx`, `app/sign-in/page.tsx`
- **Expected:** Every reachable product surface adopts the simplified 4-destination architecture and unified JADOS design tokens before Gate 02 exit.
- **Actual:** `/body` (Health, Liquid Dynamic Nutrition, Exercise, Sleep, TDEE), `/foods` (Favorites, Avoids, Shopping, Pantry), `/week`, `/settings`, `/privacy`, and `/sign-in` have no Round 3 full-screen design and rely on retrofitted CSS selectors in `app/jados-surfaces.css`.
- **Proposed gate:** 02

### JB-016 · Duplicate and fragmented Settings controls, plus reachable static HTML prototype guides
- **Severity:** S2
- **Baseline reference:** `demos-390.png`, `onboarding-390.png`, `agent-390.png`
- **Code evidence:** `app/settings/page.tsx:75-79,83,92-96,117,183-185`, `public/jados/guide/{demos,onboarding,logos,agent}.html`, `app/body/page.tsx:82-85`
- **Expected:** One clear home per preference in Profile, with no dead prototype pages reachable from production Settings.
- **Actual:**
  1. Appearance is split between `CompanionPicker` (`Wildtype / Alloy / Voltage` look, line 75) and `BackgroundSection` (`White / Black` ground, line 185).
  2. Health sources (`HealthSourcesSheet`) can be opened from both `/settings` (`page.tsx:93`) and `/body` (`page.tsx:83`).
  3. Profile editing has two separate triggers in `/settings` (`AppProfileCard` line 83 and `TargetsSection` "Finish profile" line 117).
  4. `Try Ask Dash` (`app/settings/page.tsx:76`) navigates out of the Next.js app to static sample-data HTML pages in `public/jados/guide/demos.html` (which link to `onboarding.html`, `logos.html`, `agent.html`).
  5. Dead legacy `CompanionSection` (Sprout) remains imported and conditionally referenced behind `COMPANION_UI_ENABLED = false` (`app/settings/page.tsx:31,183`).
- **Proposed gate:** 02

### JB-017 · Divergent legacy deep links (`/scan` vs `/log?mode=barcode`) and orphaned `/week` route
- **Severity:** S3
- **Baseline reference:** N/A (route inventory)
- **Code evidence:** `app/scan/page.tsx:4`, `app/log/page.tsx:9`, `app/recipes/page.tsx:8`, `app/week/page.tsx:1-307`, `components/TabBar.tsx:116`
- **Expected:** Inbound links map cleanly and consistently to their new homes (Master Plan §02 Gate).
- **Actual:** `/scan` redirects to `/coach?open=scan` whereas `/log?mode=barcode` redirects to `/?log=barcode` (`ScanReadySheet`). `/week` remains a standalone primary route only discoverable inside `#day-controls` or Today's Pass modal, with no dock slot of its own.
- **Proposed gate:** 02

### JB-018 · `/sign-in` compact splash SVG wordmark renders missing or partial letters (`jad`) during staggered launch animation
- **Severity:** S3
- **Live capture evidence:** `~/Inbox/screenshots/jados-2026-12-12/lane-b/sign-in-320.png`, `sign-in-390.png`, `sign-in-1440.png`; `components/jados/FirstRun.tsx:23`, `public/dash/pounce.svg:1`
- **Expected:** On `/sign-in`, the JADOS brand wordmark is immediately legible on first paint rather than leaving an orphaned cat mark or truncated `"jad"` text while staggered letter keyframes run.
- **Actual:** `FirstRun.tsx:23` renders `/dash/pounce.svg` inside `Splash compact`, whose internal `<style>` hides all five letterforms (`opacity: 0`) until staggered delays complete (`166ms–551ms`). Headless captures at initial load caught only the cat mark at 390/1440 px and a partial `"jad"` at 320 px.
- **Proposed gate:** 02

---

## Live Signed-Out / Public Route Captures (Port 3524, Local Supabase Only)

Captured headless via `agent-browser` against `next dev --port 3524` started with an allowlisted `env -i` environment pointing strictly at local Supabase (`http://127.0.0.1:54321`, zero model/provider keys):

- `~/Inbox/screenshots/jados-2026-12-12/lane-b/sign-in-320.png` (320×844) — no horizontal overflow; form controls clear; caught `JB-018` partial `"jad"` wordmark mid-animation.
- `~/Inbox/screenshots/jados-2026-12-12/lane-b/sign-in-390.png` (390×844) — no horizontal overflow; caught `JB-018` missing wordmark letters on initial paint.
- `~/Inbox/screenshots/jados-2026-12-12/lane-b/sign-in-1440.png` (1440×900) — centered phone-width card; caught `JB-018`.
- `~/Inbox/screenshots/jados-2026-12-12/lane-b/privacy-320.png` (320×844) — clean single-column white cards on dark ground; zero clipping or horizontal overflow.
- `~/Inbox/screenshots/jados-2026-12-12/lane-b/privacy-390.png` (390×844) — clean layout; zero clipping.
- `~/Inbox/screenshots/jados-2026-12-12/lane-b/privacy-1440.png` (1440×900) — centered readable column.
- Signed-out `GET /` returned HTTP `307` redirect to `/sign-in` as expected.
