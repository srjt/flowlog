---
name: ship-feature
description: Take one Flowlog issue from plan to a reviewed draft PR using the feature-builder and code-reviewer agents, stopping for the owner's approval. Use when the user says "ship issue N", "build issue N" or asks for a feature to be built end to end.
---

# Ship one feature

The main session runs this. One issue and one builder at a time.

## 1. Check it should be built
Run `git fetch`, then read the issue, `docs/ROADMAP.md` from `origin/master`, and
open PRs. Stop and tell the owner if the issue is `parked`, already has a PR, or
would change the coaching path when **Cue trust** does not point at it.

## 2. Plan, then wait
Show the owner, in plain words: what will change, which files, how it will be
tested, what could go wrong, and whether it needs a dependency, a migration, an
app config change or the coaching path. **Wait for a clear yes.**

## 3. Build
Give `feature-builder` the issue number, the approved plan and any limits.

## 4. Review
Give `code-reviewer` the builder's worktree path and the issue number. Don't pass
on the builder's opinion of its own work.

## 5. Fix, at most twice
Send real findings back to the same builder, then review again. After two rounds
with problems left, stop and show the owner what remains.

## 6. See it working
If a screen changed, run the app and look at it yourself. If you can't, say "not
checked in the app".

## 7. Hand over
Show the diff summary, the check results and what is not verified. Ask before
pushing. After a yes, push the branch and open a **draft** PR with explicit
paths only. Write "Part of #N", never "does not close #N". Then run
`release-check`. Never merge.
