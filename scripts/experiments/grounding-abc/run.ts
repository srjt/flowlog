#!/usr/bin/env node
/**
 * Runs the grounding A/B/C test. See README.md beside this file.
 *
 *   grounding-abc.sh                       dry run: free, calls no model
 *   grounding-abc.sh --go                  write the cues, then the blind page
 *   grounding-abc.sh --score <file.json>   unblind and apply the decision rule
 *
 *   --sessions <file>   JSON export of session rows (default: frozen baseline)
 *   --limit <n>         first n eligible sessions
 *   --max-usd <n>       stop before spending more than this (default 5)
 *   --model <name>      Gemini model for all three arms
 *   --out <dir>         default ~/flowlog-baseline/grounding-abc
 *
 * Everything it writes stays outside the repo: it holds real transcripts.
 */

import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { loadEnv } from '../../judge/services.ts';
import { toServingRecord } from '../../mining/publish.ts';
import { storeOrDie } from '../../mining/stores.ts';
import {
  ARMS,
  CLEAR_P,
  MIN_JUDGED,
  buildItem,
  makeKey,
  score,
  shuffled,
  type Answers,
  type Arm,
  type Duel,
  type Item,
  type Key,
  type Letter,
  type SessionRow,
  type StoreRecord,
} from './core.ts';
import {
  DEFAULT_MODEL,
  PRICES,
  arg,
  die,
  estimate,
  generate,
  has,
  hash,
  random,
  readJson,
  usd,
  type Cached,
} from '../blind-cues.ts';
import { renderPage } from './page.ts';

function loadStore(): StoreRecord[] {
  const { path } = storeOrDie(undefined, '--records');
  return readdirSync(path)
    .filter((f) => f.endsWith('.records.json'))
    .sort()
    .flatMap((f) =>
      readJson<Record<string, unknown>[]>(join(path, f)).map((r, i) =>
        // The scrubbed text the live store serves, not the raw mined record.
        toServingRecord(r, `${f}#${i}`),
      ),
    );
}

function loadItems(): {
  items: Item[];
  skipped: Record<string, number>;
  total: number;
} {
  const path = resolve(
    arg('sessions') ?? join(homedir(), 'flowlog-baseline', 'baseline.json'),
  );
  if (!existsSync(path)) die(`No session file at ${path}`);
  const rows = readJson<SessionRow[]>(path);
  const store = loadStore();
  const skipped: Record<string, number> = {};
  let items: Item[] = [];
  for (const row of rows) {
    const item = buildItem(row, rows, store);
    if (typeof item === 'string') skipped[item] = (skipped[item] ?? 0) + 1;
    else items.push(item);
  }
  const limit = Number(arg('limit') ?? 0);
  if (limit > 0) items = items.slice(0, limit);
  return { items, skipped, total: rows.length };
}

function writePage(
  items: Item[],
  cache: Record<string, Cached>,
  model: string,
  out: string,
): string {
  // One key per set of cues. Re-running must not reshuffle half-judged work.
  const runId = hash(
    items.flatMap((i) => ARMS.map((a) => i.prompts[a])).join('\n') + model,
  );
  const keyPath = join(out, `key-${runId}.json`);
  if (!existsSync(keyPath)) {
    const ids = shuffled(
      items.map((i) => i.sessionId),
      random,
    );
    writeFileSync(
      keyPath,
      JSON.stringify(
        { runId, model, order: ids, key: makeKey(ids, random) },
        null,
        2,
      ),
    );
  }
  const { order, key } = readJson<{ order: string[]; key: Key }>(keyPath);
  const byId = new Map(items.map((i) => [i.sessionId, i]));
  const pagePath = join(out, `judge-${runId}.html`);
  writeFileSync(
    pagePath,
    renderPage(
      runId,
      order.map((id) => {
        const item = byId.get(id);
        const letters = key[id];
        if (!item || !letters)
          throw new Error(`Key does not match session ${id}`);
        const cue = (l: Letter): string => {
          const c = cache[hash(`${model}\n${item.prompts[letters[l]]}`)];
          if (!c) throw new Error(`Missing cue for session ${id}`);
          return c.cue;
        };
        return {
          id,
          transcript: item.transcript,
          cues: { X: cue('X'), Y: cue('Y'), Z: cue('Z') },
        };
      }),
    ),
  );
  return pagePath;
}

const NAMES: Record<Arm, string> = {
  records: 'A  with records (today)',
  no_records: 'B  without records',
  transcript: 'C  full transcript, no records',
};

const RULE =
  `  Decision rule, fixed before any cue is read:\n` +
  `    Keep grounding only if A clearly beats BOTH B and C. Otherwise drop it.\n` +
  `    "Clearly": less than a ${CLEAR_P * 100}% chance of luck, and no more wrong cues.\n` +
  `    No decision with fewer than ${MIN_JUDGED} fully judged sessions.`;

