# JADOS Social Access Boundary Matrix & 07a/07b Audit

- **Date:** 2026-12-12
- **Lane:** Lane F (`01 Audit and repair` feeding `07a Access before publishing` and `07b Moderated interaction`)
- **Base commit:** `90136a9` (`feat/meal-companion-upgrade` worktree `t3/audit-social-access-boundaries`)
- **Companion machine-readable artifact:** [2026-12-12-boundary-matrix.json](2026-12-12-boundary-matrix.json)

## Inventory & Route Count Verification

Discovery command covering every community, social, care/accolade, media, background-job, lifecycle, and ops route under `app/api/`:

```sh
find app/api -type f -name 'route.ts' | grep -E '/(social|care|media|jobs/media-sweep|jobs/backup|account/delete|ops/metrics)/' | sort
```

- **Community-related & adjacent API route files found:** **26** (9 `social`, 10 `care`, 2 `media`, 2 `jobs`, 2 `account/delete`, 1 `ops/metrics`).
- **Matrix rows:** **35** (**31** HTTP route rows covering **26/26** route files + **4** background/storage/client/RPC paths: `recomputeFlexChips`, `signSocialMediaUrl`, `CommunityWorkspace`, `delete_account` RPC).
- **Additional check:** `grep -rnE "social|care_|accolade|flex_chip|profile_badges" lib/server/export*.ts lib/server/sync*.ts app/api/export/ app/api/sync/ app/api/jobs/` confirmed zero additional routes touch social or care tables.

## Subject Legend

| Code | Subject | Expected on Protected Community Routes |
| --- | --- | --- |
| **S1** | Consenting adult (`adult_verified=true`, valid DOB >= 18, `social_opted_in=true`, no `minor_under_18`, active profile) | `200/201` Allow |
| **S2** | Missing 18+ affirmation (`adult_verified=false` or absent `social_accounts` row, even with adult DOB) | `403 adult_required` |
| **S3** | Pre-birthday teen turning 18 later this year (`2008-12-13` on `2026-12-12`, including `?date=2026-12-13` spoof) | `403 adult_required` |
| **S4** | Exact 18th birthday boundary (`2008-12-12` on `2026-12-12`, with affirmation & opt-in) | `200/201` Allow |
| **S5** | Minor profile conflict (`minor_under_18` dietary profile with adult DOB/birth year, or minor `user_settings.birth_year`) | `403 adult_required` |
| **S6** | Missing exact birth date (`null`/empty, or `birth_year` only) | `403 adult_required` |
| **S7** | Social opt-out (`social_opted_in=false` despite adult verification) | `403 social_opt_in_required` (private setup/exit stays reachable) |
| **S8** | Another account's content (foreign conversationId, foreign `mediaPath`, `x-smc-account` mismatch) | `400/403/404/409` Deny, zero leakage |
| **S9** | Revoked / blocked membership (`is_active=false`, `is_adult=false`, or mutual `social.blocks`) | `403/404` Deny |
| **S10** | Stale client visibility after revocation (cached client feed, open sheets, 300s signed URLs) | Clear client state; no revoked content visible |

## Boundary Matrix (35 Rows × 10 Subjects)

### 1. Social API Routes (`app/api/social/**` — 9 files, 14 HTTP handlers)

