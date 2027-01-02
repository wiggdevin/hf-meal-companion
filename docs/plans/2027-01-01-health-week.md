# A private routine for each account

Keep a confirmed copy of a person's routine, observations and regimen alongside Train. The source file stays on the device. Keep the coach's record lookup local and leave medical decisions to clinicians.

```mermaid
flowchart TD
  A[Choose file] --> B[Validate and preview]
  B --> C{Confirm changes?}
  C -->|Yes| D[Save private revision]
  C -->|No| E[Discard]
  D --> F[Read nights and lifting history]
  F --> G[Explain today's options]
  G --> H[Check account isolation and saved week]
```

## Design decisions

- One owner-only snapshot per account with revision checks. Include it in backup and account export. No raw file or imported text in a model prompt, shopping share, notification or social post.
- Keep observations separate from measurements. Mixed devices need separate HRV baselines. Weak evidence can hold a progression, never increase it.
- Train remains the session log. Mirror supported strength days only on a separate explicit action. The detailed week retains rest, cardio, walk instructions, target ranges and timers.
- Read the account's own admitted meals for groceries. Keep optional proximity checks on the device. Compare like products and label dated US quotes. Never initiate a purchase.
- Existing target revisions own calorie and protein calculations. The private routine can show a goal but never overwrites them.

```mermaid
flowchart LR
  subgraph Device
    Review --> Routine
    Routine --> Answers
    Routine --> Train
    Meals --> Groceries
  end
  subgraph Account
    Records[(Private snapshot)]
    Nights[Health daily]
    Logs[Training sessions]
  end
  Routine <--> Records
  Nights --> Routine
  Logs --> Train
```

## Release

Verify backup and migration before deployment. Exercise cross-account reads and writes, concurrent revisions, malformed imports, unknown sleep and missing prices. Review mobile layout and production read-back. Automatic Oura sync needs a configured OAuth app and each wearer's consent.
