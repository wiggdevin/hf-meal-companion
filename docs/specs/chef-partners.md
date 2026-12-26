# Chef partners

A chef uses a normal account and applies on top of it to cook for other people. People find a chef in
the app and then talk to them directly. Everything stays off until `CHEF_PARTNERS_ENABLED=1`.

## What it is, and what it is not
- **Introductions only.** No order, no booking and no payment happens in the app. The price on the page is
  the chef's own. Taking payments is a separate decision with its own spec and legal review.
- **No safety promise.** The app says what was checked and when, never that a chef or a meal is safe,
  certified or free from an allergen. A chef's meal gets no allergy verdict, and nothing in `lib/policy`
  reads these tables.
- **Nothing about a person goes to a chef.** Not their name, foods, allergies, targets or health data. The
  chef sees how many people asked for the contact. What to tell the chef is up to the person.

## From account to listing
1. Anyone with an account opens the application: how they cook, name, place, price, a few words, contact,
   papers. It is saved as a draft after every step.
2. The chef agrees to the terms (`lib/chefs/terms.ts`) and sends it. Their version and the time are stored.
3. A reviewer checks each paper with whoever issued it, tastes the food, and approves, asks for a change or
   declines, with a note the chef reads.
4. An approved chef is listed for as long as every check holds.

A declined chef can't change or send anything. Only a reviewer can open the application again, as a step of its
own; a wrong decline would last forever otherwise, because an account has one row.

An edit after approval goes through review again. The approved words stay up until then: `listing` is what
the chef edits, `live` is what was approved, and other people only ever see `live`.

## Where chefs are open
Food rules differ by state and sometimes by county, so every state is closed until somebody has read its rules
for both ways of cooking. `CHEF_STATES` names the open ones. A chef from another state is told so at the step
where they write the state. Taking a state out hides its chefs at once; nothing is deleted.

## The checks
| Check | Cooks at your home | Delivers meals | Ends |
|---|---|---|---|
| Identity | yes | yes | no |
| Food protection manager certificate | yes | yes | yes |
| Licensed kitchen | no | yes | yes |
| Liability insurance | yes | yes | yes |
| Background check | yes | no | yes |
| Tasting by the team | yes | yes | no |

- **A chef who cooks at a customer's home** uses that kitchen and its tools, the customer buys the groceries, and
  everything stays there. This follows the strictest of the rules that were read for a personal chef without a food
  permit. Coming alone is our own rule: only the chef was checked.
- **A chef who delivers** cooks in a licensed kitchen whose permit names that chef or their business, and delivers in
  that state.
- **Food cooked in a chef's own home is not listed**, whatever permit there is. The rules differ by state, and
  some put duties on the app that lists the chef.
- The issuer, the number and the end date are stored. A scan, a photo of an ID or a background report is
  never stored: the reviewer looks at those with the provider that made them.
- The database computes on every read who is listed (`social.chef_partner_listed`): approved, not away, not
  on hold, every check verified and in date. An insurance that ends takes the chef off without a job.
- Every answer belongs to the legal name it was given for, and for a kitchen permit to its state too. With another
  name, the next approval needs every check again, and a refused paper waits for a new answer.
- The approved words are listed only on checks of the approved person (`live_person`). The first check that is
  done for a new name or a new state takes the old listing off, until the change is approved.
- A renewed paper waits next to the verified one, so a chef can renew early and stay listed. It needs its answer
  before the next approval, so that no paper is forgotten.

## California
Read in December 2026 from county and state pages, and for the code from copies such as FindLaw, because the state's own
code site did not open. It is research, not legal advice. A lawyer compares it with the state's site before California opens.

