import {
  type AudioPlayer,
  createAudioPlayer,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { StreakStrip } from '@/components/StreakStrip';
import { Button, Card, Text } from '@/components/ui';
import { isDemoMode } from '@/config/featureFlags';
import { PIPELINE_CONFIG } from '@/constants/pipelineConfig';
import { useSessionTrends } from '@/hooks/useSessionTrends';
import { useSessionStore } from '@/store/sessionStore';
import { useUserStore } from '@/store/userStore';
import { logger } from '@/utils/logger';
import { generateUuid } from '@/utils/uuid';

/**
 * Screen 1 — record, then review before committing.
 *
 * States: idle → recording → (too short ⇒ keep/discard) | (valid ⇒ review).
 * - Cancel during recording discards the take and returns to idle (no pipeline).
 * - A valid take goes to a review step (duration, Play, Re-record, Submit);
 *   only Submit starts the pipeline. This gives the user control before a costly
 *   call. The take is always stopped and the player removed to avoid leaks.
 */
export default function RecordScreen() {
  const [recording, setRecording] = useState(false);
  const [tooShort, setTooShort] = useState(false);
  const [review, setReview] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [reviewUri, setReviewUri] = useState<string | null>(null);
  const [reviewDuration, setReviewDuration] = useState(0);
  const [hint, setHint] = useState<string | null>(null);

  // True from record() until stop(): the recorder object outlives each take, so
  // this is what says whether there is a take to pause, resume or stop.
  const takeActiveRef = useRef(false);
  const playerRef = useRef<AudioPlayer | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Mirrors `elapsed` for handlers that outlive a render (the AppState
  // listener would otherwise read the value captured at subscribe time).
  const elapsedRef = useRef(0);

  const { setStatus } = useSessionStore();
  const { activeSport, skillLevel, giDefault } = useUserStore();
  // Lives on the take (not local state) so usePipeline can read it at submit.
  // Seeded from the profile but overridable per session — people train both,
  // and a stale default sends lapel advice to someone in a rash guard (#43).
  const takeGi = useSessionStore((state) => state.gi);
  const setTakeGi = useSessionStore((state) => state.setGi);
  const gi = takeGi ?? giDefault;
  useEffect(() => {
    if (takeGi === null) setTakeGi(giDefault);
  }, [takeGi, giDefault, setTakeGi]);
  const { trends, loading: trendsLoading } = useSessionTrends();
  // "Working on" is the Focus area (most-logged), not the Weakness (#1).
  const focusArea = trends?.focusArea ?? null;
  const { minRecordingSeconds, maxRecordingSeconds } = PIPELINE_CONFIG;
  const idle = !recording && !tooShort && !review;
  // A capture is "active" while recording AND during the too-short paused
  // prompt (where "Keep recording" resumes the same take) — both are moments an
  // auto-lock would harm. Idle, review, and discarded/error states are not.
  const captureActive = recording || tooShort;

  // Live "is it listening?" pulse. Falls back to a static ring under reduced motion.
  const reducedMotion = useReducedMotion();
  const pulse = useSharedValue(0);
  const ringStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + pulse.value * 0.35 }],
    opacity: 0.45 * (1 - pulse.value),
  }));

  useEffect(() => {
    if (recording && !reducedMotion) {
      pulse.value = 0;
      pulse.value = withRepeat(
        withTiming(1, { duration: 1400, easing: Easing.out(Easing.ease) }),
        -1,
        false,
      );
    } else {
      cancelAnimation(pulse);
      pulse.value = 0;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording, reducedMotion]);

  const runInterval = () => {
    timerRef.current = setInterval(
      () =>
        setElapsed((e) => {
          elapsedRef.current = e + 1;
          return e + 1;
        }),
      1000,
    );
  };
  const stopTimer = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
  };
  const removePlayer = () => {
    const player = playerRef.current;
    playerRef.current = null;
    try {
      player?.remove();
    } catch (err) {
      logger.warn('player remove failed', err);
    }
  };
  /** Stop a take that is being thrown away. */
  const abandonTake = async () => {
    if (!takeActiveRef.current) return;
    takeActiveRef.current = false;
    try {
      await recorder.stop();
    } catch (err) {
      logger.warn('recorder stop failed', err);
    }
  };

  // Release everything on unmount. Declared BEFORE useAudioRecorder: effects
  // clean up in order, and that hook's own cleanup releases the recorder, after
  // which stop() can no longer turn the microphone off.
  useEffect(() => {
    return () => {
      stopTimer();
      removePlayer();
      void abandonTake();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  // Keep the display awake while a capture is active so the OS idle timer never
  // auto-locks mid-reflection (the user is talking, not touching the screen).
  // Released when recording ends (review/discard/too-short-decline) and on
  // unmount so it never leaks to other screens. Independent of the pulse
  // animation, so reduced-motion users are protected too. Best-effort: a
  // refused lock is logged, never thrown into the recording flow.
  useEffect(() => {
    if (!captureActive) return;
    void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch((err) =>
      logger.warn('keep-awake activation failed', err),
    );
    return () => {
      void deactivateKeepAwake(KEEP_AWAKE_TAG).catch((err) =>
        logger.warn('keep-awake deactivation failed', err),
      );
    };
  }, [captureActive]);

  // Auto-stop at the max duration, telling the user why the take ended
  // (the hint survives into the review card; only begin() clears it).
  useEffect(() => {
    if (recording && elapsed >= maxRecordingSeconds) {
      setHint(
        `Max length reached — recording stopped at ${maxRecordingSeconds}s.`,
      );
      void finish();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elapsed, recording]);

  /**
   * App went to BACKGROUND mid-recording (home button, answered call): iOS
   * kills the audio session, so land the take gracefully instead of letting
   * the timer lie. ≥ min ⇒ same terminal state as a manual stop (review card);
   * < min ⇒ discard back to idle — a backgrounded session can't reliably
   * resume, so offering "Keep recording" would be a lie.
   */
  const finishInterrupted = async () => {
    stopTimer();
    setRecording(false);
    const taken = elapsedRef.current;

    if (taken < minRecordingSeconds) {
      if (!isDemoMode) await abandonTake();
      setTooShort(false);
      setStatus('idle');
      setElapsed(0);
      elapsedRef.current = 0;
      setHint(
        `Recording stopped when you left the app — it was under the ${minRecordingSeconds}s minimum, so it was discarded.`,
      );
      return;
    }

    if (isDemoMode) {
      setReviewUri('demo://session');
      setReviewDuration(taken);
      setReview(true);
      setHint('Recording stopped when you left the app — review it below.');
      return;
    }
    try {
      if (!takeActiveRef.current) return;
      takeActiveRef.current = false;
      await recorder.stop();
      const uri = recorder.uri;
      if (!uri) {
        setHint('That recording didn’t capture any audio. Please try again.');
        setStatus('idle');
        return;
      }
      setReviewUri(uri);
      setReviewDuration(taken);
      setReview(true);
      setHint(
        'Recording stopped when you left the app — review the partial take below.',
      );
    } catch (err) {
      logger.error('interrupted-stop failed', err);
      setHint('Recording stopped when you left the app.');
      setStatus('idle');
    }
  };

  // While recording, watch for the app leaving the foreground. 'background'
  // only — 'inactive' also fires for control-center pulls and incoming-call
  // banners, where the take should keep going.
  useEffect(() => {
    if (!recording) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') void finishInterrupted();
    });
    // Optional chaining: RN's jest preset mocks addEventListener as void.
    return () => sub?.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording]);

  const begin = async () => {
    setHint(null);
    setTooShort(false);
    setReview(false);
    setReviewUri(null);
    setElapsed(0);
    elapsedRef.current = 0;
    if (isDemoMode) {
      setRecording(true);
      setStatus('recording');
      runInterval();
      return;
    }
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        setHint('Microphone permission denied. Enable it to record.');
        return;
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        // Own the audio session while recording; incoming audio from other
        // apps must not silently kill the take.
        interruptionMode: 'doNotMix',
        // Deliberately false: keeping a session alive in the background needs
        // native UIBackgroundModes (a build-time change). We stop-on-background
        // instead — see finishInterrupted.
        shouldPlayInBackground: false,
        allowsBackgroundRecording: false,
      });
      await recorder.prepareToRecordAsync();
      recorder.record();
      takeActiveRef.current = true;
      setRecording(true);
      setStatus('recording');
      runInterval();
    } catch (err) {
      logger.error('failed to start recording', err);
      setHint('Could not start recording on this device.');
    }
  };

  /** Stop tap. Below minimum ⇒ keep/discard prompt; otherwise ⇒ review step. */
  const finish = async () => {
    stopTimer();
    setRecording(false);

    if (elapsed < minRecordingSeconds) {
      setTooShort(true);
      if (!isDemoMode && takeActiveRef.current) {
        try {
          recorder.pause();
        } catch (err) {
          logger.warn('pause failed', err);
        }
      }
      return;
    }

    const duration = elapsed;
    if (isDemoMode) {
      setReviewUri('demo://session');
      setReviewDuration(duration);
      setReview(true);
      return;
    }
    try {
      if (!takeActiveRef.current) return;
      takeActiveRef.current = false;
      await recorder.stop();
      const uri = recorder.uri;
      if (!uri) {
        setHint('That recording didn’t capture any audio. Please try again.');
        setStatus('idle');
        return;
      }
      setReviewUri(uri);
      setReviewDuration(duration);
      setReview(true);
    } catch (err) {
      logger.error('failed to stop recording', err);
      setHint('Could not finish the recording.');
    }
  };

  /** Resume a paused (too-short) recording and keep going. */
  const keepRecording = async () => {
    setTooShort(false);
    setHint(null);
    setRecording(true);
    if (!isDemoMode && takeActiveRef.current) {
      try {
        recorder.record(); // resumes after pause
      } catch (err) {
        logger.warn('resume failed', err);
      }
    }
    runInterval();
  };

  /** Cancel / discard: stop the take, back to idle. No pipeline call. */
  const discard = async () => {
    stopTimer();
    setRecording(false);
    setTooShort(false);
    setReview(false);
    setReviewUri(null);
    setElapsed(0);
    elapsedRef.current = 0;
    setHint(null);
    setStatus('idle');
    removePlayer();
    await abandonTake();
  };

  /** Throw away the reviewed take and start a fresh capture. */
  const reRecord = async () => {
    removePlayer();
    await abandonTake();
    setReview(false);
    setReviewUri(null);
    setHint(null);
    await begin();
  };

  /** Play back the reviewed take (real mode only). */
  const play = () => {
    if (isDemoMode || !reviewUri) return;
    try {
      removePlayer();
      const player = createAudioPlayer({ uri: reviewUri });
      playerRef.current = player;
      player.addListener('playbackStatusUpdate', (status) => {
        // A replaced player can still report; only the current one counts.
        if (playerRef.current !== player) return;
        if (status.error) {
          logger.warn('playback failed', status.error);
          setHint('Couldn’t play that back.');
          removePlayer();
        } else if (status.didJustFinish) {
          removePlayer();
        }
      });
      player.play();
    } catch (err) {
      logger.warn('playback failed', err);
      setHint('Couldn’t play that back.');
    }
  };

  /** Commit the reviewed take to the pipeline. */
  const submitReview = () => {
    if (!reviewUri) return;
    removePlayer();
    const store = useSessionStore.getState();
    store.setAudioUri(reviewUri);
    // One idempotency key per accepted take: retries reuse it (so a timeout
    // can't create two sessions), and every new Submit regenerates it (so a
    // stale key can never ride a fresh recording).
    store.setClientSessionId(generateUuid());
    store.setUploadedAudioPath(null);
    // The cue is shown immediately; if a word was mis-heard, the user corrects
    // the transcript and re-analyzes from the saved Session afterwards.
    router.push('/(flow)/processing');
  };

  const toggle = () => (recording ? void finish() : void begin());

  return (
    <SafeAreaView className="flex-1 bg-background">
      <View className="flex-1 items-center justify-center gap-8 px-6">
        <View className="items-center gap-1">
          <Text variant="heading">{activeSport.toUpperCase()}</Text>
          <Text variant="caption">{skillLevel}</Text>
          {idle ? (
            <View className="mt-2 flex-row gap-2">
              {(['gi', 'no-gi'] as const).map((option) => {
                const selected = option === gi;
                return (
                  <Pressable
                    key={option}
                    testID={`record-attire-${option}`}
                    accessibilityRole="button"
                    accessibilityLabel={
                      option === 'gi' ? 'Training in the gi' : 'Training no-gi'
                    }
                    accessibilityState={{ selected }}
                    hitSlop={8}
                    onPress={() => setTakeGi(option)}
                    className={`min-h-[44px] justify-center rounded-full border px-4 ${
                      selected
                        ? 'border-primary bg-primary/20'
                        : 'border-muted bg-surface'
                    }`}
                  >
                    <Text
                      variant="caption"
                      className={selected ? 'text-primary' : ''}
                    >
                      {option === 'gi' ? 'Gi' : 'No-gi'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          {focusArea && idle ? (
            <View className="mt-2 rounded-full bg-accent/20 px-4 py-1">
              <Text variant="caption" className="text-accent">
                Working on: {focusArea}
              </Text>
            </View>
          ) : null}
        </View>

        {review ? (
          <Card className="w-full items-center gap-4">
            <Text variant="heading">{formatTime(reviewDuration)}</Text>
            <Text variant="caption" className="text-center">
              Review your reflection, then submit when you’re happy with it.
            </Text>
            <View className="w-full flex-row gap-3">
              {!isDemoMode ? (
                <Button
                  testID="review-play"
                  title="Play"
                  variant="secondary"
                  className="flex-1"
                  onPress={play}
                />
              ) : null}
              <Button
                testID="review-rerecord"
                title="Re-record"
                variant="secondary"
                className="flex-1"
                onPress={() => void reRecord()}
              />
            </View>
            <Button
              testID="review-submit"
              title="Submit"
              className="w-full"
              onPress={submitReview}
            />
          </Card>
        ) : tooShort ? (
          <Card className="items-center gap-4 border border-accent">
            <Text variant="body" className="text-center">
              That was only {elapsed}s. Record at least {minRecordingSeconds}s
              for a useful cue.
            </Text>
            <View className="flex-row gap-3">
              <Button
                testID="record-keep"
                title="Keep recording"
                className="flex-1"
                onPress={() => void keepRecording()}
              />
              <Button
                testID="record-discard"
                title="Discard"
                variant="secondary"
                className="flex-1"
                onPress={() => void discard()}
              />
            </View>
          </Card>
        ) : (
          <>
            {idle ? (
              <View className="w-full">
                <StreakStrip
                  trends={trends}
                  loading={trendsLoading}
                  onPress={() => router.push('/(tabs)/log')}
                />
              </View>
            ) : null}

            <View className="h-44 w-44 items-center justify-center">
              {recording && !reducedMotion ? (
                <Animated.View
                  pointerEvents="none"
                  style={[
                    {
                      position: 'absolute',
                      width: '100%',
                      height: '100%',
                      borderRadius: 9999,
                      backgroundColor: '#5B8DEF',
                    },
                    ringStyle,
                  ]}
                />
              ) : null}
              {recording && reducedMotion ? (
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    width: '120%',
                    height: '120%',
                    borderRadius: 9999,
                    borderWidth: 4,
                    borderColor: '#5B8DEF',
                    opacity: 0.5,
                  }}
                />
              ) : null}
              <Pressable
                testID="record-toggle"
                accessibilityRole="button"
                accessibilityLabel={
                  recording ? 'Stop recording' : 'Start recording'
                }
                accessibilityState={{ selected: recording, busy: recording }}
                accessibilityHint={
                  recording
                    ? 'Double tap to stop and review your reflection'
                    : 'Double tap to start a voice reflection'
                }
                onPress={toggle}
                className={`h-44 w-44 items-center justify-center rounded-full ${
                  recording ? 'bg-danger' : 'bg-primary'
                }`}
              >
                <Text variant="heading">
                  {recording ? formatTime(elapsed) : 'Record'}
                </Text>
              </Pressable>
            </View>

            <Text variant="caption" className="text-center">
              {recording
                ? 'Tap to stop'
                : `Record a ${minRecordingSeconds}–${maxRecordingSeconds}s reflection after your session.`}
            </Text>

            {recording ? (
              <Button
                testID="record-cancel"
                title="Cancel"
                variant="ghost"
                onPress={() => void discard()}
              />
            ) : null}
          </>
        )}

        {hint ? (
          <Text variant="caption" className="text-center text-accent">
            {hint}
          </Text>
        ) : null}

        {isDemoMode ? (
          <Text variant="caption" className="text-center text-muted">
            Demo mode — no microphone used.
          </Text>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

// Stable tag so activate/deactivate pair and stay idempotent across renders.
const KEEP_AWAKE_TAG = 'flowlog-record';

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