| Row | Method & Path | File | Guard Used / Missing | S1 Adult | S2 No Affirm | S3 Pre-Bday | S4 Exact 18 | S5 Minor Conflict | S6 No DOB | S7 Opt-Out | S8 Other Acct | S9 Revoked/Blocked | S10 Stale Client |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R01 | `GET /api/social/profile` | `app/api/social/profile/route.ts` | `requireUser` + inline `isVerifiedAdult`; **MISSING** `adult_verified`, `social_opted_in`, `minor_under_18`, `birth_year` conflict | 200 | **FAIL JF-004a** (`adultVerified:true`, signs avatar) | 200 `false` (`?date=` spoofable) | 200 | **FAIL JF-004c** (`adultVerified:true`, writes badges) | 200 `false` | **FAIL JF-004b** (hydrates profile, signs avatar, writes badges) | 409 mismatch | 200 `hasProfile:false` if inactive | `no-store`; UI doesn't clear (JF-011) |
| R02 | `PUT /api/social/profile` | `app/api/social/profile/route.ts` | `requireUser` + inline `isVerifiedAdult`; **MISSING** `minor_under_18`, `birth_year` conflict, explicit affirmation, `is_active` check, server-only day, opt-out | 200 | **FAIL JF-005** (auto-verifies fallback DOB) | **FAIL JF-005d** (`?date=tomorrow` -> 200) | 200 | **FAIL JF-005a/b** (body DOB overrides minor -> 200) | 403 | GAP: hardcodes `social_opted_in:true` (no exit) | 409 handle/acct | **FAIL JF-005c** (overwrites `is_active:true`!) | `no-store` |
| R03 | `GET /api/social/profiles/[handle]` | `app/api/social/profiles/[handle]/route.ts` | `requireUser` → `requireAdultSocialUser` (**hardened**) → `assertSocialProfileReady` | 200 | 403 (**FIXED JF-001**) | 403 (**FIXED JF-006**) | 200 | 403 (**FIXED JF-003**) | 403 | 403 (**FIXED JF-002**) | 409 mismatch; allowlist only | 403 self (**FIXED JF-007**); 404 target | `no-store`; 300s media URL |
| R04 | `GET /api/social/feed` | `app/api/social/feed/route.ts` | `requireUser` → `requireAdultSocialUser` (**hardened**) → `assertSocialProfileReady` | 200 | 403 (**FIXED JF-001**) | 403 (**FIXED JF-006**) | 200 | 403 (**FIXED JF-003**) | 403 | 403 (**FIXED JF-002**) | 409 mismatch | 403 self (**FIXED JF-007**); blocked excluded | **FAIL JF-011** (UI keeps cached posts) |
| R05 | `GET /api/social/posts` | `app/api/social/posts/route.ts` | `requireUser` → `requireAdultSocialUser` (**hardened**) → `assertSocialProfileReady` | 200 | 403 (**FIXED JF-001**) | 403 (**FIXED JF-006**) | 200 | 403 (**FIXED JF-003**) | 403 | 403 (**FIXED JF-002**) | 409 mismatch | 403 self (**FIXED JF-007**); blocked excluded | `no-store`; 300s media URL |
| R06 | `POST /api/social/posts` | `app/api/social/posts/route.ts` | `requireUser` → `requireAdultSocialUser` (**hardened**) → `assertSocialProfileReady` | 201 | 403 (**FIXED JF-001**) | 403 (**FIXED JF-006**) | 201 | 403 (**FIXED JF-003**) | 403 | 403 (**FIXED JF-002**) | 400 foreign `mediaPath`; 409 | 403 self (**FIXED JF-007**) | `no-store` |
| R07 | `POST /api/social/posts/[id]/interact` | `app/api/social/posts/[id]/interact/route.ts` | `requireUser` → `requireAdultSocialUser` (**hardened**) → `assertSocialProfileReady` | 200 | 403 (**FIXED JF-001**) | 403 (**FIXED JF-006**) | 200 | 403 (**FIXED JF-003**) | 403 | 403 (**FIXED JF-002**) | 409 mismatch; D4 on clone | 403 self (**FIXED JF-007**); 404 blocked post | **FAIL JF-011a** (UI keeps posts on 403) |
| R08 | `GET /api/social/posts/[id]/comments` | `app/api/social/posts/[id]/comments/route.ts` | `requireUser` → `requireAdultSocialUser` (**hardened**); **MISSING 07b launch gate** | **FAIL JF-008a** (200 live) | 403 (**FIXED JF-001**) | 403 (**FIXED JF-006**) | **FAIL JF-008a** (200 live) | 403 (**FIXED JF-003**) | 403 | 403 (**FIXED JF-002**) | 409 mismatch; 404 blocked | 403 self (**FIXED JF-007**); 404 blocked | **FAIL JF-011b** (sheet stays open) |
| R09 | `POST /api/social/posts/[id]/comments` | `app/api/social/posts/[id]/comments/route.ts` | `requireUser` → `requireAdultSocialUser` (**hardened**); **MISSING 07b launch gate** | **FAIL JF-008a** (201 live) | 403 (**FIXED JF-001**) | 403 (**FIXED JF-006**) | **FAIL JF-008a** (201 live) | 403 (**FIXED JF-003**) | 403 | 403 (**FIXED JF-002**) | 409 mismatch; 404 blocked | 403 self (**FIXED JF-007**); 404 blocked | `no-store` |
| R10 | `GET /api/social/messages` | `app/api/social/messages/route.ts` | `requireUser` → `requireAdultSocialUser` (**hardened**); **MISSING 07b launch gate** | **FAIL JF-008b** (200 live) | 403 (**FIXED JF-001**) | 403 (**FIXED JF-006**) | **FAIL JF-008b** (200 live) | 403 (**FIXED JF-003**) | 403 | 403 (**FIXED JF-002**) | 404 foreign `conversationId` | 403 self/blocked; **FAIL JF-010b** inactive peer msgs | **FAIL JF-011** (sheet not gated) |
| R11 | `POST /api/social/messages` | `app/api/social/messages/route.ts` | `requireUser` → `requireAdultSocialUser` (**hardened**); **MISSING 07b launch gate** | **FAIL JF-008b** (201 live) | 403 (**FIXED JF-001**) | 403 (**FIXED JF-006**) | **FAIL JF-008b** (201 live) | 403 (**FIXED JF-003**) | 403 | 403 (**FIXED JF-002**) | 404 foreign `conversationId` | 403 self/blocked/minor peer; 404 inactive | `no-store` |
| R12 | `GET /api/social/circles` | `app/api/social/circles/route.ts` | `requireUser` → `requireAdultSocialUser` (**hardened**) → `assertSocialProfileReady` | 200 | 403 (**FIXED JF-001**) | 403 (**FIXED JF-006**) | 200 | 403 (**FIXED JF-003**) | 403 | 403 (**FIXED JF-002**) | 409 mismatch | 403 self (**FIXED JF-007**) | `no-store` |
| R13 | `POST /api/social/circles` | `app/api/social/circles/route.ts` | `requireUser` → `requireAdultSocialUser` (**hardened**) → `assertSocialProfileReady` | 200 | 403 (**FIXED JF-001**) | 403 (**FIXED JF-006**) | 200 | 403 (**FIXED JF-003**) | 403 | 403 (**FIXED JF-002**) | 409 mismatch | 403 self (**FIXED JF-007**) | `no-store` |
| R14 | `POST /api/social/media/upload-url` | `app/api/social/media/upload-url/route.ts` | `requireUser` → `requireAdultSocialUser` (**hardened**) → `assertSocialProfileReady` | 200 | 403 (**FIXED JF-001**) | 403 (**FIXED JF-006**) | 200 | 403 (**FIXED JF-003**) | 403 | 403 (**FIXED JF-002**) | 409 mismatch; server prefix | 403 self (**FIXED JF-007**) | Orphans never swept (JF-010) |

