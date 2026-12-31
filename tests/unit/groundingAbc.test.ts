/** The grounding A/B/C test: eligibility, prompts, blinding and the scoring rule. */
import {
  ARMS,
  LETTERS,
  buildItem,
  makeKey,
  recentMistakes,
  score,
  signTest,
  transcriptTemplate,
  type Answers,
  type Arm,
  type Item,
  type Key,
  type SessionRow,
  type StoreRecord,
  type Verdict,
} from '../../scripts/experiments/grounding-abc/core';
import { renderPage } from '../../scripts/experiments/grounding-abc/page';
import { BJJ_COACHING_PROMPT } from '@/sports/bjj/bjjPrompts';

const row = (o: Partial<SessionRow> = {}): SessionRow => ({
  id: 's1',
  user_id: 'u1',
  session_date: '2026-08-10T10:00:00Z',
  raw_transcript:
    'I was stuck on bottom in half guard and lost the underhook, so he flattened me.',
  key_mistake: 'Lost the underhook and got flattened',
  opponent_action: 'Won the underhook',
  positions_visited: ['half guard'],
  skill_level: 'Blue Belt',
  perspective: 'bottom',
  ...o,
});

const record = (o: Partial<StoreRecord> = {}): StoreRecord => ({
  id: 'r1',
  position: 'half-guard-bottom',
  prescription: 'Win the underhook before you are flattened',
  why: 'A flattened body has no hip movement',
  detail: 'Elbow inside, head on the chest',
  counter: '',
  gi: 'either',
  level: 'any',
  opponent: '',
  ...o,
});

const item = (s = row(), all = [s], store = [record()]): Item => {
  const built = buildItem(s, all, store);
  if (typeof built === 'string') throw new Error(`skipped: ${built}`);
  return built;
};

describe('which sessions take part', () => {
  it.each([
    ['too_short', row({ raw_transcript: 'Good class today' }), [record()]],
    [
      'no_mistake',
      row({ key_mistake: 'No specific mistake was described.' }),
      [record()],
    ],
    ['no_position', row({ positions_visited: [] }), [record()]],
    ['no_records', row(), []],
    ['no_records', row(), [record({ position: 'mount-bottom' })]],
  ])('leaves out %s', (why, s, store) => {
    expect(
      buildItem(s as SessionRow, [s as SessionRow], store as StoreRecord[]),
    ).toBe(why);
  });

  it('drops records that contradict what the athlete wore', () => {
    const s = row({ gi: 'no-gi' });
    expect(buildItem(s, [s], [record({ gi: 'gi' })])).toBe('no_records');
  });
});

