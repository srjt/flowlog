/**
 * Athlete controls — what the athlete says they were holding or had in place
 * during the key mistake, and how that reaches the coaching prompt.
 *
 * The coaching model never sees the transcript, only Extraction's facts. Those
 * facts had no home for a grip the athlete had secured, so a cue could ask for
 * a new grip with a hand that was already busy.
 *
 * Dependency-free on purpose, like `grounding.ts`: imported by BOTH the client
 * reference implementation AND the Supabase edge function, which must build the
 * same prompt. The wording here is sport-neutral; what counts as a control is
 * defined in each sport's extraction prompt.
 */

/** Ceiling on how many controls reach the prompt. */
export const MAX_ATHLETE_CONTROLS = 6;

/** Constrain the model's answer: a list of short, single-line, distinct strings. */
export function normaliseAthleteControls(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const cleaned = value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.replace(/\s+/g, ' ').trim())
    .filter((item) => item.length > 0);
  return [...new Set(cleaned)].slice(0, MAX_ATHLETE_CONTROLS);
}

const lettersOnly = (text: string): string =>
  text.toLowerCase().replace(/[^a-z]/g, '');

/**
 * Drop controls that name a term the athlete never said.
 *
 * The prompt already forbids inventing grips; this enforces the part code can
 * check. It can't tell WHOSE grip it was: a term the athlete used about the
 * opponent still passes. When it is wrong it loses a grip, which only returns
 * the cue to what it was before this field existed.
 */
export function spokenControls(
  controls: string[] = [],
  transcript: string,
  terms: string[] = [],
): string[] {
  const said = lettersOnly(transcript);
  return controls.filter((control) => {
    const named = lettersOnly(control);
    return terms.every((term) => !named.includes(term) || said.includes(term));
  });
}

/**
 * The prompt line for these controls. Empty when there are none, so a session
 * that names no control gets exactly the prompt it got before this existed.
 */
export function athleteControlsSection(controls: string[] = []): string {
  if (controls.length === 0) return '';
  return (
    `\n- What the practitioner had in place: ${controls.join('; ')}` +
    '\n  ("held" = still in place when it went wrong, "lost" = they had it and it was beaten, "tried" = never secured.' +
    ' The cue must fit this: do not give a busy hand or leg a second job without saying to release the first,' +
    ' and do not rely on anything lost or tried without saying how to get it.)'
  );
}
