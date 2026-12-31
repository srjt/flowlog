/**
 * Force-diagram annotation GRAMMAR (#135, from the #17 domain model / #18
 * prototype).
 *
 * Ten closed, versioned mechanical primitives sharing one envelope:
 *
 *   { type, anchor: role | [role, role], relation?: { toward | away_from | around: role }, turnToward?: role, intensity? }
 *
 * Direction is ALWAYS role-relative — a relation names another role, never an
 * angle or a coordinate. The renderer owns geometry; the spec stage only picks
 * named roles. That is what makes a spec impossible to aim at a point the base
 * does not have.
 *
 * Push and pull are separate primitives, told apart by WHOSE BODY the arrow
 * points at (`relation.notOwnedBy`), which code can check. A `force` pushes and
 * never ends on your own body; a `pull` ends on your side and never on the
 * opponent's; a `counter` is the opponent's force, so it is named by your body.
 * v0.1.0 let a force run `away_from` a role: asked to "push their hip away",
 * the model wrote `away_from: opp_hip`, which drew the push backwards.
 *
 * This module is the single source of truth for BOTH the spec prompt (it
 * describes the grammar to the model) and the validator (it enforces arity and
 * relation rules). It knows nothing about any sport or position.
 *
 * Dependency-free on purpose, with relative `.ts` imports only: it is meant to
 * be imported by BOTH the client AND the Supabase edge function, exactly like
 * `src/sports/grounding.ts`. Keep it free of any `@/`, node, or React Native
 * imports, and of enums / namespaces (plain consts and types only).
 */

import type { PersonId } from './keypoints.ts';

/**
 * Version of the primitive catalogue: names, arity and relation rules. Stored
 * alongside every spec (never inside it) so a diagram states which grammar
 * produced it. Bump on any change to `PRIMITIVES`.
 */
export const GRAMMAR_VERSION = '0.2.1';

/** Version of the spec envelope itself (`{ specVersion, base, annotations }`). */
export const SPEC_VERSION = 1;

/**
 * Soft cap on annotations per spec, so the diagram stays legible.
 *
 * Enforced in three places, softest first: the prompt asks for 1–3 and at most
 * this many; the structured-output schema sets `maxItems`; and the validator
 * TRUNCATES anything longer to the first `MAX_ANNOTATIONS` with a warning
 * rather than rejecting it. Annotations are ordered by importance, so the head
 * of an over-long spec is still a faithful diagram of the cue — dropping its
 * tail loses detail, never correctness.
 */
export const MAX_ANNOTATIONS = 4;

export const PRIMITIVE_NAMES = [
  'force',
  'pull',
  'rotation',
  'pressure',
  'frame',
  'base',
  'counter',
  'grip',
  'weight-distribution',
  'movement-path',
] as const;

export type PrimitiveName = (typeof PRIMITIVE_NAMES)[number];

export const INTENSITIES = ['low', 'medium', 'high'] as const;
export type Intensity = (typeof INTENSITIES)[number];

export const RELATION_KINDS = ['toward', 'away_from', 'around'] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];

/** Exactly one role-relative direction or pivot. */
export type Relation =
  | { toward: string }
  | { away_from: string }
  | { around: string };

export interface Annotation {
  type: PrimitiveName;
  /** One role, or `[gripping, gripped]` for the two-anchor `grip`. */
  anchor: string | [string, string];
  relation?: Relation;
  /**
   * `rotation` only: the role the anchor swings toward, which gives the turn
   * its direction. Omitted when the cue does not say which way.
   */
  turnToward?: string;
  intensity?: Intensity;
}

/**
 * The spec: pure and minimal. Provenance (`GRAMMAR_VERSION`, the base library
 * version, `SPEC_PROMPT_VERSION`) is stored ALONGSIDE it, never inside, so the
 * spec stays a re-renderable record.
 */
export interface Spec {
  specVersion: number;
  /** Id of the diagram base the spec annotates. */
  base: string;
  /** Ordered by importance. */
  annotations: Annotation[];
}

export interface PrimitiveSpec {
  /** How many roles `anchor` carries. */
  arity: 1 | 2;
  relation: {
    requirement: 'required' | 'optional' | 'none';
    kinds: readonly RelationKind[];
    /** Whose body the relation must NOT name (see `roleOwner`). */
    notOwnedBy?: PersonId;
  };
  /** Whether `turnToward` is legal. Only `rotation` turns. */
  turns?: boolean;
  /** One line handed to the spec model. */
  describe: string;
}

