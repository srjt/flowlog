/**
 * The pure half of the prompt test: the two prompts per session, the shuffle
 * and the decision rule. No files, no network.
 */
import { BJJ_COACHING_PROMPT } from '../../../src/sports/bjj/bjjPrompts.ts';
import { BJJ_COACHING_PROMPT_CANDIDATE } from '../../../src/sports/bjj/bjjCoachingCandidate.ts';
import {
  MAX_WORDS,
  MIN_TRANSCRIPT_WORDS,
  fill,
  recentMistakes,
  shuffled,
  signTest,
  words,
  type SessionRow,
  type Verdict,
} from '../grounding-abc/core.ts';

export const ARMS = ['current', 'candidate'] as const;
export type Arm = (typeof ARMS)[number];
export const LETTERS = ['X', 'Y'] as const;
export type Letter = (typeof LETTERS)[number];

export interface Item {
  sessionId: string;
  transcript: string;
  prompts: Record<Arm, string>;
}

/** One session's two prompts, or why it can't take part. */
export function buildItem(
  s: SessionRow,
  all: SessionRow[],
): Item | 'too_short' | 'no_mistake' {
  const transcript = (s.raw_transcript ?? '').trim();
  const keyMistake = (s.key_mistake ?? '').trim();
  if (words(transcript) < MIN_TRANSCRIPT_WORDS) return 'too_short';
  if (!keyMistake || /^no specific/i.test(keyMistake)) return 'no_mistake';
  const values = {
    SKILL_LEVEL: s.skill_level ?? 'Blue Belt',
    KEY_MISTAKE: keyMistake,
    OPPONENT_ACTION: s.opponent_action ?? '',
    POSITIONS_VISITED: (s.positions_visited ?? []).join(', ') || 'none',
    RECENT_MISTAKES: recentMistakes(all, s).join('; ') || 'none recorded',
    DOMINANT_WEAKNESS: 'not yet established',
    // Grounding lost its own test, so neither prompt gets records.
    GROUNDING: '',
    MAX_WORDS: String(MAX_WORDS),
  };
  return {
    sessionId: s.id,
    transcript,
    prompts: {
      current: fill(BJJ_COACHING_PROMPT, values),
      candidate: fill(BJJ_COACHING_PROMPT_CANDIDATE, values),
    },
  };
}

export type Key = Record<string, Record<Letter, Arm>>;

export function makeKey(ids: string[], random: () => number): Key {
  return Object.fromEntries(
    ids.map((id) => {
      const [x, y] = shuffled(ARMS, random);
      return [id, { X: x, Y: y } as Record<Letter, Arm>];
    }),
  );
}

export interface Answer {
  verdicts: Partial<Record<Letter, Verdict>>;
  best?: Letter | 'none';
}

/** Fewer fully judged sessions than this and no result is shown. */
export const MIN_JUDGED = 30;
/** One-sided chance of luck a win has to beat. */
export const CLEAR_P = 0.1;

export interface Report {
  judged: number;
  counts: Record<Arm, Record<Verdict, number>>;
  /** For information. Not part of the decision. */
  bestPicks: Record<Arm | 'none', number>;
  better: number;
  worse: number;
  same: number;
  p: number;
  decision: 'not_enough' | 'adopt' | 'keep_current';
}

const RANK = { sound: 2, shallow: 1, wrong: 0 } as const;

/**
 * Adopt the candidate only if it has fewer wrong cues AND wins head to head
 * beyond luck. Only the verdicts count. Letting the "best" pick split equal
 * ones buries the question (is it wrong less often?) in taste: in simulation it
 * cut the chance of spotting a halved wrong rate from about 48% to 30%.
 */
export function score(answers: Record<string, Answer>, key: Key): Report {
  const zero = () => ({ sound: 0, shallow: 0, wrong: 0, cant_tell: 0 });
  const counts = { current: zero(), candidate: zero() };
  const bestPicks = { current: 0, candidate: 0, none: 0 };
  let judged = 0;
  let better = 0;
  let worse = 0;
  let same = 0;
  // Wrong cues only in sessions where both could be judged, so a "can't tell"
  // on one side can't make the other look worse.
  const wrong = { current: 0, candidate: 0 };
  for (const [id, letters] of Object.entries(key)) {
    const a = answers[id];
    if (!a?.best || LETTERS.some((l) => !a.verdicts[l])) continue;
    judged++;
    const by = {} as Record<Arm, Verdict>;
    for (const l of LETTERS) by[letters[l]] = a.verdicts[l] as Verdict;
    for (const arm of ARMS) counts[arm][by[arm]]++;
    bestPicks[a.best === 'none' ? 'none' : letters[a.best]]++;
    if (by.current === 'cant_tell' || by.candidate === 'cant_tell') continue;
    for (const arm of ARMS) if (by[arm] === 'wrong') wrong[arm]++;
    const diff = RANK[by.candidate] - RANK[by.current];
    if (diff > 0) better++;
    else if (diff < 0) worse++;
    else same++;
  }
  const p = signTest(better, better + worse);
  return {
    judged,
    counts,
    bestPicks,
    better,
    worse,
    same,
    p,
    decision:
      judged < MIN_JUDGED
        ? 'not_enough'
        : p < CLEAR_P && wrong.candidate < wrong.current
          ? 'adopt'
          : 'keep_current',
  };
}
