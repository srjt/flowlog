# 0012. Switch grounding off

**Status:** accepted · **Date:** 2026-12-30

Cues are no longer written from mined Coaching records. The coaching model gets
the same prompt with the records left out.

We ran a blind, three-way test on real sessions with the live coaching model.
One practitioner judged the cues without knowing which setup wrote which. The
rule was fixed first: grounding stays only if it clearly beats both others.

| Setup                       | Sound | Wrong | Can't tell |
| --------------------------- | ----- | ----- | ---------- |
| With records (what we had)  | 12    | 6     | 3          |
| **Without records**         | 15    | 4     | 2          |
| Full transcript, no records | 16    | 5     | 0          |

With records against without: 3 better, 5 worse, 8 the same. That does not show
records hurt. It shows no benefit to justify mining, reviewing and publishing
them.

## Consequences

- `GROUNDING_ROLLOUT` is 0, and 0 overrides the arm a session already holds.
  Without that, re-analysing an old grounded session would keep grounding it.
- `pipeline_version` is 1.4.0. From there `withheld` means "grounding was off".
- The code, the records and their counts stay. Turning grounding back on is one
  number and a deploy.
- Mining new instructionals stops. The records are archived, not deleted.

## Limits

21 sessions and one judge, so a small benefit could have been missed. The
sessions date from June to August 2026.

## Considered options

- **Give the model the full transcript instead** — not now: against "without
  records" it was 8 better, 7 worse, which is a coin flip.
- **Keep a holdout** (ground some sessions) — rejected: ratings are too few to
  settle it, which is why the first experiment ended without an answer.