### 2. Care & Accolade Routes (`app/api/care/**` — 10 files, 10 HTTP handlers)

| Row | Method & Path | File | Guard Used / Missing | S1 Adult | S2 No Affirm | S3 Pre-Bday | S4 Exact 18 | S5 Minor Conflict | S6 No DOB | S7 Opt-Out | S8 Other Acct | S9 Revoked/Blocked | S10 Stale Client |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R15 | `GET /api/care/accolades` | `app/api/care/accolades/route.ts` | `requireUser` + RLS; **MISSING 07a accolade guard** | 200 | **FAIL JF-009a** (200) | **FAIL JF-009a** (200) | 200 | **FAIL JF-009a** (200) | **FAIL JF-009a** (200) | **FAIL JF-009a** (200) | 409 / RLS isolated | 200 (private) | `no-store` |
| R16 | `POST /api/care/accolades/seen` | `app/api/care/accolades/seen/route.ts` | `requireUser` + RPC; **MISSING 07a accolade guard** | 200 | **FAIL JF-009b** (200) | **FAIL JF-009b** (200) | 200 | **FAIL JF-009b** (200) | **FAIL JF-009b** (200) | **FAIL JF-009b** (200) | 409 / RPC isolated | 200 (private) | `no-store` |
| R17 | `GET /api/care/messages` | `app/api/care/messages/route.ts` | `requireUser` + RLS (private Sprout Care inbox, not social DMs) | 200 | 200 (private) | 200 (private) | 200 | 200 (private) | 200 (private) | 200 (private) | 409 / RLS isolated | 200 (private) | `no-store` |
| R18 | `POST /api/care/messages/[id]/read` | `app/api/care/messages/[id]/read/route.ts` | `requireUser` + RPC (private) | 200 | 200 (private) | 200 (private) | 200 | 200 (private) | 200 (private) | 200 (private) | `marked:false` / 409 | 200 (private) | `no-store` |
| R19 | `POST /api/care/messages/[id]/dismiss` | `app/api/care/messages/[id]/dismiss/route.ts` | `requireUser` + RPC (private) | 200 | 200 (private) | 200 (private) | 200 | 200 (private) | 200 (private) | 200 (private) | `marked:false` / 409 | 200 (private) | `no-store` |
| R20 | `GET /api/care/points` | `app/api/care/points/route.ts` | `requireUser` + RLS + RPC (private) | 200 | 200 (private) | 200 (private) | 200 | 200 (private) | 200 (private) | 200 (private) | 409 / RLS isolated | 200 (private) | `no-store` |
| R21 | `GET /api/care/shop` | `app/api/care/shop/route.ts` | `requireUser` + RLS (private) | 200 | 200 (private) | 200 (private) | 200 | 200 (private) | 200 (private) | 200 (private) | 409 / RLS isolated | 200 (private) | `no-store` |
| R22 | `POST /api/care/purchase` | `app/api/care/purchase/route.ts` | `requireUser` + RPC (private) | 200 | 200 (private) | 200 (private) | 200 | 200 (private) | 200 (private) | 200 (private) | 409 / RPC isolated | 200 (private) | `no-store` |
| R23 | `POST /api/care/equip` | `app/api/care/equip/route.ts` | `requireUser` + RPC (private) | 200 | 200 (private) | 200 (private) | 200 | 200 (private) | 200 (private) | 200 (private) | 409 / RPC isolated | 200 (private) | `no-store` |
| R24 | `GET /api/care/log-growth` | `app/api/care/log-growth/route.ts` | `requireUser` + RLS (private) | 200 | 200 (private) | 200 (private) | 200 | 200 (private) | 200 (private) | 200 (private) | 409 / RLS isolated | 200 (private) | `no-store` |

