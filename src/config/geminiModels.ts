/**
 * Default Gemini models, and the check on which one really answered.
 *
 * Single-sourced: the edge function (`supabase/functions/_shared/ai.ts`), the
 * client providers and the scripts all import this. Keep it free of any `@/`,
 * node, Deno or React Native import.
 *
 * Why it exists: `gemini-2.5-flash` was named in five places when Google
 * retired it on 2026-12-01 and began answering its requests with
 * `gemini-3.5-flash-lite`. Nothing failed, so nothing reported it.
 */

/**
 * Extraction and the other structured-field stages.
 *
 * On 26 invented transcripts with known answers, run twice (2026-12-30), it
 * scored within 2 checks in 40 of Gemini 3.6 and 3.8 Flash on every field, in
 * about 0.9 s against 2-4 s, at about a quarter of the price or less. It is also what `gemini-2.5-flash` has been answered by since its
 * retirement, so naming it changes no output.
 */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

/**
 * Used when the primary model is unavailable. A session on this path still
 * gets a cue, so it is chosen for cue writing: the default model above aimed
 * more cues at the wrong problem.
 */
export const DEFAULT_GEMINI_FALLBACK_MODEL = 'gemini-3.8-flash';

/** Picks a diagram's arrows from a cue. Must be Gemini 3 or later. */
export const DEFAULT_GEMINI_DIAGRAM_MODEL = 'gemini-helium';

/**
 * Thinking for the fallback call. The athlete has already waited for one
 * failed call; at its own default this model took up to 13 s, and at `low`
 * about 2-3 s. Gemini 3 and later accept it.
 */
export const GEMINI_FALLBACK_THINKING_LEVEL = 'low';

/**
 * The model that produced a `generateContent` response, from its
 * `modelVersion`. Google can answer a retired name with another model, so the
 * name we asked for is only the fallback when the response omits the field.
 */
export function answeredModel(
  response: { modelVersion?: unknown } | null | undefined,
  requested: string,
): string {
  const version = response?.modelVersion;
  return typeof version === 'string' && version.trim()
    ? version.trim()
    : requested;
}
