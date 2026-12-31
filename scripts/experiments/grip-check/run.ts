#!/usr/bin/env node
/**
 * Does Extraction now report the grips the athlete described?
 *
 *   (nothing)         dry run: free, calls no model
 *   --go              ask the model (PAID), then score
 *   --score           score saved answers again: free, calls no model
 *   --max-usd <n>     stop before spending more than this (default 0.50)
 *   --dir <dir>       default ~/flowlog-baseline/prompt-ab
 *
 * Tests only what Extraction reports, not whether cues improve. The expected
 * grips and the answers hold real session content, so they stay outside the repo.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  answeredModel,
  DEFAULT_GEMINI_MODEL,
} from '../../../src/config/geminiModels.ts';
import {
  normaliseAthleteControls,
  spokenControls,
} from '../../../src/sports/athleteControls.ts';
import { getSportContext } from '../../../supabase/functions/_shared/sports.ts';
import { loadEnv } from '../../judge/services.ts';
import {
  MAX_INVENTED,
  MIN_FOUND,
  MIN_GAP_RUNS,
  RUNS,
  scoreRun,
  verdict,
  type ExpectedSession,
} from './core.ts';

const MODEL = DEFAULT_GEMINI_MODEL;
/** USD per million tokens, output including thinking. Checked 2026-12-31. */
const PRICE = { in: 0.3, out: 2.5 };
/** The output cap Extraction uses in production. */
const MAX_OUTPUT = 8192;
/** Measured on the first run, 2026-12-31. */
const LIKELY_OUTPUT = 220;
const PARALLEL = 4;

const value = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};
function die(message: string): never {
  console.error(`\n  ${message}\n`);
  process.exit(1);
}
const readJson = <T>(path: string): T =>
  JSON.parse(readFileSync(path, 'utf8')) as T;
const tokens = (s: string) => Math.ceil(s.length / 4);
const cost = (input: number, output: number) =>
  (input * PRICE.in + output * PRICE.out) / 1e6;
const usd = (n: number) => `$${n.toFixed(3)}`;

const maxUsd = Number(value('max-usd') ?? 0.5);
if (!(maxUsd > 0)) die('--max-usd needs a number above 0');
const dir = resolve(
  value('dir') ?? join(homedir(), 'flowlog-baseline', 'prompt-ab'),
);
const answersPath = join(dir, 'grip-check', 'answers.json');

interface Session {
  id: string;
  raw_transcript: string;
  skill_level: string | null;
}
const all = readJson<Session[]>(join(dir, 'sessions.json'));
const sport = getSportContext('bjj');
const jobs = readJson<ExpectedSession[]>(
  join(dir, 'grip-check', 'expected.json'),
).map((expected) => {
  const s =
    all.find((row) => row.id === expected.id) ??
    die(`Session for page ${expected.page} is not in sessions.json.`);
  const level = s.skill_level ?? 'Blue Belt';
  const prompt = sport.extractionPrompt
    .replaceAll('{{BELT_LEVEL}}', level)
    .replaceAll('{{SKILL_LEVEL}}', level)
    .replaceAll('{{SENTIMENT_LABELS}}', sport.sentimentLabels.join(', '))
    .replaceAll('{{TRANSCRIPT}}', s.raw_transcript);
  if (prompt.includes('{{')) die('The prompt has an unfilled placeholder.');
  return { expected, transcript: s.raw_transcript, prompt };
});

const inputTokens = jobs.reduce((n, j) => n + tokens(j.prompt), 0) * RUNS;
const calls = jobs.length * RUNS;
const counted = jobs.filter((j) => !j.expected.seen).length;
console.log(`
  ${jobs.length} sessions, each read ${RUNS} times: ${calls} calls to ${MODEL}
  Expected cost: ${usd(cost(inputTokens, calls * LIKELY_OUTPUT))}
  Most it could cost: ${usd(cost(inputTokens, calls * MAX_OUTPUT))}
  Hard stop: ${usd(maxUsd)}

  Pass rule, fixed before any call. All three must hold:
    - at least ${MIN_FOUND * 100}% of the expected grips found, with the right state
    - every grip the old summary missed is found in ${MIN_GAP_RUNS} of ${RUNS} reads
    - a made-up or opponent's grip in at most ${Math.floor(MAX_INVENTED * counted * RUNS)} of ${counted * RUNS} reads

  ${jobs.length - counted} session(s) already used to write the prompt are shown but not counted.
`);

const scoreOnly = process.argv.includes('--score');
if (!scoreOnly && !process.argv.includes('--go')) {
  console.log('  Dry run. Nothing was sent. Add --go to run it (PAID).\n');
  process.exit(0);
}

