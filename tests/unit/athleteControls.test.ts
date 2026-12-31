import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ClaudeProvider } from '@/providers/ai/ClaudeProvider';
import { GeminiProvider } from '@/providers/ai/GeminiProvider';
import { ExtractionService } from '@/services/ExtractionService';
import { getSportContext } from '@/sports';
import {
  athleteControlsSection,
  MAX_ATHLETE_CONTROLS,
  normaliseAthleteControls,
  spokenControls,
} from '@/sports/athleteControls';
import type { CoachingInput } from '@/types/pipeline';

const bjj = getSportContext('bjj');
const CONTROLS = ['cross-collar grip (held)', 'knee shield (lost)'];
const TRANSCRIPT =
  'I had a cross collar grip but they beat my knee shield and passed.';

const facts = {
  hasCoachableContent: true,
  insufficientReason: '',
  positionsVisited: ['Half Guard'],
  perspective: 'bottom',
  keyMistake: 'Lost the knee shield',
  opponentAction: 'Passed to the side',
  statedGi: 'unknown',
  sentiment: 'flat',
};

const coachingInput = (athleteControls?: string[]): CoachingInput => ({
  extraction: {
    ...facts,
    perspective: 'bottom',
    statedGi: 'unknown',
    rawTranscript: TRANSCRIPT,
    athleteControls,
  },
  sportContext: bjj,
  recentMistakes: [],
  skillLevel: 'Blue Belt',
  dominantWeakness: null,
});

const PROVIDERS = [
  {
    name: 'Claude',
    make: () => new ClaudeProvider('key'),
    wrap: (text: string) => ({ content: [{ type: 'text', text }] }),
  },
  {
    name: 'Gemini',
    make: () => new GeminiProvider('key'),
    wrap: (text: string) => ({
      candidates: [{ content: { parts: [{ text }] } }],
    }),
  },
];

/** Answers every call with `body` and returns the request bodies sent. */
function mockModel(body: unknown): string[] {
  const sent: string[] = [];
  global.fetch = jest.fn((_url: string, init: { body: string }) => {
    sent.push(init.body);
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => body,
      text: async () => JSON.stringify(body),
    });
  }) as unknown as typeof fetch;
  return sent;
}

afterEach(() => jest.restoreAllMocks());

describe('normaliseAthleteControls', () => {
  it('keeps clean entries in order', () => {
    expect(normaliseAthleteControls(CONTROLS)).toEqual(CONTROLS);
  });

  it.each([undefined, null, 'collar grip', { a: 1 }, 3])(
    'reads a non-list (%p) as none stated',
    (value) => expect(normaliseAthleteControls(value)).toEqual([]),
  );

  it('drops blanks, non-strings and repeats, and flattens line breaks', () => {
    expect(
      normaliseAthleteControls([
        'a\n- b',
        ' ',
        4,
        null,
        'c (held)',
        'c (held)',
      ]),
    ).toEqual(['a - b', 'c (held)']);
  });

  it('caps the list', () => {
    const many = Array.from({ length: 20 }, (_, i) => `grip ${i}`);
    expect(normaliseAthleteControls(many)).toHaveLength(MAX_ATHLETE_CONTROLS);
  });
});

describe('spokenControls', () => {
  const check = (controls: string[], transcript: string) =>
    spokenControls(controls, transcript, bjj.controlTerms);

  it('drops a grip the athlete never named', () => {
    expect(
      check(
        ['sleeve grip (held)', 'spider hook (held)'],
        'I had his sleeve in spider guard.',
      ),
    ).toEqual(['sleeve grip (held)']);
  });

  it('ignores spacing, hyphens, case and plurals', () => {
    const said = 'Had two Under Hooks, lost my knee shield.';
    const controls = ['both underhooks (held)', 'knee-shield (lost)'];
    expect(check(controls, said)).toEqual(controls);
  });

  it('keeps plain descriptions, which name no term', () => {
    const controls = ['both hands around their hips (held)'];
    expect(check(controls, 'I wrapped him up.')).toEqual(controls);
  });

  it("cannot catch the opponent's grip, a known limit", () => {
    expect(check(['collar grip (lost)'], 'He had my collar.')).toHaveLength(1);
  });

  it('drops nothing for a sport without terms, and accepts no list', () => {
    expect(spokenControls(['collar grip'], '')).toEqual(['collar grip']);
    expect(spokenControls(undefined, 'x', ['collar'])).toEqual([]);
  });

  it('lists terms as bare letters, or they could never match', () => {
    expect(bjj.controlTerms?.length).toBeGreaterThan(0);
    for (const term of bjj.controlTerms ?? []) {
      expect(term).toMatch(/^[a-z]+$/);
    }
  });
});