function printScore(file: string, out: string): void {
  const saved = readJson<{ runId: string; answers: Answers }>(resolve(file));
  if (!/^[0-9a-f]{16}$/.test(saved.runId ?? ''))
    die(`${file} is not a verdict file from the judging page.`);
  const keyPath = join(out, `key-${saved.runId}.json`);
  if (!existsSync(keyPath)) die(`No key for run ${saved.runId} in ${out}`);
  const { key } = readJson<{ key: Key }>(keyPath);
  const r = score(saved.answers, key);
  const total = Object.keys(key).length;
  console.log(`\n  ${r.judged} of ${total} sessions fully judged.\n`);
  if (r.judged < MIN_JUDGED) {
    // Early numbers would unblind the judge and tempt a stop on a lucky streak.
    die(
      `Not enough yet: ${MIN_JUDGED} are needed. Results stay hidden until then.`,
    );
  }
  console.log(
    "                                   sound  shallow  wrong  can't tell  best",
  );
  for (const arm of ARMS) {
    const c = r.counts[arm];
    console.log(
      `  ${NAMES[arm].padEnd(32)} ${String(c.sound).padStart(5)}  ${String(c.shallow).padStart(7)}  ${String(c.wrong).padStart(5)}  ${String(c.cant_tell).padStart(10)}  ${String(r.bestPicks[arm]).padStart(4)}`,
    );
  }
  const line = (label: string, d: Duel): string =>
    `  ${label}: ${d.wins} better, ${d.losses} worse, ${d.ties} same` +
    `  (chance of luck ${(d.p * 100).toFixed(0)}%)${d.clear ? '  CLEAR WIN' : ''}`;
  console.log(`\n${line('A against B', r.recordsVsNone)}`);
  console.log(line('A against C', r.recordsVsTranscript));
  console.log(line('C against B', r.transcriptVsNone));
  console.log(`\n${RULE}\n`);
  console.log(
    r.decision === 'keep_grounding'
      ? '  RESULT: keep grounding.\n'
      : `  RESULT: drop grounding. ${r.transcriptVsNone.clear ? 'Move to the full transcript (C).' : 'Use the simplest change (B).'}\n`,
  );
}

async function main(): Promise<void> {
  const out = resolve(
    arg('out') ?? join(homedir(), 'flowlog-baseline', 'grounding-abc'),
  );
  const verdicts = arg('score');
  if (verdicts) return printScore(verdicts, out);

  const model = arg('model') ?? DEFAULT_MODEL;
  const price = PRICES[model];
  if (!price) die(`No price for ${model}. Add it to PRICES in run.ts first.`);
  const maxUsd = Number(arg('max-usd') ?? 5);
  if (!(maxUsd > 0)) die('--max-usd must be a positive number');

  const { items, skipped, total } = loadItems();
  const prompts = items.flatMap((i) => ARMS.map((a) => i.prompts[a]));
  const { expected, worst } = estimate(prompts, price);

  console.log(
    `\n  ${total} sessions read, ${items.length} can take part.` +
      `\n  Left out: ${
        Object.entries(skipped)
          .map(([k, n]) => `${n} ${k}`)
          .join(', ') || 'none'
      }` +
      `\n\n  Model: ${model}, the same for all three arms` +
      `\n  Cues to write: ${prompts.length} (${items.length} sessions x 3)` +
      `\n  Expected cost: ${usd(expected)}` +
      `\n  Most it could cost if every cue used every retry: ${usd(worst)}` +
      `\n  Hard stop: ${usd(maxUsd)} (--max-usd)\n\n${RULE}\n`,
  );
  if (items.length < MIN_JUDGED) {
    console.log(
      `  WARNING: fewer than ${MIN_JUDGED} sessions, so this can't reach a decision.\n`,
    );
  }
  if (!has('go')) {
    console.log(
      '  Dry run: no model was called. Add --go to write the cues.\n',
    );
    return;
  }

  loadEnv();
  if (!process.env.GEMINI_API_KEY)
    die('GEMINI_API_KEY is not set (.env or shell).');
  mkdirSync(out, { recursive: true });
  let cache: Record<string, Cached>;
  try {
    cache = await generate(
      // Arms take turns within a session, so an interrupted run stays balanced.
      items.flatMap((item) =>
        shuffled(ARMS, random).map((arm) => item.prompts[arm]),
      ),
      model,
      price,
      out,
      maxUsd,
    );
  } catch (err) {
    die(
      `${(err as Error).message}\n  Finished cues are saved. Run the same command again to carry on.`,
    );
  }
  console.log(`\n  Blind page: ${writePage(items, cache, model, out)}`);
  console.log(
    '  Judge it, press "Save answers", then run --score on that file.',
  );
  console.log(
    `  Don't open the key-*.json or cues.json files in ${out} first.\n`,
  );
}

main().catch((err: unknown) => die(String((err as Error)?.stack ?? err)));
