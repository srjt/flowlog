/**
 * What the blind cue tests share: the paid model call, its budget guard and
 * resume, and small file helpers. Prices and limits live here once.
 */

import { createHash, randomInt } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { evaluate } from '../../supabase/functions/_shared/quality-gate.ts';
import { getSportContext } from '../../supabase/functions/_shared/sports.ts';
import { BJJ_COACHING_STRICT_RETRY } from '../../src/sports/bjj/bjjPrompts.ts';

/** The model that writes live cues (#124). */
export const DEFAULT_MODEL = 'gemini-3.1-pro-preview';
/** USD per million tokens, output including thinking. Checked 2026-12-30. */
export const PRICES: Record<string, { in: number; out: number }> = {
  'gemini-3.1-pro-preview': { in: 2, out: 12 },
};
/** Average output per cue, thinking included, measured in #137. */
export const OUTPUT_TOKENS = 1309;
/** The most one call can bill: the output cap production uses. */
export const MAX_OUTPUT_TOKENS = 4096;
export const MAX_WORDS = 25;
export const RETRIES = 2;
export const PARALLEL = 4;
export const FALLBACK_CUE = '(no cue passed the quality gate)';

export function die(message: string): never {
  console.error(`\n  ${message}\n`);
  process.exit(1);
}
export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const value = process.argv[i + 1];
  if (!value || value.startsWith('--')) die(`--${name} needs a value`);
  return value;
}
export const has = (name: string): boolean =>
  process.argv.includes(`--${name}`);
export const readJson = <T>(path: string): T =>
  JSON.parse(readFileSync(path, 'utf8')) as T;
export const hash = (text: string): string =>
  createHash('sha256').update(text).digest('hex').slice(0, 16);
export const usd = (n: number): string => `$${n.toFixed(2)}`;
export const random = (): number => randomInt(2 ** 32) / 2 ** 32;

export interface Cached {
  cue: string;
  attempts: number;
}

/** ~4 characters a token: close enough for an estimate, free to compute. */
export const tokens = (text: string): number => Math.ceil(text.length / 4);

async function callModel(
  model: string,
  prompt: string,
): Promise<{ text: string; inTokens: number; outTokens: number }> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': process.env.GEMINI_API_KEY ?? '',
      },
      // The edge function's coaching settings (`geminiGenerate` in ai.ts).
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          temperature: 0.4,
          responseMimeType: 'application/json',
        },
      }),
      signal: AbortSignal.timeout(120_000),
    },
  );
  if (!res.ok) {
    // No fallback model, unlike production: one arm quietly written by a weaker
    // model would decide the test.
    throw new Error(
      `Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`,
    );
  }
  const json = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      thoughtsTokenCount?: number;
    };
  };
  const u = json.usageMetadata ?? {};
  return {
    text: (json.candidates?.[0]?.content?.parts ?? [])
      .map((p) => p.text ?? '')
      .join(''),
    inTokens: u.promptTokenCount ?? tokens(prompt),
    outTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
  };
}

function parseCoaching(text: string) {
  try {
    const p = JSON.parse(
      text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1),
    ) as Record<string, unknown>;
    return {
      cue: typeof p.cue === 'string' ? p.cue.trim() : '',
      targetPosition: '',
      confidenceScore:
        typeof p.confidenceScore === 'number' ? p.confidenceScore : 0,
      isGeneric: p.isGeneric === true,
    };
  } catch {
    // An unreadable answer fails the gate and is retried.
    return {
      cue: '',
      targetPosition: '',
      confidenceScore: 0,
      isGeneric: false,
    };
  }
}

/**
 * Write a cue for every prompt not already cached. Prompts are taken in the
 * order given, so callers mix the arms and an interrupted run stays balanced.
 */
export async function generate(
  jobs: string[],
  model: string,
  price: { in: number; out: number },
  out: string,
  maxUsd: number,
): Promise<Record<string, Cached>> {
  const cachePath = join(out, 'cues.json');
  const spendPath = join(out, 'spend.json');
  const cache = existsSync(cachePath)
    ? readJson<Record<string, Cached>>(cachePath)
    : {};
  // Carried across runs, so resuming can't spend the limit a second time.
  let spent = existsSync(spendPath)
    ? readJson<{ usd: number }>(spendPath).usd
    : 0;
  const sport = getSportContext('bjj');
  const queue = jobs.filter((prompt) => !cache[hash(`${model}\n${prompt}`)]);
  let finished = jobs.length - queue.length;
  // Worst-case cost of calls in flight, so parallel calls can't jointly pass
  // the limit that each one alone would respect.
  let reserved = 0;
  let failure: Error | null = null;

  const write = async (prompt: string): Promise<void> => {
    let done: Cached | null = null;
    for (let attempt = 1; attempt <= RETRIES + 1 && !done; attempt++) {
      const sent = attempt === 1 ? prompt : prompt + BJJ_COACHING_STRICT_RETRY;
      const worst =
        (tokens(sent) * price.in + MAX_OUTPUT_TOKENS * price.out) / 1e6;
      if (spent + reserved + worst > maxUsd) {
        throw new Error(
          `Stopped at ${usd(spent)}: the next call could pass --max-usd ${maxUsd}.`,
        );
      }
      reserved += worst;
      try {
        const r = await callModel(model, sent);
        spent += (r.inTokens * price.in + r.outTokens * price.out) / 1e6;
        writeFileSync(spendPath, JSON.stringify({ usd: spent }));
        const coaching = parseCoaching(r.text);
        if (evaluate(coaching, sport, MAX_WORDS).passed) {
          done = { cue: coaching.cue, attempts: attempt };
        }
      } finally {
        reserved -= worst;
      }
    }
    cache[hash(`${model}\n${prompt}`)] = done ?? {
      cue: FALLBACK_CUE,
      attempts: RETRIES + 1,
    };
    writeFileSync(cachePath, JSON.stringify(cache, null, 2));
    // Progress only. Never print a cue beside its arm: that ends the blinding.
    process.stderr.write(
      `\r  ${++finished}/${jobs.length} cues  ${usd(spent)}   `,
    );
  };

  // After a failure, calls already in flight finish and are saved, but no new
  // one starts.
  const worker = async (): Promise<void> => {
    while (!failure) {
      const prompt = queue.shift();
      if (!prompt) return;
      try {
        await write(prompt);
      } catch (err) {
        failure ??= err as Error;
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  if (failure) throw failure as Error;
  process.stderr.write('\n');
  return cache;
}

export interface Estimate {
  expected: number;
  worst: number;
}

/** What a set of prompts should cost, and the most it could. */
export function estimate(
  prompts: string[],
  price: { in: number; out: number },
): Estimate {
  const input = prompts.reduce((n, p) => n + tokens(p), 0) * price.in;
  const cost = (out: number) =>
    (input + prompts.length * out * price.out) / 1e6;
  return {
    expected: cost(OUTPUT_TOKENS),
    worst: (RETRIES + 1) * cost(MAX_OUTPUT_TOKENS),
  };
}