describe('the three prompts', () => {
  it('fills every placeholder in every arm', () => {
    for (const arm of ARMS) expect(item().prompts[arm]).not.toMatch(/\{\{/);
  });

  it('A and B differ only by the records', () => {
    const { records, no_records } = item().prompts;
    expect(records).toContain('Win the underhook before you are flattened');
    expect(no_records).not.toContain('REFERENCE MECHANICS');
    const at = records.indexOf('\n\nREFERENCE MECHANICS');
    expect(records.slice(0, at)).toBe(no_records.slice(0, at));
  });

  it('only C sees the transcript, and C sees no extracted fields or records', () => {
    const { records, no_records, transcript } = item().prompts;
    const said = row().raw_transcript as string;
    expect(transcript).toContain(said);
    expect(records).not.toContain(said);
    expect(no_records).not.toContain(said);
    expect(transcript).not.toContain('Won the underhook');
    expect(transcript).not.toContain('REFERENCE MECHANICS');
    expect(transcript).not.toMatch(/do NOT receive the raw transcript/i);
  });

  it('C keeps the production rules word for word', () => {
    const rules = BJJ_COACHING_PROMPT.slice(
      BJJ_COACHING_PROMPT.indexOf('Produce ONE'),
    );
    expect(transcriptTemplate()).toContain(rules);
  });

  it('fails loudly if the production prompt changes shape', () => {
    expect(() => transcriptTemplate('something else')).toThrow(
      /prompt changed/,
    );
  });

  it('treats braces in a transcript as text', () => {
    const s = row({
      raw_transcript: `${row().raw_transcript} {{SKILL_LEVEL}} $& ok`,
    });
    expect(item(s).prompts.transcript).toContain('{{SKILL_LEVEL}} $& ok');
  });
});

it('history is this athlete, earlier sessions only, newest first, at most five', () => {
  const s = row();
  const older = [1, 2, 3, 4, 5, 6].map((d) =>
    row({
      id: `o${d}`,
      session_date: `2026-08-0${d}T10:00:00Z`,
      key_mistake: `m${d}`,
    }),
  );
  const later = row({
    id: 'l',
    session_date: '2026-08-11T10:00:00Z',
    key_mistake: 'later',
  });
  const other = row({
    id: 'x',
    user_id: 'u2',
    session_date: '2026-08-09T10:00:00Z',
    key_mistake: 'other',
  });
  expect(recentMistakes([...older, later, other, s], s)).toEqual([
    'm6',
    'm5',
    'm4',
    'm3',
    'm2',
  ]);
});

describe('blinding', () => {
  it('gives every session all three arms, and does not favour a letter', () => {
    let seed = 1;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const key = makeKey(
      Array.from({ length: 600 }, (_, i) => `s${i}`),
      random,
    );
    const inX: Record<string, number> = {};
    for (const letters of Object.values(key)) {
      expect(LETTERS.map((l) => letters[l]).sort()).toEqual([...ARMS].sort());
      inX[letters.X] = (inX[letters.X] ?? 0) + 1;
    }
    for (const arm of ARMS)
      expect(Math.abs((inX[arm] ?? 0) - 200)).toBeLessThan(50);
  });

  it('the page never names an arm, and a transcript cannot break out of it', () => {
    const html = renderPage('run', [
      {
        id: 's1',
        transcript: '</script><b>hi',
        cues: { X: 'one', Y: 'two', Z: 'three' },
      },
    ]);
    for (const arm of ['no_records', 'grounding', 'grounded'])
      expect(html).not.toContain(arm);
    expect(html.match(/<\/script>/g)).toHaveLength(1);
  });
});

describe('scoring', () => {
  const run = (
    rows: { a: Verdict; b: Verdict; c: Verdict; best?: Arm | 'none' }[],
  ) => {
    const key: Key = {};
    const answers: Answers = {};
    rows.forEach((r, i) => {
      // A different letter order per session, so a fixed-letter bug shows up.
      const order = [0, 1, 2].map((n) => ARMS[(n + i) % 3] as Arm);
      const verdict = { records: r.a, no_records: r.b, transcript: r.c };
      key[`s${i}`] = { X: order[0], Y: order[1], Z: order[2] } as Key[string];
      const best = r.best ?? 'none';
      answers[`s${i}`] = {
        verdicts: Object.fromEntries(
          LETTERS.map((l, n) => [l, verdict[order[n] as Arm]]),
        ),
        best: best === 'none' ? 'none' : LETTERS[order.indexOf(best)],
      };
    });
    return score(answers, key);
  };
  const times = <T>(n: number, x: T): T[] => Array.from({ length: n }, () => x);

  it('knows the odds of a fair coin', () => {
    expect(signTest(0, 0)).toBe(1);
    expect(signTest(5, 5)).toBeCloseTo(1 / 32);
    expect(signTest(8, 14)).toBeCloseTo(0.395, 2);
  });

  it('keeps grounding only when A clearly beats both', () => {
    const r = run(times(20, { a: 'sound', b: 'wrong', c: 'shallow' }));
    expect(r.decision).toBe('keep_grounding');
    expect(r.counts.records.sound).toBe(20);
    expect(r.counts.no_records.wrong).toBe(20);
  });

  it('drops grounding when A beats only one of them, or nothing is clear', () => {
    expect(
      run(times(20, { a: 'sound', b: 'wrong', c: 'sound' })).decision,
    ).toBe('drop_grounding');
    expect(
      run(times(20, { a: 'sound', b: 'sound', c: 'sound' })).decision,
    ).toBe('drop_grounding');
  });

  it('uses the best pick only to split equal verdicts', () => {
    const r = run([
      { a: 'sound', b: 'sound', c: 'wrong', best: 'records' },
      { a: 'shallow', b: 'sound', c: 'wrong', best: 'records' },
    ]);
    expect(r.recordsVsNone).toMatchObject({ wins: 1, losses: 1, ties: 0 });
  });

  it('is not a clear win if it adds wrong cues', () => {
    const r = run([
      ...times(15, { a: 'sound', b: 'shallow', c: 'wrong' } as const),
      ...times(5, { a: 'wrong', b: 'shallow', c: 'wrong' } as const),
    ]);
    expect(r.recordsVsNone.p).toBeLessThan(0.05);
    expect(r.recordsVsNone.clear).toBe(false);
  });

  it('ignores unfinished sessions and refuses to decide on too few', () => {
    const r = run(times(19, { a: 'sound', b: 'wrong', c: 'wrong' }));
    expect(r.decision).toBe('not_enough');
    expect(
      score(
        { s0: { verdicts: { X: 'sound' } } },
        { s0: { X: 'records', Y: 'no_records', Z: 'transcript' } },
      ).judged,
    ).toBe(0);
  });
});