export const PRIMITIVES: Readonly<Record<PrimitiveName, PrimitiveSpec>> = {
  force: {
    arity: 1,
    relation: {
      requirement: 'required',
      kinds: ['toward'],
      notOwnedBy: 'you',
    },
    describe:
      'A PUSH: you drive a limb or body part into something. ' +
      'anchor = the part that pushes; relation.toward = what it pushes INTO, never a point on your own body. ' +
      '"Push their hip away" is your foot toward their hip. For anything drawn toward you, use pull. ' +
      'For a limb that digs, squeezes or clamps where it already is, use pressure.',
  },
  pull: {
    arity: 1,
    relation: {
      requirement: 'required',
      kinds: ['toward'],
      notOwnedBy: 'opp',
    },
    describe:
      'A PULL: something is drawn toward you. ' +
      'anchor = the body part the cue says is pulled. If the cue names their head, shoulders or knee and it is a listed role, that role is the anchor, even when your hands are holding something else. ' +
      'Only if that part has no role (a sleeve, a collar, an ankle), use the hand gripping it. A foot, heel or hook is the anchor only when the cue says it does the pulling; pulling an ankle, sleeve or collar is always a hand; ' +
      'relation.toward = the point on YOUR body it comes to, never a point on the opponent.',
  },
  rotation: {
    arity: 1,
    relation: { requirement: 'required', kinds: ['around'] },
    describe:
      'A rotational or turning action. anchor = what turns; relation.around = the pivot role it turns about; ' +
      '"turnToward" = the role the anchor swings toward, giving the direction of the turn. It is its own field beside "relation", never inside it. ' +
      'Include it only when the cue itself names that side and it is a listed role on the OTHER body or a contact point. ' +
      'If the cue says only "open space", "the mat", "your left" or nothing, leave it out.',
    turns: true,
  },
  pressure: {
    arity: 1,
    relation: { requirement: 'none', kinds: [] },
    describe:
      'Pressure held at a contact point without moving it: a chest bearing down, a heel or hook digging in, knees squeezing, pinching or clamping. ' +
      'anchor = the part that presses. One annotation per limb, so both knees squeezing is two. No direction.',
  },
  frame: {
    arity: 1,
    relation: { requirement: 'optional', kinds: ['away_from'] },
    describe:
      'A rigid strut that holds distance. anchor = the framing limb; ' +
      'relation.away_from = what it holds off (optional). ' +
      'Never for a limb the cue tells you to push, drive or shove with: that is force, even when it is called a shield or a frame.',
  },
  base: {
    arity: 1,
    relation: { requirement: 'none', kinds: [] },
    describe:
      'A base, support or post that keeps you stable. anchor = the supporting limb or point. No direction.',
  },
  counter: {
    arity: 1,
    relation: {
      requirement: 'required',
      kinds: ['toward', 'away_from'],
      notOwnedBy: 'opp',
    },
    describe:
      'The OPPONENT\'s force being blocked, only when blocking it is what the cue tells you to do. "Preventing their push" after another action is that action\'s result, not a counter. anchor = where you block it; the relation says which way THEY are trying to go, ' +
      'always named by a point on YOUR body: toward it if they press into you, away_from it if they pull back, posture up or stand.',
  },
  grip: {
    arity: 2,
    relation: { requirement: 'none', kinds: [] },
    describe:
      'A grip connecting two points. anchor = [the gripping hand, the gripped target]. No direction.',
  },
  'weight-distribution': {
    arity: 1,
    relation: { requirement: 'none', kinds: [] },
    describe:
      'Where body weight is settled. anchor = the point the weight bears through. No direction.',
  },
  'movement-path': {
    arity: 1,
    relation: { requirement: 'required', kinds: ['toward'] },
    describe:
      'A path a limb or body should travel. anchor = what moves; relation.toward = the destination role. ' +
      'Only when the cue names that destination; "hip escape" or "make space" names none, so leave it out.',
  },
};

const hasOwn = (o: object, k: string): boolean =>
  Object.prototype.hasOwnProperty.call(o, k);

/**
 * Narrow an arbitrary value to a primitive name. Own-property check, so
 * `"constructor"` or `"__proto__"` are unknown primitives, not crashes.
 */
export function isPrimitiveName(value: unknown): value is PrimitiveName {
  return typeof value === 'string' && hasOwn(PRIMITIVES, value);
}

/** The kind and target role of a (validated) relation. */
export function relationOf(
  relation: Relation | undefined,
): { kind: RelationKind; role: string } | null {
  if (!relation) return null;
  if ('toward' in relation) return { kind: 'toward', role: relation.toward };
  if ('away_from' in relation)
    return { kind: 'away_from', role: relation.away_from };
  if ('around' in relation) return { kind: 'around', role: relation.around };
  return null;
}

/** The anchor as a list of roles, whatever its arity. */
export function anchorRoles(annotation: Annotation): string[] {
  return Array.isArray(annotation.anchor)
    ? [...annotation.anchor]
    : [annotation.anchor];
}

/**
 * A compact, model-facing description of the whole grammar: one line per
 * primitive with its arity and relation rule.
 */
export function describeGrammar(): string {
  return PRIMITIVE_NAMES.map((name) => {
    const p = PRIMITIVES[name];
    const rel =
      p.relation.requirement === 'none'
        ? 'no relation'
        : `relation ${p.relation.requirement} (${p.relation.kinds.join(' | ')})`;
    const arity = p.arity === 1 ? '1 anchor role' : `${p.arity} anchor roles`;
    return `- ${name}: ${arity}, ${rel}. ${p.describe}`;
  }).join('\n');
}
