# Flowlog — Agent Entry Point

## What Flowlog Does

Flowlog is a voice reflection tool for serious hobbyists. The user records a
60–90 second post-session voice dump. A two-stage AI pipeline transcribes it
using sport-specific vocabulary priming, extracts structured positional data,
and returns one mechanical coaching cue (max 25 words). Sessions accumulate into
a trend log that surfaces recurring weaknesses over time.

Tagline: "Talk. Reflect. Improve."

## Current Focus (read first)

Until further notice the project works on one question: **"I trust the cues it
gives me."** The plan, the target and the loop are in `docs/ROADMAP.md`.

- Issues labelled **`parked`** are out of scope. Don't build them unless the
  owner unparks them; each parked issue says what would bring it back.
- On the coaching path, change one thing at a time, and only what the
  **Cue trust** page's top reason points at (`docs/ADMIN.md`).

## Current State

- **Phase:** 1 — Project scaffold, provider abstraction layer, sport context system
- **Active Sport:** BJJ (beachhead market)
- **Stubbed Sport:** Golf (structure only)
- **Last Updated:** 2026-06-20
- **Build Status:** Migrating to **Expo SDK 54** (RN 0.81 / React 19.1 /
  Reanimated 4). Reason: Apple requires the iOS 26 SDK (Xcode 26) for all App
  Store / TestFlight uploads, and SDK 51 (RN 0.74) native modules crash at launch
  on the iOS 26 runtime (expo-updates `ErrorRecovery` abort, then an RN
  ExceptionsManager rethrow). After bumping deps, run `npx expo install --fix`
  on a real machine, then `npm test` / `tsc --noEmit` / `expo export` to
  re-verify. Before ANY cloud build, read **Builds** below — prefer `--local`
  and validate under npm 10 first. See `docs/TESTFLIGHT.md`.
