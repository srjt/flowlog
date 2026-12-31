#!/usr/bin/env node
/**
 * Runs the prompt test. See README.md beside this file.
 *
 *   --fetch           save the baseline athletes' newer sessions (reads only)
 *   (nothing)         dry run: free, calls no model
 *   --go              write the cues, then the blind page (PAID)
 *   --score <file>    unblind and apply the decision rule
 *   --limit <n>       first n sessions
 *   --max-usd <n>     stop before spending more than this (default 5)
 *   --out <dir>       default ~/flowlog-baseline/prompt-ab
 *
 * Everything it writes stays outside the repo: it holds real transcripts.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { loadEnv, supabaseAdmin } from '../../judge/services.ts';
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
} from '../blind-cues.ts';
import { shuffled, type SessionRow } from '../grounding-abc/core.ts';
import { renderPage } from '../grounding-abc/page.ts';
import {
  ARMS,
  CLEAR_P,
  LETTERS,
  MIN_JUDGED,
  buildItem,
  makeKey,
  score,
  type Answer,
  type Item,
  type Key,
} from './core.ts';

const BASELINE = join(homedir(), 'flowlog-baseline', 'baseline.json');
const out = resolve(
  arg('out') ?? join(homedir(), 'flowlog-baseline', 'prompt-ab'),
);
const sessionsPath = join(out, 'sessions.json');

const RULE =
  `  Decision rule, fixed before any cue is read:\n` +
  `    Adopt the new prompt only if it has fewer wrong cues AND wins head to\n` +
  `    head with less than a ${CLEAR_P * 100}% chance of luck. Otherwise keep the current one.\n` +
  `    No result with fewer than ${MIN_JUDGED} fully judged sessions.`;

/**
 * Only the accounts already in the frozen baseline, which are the owner's own.
 * A tester's session must never be pulled into a judging page.
 */
async function fetchSessions(): Promise<void> {
  if (existsSync(sessionsPath)) {
    die(
      `${sessionsPath} already exists. It is frozen so the test can't shift.`,
    );
  }
  loadEnv();
  const db = supabaseAdmin();
  if (!db) die('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.');
  const users = [
    ...new Set(readJson<SessionRow[]>(BASELINE).map((r) => r.user_id)),
  ].join(',');
  const get = async <T>(query: string): Promise<T[]> => {
    const res = await fetch(`${db.url}/rest/v1/${query}`, {
      headers: { apikey: db.key, Authorization: `Bearer ${db.key}` },
    });
    if (!res.ok) die(`Supabase ${res.status}: ${await res.text()}`);
    return (await res.json()) as T[];
  };
  const [sessions, profiles] = await Promise.all([
    get<SessionRow>(
      `sessions?select=id,user_id,session_date,raw_transcript,key_mistake,opponent_action,positions_visited&sport_key=eq.bjj&user_id=in.(${users})&order=session_date`,
    ),
    get<{ id: string; skill_level: string | null }>(
      `profiles?select=id,skill_level&id=in.(${users})`,
    ),
  ]);
  const skill = new Map(profiles.map((p) => [p.id, p.skill_level]));
  mkdirSync(out, { recursive: true });
  writeFileSync(
    sessionsPath,
    JSON.stringify(
      sessions.map((s) => ({ ...s, skill_level: skill.get(s.user_id) })),
    ),
    { mode: 0o600 },
  );
  console.log(`\n  Saved ${sessions.length} sessions to ${sessionsPath}\n`);
}

function loadItems(): { items: Item[]; skipped: number } {
  if (!existsSync(sessionsPath)) die('No sessions yet. Run --fetch first.');
  const rows = readJson<SessionRow[]>(sessionsPath);
  // The candidate was written after reading the baseline sessions, so they
  // can't test it. They still count as history for later ones.
  const used = new Set(readJson<SessionRow[]>(BASELINE).map((r) => r.id));
  let items: Item[] = [];
  let skipped = 0;
  for (const row of rows) {
    if (used.has(row.id)) continue;
    const item = buildItem(row, rows);
    if (typeof item === 'string') skipped++;
    else items.push(item);
  }
  const limit = Number(arg('limit') ?? 0);
  if (limit > 0) items = items.slice(0, limit);
  return { items, skipped };
}

