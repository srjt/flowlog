# Does grounding earn its keep?

A blind, three-way comparison of cues written for the same real sessions.

| Arm              | What the model is told                                          |
| ---------------- | --------------------------------------------------------------- |
| **A** records    | Today's setup: the extracted fields plus mined records          |
| **B** no records | The same prompt without the records                             |
| **C** transcript | The same coach and rules, given the full transcript, no records |

All three use the live coaching model (`gemini-3.1-pro-preview`), the live
settings and the live quality gate.

## The rule, fixed in advance

Keep grounding **only if A clearly beats both B and C**. Otherwise drop it.
"Clearly" means less than a 5% chance of luck, and no more wrong cues. There is
no result with fewer than 20 fully judged sessions. Don't change the rule after
seeing a score.

## Run it

Run from the folder that holds `.env`.

```bash
scripts/experiments/grounding-abc.sh          # free: sessions, calls and cost
scripts/experiments/grounding-abc.sh --go     # PAID: writes the cues and the page
scripts/experiments/grounding-abc.sh --score ~/Downloads/flowlog-verdicts-<run>.json
```

- **It resumes.** If the model quota runs out, run the same command again. Cues
  already written are kept and not paid for twice.
- **It stops at $5**, counted across runs. Change it with `--max-usd`.
- **Mining and the app share this Gemini key.** A spend cap hit here also stops
  live cues.
- **No fallback model.** Production falls back to a weaker model when Pro is
  busy. Here that would spoil the comparison, so it stops instead.
- **Output stays in `~/flowlog-baseline/grounding-abc/`**, never in this public
  repo. Don't open `key-*.json` or `cues.json` before you finish judging.

## Which sessions count

Only those where at least one record reaches the prompt. In any other session A
and B are the same prompt.

The default is the frozen baseline (June to August 2026): 22 of 41 sessions
qualify. To use newer ones, run this in the Supabase SQL editor, save the result
as JSON outside the repo, and pass it with `--sessions <file>`. Use your own
sessions only, not testers'.

```sql
select s.id, s.user_id, s.session_date, s.raw_transcript, s.key_mistake,
       s.opponent_action, s.positions_visited, s.perspective, s.gi,
       p.skill_level
from sessions s join profiles p on p.id = s.user_id
where s.sport_key = 'bjj' and s.user_id = '<your user id>'
order by s.session_date;
```

## Known limits

- **About 22 sessions only shows a big difference.** With 15 sessions that
  aren't ties, A must win 12. A small real benefit would be missed, and the rule
  then drops grounding on purpose: it has to prove its cost.
- **One judge.** Results are your view, not a panel's.
- **Baseline sessions are older.** They don't record which side you were on or
  gi/no-gi, so A may pick slightly worse records than it does live.
- **Dominant weakness** isn't stored per session, so every arm gets "not yet
  established".
