/**
 * The pure half of the grounding A/B/C test: which sessions can take part, the
 * three prompts, the shuffle, and the scoring rule. No files, no network.
 *
 *   records     today's setup: extracted fields + mined records
 *   no_records  the same prompt with the records left out
 *   transcript  the same coach and rules, given the full transcript instead of
 *               the extracted fields, and no records
 *
 * All three use the same model and settings, so a difference between them comes
 * from what the model was told and nothing else.
 */

import {
  candidatePositions,
  groundingSection,
  rankRecords,
  type GroundableRecord,
} from '../../../src/sports/grounding.ts';
import {
  filterByGiContext,
  resolveGiContext,
} from '../../../src/sports/giContext.ts';
import { BJJ_COACHING_PROMPT } from '../../../src/sports/bjj/bjjPrompts.ts';
import { BJJ_VOCABULARY_FLAT } from '../../../src/sports/bjj/bjjVocabulary.ts';

export const ARMS = ['records', 'no_records', 'transcript'] as const;
export type Arm = (typeof ARMS)[number];

export const LETTERS = ['X', 'Y', 'Z'] as const;
export type Letter = (typeof LETTERS)[number];

/** A session row, as the database exports it. The last two are newer columns. */
export interface SessionRow {
  id: string;
  user_id: string;
  session_date: string;
  raw_transcript: string | null;
  key_mistake: string | null;
  opponent_action: string | null;
  positions_visited: string[] | null;
  skill_level?: string | null;
  perspective?: string | null;
  gi?: string | null;
}

export type StoreRecord = GroundableRecord & { id: string; position: string };

export type Skip = 'too_short' | 'no_mistake' | 'no_position' | 'no_records';

export interface Item {
  sessionId: string;
  transcript: string;
  recordIds: string[];
  prompts: Record<Arm, string>;
}

/** The pipeline declines shorter recordings, so they never get a cue (#44). */
export const MIN_TRANSCRIPT_WORDS = 8;
const RECENT_MISTAKES_WINDOW = 5;
export const MAX_WORDS = 25;

export const words = (text: string): number =>
  text.split(/\s+/).filter(Boolean).length;

/** Replace exactly one passage, or fail: a silent miss would test the wrong prompt. */
function swap(text: string, from: string | RegExp, to: string): string {
  const next = text.replace(from, () => to);
  if (next === text) {
    throw new Error(`The coaching prompt changed: can't find ${String(from)}`);
  }
  return next;
}

/**
 * The production coaching prompt with its INPUT swapped for the transcript.
 * Derived rather than rewritten, so the coach, rules and output format can't
 * drift from the real one, and no BJJ prompt text lives outside `src/sports/`.
 */
