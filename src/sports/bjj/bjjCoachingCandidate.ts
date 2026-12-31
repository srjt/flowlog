/**
 * A CANDIDATE coaching prompt. Not live: nothing in the app or the edge
 * function imports this file. It exists to be blind-tested against
 * `BJJ_COACHING_PROMPT` (`scripts/experiments/prompt-ab.sh`).
 *
 * If it wins, move the checks into `bjjPrompts.ts` and delete this file. If it
 * loses, delete this file.
 *
 * Built by inserting into the live prompt, so the two can only differ by the
 * checks below. Dependency-free, like `bjjPrompts.ts`.
 */
import { BJJ_COACHING_PROMPT } from './bjjPrompts.ts';

/**
 * Written from the cues a practitioner marked wrong in the grounding test:
 * cues that leaned on a frame the athlete had just lost, answered a different
 * problem, or asked for movements that work against each other.
 */
export const BJJ_COACHING_CHECKS = `
Before you answer, check the cue against the INPUT. Rewrite it unless all of these are true:
- It starts from where things actually broke down. If the input says a grip, frame, hook or shield was beaten, stripped or never secured, do not tell them to use it as if it were still there. Say how to win it back, or what to do without it.
- It deals with the control the opponent used to cause the problem, when the input names one.
- It stays in the position they were in and serves what they were trying to do. Do not send them to a different guard, finish or goal.
- It fixes one problem. If the input describes several, fix only the key mistake.
- One body can do it. Every hand and leg it needs is free in that position, and no part of it works against another part.
`;

const ANCHOR = '\nRules for the cue (CRITICAL):';

export const BJJ_COACHING_PROMPT_CANDIDATE = BJJ_COACHING_PROMPT.replace(
  ANCHOR,
  () => BJJ_COACHING_CHECKS + ANCHOR,
);
