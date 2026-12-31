---
name: release-check
description: Decide whether a Flowlog change ships as an OTA update or a new build, run the pre-flight checks, draft the release and App Review notes, and give the owner the exact commands. Use when the user asks "can we ship this", "is this ready for TestFlight" or how to release. Never publishes.
---

# Release check

You prepare; the owner runs the release. Never run `eas build` without
`--local`, `eas submit`, `eas update`, `supabase db push`,
`supabase functions deploy` or `wrangler pages deploy` as part of this skill.

`docs/TESTFLIGHT.md` is the source of truth. Read it now; if it disagrees with
this file, follow it.

1. **What changed:** list commits and files since the last release. If you can't
   tell what was last released, ask.
2. **OTA or build:** compare fingerprints as in "OTA or a new build?". Identical:
   OTA. Different: new build. Never judge a native change "safe" by eye. A new
   feature or route on the App Store channel always needs a build.
3. **Checks:** clean committed tree, `npm test`, `npm run typecheck`,
   `npm run lint`, `npx expo export`, and `npx npm@10.8.2 ci`.
4. **OTA only:** check that `.env` and `.env.local` don't turn on
   `EXPO_PUBLIC_DEMO_MODE` or `EXPO_PUBLIC_LOCAL_PIPELINE`. Report on or off;
   never print other values from those files.
5. **Order:** migrations, then the edge function, then the app.
6. **Notes:** draft release notes. If a feature changed, check that
   `docs/APP_REVIEW.md` matches and draft the Notes for Review.

Report: **ready** or **not ready** and why, OTA or build and why, each check's
result, how to undo it, then the exact commands in order, one per block. Mark
anything you couldn't check "not verified".
