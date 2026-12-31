# Expo SDK 54 → 58 upgrade

## Why
From April 2027 Apple only accepts uploads built with the iOS 27 SDK (Xcode 27),
per the ITMS-90725 warning on build 34. An app built with Xcode 27 launches on
iOS 27 only if it uses the UIKit scene life cycle. SDK 58 uses it by default, and
EAS's `sdk-58` image runs Xcode 27.1. (SDK 57 can opt in, but its image is Xcode
26.6. SDK 59 was still in beta on 2026-12-31.)

**Status (2026-12-31):** compiles with Xcode 27.3 and runs in the iOS 27.3
simulator. Not yet signed, uploaded or run on a phone. See "Still to prove".

## What changed
| | SDK 54 | SDK 58 |
|---|---|---|
| React Native / React | 0.81.5 / 19.1.0 | 0.88.2 / 19.3.0 |
| Reanimated / worklets | 4.3.2 / 0.8.3 (own pins) | 4.7.1 / 0.13.3 (Expo's pins) |
| Minimum iOS | 15.1 | **16.4** |
| EAS image / Node / npm | `sdk-54` / 20.19.4 / 10.8.2 | `sdk-58` / 22.23.3 / 10.9.9 |
| App version (OTA runtime) | 0.2.0 | **0.3.0** |
| Jest / TypeScript | 29 / 5.9 | 30 / 6.0 |

### Workarounds removed, and why each is safe to drop
- **`patches/react-native+0.81.5.patch`** (async-void NSException heap
  corruption, build 14): RN 0.88's `performVoidMethodInvocation` re-throws the
  exception itself.
- **`plugins/withFmtConstevalFix.js`** (build 15): RN 0.88 ships fmt 12.1.0, not
  11.0.2, and we no longer compile it.
- **`buildReactNativeFromSource`**: it existed only so the patch above got
  compiled. Back to Expo's prebuilt React Native. `expo-build-properties` had no
  other use, so it is gone too.
- **`expo.install.exclude`** for Reanimated/worklets: the SDK's own pins are now
  newer than ours were. Let `npx expo install --fix` manage them.
- **`newArchEnabled`**: removed from the config schema; it is always on.

### The pods that broke build 33
AsyncStorage's resource bundle (13.4) and ReachabilitySwift (12.0) still declare
old targets. The install scripts now raise them: React Native lifts every pod to
at least 15.1, and Expo's autolinking lifts resource bundles to match their pod.
Xcode 27.1 accepts 15.0 and up.

### Recording: `expo-av` → `expo-audio`
- `app/(tabs)/record.tsx`, `app/(onboarding)/welcome.tsx`.
- One recorder object now lives as long as the screen, so `takeActiveRef` says
  whether a take is in progress. The unmount cleanup is declared **before**
  `useAudioRecorder` on purpose: that hook releases the recorder in its own
  cleanup, and `stop()` has to run first or the browser's mic stays on.
- iOS refuses `record()` unless `setAudioModeAsync({ allowsRecording: true })`
  and `prepareToRecordAsync()` ran first.
- `enableBackgroundPlayback: false` in `app.json` matters. It defaults to true
  and would declare the `audio` background mode, which the app does not use.

### Status bar
Built with the iOS 27 SDK, iOS ignores app-wide status bar calls and asks each
screen instead. `<StatusBar style="light" />` alone left black text on our dark
background, so the root `Stack` in `app/_layout.tsx` also sets
`statusBarStyle: 'light'`. Keep both.

### Other config
- `splash` moved into the `expo-splash-screen` plugin.
  `enableFullScreenImage_legacy` keeps the old full-screen layout on iOS.
- `expo-asset` is a direct dependency because `expo-audio` needs it (the build 11
  lesson: a native module must not be left to transitive resolution).
- `asyncRoutes: { web: false }` keeps the web app as one bundle. SDK 58 splits it
  per route by default; after a redeploy an open tab would request a deleted
  file, get `index.html` from the SPA fallback, and break.
- `fetch` on native is now `expo/fetch`. Uploads send an `ArrayBuffer`, which it
  supports. If uploads fail on a phone, `EXPO_PUBLIC_USE_RN_FETCH=1` in
  `eas.json` restores React Native's version.
- Testing Library 14 (required by expo-router 58) is async: `await render(...)`,
  `await fireEvent...`, `await act(...)`.
- The lockfile was regenerated from the old one, so packages outside the upgrade
  (`supabase-js` above all) kept their versions.

## Checked
- Tests, typecheck, lint, `expo-doctor` 20/20, `npx npm@10.9.9 ci`, and
  `npx expo export` for iOS, Android and web.
- Real recording in headless Chrome with a fake microphone: record, pause at
  "too short", resume, stop, play to the end, re-record, cancel. The take decodes
  and the mic is released after stop and cancel.
- Record, Log, Trends, Profile, Login and Tour render pixel-identical to SDK 54
  on web.
- `expo prebuild` output: scene manifest and `SceneDelegate` present, target
  16.4, no `UIBackgroundModes`, microphone text intact, Podfile parses.

- Release build for iPhone, unsigned, Xcode 27.3: succeeds in about 94 s. The
  app has the Supabase URL and key inside, version 0.3.0, minimum iOS 16.4.
- iPhone 18 Pro simulator, iOS 27.3, Release, `EXPO_PUBLIC_LOCAL_PIPELINE=true`:
  launches; microphone prompt; a 28.7 s take (valid AAC) that plays to the end;
  re-record; cancel; all four tabs styled correctly. Not covered: submit,
  sign-in, older iOS.

## Still to prove
Only a cloud build: signing, upload, and compiling on EAS's Xcode 27.1 (checked
here on 27.3).

Only a real iPhone:
1. It launches on iOS 27, and on an older iOS (16.4 or later).
2. Sign-in and the microphone. Both crashed only on physical devices before
   (builds 14–20), and this build drops the from-source React Native.
3. Record → Submit → cue. An empty or failed upload points at `expo/fetch`.
4. Playback comes from the loudspeaker; leaving the app or taking a call
   mid-recording ends in the review card.
5. Styling on the screens not seen in the simulator (sign-in, result, session
   detail). NativeWind's docs list support up to SDK 57 only.
6. Google sign-in returning to the app, and notification taps opening the right
   screen: both arrive through the new scene delegate.
7. An OTA update to 0.3.0 arrives and launches.

## Shipping it
- **Before the first OTA**, put the six `EXPO_PUBLIC_*` values on Expo's servers.
  `eas update` no longer reads `eas.json` or `.env`; without them the update
  crashes at launch. See "Before the first OTA" in `TESTFLIGHT.md`.
- Build 34 (0.2.0) and the new build (0.3.0) are separate OTA streams. An update
  published from this code never reaches build 34; to fix build 34, publish from
  a commit before the upgrade.
- Testers on iOS below 16.4 cannot install the new build.
