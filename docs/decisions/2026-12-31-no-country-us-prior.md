# Ruling 2026-12-31 — an account with no country starts from U.S. eating habits

Owner: Devin, by decision card in the project thread about meal recommendations.

## Why
With no country set, an account in the open food world had no population prior, so beef liver, bison, goat and catfish
came up as often as chicken. In 60 planned days, 79 of 120 lunches and dinners led with a food few people eat. With the
U.S. prior it was 7 of 120. Accounts from before the country question, and people who skipped it, all had this plan.

## What this permits
- No `country_code` (`null` or absent) reads the U.S. population prior, the same as `US`: `usesPrior` in
  `lib/foods/universe/prior.ts`.
- Any other country keeps the neutral prior, until that country has its own data.
- This includes a person who switches the "I'm in the U.S." chip off: `null` cannot tell "no" from "never asked". The text
  under the chip then says that ideas start from U.S. foods until they choose their country in Settings.
- The Settings help text says the same. The person can choose another country at any time.

## What does not change
- `country_code` stays `null` in the database. Nothing is backfilled and nothing is guessed from the location, the time
  zone or the phone's region.
- The NCHS gate (`docs/decisions/2026-10-05-nhanes-aggregate-use.md`) still decides whether the prior loads at all.
- The prior only orders foods that the account's own rules already admitted. No safety verdict reads it.
- No AI payload carries `country_code` (`tests/ai/no-demographics-payload.test.ts`).

## Supersedes
- `docs/decisions/2026-10-08-us-default-country.md`: "Every other value, and `null`, is neutral", for `null` only.
- `docs/decisions/2026-10-05-phase-18-open-questions.md` question 1, for accounts with no country only.
- `docs/specs/phase-18-open-world-foods.md`, W5 acceptance 4, for an account with no `country_code`.