- **New Architecture is ON** (`app.json` `newArchEnabled: true`) — Reanimated 4
  requires it. **OTA updates are ON** (`updates.enabled: true`, channel
  `testflight` in `eas.json`): JS-only fixes ship with
  `npx eas-cli update --channel testflight` — no EAS build needed. NEVER bump
  `app.json` `version` in a JS-only change (runtimeVersion policy is
  `appVersion`; a bump orphans shipped builds off the update stream). Version
  bumps happen only alongside a planned EAS build. An App Store OTA carries
  fixes only; a new feature or route needs a reviewed build (see "What an OTA
  may carry" in `docs/TESTFLIGHT.md`).
- **Toolchain (SDK 54 compatible):** `react-native@0.81`, `react@19.1`,
  `nativewind@^4.2`, `react-native-reanimated@~4.3.2` +
  `react-native-worklets@~0.8.3` (its worklet plugin must be last in
  `babel.config.js`). Reanimated/worklets are INTENTIONALLY ahead of SDK 54's
  pins (listed in `package.json` `expo.install.exclude`) — do NOT let
  `expo install --fix` downgrade them; see `docs/SDK54_UPGRADE.md` build 22.
  Worklets Bundle Mode was removed with 0.8.3. The app entry is `./index.js`
  (loads `src/utils/errorReporter.ts` before expo-router so fatal JS errors
  are readable). The old `metro@0.80.9` overrides have been REMOVED (SDK 54
  needs metro 0.83). `expo-av` still works in 54 (removed in 55) — migrate to
  `expo-audio` before SDK 55. Supersedes ADR 0009 (`docs/adr/`), which
  applied only to SDK 51.

## Builds — prefer LOCAL, spend EAS cloud builds carefully

The EAS account is on the **free tier**: cloud builds are a scarce, metered
resource. Treat every cloud build as costly.

- **Default to local builds.** `npx eas-cli build --platform ios --profile
  <profile> --local` runs entirely on this Mac and does **NOT** consume the EAS
  build allotment. Use it for iteration and anything experimental. It needs
  Xcode 26 + CocoaPods (already required for the iOS 26 SDK) and is slow with
  `buildReactNativeFromSource: true`, but it's free and unlimited.
- **Cloud builds are metered by the number STARTED, not by success** — a build
  that dies in "Install dependencies" still burns one from the monthly quota.
  So NEVER fire a cloud build just to "see if it works," and NEVER retry one
  blind after a failure. Diagnose locally first; each blind retry wastes quota.
- **Only a human runs cloud builds.** They need interactive Apple auth / 2FA.
  An agent PREPS and VALIDATES; it does not trigger `eas build` (no `--local`).
- **Before ANY cloud build, validate with EAS PARITY:**
  1. Clean, committed tree (`eas.json` sets `requireCommit: true`).
  2. `npm test` / `npm run typecheck` / `npm run lint` / `npx expo export` green.
  3. **Validate the install phase under EAS's npm, not yours.** The EAS image
     (node `20.19.4`) ships **npm 10.8.2**; local dev is often on npm 11, which
     dedupes nested deps (e.g. `tailwindcss/node_modules/yaml@2.9.0`) OUT of the
     lockfile that npm 10 still requires — so local `npm ci` passes but EAS
     fails "Install dependencies" with `Missing: … from lock file`. Always run
     `npx npm@10.8.2 ci` and confirm exit 0 before spending a cloud build.
- **Lockfile hygiene:** any change touching `package.json` (deps OR the `version`
  bump that accompanies a build) MUST regenerate `package-lock.json` with **npm
  10.8.2** (`npx npm@10.8.2 install --package-lock-only`), never npm 11, and be
  committed together. A version bump without a matching lockfile fails EAS.

## Pipeline Runtime (IMPORTANT)

The live pipeline runs SERVER-SIDE in the Supabase edge function
`supabase/functions/process-session/`. API secrets (`OPENAI_API_KEY`,
`ANTHROPIC_API_KEY`) live there via `supabase secrets set` and NEVER reach the
client (Expo only ships `EXPO_PUBLIC_*` vars). The client calls it via
`src/pipeline/PipelineClient.ts` (`usePipeline` hook): upload audio to Storage →
invoke the function → render the result.

`src/pipeline/FlowlogPipeline.ts` + `src/services/` + `src/providers/` are the
unit-tested REFERENCE implementation the edge function mirrors. Sport content
(`src/sports/`) is single-sourced and imported by both. See `docs/PIPELINE.md`.

## Non-Negotiable Rules for Every Agent

1. NEVER call an external AI/transcription API from a component or screen, and
   NEVER put `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` in client code. Those calls
   belong in the `process-session` edge function. The client orchestrates only
   via `src/pipeline/PipelineClient.ts`. The `src/providers/` + `FlowlogPipeline`
   reference implementation is mirrored server-side in `supabase/functions/`.
2. NEVER hardcode API keys or sport-specific logic. Config from
   `src/config/env.ts`, sport logic from `src/sports/`.
3. NEVER add a sport's vocabulary, prompts, or logic anywhere outside
   `src/sports/{sportKey}/`.
4. NEVER modify the database schema without a new migration file in
   `supabase/migrations/`.
5. NEVER bypass the quality gate before returning output to the UI.
6. The coaching cue is HARD capped at 25 words. Enforced in `CoachingService.ts`
   AND in the Claude system prompt (`src/sports/{sportKey}/{sport}Prompts.ts`).
   Do not change this without updating both.
7. NEVER use `process.env` directly — always use `src/config/env.ts`. This is
   enforced by an ESLint rule.
8. Run `npm test` before marking any task complete. Zero test failures required.

## Where to Start

- Understand the pipeline: `docs/PIPELINE.md`
- Understand provider swapping: `docs/PROVIDERS.md`
- Understand how to add a sport: `docs/SPORTS.md`
- Understand the data model: `docs/DATABASE.md`
- See all architecture decisions: `docs/adr/`
- Architecture overview & layer rules: `docs/ARCHITECTURE.md`
- Testing standards: `docs/TESTING.md`
- Submitting to App Review (every screen and how to reach it, Notes for
  Review): `docs/APP_REVIEW.md`. A new screen under `app/` must be added to
  `src/config/routeInventory.ts` with the visible UI that opens it, or
  `npm test` fails.

## Active Providers

- Transcription: `WhisperProvider` (OpenAI)
- AI: `ClaudeProvider` (Anthropic `claude-sonnet-4-6`)
- Storage: `SupabaseStorageProvider`
- Payments: `RevenueCatProvider` (stubbed)

## Feature Flags (all false in MVP)

No shipped code reads these today: `featureFlags`, `isFeatureEnabled`,
`canUseTrendAnalysis` and `canUseGameProfile` in `src/config/featureFlags.ts`
have no callers in `app/` or `src/`, and the flags are not `EXPO_PUBLIC_`, so a
client build cannot turn them on. They gate nothing (the flag debt ADR 0006
predicts).

- `FEATURE_TREND_ANALYSIS` — unlocks after 10 sessions
- `FEATURE_GAME_PROFILE` — unlocks after 10 sessions
- `FEATURE_SOCIAL` — not in MVP
- `FEATURE_VIDEO_INTEGRATION` — not in MVP
- `FEATURE_GOLF_SPORT` — not in MVP

## What Is Explicitly NOT Built Yet

- Golf sport context content (structure exists, content is TODO)
- Real audio recording (expo-av) — BUILT (web via MediaRecorder)
- Supabase auth — BUILT (`src/services/AuthService.ts`); login/signup are real,
  plus Google/Apple OAuth (PKCE, no client secrets). OAuth providers must be
  enabled in the Supabase dashboard (server/config side).
- Change password — BUILT (Profile row, `src/components/ChangePassword.tsx`;
  re-verifies the current password by signing in, then `updateUser`; shown only
  for accounts with the `email` provider, never in demo/local mode)
- Password recovery — NOT BUILT. "Forgot password?" sends the reset email, but
  no screen handles the emailed (or Supabase invite) link to set a new password,
  so a lost password still needs the developer
- Weekly re-engagement digest — BUILT (`DigestSettings` + `applyDigestPrefs`;
  local weekly notification summarizing focus area + recurring leak, opens
  Trends; summary baked from `computeTrends`, refreshed on Trends focus)
- Accessibility — labels/state on icon/emoji/record/chip controls, OS Dynamic
  Type respected (`Text` never forces `allowFontScaling` off), reduced-motion on
  the record pulse + first-result celebration, ≥44px interactive targets
- First-run onboarding — BUILT (`app/(onboarding)/`, account-first; gated by
  `profiles.onboarding_complete`, migration 004)
- First-run feature tour — BUILT (`app/(onboarding)/tour.tsx`, 4 swipeable
  slides; one-time local flag `src/utils/featureTour.ts`, no profile column, so
  users onboarded before it existed still get it once via the entry gate.
  `?mode=replay` from Profile's "Replay tour" row finishes back on Profile)
- Local post-training reminders — BUILT (`src/services/NotificationService.ts`
  + Profile prefs; native only, web no-ops; deep-links into Record on tap)
- First-result celebration + unlock progress — BUILT
  (`src/components/FirstResultCelebration.tsx`, one-time persisted flag)
- Log week-grouping / search / filter — BUILT (`SectionList` in
  `app/(tabs)/log.tsx`, `src/utils/groupSessionsByWeek.ts`)
- Session detail native header + Share + Delete — BUILT (`app/session/[id].tsx`;
  delete via `sessionsSource.deleteSession`, RLS "Users own their sessions")
- The pipeline supports Whisper/Claude AND Gemini (transcription + analysis),
  client and server, selectable by env. See `supabase/SETUP.md` for the
  Gemini-on-Supabase production setup.
- Video integration
- Social or sharing features
- Game profile (behind feature flag)
- Trend analysis UI — actually SHIPPED: the Trends tab (`app/(tabs)/trends.tsx`)
  shows to every user, with a lighter view before 10 sessions. No flag gates it
- Trend computation edge function (`supabase/functions/` — note: the
  `process-session` pipeline function IS built; trend recompute is not)
- B2B coach dashboard
- Android-specific testing

## Agent team

The main session is the chief of staff: it plans, delegates, checks the results
and reports to the owner. The owner makes the final calls.

| Who | For |
| --- | --- |
| `feature-builder` | One approved issue, built with tests in its own worktree |
| `code-reviewer` | Independent review and checks. Read-only |
| `market-researcher` | Competitors, pricing, audience, with sources |
| `go-to-market` | Marketing, interview and outreach drafts |

Skills: `ship-feature` (issue to draft PR), `release-check`, `weekly-review`.

- **Owner approval, every time:** pushing, merging, publishing, spending,
  messages to people, production changes, pricing, legal terms.
- `.claude/hooks/guard.py` enforces the command-line part: agents are blocked,
  the main session asks. After editing it, run
  `python3 .claude/hooks/test_guard.py`. Don't work around it.
- One builder at a time. Research can run in parallel.
- Strategy, contacts and research go in `~/srjt-workspace/flowlog-business/`,
  never in this public repo.

## Agent skills

### Issue tracker

Issues live in GitHub Issues for `srjt/flowlog`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical labels (needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix). See `docs/agents/triage-labels.md`.

### Instructional pipeline

Two skills wrap the mining pipeline so it stays idempotent and does not spend
money twice:

- **`flowlog-transcribe`** — video → timestamped `.txt`. Local, free, slow.
  Always passes `--timestamps`; without them the miner silently skips the
  volume.
- **`flowlog-mine`** — transcripts → coaching records. Costs Gemini credit, so
  it dry-runs first and reports what coverage actually improved rather than raw
  counts.
- **`flowlog-publish`** — records → serving store, stripping every link back to
  the source instructional and verifying it independently. The repo is public
  and the review store holds verbatim text, so this step is the one that must
  not be done carelessly.

Say "use flowlog-transcribe on <title>", then "use flowlog-mine on <title>",
then "use flowlog-publish".

### Domain docs

Single-context: `CONTEXT.md` + `docs/adr/` at repo root. See `docs/agents/domain.md`.

## Quick Commands

```bash
npm install        # install dependencies
npm start          # expo start
npm test           # run the test suite (must pass before any commit)
npm run lint       # eslint (enforces the process.env rule)
npm run typecheck  # tsc --noEmit (strict mode)
```