function printScore(file: string): void {
  const saved = readJson<{ runId: string; answers: Record<string, Answer> }>(
    resolve(file),
  );
  if (!/^[0-9a-f]{16}$/.test(saved.runId ?? '')) {
    die(`${file} is not a verdict file from the judging page.`);
  }
  const keyPath = join(out, `key-${saved.runId}.json`);
  if (!existsSync(keyPath)) die(`No key for run ${saved.runId} in ${out}`);
  const { key } = readJson<{ key: Key }>(keyPath);
  const r = score(saved.answers, key);
  console.log(
    `\n  ${r.judged} of ${Object.keys(key).length} sessions fully judged.\n`,
  );
  if (r.decision === 'not_enough') {
    die(`Not enough yet: ${MIN_JUDGED} are needed. Results stay hidden.`);
  }
  console.log("                   sound  shallow  wrong  can't tell  best");
  for (const arm of ARMS) {
    const c = r.counts[arm];
    const n = (v: number, w: number) => String(v).padStart(w);
    console.log(
      `  ${arm.padEnd(14)} ${n(c.sound, 7)} ${n(c.shallow, 8)} ${n(c.wrong, 6)} ${n(c.cant_tell, 11)} ${n(r.bestPicks[arm], 5)}`,
    );
  }
  console.log(
    `\n  Candidate: ${r.better} better, ${r.worse} worse, ${r.same} same` +
      `  (chance of luck ${(r.p * 100).toFixed(0)}%)\n\n${RULE}\n\n  RESULT: ` +
      (r.decision === 'adopt'
        ? 'adopt the new prompt.\n'
        : 'keep the current prompt.\n'),
  );
}

async function main(): Promise<void> {
  if (has('fetch')) return fetchSessions();
  const verdicts = arg('score');
  if (verdicts) return printScore(verdicts);

  const model = DEFAULT_MODEL;
  const price = PRICES[model];
  if (!price) die(`No price for ${model}.`);
  const maxUsd = Number(arg('max-usd') ?? 5);
  if (!(maxUsd > 0)) die('--max-usd must be a positive number');

  const { items, skipped } = loadItems();
  const prompts = items.flatMap((i) => ARMS.map((a) => i.prompts[a]));
  const cost = estimate(prompts, price);
  console.log(
    `\n  ${items.length} fresh sessions (${skipped} left out: too short or no mistake).` +
      `\n  Model: ${model}, the same for both prompts` +
      `\n  Cues to write: ${prompts.length}` +
      `\n  Expected cost: ${usd(cost.expected)}` +
      `\n  Most it could cost if every cue used every retry: ${usd(cost.worst)}` +
      `\n  Hard stop: ${usd(maxUsd)} (--max-usd)\n\n${RULE}\n`,
  );
  if (items.length < MIN_JUDGED) {
    console.log(`  WARNING: fewer than ${MIN_JUDGED} sessions: no result.\n`);
  }
  if (!has('go')) {
    console.log(
      '  Dry run: no model was called. Add --go to write the cues.\n',
    );
    return;
  }

  loadEnv();
  if (!process.env.GEMINI_API_KEY) die('GEMINI_API_KEY is not set.');
  const cache = await generate(
    items.flatMap((i) => shuffled(ARMS, random).map((a) => i.prompts[a])),
    model,
    price,
    out,
    maxUsd,
  ).catch((err: Error) =>
    die(
      `${err.message}\n  Finished cues are saved. Run the same command again to carry on.`,
    ),
  );

  // One key per set of prompts: a re-run must not reshuffle half-judged work.
  const runId = hash(prompts.join('\n') + model);
  const keyPath = join(out, `key-${runId}.json`);
  if (!existsSync(keyPath)) {
    const order = shuffled(
      items.map((i) => i.sessionId),
      random,
    );
    writeFileSync(
      keyPath,
      JSON.stringify({ runId, order, key: makeKey(order, random) }, null, 2),
    );
  }
  const { order, key } = readJson<{ order: string[]; key: Key }>(keyPath);
  const byId = new Map(items.map((i) => [i.sessionId, i]));
  const page = join(out, `judge-${runId}.html`);
  writeFileSync(
    page,
    renderPage(
      runId,
      order.map((id) => {
        const item = byId.get(id);
        const letters = key[id];
        if (!item || !letters) die(`The key does not match session ${id}`);
        return {
          id,
          transcript: item.transcript,
          cues: Object.fromEntries(
            LETTERS.map((l) => {
              const c = cache[hash(`${model}\n${item.prompts[letters[l]]}`)];
              if (!c) die(`Missing cue for session ${id}`);
              return [l, c.cue];
            }),
          ),
        };
      }),
    ),
  );
  console.log(`\n  Blind page: ${page}`);
  console.log(`  Don't open key-*.json or cues.json in ${out} first.\n`);
}

main().catch((err: unknown) => die(String((err as Error)?.stack ?? err)));