| Rule | What the app does with it |
|---|---|
| The state code names no personal chefs and leaves room for doubt: it counts food service "regardless of whether there is a charge", and leaves out a home only for noncommercial use. Counties decide, and those that wrote it down want no permit when everything stays in the customer's own home ([San Diego County, 61.308](https://codelibrary.amlegal.com/codes/san_diego/latest/sandiego_regs/0-0-0-126978), [state directors' guideline, 2012](https://www.buttecounty.net/DocumentCenter/View/3754/CCDEH-Catering-Guidelines-PDF?bidId=)) | The reviewer asks for the counties and names the open ones, and the chef promises to stay in them. The app stores no county and enforces none |
| Some want the customer's own tools ([Santa Clara](https://files.santaclaracounty.gov/exjcpb1761/2025-08/catering-packet-2025-08-25.pdf?VersionId=lmlYj6LkwZwjzJ0sq2vus6ZxrVaZAftX)) or a signed statement ([Placer](https://www.placer.ca.gov/DocumentCenter/View/9088/Caterer-and-Cook-for-Hire-Definition-PDF)) | Terms and the review |
| Two speak of the public: food "not open or advertised to the public" ([Contra Costa](https://cchealth.org/home/showpublisheddocument/29425/638424641724470000)), and no catering for the general public ([Solano](https://app.solanocounty.gov/depts/rm/environmental_health/consumer/food_program/faq.asp)) | Open: this list may count as that. Both stay off the reviewers' list until they answer in writing |
| A kitchen permit counts for one person, place and activity ([Health & Safety Code 114381](https://codes.findlaw.com/ca/health-and-safety-code/hsc-sect-114381/)) | The review matches the name, the kitchen and the kind of work |
| Selling through a shop, a gym or another business can need a state registration ([110480](https://codes.findlaw.com/ca/health-and-safety-code/hsc-sect-110480/)) | The review |
| Vacuum packs need the state's approval, and cook-chill or sous vide packs follow a rule that keeps them from the consumer ([114057.1](https://california.public.law/codes/ca_health_and_safety_code_section_114057.1)) | Terms and the review |
| A private chef who cooks and serves is taxed like a caterer ([Regulation 1603](https://cdtfa.ca.gov/lawguides/vol1/sutr/1603.html)). For one who never serves it is not settled. A price has every mandatory fee in it, sales tax aside ([Attorney General](https://www.oag.ca.gov/hiddenfees)) | Terms, and the person is told to ask about tax |
| A cook in a home can be the household's employee ([state guide](https://edd.ca.gov/en/payroll_taxes/household_employer/)) | Said on the chef's sheet, where the contact is asked for |
| Ads that let people think everybody was checked are misleading ([People v. HomeAdvisor, 2020](https://law.justia.com/cases/california/court-of-appeal/2020/a154960.html)) | "We checked only the chef, nobody else", and that a chef who delivers had no background check |
| The state's own background check law allows claims of $10,000 a person ([Court of Appeal, 2026](https://www.publicjustice.net/wp-content/uploads/2026/02/2026.02.04-Parsonage-D083831_Opinion.pdf)). Whether it covers independent chefs is not settled, so the app acts as if it did | The screening company's forms and notices, never a search by hand |
| Money for placing a cook in a home can make a job agency ([Civil Code 1812.501](https://codes.findlaw.com/ca/civil-code/civ-sect-1812-501/)), whoever pays, and a gift might count | No fee, no paid spot, the list is in no paid plan, and a tasting is paid for |

## Featured
Featured chefs come first, each with the reason in words. `pick` was chosen by the team. `paid` is a paid
spot and the page says "Sponsored". Nobody can set `paid` for now: in California, money from a chef who cooks in
homes can make the app a job agency ([Civil Code 1812.501](https://codes.findlaw.com/ca/civil-code/civ-sect-1812-501/)),
with a bond, contracts and notices. It opens again when a lawyer has answered that. A tie between a chef and the people who run the app belongs in the
reason. A featured chef passes the same checks, and stops being shown the day after one ends (UTC).

## When something goes wrong
- Anyone can report a chef who is listed, and a person who asked for the contact can report that chef later
  too, whatever became of the chef. An illness, allergy or safety report from a person who had asked for the contact
  takes the chef off the list at once, until a reviewer has looked at it. The chef is told the listing is
  paused, not that somebody reported it or who.
- One person can do that to one chef once. Later reports still reach the reviewer.
- Every report is its own row and keeps all its words.
- A reviewer closes only the reports that were on the screen: a new one stops the answer until it was read. The
  rows and their reports come from one read of the database, so none is counted before its words are there.
- A reviewer can put a listed chef on hold at any time, with or without words for the chef. A decline ends a hold and closes the
  reports.
- Setting `CHEF_PARTNERS_ENABLED` to anything but `1` hides all of it.

## Who can do what
| Who | Can |
|---|---|
| Signed-in person | See the list, ask for one chef's contact, report a chef |
| Chef | See and edit their own row, send it, switch it off |
| Reviewer (`CHEF_REVIEWER_USER_IDS`) | See every application, check papers, approve, decline, hold, feature |

The tables are in the private `social` schema. RLS is on and forced without a policy, and neither `anon` nor
`authenticated` holds a grant: only the server reads or writes them, with the user id of the session. A
reviewer cannot review their own row, and does not get to read the reports about it. Every decision is in `social.chef_partner_events`. Contact details are
in no list; they are handed out one chef at a time, with a limit, and each time is noted once a day.
Deleting the account deletes the chef's row, papers, leads and reports.

## Before it is switched on
1. The migration is applied and `CHEF_REVIEWER_USER_IDS` is set.
2. A lawyer has read the terms and the checks for each state in `CHEF_STATES`, and there is a date to read them again.
   Where counties decide, the reviewers have the list of counties that said yes.
3. For California the lawyer has also answered: does a public list count as advertising to the public, does the background
   check law cover independent chefs, and does asking for the customer's tools weaken the chef's standing as a business of
   their own ([Labor Code 2777](https://codes.findlaw.com/ca/labor-code/lab-sect-2777/) names own tools as a sign of one)?
4. The screening company is chosen, and a lawyer has approved its forms, its letters, the copy a chef can ask for within
   three business days, and whether one consent covers the check of the next year. The page then names the company and
   says what it searched.
5. Somebody is named to answer a report the same day.

## What a chef writes
`lib/chefs/words.ts` holds one set of rules for the phone and the server. The usual ways to promise something
about allergies or health are refused, and so are titles and certificates, which nobody can check in a text, and a
link, an email or a phone number outside the contact step. The line on a featured card holds to the same rule. No list of words is complete: a reviewer reads
every listing after that.

## API
| Route | Does |
|---|---|
| `GET /api/chefs` | The listed chefs, featured first, without contact, and the chefs this person asked before who are off the list |
| `POST /api/chefs` | `contact`: one chef's contact, 20 a day. `report`: a problem with a chef, 10 a day |
| `GET, POST /api/chefs/me` | The chef's own row: `save`, `send`, `away` |
| `GET, POST /api/chefs/review` | For reviewers; for anyone else a 404 |

Both lists are read in pages of 50, in an order that stays the same: `?take=` asks for a longer page, up to 500, and `more`
in the answer says that there are others. `?also=` keeps the chef a reviewer has open in the answer. The review puts who got hurt first, then other reports, then what waits.

With the switch off every route answers 404. A report writes `[chef-report]` to the server log, without
the words or the person.

## Pages
All three work online only and keep nothing on the phone. While the switch is off they say that chefs are not
available, and nothing in the app links to them. With the switch on, one line under the Shop page leads to `/chefs`.

| Page | Shows |
|---|---|
| `/chefs` | The list. One sheet per chef: the contact on request, what was checked and when, "Report a problem". Below it, the chefs this person asked before who are off the list, only to report |
| `/chefs/apply` | One question at a time, saved after each. Later where the chef stands, and a line for each part |
| `/chefs/review` | For reviewers: reports first, then what waits. Each check says how to do it with whoever issued the paper |

## Tests
- `tests/migrations/chef-partners-db.test.ts`: the rules above against a real Postgres.
- `tests/chefs/words.test.ts`, `tests/server/chefs-route.test.ts`: words, bodies, switch, reviewers, limits.
- `tests/chefs/form.test.ts`, `tests/chefs/*-page.test.tsx`: the steps and the three pages. `tests/chefs/entrance.test.tsx`: the line on the Shop page.
- `tests/tenancy/admin-chefs.test.ts`: the whole way with real accounts, and what each one can't see.