### 3. Private Media, Jobs, Lifecycle & Ops Routes (7 files, 7 rows)

| Row | Method & Path | File | Guard Used / Missing | S1 Adult | S2–S7 Non-Social Subjects | S8 Other Acct | S9 Revoked/Blocked | S10 Stale Client |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R25 | `POST /api/media/sign` | `app/api/media/sign/route.ts` | `requireUser` + `assertGeminiAttested` + `signUpload` (bucket `media`) | 200 | 200 (private capture) | 409 mismatch; server-built key | 200 (private) | ~2h signed upload TTL |
| R26 | `GET /api/media/thumbnail` | `app/api/media/thumbnail/route.ts` | `requireUser` + owner RLS + `ownedObjectKey` (no service role) | 200 | 200 (private plate photo) | 200 `{ url: null }` for foreign entry; 409 | 200 (private) | `private, no-store` (1h URL) |
| R27 | `GET\|POST /api/jobs/media-sweep` | `app/api/jobs/media-sweep/route.ts` | `CRON_SECRET` (`timingSafeEqual`) + `ownedObjectKey`; sweeps `media` only | 401 w/o cron | 401 w/o cron | `ownedObjectKey` bound | **GAP JF-010**: never sweeps `social-media` | Abandoned `social-media` persists |
| R28 | `GET\|POST /api/jobs/backup` | `app/api/jobs/backup/route.ts` | `CRON_SECRET` (`timingSafeEqual`); dumps `public.social_accounts`, `public.social_metric_consents`, `public.care_*` | 401 w/o cron | 401 w/o cron | Private `backups` bucket only | `social.*` omitted from backup | Ages out daily |
| R29 | `POST /api/account/delete` | `app/api/account/delete/route.ts` | `ACCOUNT_DELETION_ENABLED` + `requireUser` + `requireRecentSignIn` | 200 (private exit) | 200 (private exit reachable for all) | 409 mismatch; session `userId` only | **FAIL JF-010a**: leaves `social-media/<profileId>` files behind | `no-store`; orphaned files remain |
| R30 | `GET /api/account/delete/enabled` | `app/api/account/delete/enabled/route.ts` | `requireUser` | 200 | 200 (private exit flag) | 409 mismatch | 200 | `private, no-store` |
| R31 | `GET /api/ops/metrics` | `app/api/ops/metrics/route.ts` | `OPS_METRICS_TOKEN` (>=32 chars, `timingSafeEqual`); k>=5 suppression | 401/404 w/o token | 401/404 w/o token | Aggregate counts only; zero PII | 401/404 w/o token | `no-store` |

### 4. Background Work, Media Grants, Client State & Database RPC (4 rows)

