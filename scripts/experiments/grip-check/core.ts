/** Scoring for the grip check. Pure, so it can be tested. */

export const RUNS = 3;
/** Pass rule, fixed before any paid call. */
export const MIN_FOUND = 0.8;
export const MIN_GAP_RUNS = 2;
/** Share of reads allowed to contain an invented grip. */
export const MAX_INVENTED = 0.03;

export interface ExpectedControl {
  label: string;
  /** Case-insensitive patterns. */
  match: string;
  unless?: string;
  /** Accepted states: held, lost, tried. */
  states: string[];
  /** True when the old summary left this one out. */
  gap: boolean;
}
export interface ExpectedSession {
  /** Number on the judging page. */
  page: number;
  id: string;
  controls: ExpectedControl[];
  /** Pattern for grips that were the opponent's, not the athlete's. */
  opponents: string | null;
  /** Already used to write the prompt: shown, never counted. */
  seen?: boolean;
}
export interface RunScore {
  /** One per expected control, in order. */
  found: ('yes' | 'wrong state' | 'no')[];
  /** Named something the transcript never mentions, or the opponent's grip. */
  invented: string[];
}

const CONTROL_WORDS =
  'collar|sleeve|lapel|belt|pant|wrist|underhook|overhook|whizzer|kimura|frame|kneeshield|hook|triangle|guillotine|crossface|headlock|armbar|arrow|choke|lasso|spider|waist|ankle'.split(
    '|',
  );
const squash = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
const test = (pattern: string, s: string) => new RegExp(pattern, 'i').test(s);
export const stateOf = (item: string): string | null =>
  item.match(/\((held|lost|tried)\)\s*$/i)?.[1]?.toLowerCase() ?? null;

export function scoreRun(
  items: string[],
  expected: ExpectedSession,
  transcript: string,
): RunScore {
  const said = squash(transcript);
  return {
    found: expected.controls.map((c) => {
      const hits = items.filter(
        (i) => test(c.match, i) && !(c.unless && test(c.unless, i)),
      );
      if (hits.length === 0) return 'no';
      return hits.some((i) => c.states.includes(stateOf(i) ?? ''))
        ? 'yes'
        : 'wrong state';
    }),
    invented: items.filter(
      (i) =>
        // They named no grip of their own, so any answer is made up.
        expected.controls.length === 0 ||
        (expected.opponents !== null && test(expected.opponents, i)) ||
        CONTROL_WORDS.some((w) => squash(i).includes(w) && !said.includes(w)),
    ),
  };
}

export interface Verdict {
  found: number;
  total: number;
  gapsClosed: number;
  gaps: number;
  /** Reads that contain at least one invented grip. */
  invented: number;
  reads: number;
  pass: boolean;
}

export function verdict(
  sessions: { expected: ExpectedSession; runs: RunScore[] }[],
): Verdict {
  let found = 0;
  let total = 0;
  let gaps = 0;
  let gapsClosed = 0;
  let invented = 0;
  let reads = 0;
  for (const { expected, runs } of sessions) {
    if (expected.seen) continue;
    reads += runs.length;
    invented += runs.filter((r) => r.invented.length > 0).length;
    expected.controls.forEach((c, i) => {
      const hits = runs.filter((r) => r.found[i] === 'yes').length;
      found += hits;
      total += runs.length;
      if (c.gap) {
        gaps++;
        if (hits >= MIN_GAP_RUNS) gapsClosed++;
      }
    });
  }
  return {
    found,
    total,
    gapsClosed,
    gaps,
    invented,
    reads,
    pass:
      total > 0 &&
      found / total >= MIN_FOUND &&
      gapsClosed === gaps &&
      invented / reads <= MAX_INVENTED,
  };
}
