/** The coaching-prompt test: the candidate, blinding and the decision rule. */
import {
  BJJ_COACHING_CHECKS,
  BJJ_COACHING_PROMPT_CANDIDATE,
} from '@/sports/bjj/bjjCoachingCandidate';
import { BJJ_COACHING_PROMPT } from '@/sports/bjj/bjjPrompts';
import type {
  SessionRow,
  Verdict,
} from '../../scripts/experiments/grounding-abc/core';
import { renderPage } from '../../scripts/experiments/grounding-abc/page';
import {
  ARMS,
  buildItem,
  makeKey,
  score,
  type Answer,
  type Key,
} from '../../scripts/experiments/prompt-ab/core';

const row: SessionRow = {
  id: 's1',
  user_id: 'u1',
  session_date: '2026-09-01T10:00:00Z',
  raw_transcript:
    'He beat my frame from half guard and flattened me out again.',
  key_mistake: 'Lost the frame and got flattened.',
  opponent_action: 'Drove a crossface.',
  positions_visited: ['Half Guard'],
};

describe('the candidate prompt', () => {
  it('is the live prompt plus the checks, and nothing else', () => {
    expect(BJJ_COACHING_PROMPT_CANDIDATE).toContain(BJJ_COACHING_CHECKS);
    expect(BJJ_COACHING_PROMPT_CANDIDATE.replace(BJJ_COACHING_CHECKS, '')).toBe(
      BJJ_COACHING_PROMPT,
    );
  });

  it('gives both arms the same input and no records', () => {
    const item = buildItem(row, [row]);
    if (typeof item === 'string') throw new Error(item);
    expect(item.prompts.candidate.replace(BJJ_COACHING_CHECKS, '')).toBe(
      item.prompts.current,
    );
    for (const arm of ARMS) {
      expect(item.prompts[arm]).not.toMatch(/\{\{|REFERENCE MECHANICS/);
    }
  });
});

it('skips sessions with nothing to coach', () => {
  expect(buildItem({ ...row, raw_transcript: 'Good class' }, [])).toBe(
    'too_short',
  );
  expect(buildItem({ ...row, key_mistake: null }, [])).toBe('no_mistake');
});

it('hides which prompt wrote which cue, and shows only two cues', () => {
  const key = makeKey(['a', 'b'], () => 0.1);
  for (const k of Object.values(key)) {
    expect([k.X, k.Y].sort()).toEqual(['candidate', 'current']);
  }
  const html = renderPage('r', [
    { id: 'a', transcript: 't', cues: { X: 'one', Y: 'two' } },
  ]);
  expect(html).not.toMatch(/candidate|"current"/);
});

describe('the decision', () => {
  const run = (rows: [current: Verdict, candidate: Verdict, n: number][]) => {
    const key: Key = {};
    const answers: Record<string, Answer> = {};
    rows
      .flatMap(([a, b, n]) => Array.from({ length: n }, () => [a, b] as const))
      .forEach(([current, candidate], i) => {
        // Swap letters every other session, so a fixed-letter bug shows up.
        const flip = i % 2 === 0;
        key[`s${i}`] = flip
          ? { X: 'current', Y: 'candidate' }
          : { X: 'candidate', Y: 'current' };
        answers[`s${i}`] = {
          verdicts: flip
            ? { X: current, Y: candidate }
            : { X: candidate, Y: current },
          best: 'none',
        };
      });
    return score(answers, key);
  };

  it('adopts a clear win with fewer wrong cues', () => {
    const r = run([
      ['wrong', 'sound', 6],
      ['sound', 'wrong', 1],
      ['sound', 'sound', 25],
    ]);
    expect(r).toMatchObject({ better: 6, worse: 1, same: 25 });
    expect(r.decision).toBe('adopt');
  });

  it('keeps the current prompt when it is even, or worse', () => {
    expect(run([['sound', 'sound', 40]]).decision).toBe('keep_current');
    expect(run([['sound', 'wrong', 40]]).decision).toBe('keep_current');
  });

  it('keeps the current prompt when wins come without fewer wrong cues', () => {
    expect(run([['shallow', 'sound', 40]]).decision).toBe('keep_current');
  });

  it('does not let the best pick decide', () => {
    const key: Key = {};
    const answers: Record<string, Answer> = {};
    for (let i = 0; i < 40; i++) {
      key[`s${i}`] = { X: 'candidate', Y: 'current' };
      answers[`s${i}`] = { verdicts: { X: 'sound', Y: 'sound' }, best: 'X' };
    }
    const r = score(answers, key);
    expect(r).toMatchObject({ better: 0, same: 40, decision: 'keep_current' });
    expect(r.bestPicks.candidate).toBe(40);
  });

  it('says nothing below the minimum', () => {
    expect(run([['wrong', 'sound', 29]]).decision).toBe('not_enough');
  });
});