export function transcriptTemplate(
  prompt: string = BJJ_COACHING_PROMPT,
): string {
  let out = swap(
    prompt,
    /You receive structured JSON[^\n]*/,
    "You receive the transcript of a practitioner's own voice note about the session, and their recent history. Work out what actually went wrong from what they say.",
  );
  out = swap(out, /- This session's key mistake: [^\n]*\n/, '');
  out = swap(out, /- Opponent action: [^\n]*\n/, '');
  out = swap(out, /- Positions visited: [^\n]*\n/, '');
  return swap(
    out,
    '{{GROUNDING}}',
    '\n\nTranscript:\n"""\n{{TRANSCRIPT}}\n"""',
  );
}

export function fill(template: string, values: Record<string, string>): string {
  // One pass, so a transcript containing "{{...}}" can't be filled in turn.
  const out = template.replace(/\{\{([A-Z_]+)\}\}/g, (whole, key: string) => {
    const value = values[key];
    if (value === undefined) throw new Error(`Unfilled placeholder ${whole}`);
    return value;
  });
  return out;
}

/** The athlete's last few mistakes before this session, newest first. */
export function recentMistakes(all: SessionRow[], s: SessionRow): string[] {
  const at = Date.parse(s.session_date);
  return all
    .filter(
      (o) =>
        o.user_id === s.user_id &&
        o.id !== s.id &&
        Date.parse(o.session_date) < at &&
        o.key_mistake,
    )
    .sort((a, b) => Date.parse(b.session_date) - Date.parse(a.session_date))
    .slice(0, RECENT_MISTAKES_WINDOW)
    .map((o) => o.key_mistake as string);
}

/**
 * Build one session's three prompts, or say why it can't take part.
 *
 * Only sessions that would really be grounded count. Where no record reaches
 * the prompt, `records` and `no_records` are the same prompt, and including
 * them would pad the test with coin flips.
 */
export function buildItem(
  s: SessionRow,
  all: SessionRow[],
  store: StoreRecord[],
): Item | Skip {
  const transcript = (s.raw_transcript ?? '').trim();
  const keyMistake = (s.key_mistake ?? '').trim();
  if (words(transcript) < MIN_TRANSCRIPT_WORDS) return 'too_short';
  if (!keyMistake || /^no specific/i.test(keyMistake)) return 'no_mistake';

  const perspective =
    s.perspective === 'top' || s.perspective === 'bottom'
      ? s.perspective
      : 'unknown';
  const positionsVisited = s.positions_visited ?? [];
  const opponentAction = s.opponent_action ?? '';
  const ids = candidatePositions({
    positionsVisited,
    keyMistake,
    opponentAction,
    perspective,
    rawTranscript: transcript,
  });
  if (ids.length === 0) return 'no_position';

  const gi = resolveGiContext({
    toggle: s.gi === 'gi' || s.gi === 'no-gi' ? s.gi : null,
    stated: null,
    transcript,
  }).gi;
  const picked = rankRecords(
    filterByGiContext(
      store.filter((r) => ids.includes(r.position)),
      gi,
    ),
    keyMistake,
    undefined,
    undefined,
    BJJ_VOCABULARY_FLAT,
  );
  if (picked.length === 0) return 'no_records';

  const shared = {
    SKILL_LEVEL: s.skill_level ?? 'Blue Belt',
    RECENT_MISTAKES: recentMistakes(all, s).join('; ') || 'none recorded',
    // Not stored per session, so it can't be replayed. The same in every arm.
    DOMINANT_WEAKNESS: 'not yet established',
    MAX_WORDS: String(MAX_WORDS),
  };
  const structured = {
    ...shared,
    KEY_MISTAKE: keyMistake,
    OPPONENT_ACTION: opponentAction,
    POSITIONS_VISITED: positionsVisited.join(', ') || 'none',
  };
  return {
    sessionId: s.id,
    transcript,
    recordIds: picked.map((r) => r.id),
    prompts: {
      records: fill(BJJ_COACHING_PROMPT, {
        ...structured,
        GROUNDING: groundingSection(picked),
      }),
      no_records: fill(BJJ_COACHING_PROMPT, { ...structured, GROUNDING: '' }),
      transcript: fill(transcriptTemplate(), {
        ...shared,
        TRANSCRIPT: transcript,
      }),
    },
  };
}

// ── Blinding ────────────────────────────────────────────────────────────────

/** Which arm hides behind each letter, per session. Never put in the page. */
export type Key = Record<string, Record<Letter, Arm>>;

export function shuffled<T>(list: readonly T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

export function makeKey(sessionIds: string[], random: () => number): Key {
  return Object.fromEntries(
    sessionIds.map((id) => {
      const [x, y, z] = shuffled(ARMS, random);
      return [id, { X: x, Y: y, Z: z } as Record<Letter, Arm>];
    }),
  );
}

// ── Scoring ─────────────────────────────────────────────────────────────────

export type Verdict = 'sound' | 'shallow' | 'wrong' | 'cant_tell';
export interface Answer {
  verdicts: Partial<Record<Letter, Verdict>>;
  best?: Letter | 'none';
}
export type Answers = Record<string, Answer>;

const RANK: Record<Exclude<Verdict, 'cant_tell'>, number> = {
  sound: 2,
  shallow: 1,
  wrong: 0,
};

/** Fewer fully judged sessions than this and no decision is reported. */
export const MIN_JUDGED = 20;
/** One-sided chance of a win count this high if the two were equally good. */
export const CLEAR_P = 0.05;

export interface Duel {
  wins: number;
  losses: number;
  ties: number;
  p: number;
  /** Beyond luck, and not by adding wrong cues. */
  clear: boolean;
}

/** P(at least `wins` heads in `n` fair flips). */
export function signTest(wins: number, n: number): number {
  let total = 0;
  let choose = 1;
  for (let k = 0; k <= n; k++) {
    if (k >= wins) total += choose;
    choose = (choose * (n - k)) / (k + 1);
  }
  return Math.min(1, total / 2 ** n);
}

export interface Report {
  judged: number;
  counts: Record<Arm, Record<Verdict, number>>;
  bestPicks: Record<Arm | 'none', number>;
  recordsVsNone: Duel;
  recordsVsTranscript: Duel;
  transcriptVsNone: Duel;
  decision: 'not_enough' | 'keep_grounding' | 'drop_grounding';
}

export function score(answers: Answers, key: Key): Report {
  const zero = () => ({ sound: 0, shallow: 0, wrong: 0, cant_tell: 0 });
  const counts: Report['counts'] = {
    records: zero(),
    no_records: zero(),
    transcript: zero(),
  };
  const bestPicks: Report['bestPicks'] = {
    records: 0,
    no_records: 0,
    transcript: 0,
    none: 0,
  };
  const rows: { verdicts: Record<Arm, Verdict>; best: Arm | 'none' }[] = [];

  for (const [id, letters] of Object.entries(key)) {
    const a = answers[id];
    if (!a?.best || LETTERS.some((l) => !a.verdicts[l])) continue;
    const verdicts = {} as Record<Arm, Verdict>;
    for (const l of LETTERS) {
      const v = a.verdicts[l] as Verdict;
      verdicts[letters[l]] = v;
      counts[letters[l]][v]++;
    }
    const best = a.best === 'none' ? 'none' : letters[a.best];
    bestPicks[best]++;
    rows.push({ verdicts, best });
  }

  const duel = (a: Arm, b: Arm): Duel => {
    let wins = 0;
    let losses = 0;
    let ties = 0;
    let wrongA = 0;
    let wrongB = 0;
    for (const { verdicts, best } of rows) {
      const va = verdicts[a];
      const vb = verdicts[b];
      if (va === 'cant_tell' || vb === 'cant_tell') continue;
      if (va === 'wrong') wrongA++;
      if (vb === 'wrong') wrongB++;
      // The verdict decides; the "best" pick only splits equal verdicts.
      const diff =
        RANK[va] - RANK[vb] || Number(best === a) - Number(best === b);
      if (diff > 0) wins++;
      else if (diff < 0) losses++;
      else ties++;
    }
    const p = signTest(wins, wins + losses);
    return { wins, losses, ties, p, clear: p <= CLEAR_P && wrongA <= wrongB };
  };

  const recordsVsNone = duel('records', 'no_records');
  const recordsVsTranscript = duel('records', 'transcript');
  return {
    judged: rows.length,
    counts,
    bestPicks,
    recordsVsNone,
    recordsVsTranscript,
    transcriptVsNone: duel('transcript', 'no_records'),
    decision:
      rows.length < MIN_JUDGED
        ? 'not_enough'
        : recordsVsNone.clear && recordsVsTranscript.clear
          ? 'keep_grounding'
          : 'drop_grounding',
  };
}
