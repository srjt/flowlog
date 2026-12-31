---
name: weekly-review
description: Write a one-page weekly review of Flowlog covering cue trust, what shipped, what was learned about customers, and the top 3 priorities. Use when the user asks for a weekly review, a status of the business, or "what should I focus on this week".
---

# Weekly review

One page, plain words, real numbers. Write "unknown" for any number you can't
get. Never estimate one silently.

## Gather
- **Cue trust:** status, share wrong and top reason, from the **Cue trust** page
  in the local review tool (`docs/ADMIN.md`). Only the owner's verdicts count,
  never the AI second opinion. If you can't read it, ask the owner for the three
  figures; if they don't have them, write "unknown".
- **Shipped:** PRs merged to `origin/master` in the last 7 days. Say "merged",
  not "released", unless a release is confirmed.
- **In progress:** open PRs and `ready-for-agent` issues that aren't `parked`.
- **Customers:** files added this week in
  `~/srjt-workspace/flowlog-business/research/` and `sales/`, and interviews done.
- **Last week:** the previous review, and whether its 3 priorities happened.

## Write
1. **In one line:** are we closer to "I trust the cues it gives me"?
2. **Numbers:** this week against last week, in a small table
3. **Shipped and learned:** at most 5 bullets
4. **Top 3 priorities:** each with one owner (you or a named agent) and what done
   looks like. Follow `docs/ROADMAP.md`; suggest unparking only with evidence.
5. **Decisions for you:** at most 3, each with a recommendation
6. **Stop doing:** anything, agents included, that isn't earning its keep

Save as `~/srjt-workspace/flowlog-business/reviews/YYYY-MM-DD.md` (never in this
public repo), update `metrics.md` there, and show the page in chat.
