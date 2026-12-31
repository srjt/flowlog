# Is the new coaching prompt better?

A blind test of the live coaching prompt against a candidate that adds one block
of checks (`src/sports/bjj/bjjCoachingCandidate.ts`). The candidate is not used
by the app.

Everything else is the same for both: model, settings, quality gate, extracted
fields and history. Neither gets mined records.

## The rule, fixed in advance

Adopt the candidate **only if it has fewer wrong cues and wins head to head**
with less than a 10% chance of luck. Otherwise keep the current prompt. There is
no result with fewer than 30 fully judged sessions. Score once, at the end.

Only sound, shallow and wrong count. The "best" pick is shown but doesn't decide.

The bar is lower than the grounding test's 5% because a prompt change costs
nothing to run and is easy to undo.

## Run it

Run from the folder that holds `.env`.

```bash
scripts/experiments/prompt-ab.sh --fetch   # free: saves your newer sessions
scripts/experiments/prompt-ab.sh           # free: sessions, calls and cost
scripts/experiments/prompt-ab.sh --go      # PAID: writes the cues and the page
scripts/experiments/prompt-ab.sh --score ~/Downloads/flowlog-verdicts-<run>.json
```

It resumes after a quota error and stops at $5, like the grounding test. Output
stays in `~/flowlog-baseline/prompt-ab/`, never in this public repo.

## Why only fresh sessions

The candidate was written after reading the baseline sessions, so doing well on
those would prove little. Only later sessions are tested, and only from accounts
already in the baseline.

## Known limits

- The five checks are tested as one block. A win doesn't say which one helped.
- It can miss a real improvement. If the candidate halves the wrong rate (21% to
  10%), 49 sessions have about a 50% chance of showing it. If it does nothing,
  there is about a 6% chance of adopting it anyway.
- One judge.
- It can't fix a bad extraction, such as "K guard" misheard as another guard.