| Row | Kind & Path | File | Guard Used / Missing | Key Boundary Findings |
| --- | --- | --- | --- | --- |
| BG01 | `BG recomputeFlexChips()` | `lib/server/flex-chips.ts` | Reads `social_metric_consents` only; **MISSING** caller 07a re-check & `RATE_HOLDS` check | **JF-004a/b/c** (triggered by `GET /api/social/profile` for opted-out/unverified/`minor_under_18`); **JF-010c** (publishes `weight_milestone` despite `eating_disorder` hold) |
| BG02 | `BG signSocialMediaUrl()` | `lib/server/social-store.ts` | 300s Supabase Storage signed URL (`social-media` bucket) | **JF-004a/b** (`GET /api/social/profile` signs `avatarUrl` when unverified/opted-out); already-issued URLs remain valid up to 300s post-revocation |
| UI01 | `UI CommunityWorkspace` | `components/social/CommunityWorkspace.tsx` | Clears state on sign-out (`onAccountGone`); **MISSING** 403 revocation cleanup & `isMember` gate on `CommentsSheet`/`MessagesSheet` | **JF-011a/b** (stale posts and open sheets stay visible in DOM after 403 revocation); **JF-008** (comments & DMs wired live) |
| DB01 | `SQL delete_account()` | `supabase/migrations/20261231230000_delete_account.sql` | `SECURITY DEFINER`, `service_role` only; cascades `auth.users` → `social.profiles` → `social.*` | DB cascade is sound; Storage `social-media/<publicProfileId>/` cleanup missing in `lib/server/account-delete.ts` (**JF-010a**) |

---

## 07b Launch-Restriction Exposure Register

Per `docs/plans/2026-12-12-jados-master-plan.md` §07b and `docs/plans/2026-12-11-meal-shopping-assist/06-safety-privacy.md` line 64: **"No DMs and no free-text comments at launch. The presence of routes does not clear them for release."**

| Surface | Method & Path | File | Current Gate | Status |
| --- | --- | --- | --- | --- |
| Free-text comments (read) | `GET /api/social/posts/[id]/comments` | `app/api/social/posts/[id]/comments/route.ts` | `requireUser` + `requireAdultSocialUser` + `assertSocialProfileReady` only — **NO launch flag** | **EXPOSED (S1 · JF-008a)** |
| Free-text comments (write) | `POST /api/social/posts/[id]/comments` | `app/api/social/posts/[id]/comments/route.ts` | `requireUser` + `requireAdultSocialUser` + `assertSocialProfileReady` + `moderateAndAuditText` (30/min) — **NO launch flag, NO staffed queue, NO cooldown** | **EXPOSED (S1 · JF-008a)** |
| Direct messages (read) | `GET /api/social/messages` | `app/api/social/messages/route.ts` | `requireUser` + `requireAdultSocialUser` + `assertSocialProfileReady` only — **NO launch flag**; also leaks deactivated-peer thread messages (**JF-010b**) | **EXPOSED (S1 · JF-008b)** |
| Direct messages (send) | `POST /api/social/messages` | `app/api/social/messages/route.ts` | `requireUser` + `requireAdultSocialUser` + `assertSocialProfileReady` + mutual block + `moderateAndAuditText` (30/min) — **NO launch flag, NO recipient opt-in, NO per-recipient cap, NO cooldown, NO suspension/appeal** | **EXPOSED (S1 · JF-008b)** |
| Community UI sheets | `/community` | `components/social/CommunityWorkspace.tsx`, `CommentsSheet.tsx`, `MessagesSheet.tsx` | Wired live for every adult member; `CommentsSheet` and `MessagesSheet` are not gated on `isMember` | **EXPOSED (S1 · JF-008 / JF-011)** |

---

## Containment Status & Proposals for Non-Owned Files

### Contained in Lane F (`lib/server/social-auth.ts`, `lib/social/adult.ts`)

1. **JF-001 (S1, FIXED in `e606447`):** `resolveVerifiedAdultBirthDate` now requires an explicit `social_accounts` row with `adult_verified === true` and a valid exact `adult_birth_date`; removed unverified `user_settings` fallback bypass.
2. **JF-002 (S1, FIXED in `2e0a30c`):** `requireAdultSocialUser` now requires `account.social_opted_in === true` before instantiating `adminClient()`, failing closed with `403 social_opt_in_required`.
3. **JF-003 (S1, FIXED in `9ac4801`):** Added `evaluateStrictAdultEligibility` in `lib/social/adult.ts` and wired `lib/server/social-auth.ts` to read `user_settings` and `user_dietary_profiles` via owner-scoped `client`, enforcing the stricter of exact DOB, `isMinorOn`, `user_settings.birth_year` agreement, and `minor_under_18` dietary profile (failing closed `403` on conflict and `503` on DB read error).
4. **JF-006 (S1, FIXED in `f4fe213`):** `requireAdultSocialUser` now resolves the authoritative account/server day without letting an untrusted `?date=` query parameter advance the reference date used for 18+ checks.
5. **JF-007 (S1, FIXED in `995f3be`):** `requireAdultSocialUser` now throws `403 adult_required` when `social.profiles.is_adult === false` instead of silently mutating `is_adult` back to `true`.

