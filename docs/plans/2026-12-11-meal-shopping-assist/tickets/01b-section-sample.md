# 01b: Hand-labelled section sample

**What to build:** a fixed sample of 100 `FOOD_DB` rows, each with one or two acceptable
sections, labelled by someone who has not seen the section table (spec, Testing Decisions).

**Blocked by:** None (can start immediately). Must not read the table from 01.

**Status:** ready-for-agent (labels need the owner's review before merge)

**Done when:** the sample fixture holds 100 distinct `FOOD_DB` ids, each with 1–2 valid section ids.

- [ ] Rows picked by a fixed seed, recorded in the fixture.
- [ ] Each label set uses only the twelve D8 ids.
- [ ] The owner reviews the labels before the PR merges.
