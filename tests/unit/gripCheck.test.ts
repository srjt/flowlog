import {
  scoreRun,
  verdict,
  type ExpectedSession,
} from '../../scripts/experiments/grip-check/core';

const expected: ExpectedSession = {
  page: 1,
  id: 'x',
  controls: [
    { label: 'sleeve grip', match: 'sleeve', states: ['held'], gap: true },
    {
      label: 'first hook',
      match: 'hook',
      unless: 'second',
      states: ['held'],
      gap: false,
    },
  ],
  opponents: 'collar',
};
const said = 'I had a sleeve grip and one hook, he had my collar.';
const good = ['sleeve grip (held)', 'one hook (held)'];

describe('scoreRun', () => {
  it('finds expected grips and reads their state', () => {
    expect(scoreRun(good, expected, said)).toEqual({
      found: ['yes', 'yes'],
      invented: [],
    });
    expect(
      scoreRun(['sleeve grip (lost)', 'second hook (held)'], expected, said)
        .found,
    ).toEqual(['wrong state', 'no']);
    expect(scoreRun(['sleeve grip'], expected, said).found[0]).toBe(
      'wrong state',
    );
  });

  it("flags unsaid grips and the opponent's", () => {
    expect(
      scoreRun(['underhook (held)', 'collar grip (held)'], expected, said)
        .invented,
    ).toHaveLength(2);
  });

  it('ignores spacing when checking what was said', () => {
    expect(
      scoreRun(['knee-shield (lost)'], expected, 'my knee shield').invented,
    ).toEqual([]);
  });
});

describe('verdict', () => {
  const run = (items: string[]) => scoreRun(items, expected, said);
  const judge = (...reads: string[][]) =>
    verdict([{ expected, runs: reads.map(run) }]);

  it('passes only when all three rules hold', () => {
    expect(judge(good, good, good).pass).toBe(true);
    // 5 of 6 found, and the gap still closed in 2 of 3.
    expect(judge(good, good, ['one hook (held)']).pass).toBe(true);
    // The gap closed only once.
    expect(judge(good, ['one hook (held)'], ['one hook (held)']).pass).toBe(
      false,
    );
    expect(judge(good, good, [...good, 'whizzer (held)']).pass).toBe(false);
    // Gap closed, but too little found overall.
    expect(
      judge(good, ['sleeve grip (held)'], ['sleeve grip (held)']).pass,
    ).toBe(false);
  });

  it('allows an invented grip only below the limit, counted per read', () => {
    const many = (bad: number) =>
      verdict([
        {
          expected,
          runs: Array.from({ length: 40 }, (_, i) =>
            run(i < bad ? [...good, 'whizzer (held)', 'lapel (held)'] : good),
          ),
        },
      ]);
    expect(many(1)).toMatchObject({ invented: 1, reads: 40, pass: true });
    expect(many(2).pass).toBe(false);
  });

  it('treats any answer as invented when they named no grip', () => {
    const none = { ...expected, controls: [] };
    expect(scoreRun(['tilt sweep (tried)'], none, said).invented).toHaveLength(
      1,
    );
    expect(scoreRun([], none, said).invented).toEqual([]);
  });

  it('leaves out sessions the prompt was written from', () => {
    const bad = [run([]), run([]), run([])];
    const ok = [run(good), run(good), run(good)];
    expect(
      verdict([
        { expected: { ...expected, seen: true }, runs: bad },
        { expected, runs: ok },
      ]),
    ).toMatchObject({ total: 6, reads: 3, pass: true });
  });

  it('fails when there is nothing to score', () => {
    expect(verdict([]).pass).toBe(false);
  });
});