if (!scoreOnly) loadEnv();
const apiKey = process.env.GEMINI_API_KEY ?? '';
if (!scoreOnly && !apiKey) die('GEMINI_API_KEY must be set.');
interface Saved {
  spent: number;
  answers: Record<string, Record<string, unknown>>;
}
const saved: Saved = existsSync(answersPath)
  ? readJson<Saved>(answersPath)
  : { spent: 0, answers: {} };
const save = () => writeFileSync(answersPath, JSON.stringify(saved, null, 2));
const keyOf = (prompt: string, run: number) =>
  createHash('sha256').update(`${MODEL}\n${run}\n${prompt}`).digest('hex');

/** Unlike `die`, lets calls in flight finish and be saved. */
function fail(message: string): never {
  throw new Error(message);
}
/** Worst-case cost of the calls in flight. */
let reserved = 0;

async function read(prompt: string, run: number): Promise<void> {
  const key = keyOf(prompt, run);
  if (saved.answers[key]) return;
  if (scoreOnly) fail('Some answers are missing. Nothing was sent.');
  const worst = cost(tokens(prompt), MAX_OUTPUT);
  if (saved.spent + reserved + worst > maxUsd) {
    fail(`Stopped at ${usd(saved.spent)}: the next call could pass the limit.`);
  }
  reserved += worst;
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      // The edge function's Extraction settings (`geminiGenerate` in ai.ts).
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          maxOutputTokens: MAX_OUTPUT,
          temperature: 0.4,
          responseMimeType: 'application/json',
        },
      }),
      signal: AbortSignal.timeout(60_000),
    },
  );
  if (!res.ok)
    fail(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = (await res.json()) as {
    modelVersion?: string;
    candidates?: { content?: { parts?: { text?: string }[] } }[];
    usageMetadata?: Record<string, number>;
  };
  const u = json.usageMetadata ?? {};
  reserved -= worst;
  saved.spent += cost(
    u.promptTokenCount ?? tokens(prompt),
    (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
  );
  save();
  const answered = answeredModel(json, MODEL);
  if (answered !== MODEL) fail(`Asked for ${MODEL}, but ${answered} answered.`);
  const text = json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  try {
    saved.answers[key] = JSON.parse(
      text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1),
    ) as Record<string, unknown>;
  } catch {
    fail('The model returned unreadable JSON. Run again to retry that call.');
  }
  save();
}

// Sessions in small batches. Calls already in flight each hold back their own
// worst case, so together they can't pass the limit.
const queue = jobs.flatMap((job) =>
  Array.from({ length: RUNS }, (_, i) => ({ prompt: job.prompt, run: i + 1 })),
);
let failure: Error | null = null;
await Promise.all(
  Array.from({ length: PARALLEL }, async () => {
    while (!failure) {
      const next = queue.shift();
      if (!next) return;
      try {
        await read(next.prompt, next.run);
      } catch (err) {
        failure ??= err as Error;
      }
    }
  }),
);

if (failure) die((failure as Error).message);

const scored = jobs.map(({ expected, transcript, prompt }) => {
  const answers = Array.from({ length: RUNS }, (_, i) =>
    normaliseAthleteControls(
      saved.answers[keyOf(prompt, i + 1)]?.athleteControls,
    ),
  );
  // The same word check the pipeline applies.
  const reads = answers.map((items) =>
    spokenControls(items, transcript, sport.controlTerms),
  );
  const dropped = answers.flatMap((items, i) =>
    items.filter((item) => !reads[i]?.includes(item)),
  );
  const runs = reads.map((items) => scoreRun(items, expected, transcript));
  console.log(
    `  Page ${expected.page}${expected.seen ? ' (seen before, not counted)' : ''}`,
  );
  expected.controls.forEach((c, i) =>
    console.log(
      `    ${c.gap ? '*' : ' '} ${c.label}: ${runs.map((r) => r.found[i]).join(', ')}`,
    ),
  );
  reads.forEach((items, i) =>
    console.log(`      read ${i + 1}: ${items.join('; ') || '(none)'}`),
  );
  if (dropped.length) console.log(`    dropped by code: ${dropped.join('; ')}`);
  const invented = runs.flatMap((r) => r.invented);
  if (invented.length) console.log(`    INVENTED: ${invented.join('; ')}`);
  return { expected, runs };
});
const v = verdict(scored);
console.log(`
  * = missing from the old summary
  Found ${v.found} of ${v.total}. Gaps closed: ${v.gapsClosed} of ${v.gaps}. Reads with an invented grip: ${v.invented} of ${v.reads}.
  Spent: ${usd(saved.spent)}
  RESULT: ${v.pass ? 'PASS' : 'FAIL'}
`);