### Requires Route / UI / Job / Schema Changes (Executable `it.fails` Specs Added)

- **JF-004 (`app/api/social/profile/route.ts` `GET`):** Replace inline `isVerifiedAdult` check with `evaluateStrictAdultEligibility` (reading `user_settings` + `user_dietary_profiles` and using server-authoritative day). When ineligible or `social_opted_in !== true`, return private setup status `{ adultVerified, hasProfile: false, socialOptedIn: false, profile: null, avatarUrl: null, badges: [] }` WITHOUT calling `adminClient()`, hydrating `social.profiles`, signing `avatarUrl`, or invoking `recomputeFlexChips()`.
- **JF-005 (`app/api/social/profile/route.ts` `PUT`):**
  1. Require explicit `adultAffirmation: z.literal(true)` on initial verification and validate `birthDate` against `user_settings.birth_year` and `user_dietary_profiles` (`minor_under_18`), using server-authoritative day (never advancing via `?date=`).
  2. Query `social.profiles.is_active` and `is_adult` before upsert; if an existing profile has `is_active === false` or `is_adult === false`, throw `403 social_profile_inactive` / `403 adult_required` instead of overwriting `is_active: true`.
  3. Add a separate private opt-out / exit handler (e.g. `DELETE /api/social/profile` or `POST /api/social/profile/opt-out`) that sets `social_accounts.social_opted_in = false`, deactivates `social.profiles.is_active = false`, and deletes `social.profile_badges`.
- **JF-008 (`app/api/social/posts/[id]/comments/route.ts`, `app/api/social/messages/route.ts`, `components/social/*`):** Add fail-closed launch kill switches (`SOCIAL_COMMENTS_ENABLED === "1"`, `SOCIAL_DMS_ENABLED === "1"`, defaulting OFF -> `403 feature_disabled`) at the top of both route handlers and hide `CommentsSheet`/`MessagesSheet` entry points in UI until 07b moderation staffing, recipient opt-in, per-recipient volume caps, and cooldowns pass gate review.
- **JF-009 (`app/api/care/accolades/route.ts`, `app/api/care/accolades/seen/route.ts`):** Lead/product decision needed: either enforce 07a eligibility (`requireAdultSocialUser` or strict adult check) on `/api/care/accolades*`, or formally narrow 07a in the master plan to separate private non-weight Sprout Care accolades from 18+ weight/public accolades while gating `weight-milestone` strictly on 07a + `RATE_HOLDS`.
- **JF-010 (`lib/server/account-delete.ts`, `app/api/jobs/media-sweep/route.ts`, `lib/server/social-store.ts`, `lib/server/flex-chips.ts`):**
  1. In `deleteAccount`: look up `social.profiles.public_profile_id` before RPC delete and remove all objects under `social-media/<publicProfileId>/`.
  2. In `media-sweep`: track and sweep abandoned `social-media` uploads not referenced by any `social.posts` or `social.profiles.avatar_path`.
  3. In `listConversationMessages`: reject (`403`/`404`) when the peer's `social.profiles` row has `is_active !== true` or `is_adult !== true`.
  4. In `recomputeFlexChips` and `PUT /api/social/profile`: call `readTargetEligibility` and force-suppress/delete `weight_milestone` whenever `eligibility.holds.length > 0` (`RATE_HOLDS`, including `eating_disorder`).
  5. In `assertOwnedMediaPath`: enforce a strict 2-segment regex matching `lib/server/media.ts`'s `ownedObjectKey` (rejecting encoded segments and backslashes).
- **JF-011 (`components/social/CommunityWorkspace.tsx`):** Add a `clearSocialState()` helper invoked whenever `applySocialMe` receives `!adultVerified || !socialOptedIn || !hasProfile` OR any social API call rejects with HTTP `403` (`adult_required`, `social_opt_in_required`, `social_profile_inactive`). Gate `CommentsSheet` and `MessagesSheet` rendering on `isMember`.