describe('the BJJ prompts', () => {
  it('extraction asks for the field and its three states', () => {
    expect(bjj.extractionPrompt).toContain('"athleteControls": string[]');
    for (const state of ['"(held)"', '"(lost)"', '"(tried)"']) {
      expect(bjj.extractionPrompt).toContain(state);
    }
  });

  it('extraction rules out guard names, unclear words and the opponent', () => {
    expect(bjj.extractionPrompt).toContain(
      'The name of a guard or position is NOT a grip',
    );
    expect(bjj.extractionPrompt).toContain(
      'Never turn it into the technique it sounds like',
    );
    expect(bjj.extractionPrompt).toContain("Not the opponent's grips");
  });

  it('coaching is unchanged when the athlete named no control', () => {
    const before =
      '- Opponent action: {{OPPONENT_ACTION}}\n- Positions visited';
    expect(
      bjj.coachingPrompt.replace(
        '{{ATHLETE_CONTROLS}}',
        athleteControlsSection([]),
      ),
    ).toContain(before);
    expect(athleteControlsSection(undefined)).toBe('');
  });
});

describe.each(PROVIDERS)('$name carries controls to the cue', (p) => {
  it('returns them from extraction, through the service', async () => {
    mockModel(p.wrap(JSON.stringify({ ...facts, athleteControls: CONTROLS })));
    const out = await new ExtractionService(p.make()).extract(
      TRANSCRIPT,
      bjj,
      'Blue Belt',
    );
    expect(out.athleteControls).toEqual(CONTROLS);
  });

  it('drops a grip the transcript never names', async () => {
    const athleteControls = [...CONTROLS, 'lapel grip (held)'];
    mockModel(p.wrap(JSON.stringify({ ...facts, athleteControls })));
    const out = await new ExtractionService(p.make()).extract(
      TRANSCRIPT,
      bjj,
      'Blue Belt',
    );
    expect(out.athleteControls).toEqual(CONTROLS);
  });

  it('treats a missing field as none stated', async () => {
    mockModel(p.wrap(JSON.stringify(facts)));
    const out = await new ExtractionService(p.make()).extract(
      TRANSCRIPT,
      bjj,
      'Blue Belt',
    );
    expect(out.athleteControls).toEqual([]);
  });

  it('puts them in the coaching prompt, and nothing when there are none', async () => {
    const sent = mockModel(p.wrap('{"cue":"Trap a wrist first."}'));
    await p.make().generateCoachingCue(coachingInput(CONTROLS));
    await p.make().generateCoachingCue(coachingInput([]));
    expect(sent[0]).toContain(CONTROLS.join('; '));
    expect(sent[1]).not.toContain('had in place');
    expect(sent.join('')).not.toContain('{{');
  });
});

describe('the edge function does the same', () => {
  // Deno source cannot load under Jest, so this is a source check, as in
  // promptPlaceholders.test.ts.
  const source = readFileSync(
    join(__dirname, '../../supabase/functions/_shared/ai.ts'),
    'utf8',
  );

  it('reads the field and renders it with the shared helpers', () => {
    expect(source).toMatch(
      /athleteControls: spokenControls\(\s*normaliseAthleteControls\(parsed\.athleteControls\),\s*transcript,\s*sport\.controlTerms,\s*\)/,
    );
    expect(
      readFileSync(
        join(__dirname, '../../supabase/functions/_shared/sports.ts'),
        'utf8',
      ),
    ).toContain('controlTerms: BJJ_CONTROL_TERMS');
    expect(source).toContain(
      'ATHLETE_CONTROLS: athleteControlsSection(extraction.athleteControls)',
    );
    expect(source).toMatch(
      /from '\.\.\/\.\.\/\.\.\/src\/sports\/athleteControls\.ts'/,
    );
  });
});
