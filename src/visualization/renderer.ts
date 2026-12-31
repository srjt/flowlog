/**
 * Deterministic force-diagram RENDERER (#135, ported from the #18 prototype).
 *
 * (base, spec) -> an SVG element tree + its serialized string. Nothing is
 * generated: every coloured mark comes from resolving an annotation's roles to
 * coordinates and running a fixed per-primitive draw routine over a
 * deterministic skin of the base's keypoints. Grey = the figures; colour = the
 * overlay.
 *
 * STATIC-COMPLETE. The output reads fully with no stylesheet and no motion:
 * colours are concrete values from a palette (the prototype used CSS `var()`s
 * that drew nothing outside its gallery page, and left the pressure discs fully
 * opaque without its keyframes), arrowheads are plain polygons (no `<marker>`
 * ids to collide when several diagrams share a page), and there is no
 * `<style>`.
 *
 * ANIMATION IS ADDITIVE, as data only. Nodes that a future component may move
 * carry `data-fd-anim` (and, for directional motion, `data-fd-dir`, the unit
 * direction in canvas px). Under reduced motion, or in a list, the component
 * simply ignores them. Hooks:
 *   drive  — a force mark nudging along `data-fd-dir`
 *   shove  — a countered force pushing along `data-fd-dir` and being stopped
 *   flow   — dashes travelling along a line (movement path)
 *   pulse  — a pressure core breathing in place
 *   halo   — a pressure halo breathing in place
 *
 * PUSH, PULL, PRESSURE, FRAME, GRIP, MOVE, LIFT AND TURN carry the cue, so they
 * are drawn to be read over a photograph-like figure at phone size: a solid mark with a
 * light outline, and a one-word pill. Each has its own shape, so colour is
 * never the only difference. Base, block and weight keep thin marks and a text
 * label. Given `picture`, the figures are that image and the same
 * overlay is drawn on top of it.
 *
 * Every annotation is one `<g data-fd-annotation="i" data-fd-type="…">`, in
 * spec order, with its label as `<text data-fd-label="i">`, so a reader can
 * always map a mark back to the spec. (Marks of one kind with the same target
 * share the first one's pill, and two frames side by side share its bracket.)
 *
 * Never throws: `renderForceDiagram` returns `{ ok: false, errors }` for an
 * unusable base or spec, and the caller shows the cue as text alone.
 *
 * Dependency-free on purpose (relative `.ts` imports only; no React Native, no
 * `react-native-svg`).
 */

import { anchorRoles, relationOf } from './grammar.ts';
import type { Annotation, PrimitiveName } from './grammar.ts';
import {
  CANVAS_H,
  CANVAS_W,
  driveOf,
  parseBase,
  resolveRole,
  roleOwner,
  toPx,
} from './keypoints.ts';
import type { DiagramBase, Person, Vec } from './keypoints.ts';
import { el, num, serializeSvg } from './svg.ts';
import type { SvgElement } from './svg.ts';
import { validateSpec } from './validateSpec.ts';
import type { ValidatedSpec } from './validateSpec.ts';
import { turnAngle } from './turn.ts';

export type Skin = 'stickman' | 'fleshed';

export type AnimationHook = 'drive' | 'shove' | 'flow' | 'pulse' | 'halo';

export interface DiagramPalette {
  surface: string;
  /** The outline round a bold mark, and the word inside its pill. */
  outline: string;
  mat: string;
  /** Secondary text: captions, the counter label. */
  muted: string;
  you: string;
  opp: string;
  /** One overlay colour per primitive. */
  marks: Record<PrimitiveName, string>;
}

// The #18 gallery's palette, with the push, pull and pressure colours the owner
// approved on the 3D poses (2026-12-30).
export const LIGHT_PALETTE: DiagramPalette = {
  surface: '#faf9f7',
  outline: '#ffffff',
  mat: '#d8d2c6',
  muted: '#6a7078',
  you: '#565b63',
  opp: '#9aa0a8',
  marks: {
    force: '#e8590c',
    pull: '#0b8f8f',
    rotation: '#c94f8a',
    pressure: '#c2255c',
    frame: '#6741d9',
    base: '#2f77d6',
    counter: '#9aa0a6',
    grip: '#2b8a3e',
    'weight-distribution': '#b58a1f',
    'movement-path': '#1864ab',
  },
};

export const DARK_PALETTE: DiagramPalette = {
  surface: '#17181b',
  outline: '#17181b',
  mat: '#35373c',
  muted: '#9aa0a8',
  you: '#c6ccd4',
  opp: '#7f858d',
  marks: {
    force: '#ff8a4c',
    pull: '#3cc4c0',
    rotation: '#ef7bb2',
    pressure: '#ff7aa5',
    frame: '#a58bf0',
    base: '#64a2f5',
    counter: '#737980',
    grip: '#46c088',
    'weight-distribution': '#d9b64a',
    'movement-path': '#6cc0ef',
  },
};

export interface RenderOptions {
  /** Base skin (default `stickman`). Both draw the same keypoints. */
  skin?: Skin;
  palette?: DiagramPalette;
  /**
   * An image of the base's figures, drawn over the whole canvas in place of the
   * skin. It must be the base's own picture (`PosedView.picture`), because the
   * keypoints are only true on that one.
   */
  picture?: string;
  /** Accessible name. The client passes the cue text; defaults to the base label. */
  title?: string;
}

export type RenderResult =
  | {
      ok: true;
      svg: string;
      tree: SvgElement;
      spec: ValidatedSpec;
      warnings: string[];
    }
  | { ok: false; errors: string[]; warnings: string[] };

// ── px vector helpers ───────────────────────────────────────────────────────
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1]];
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1]];
const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k];
const len = (a: Vec): number => Math.hypot(a[0], a[1]);
const unit = (a: Vec): Vec => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l];
};
const perp = (a: Vec): Vec => [-a[1], a[0]];
const pts = (ps: Vec[]): string =>
  ps.map((p) => `${num(p[0])},${num(p[1])}`).join(' ');
const dirAttr = (d: Vec): string => `${num(d[0])},${num(d[1])}`;

const FONT = 'ui-sans-serif, system-ui, sans-serif';

// Rotation arc: a fixed arc LENGTH through the anchor, so a far pivot draws a
// short, local arc instead of sweeping off the canvas. The smallest radius
// still leaves a shaft between two heads.
const ROTATION_ARC_PX = 150;
const ROTATION_MAX_SWEEP = 2.6; // rad, ~150°
const ROTATION_MIN_RADIUS = 56;

interface Label {
  at: Vec;
  text: string;
  color: string;
  /**
   * Which way the text should run from `at`, so it extends AWAY from its own
   * mark instead of across it. Omitted = centred.
   */
  away?: Vec;
  /** Drawn as a filled pill centred on `at`, rather than as bare text. */
  pill?: boolean;
  /** The pill may be put anywhere near `at` that hides no mark. */
  roams?: boolean;
  /** Labels with the same key say the same thing; only the first is drawn. */
  shared?: string;
}

type TextAnchor = 'start' | 'middle' | 'end';

const anchorFor = (away: Vec | undefined): TextAnchor =>
  !away || Math.abs(away[0]) < 0.5 ? 'middle' : away[0] > 0 ? 'start' : 'end';

// Approximate advance of the 12.5px semibold label face. Only used to keep a
// label wholly on the canvas; it need not be exact, only deterministic.
const LABEL_CHAR_W = 6.6;
/** A round patch of canvas a mark covers: centre x, centre y, radius. */
type Patch = [number, number, number];
interface Drawn {
  marks: SvgElement[];
  label: Label;
  /** What the mark covers, so no pill is put on top of it. */
  covers?: Patch[];
  /** Attributes for the annotation's group (animation hooks). */
  group?: Record<string, string>;
}
interface Ctx {
  base: DiagramBase;
  palette: DiagramPalette;
}

/** Canvas-px point of a role. Validated specs only ever name resolvable roles. */
function at(ctx: Ctx, role: string): Vec {
  const v = resolveRole(ctx.base, role);
  if (!v) throw new Error(`role "${role}" does not resolve`);
  return toPx(v);
}

/**
 * Where a mark ON a role is drawn: its own point or, where another body part
 * covers that, the visible part of the limb the base names.
 */
function markAt(ctx: Ctx, role: string): Vec {
  const shown = ctx.base.shownAt?.[role];
  return shown ? toPx(shown) : at(ctx, role);
}

const line = (a: Vec, b: Vec, attrs: Record<string, string>): SvgElement =>
  el('line', {
    x1: num(a[0]),
    y1: num(a[1]),
    x2: num(b[0]),
    y2: num(b[1]),
    ...attrs,
  });

const circle = (c: Vec, r: number, attrs: Record<string, string>): SvgElement =>
  el('circle', { cx: num(c[0]), cy: num(c[1]), r: num(r), ...attrs });

/** A notched arrowhead with its tip exactly at `tip`, pointing along `d`. */
function arrowHead(tip: Vec, d: Vec, size: number, color: string): SvgElement {
  const n = perp(d);
  const back = sub(tip, scale(d, size));
  const notch = sub(tip, scale(d, size * 0.7));
  return el('polygon', {
    points: pts([
      tip,
      add(back, scale(n, size / 2)),
      notch,
      sub(back, scale(n, size / 2)),
    ]),
    fill: color,
  });
}

// ── base skins ──────────────────────────────────────────────────────────────

function drawStickman(p: Person, color: string): SvgElement[] {
  const bones = p.bones.flatMap(([a, b]) => {
    const ja = p.joints[a];
    const jb = p.joints[b];
    return ja && jb ? [line(toPx(ja), toPx(jb), {})] : [];
  });
  const head = p.joints[p.head];
  return [
    el(
      'g',
      {
        fill: 'none',
        stroke: color,
        'stroke-width': '12',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      },
      bones,
    ),
    ...(head ? [circle(toPx(head), 22, { fill: color })] : []),
  ];
}

// Limb thickness per joint, by keyword — joint names are authored per base, so
// there is no fixed joint set to key on.
function jointRadius(name: string): number {
  const n = name.toLowerCase();
  if (n.includes('hip') || n.includes('pelvis') || n.includes('waist'))
    return 17;
  if (n.includes('chest')) return 16;
  if (n.includes('shoulder')) return 13;
  if (n.includes('neck')) return 12;
  if (n.includes('knee')) return 12;
  if (n.includes('foot') || n.includes('ankle') || n.includes('heel')) return 8;
  if (n.includes('elbow')) return 9;
  if (n.includes('hand') || n.includes('wrist')) return 7;
  return 10;
}

function limbQuad(a: Vec, ra: number, b: Vec, rb: number): SvgElement {
  const n = perp(unit(sub(b, a)));
  return el('polygon', {
    points: pts([
      add(a, scale(n, ra)),
      add(b, scale(n, rb)),
      sub(b, scale(n, rb)),
      sub(a, scale(n, ra)),
    ]),
  });
}

/** Volume-carrying figure over the SAME keypoints: tapered limbs, round joints, authored feet. */
function drawFleshed(p: Person, color: string): SvgElement[] {
  const limbs: SvgElement[] = [];
  for (const [a, b] of p.bones) {
    const ja = p.joints[a];
    const jb = p.joints[b];
    if (!ja || !jb) continue;
    const pa = toPx(ja);
    const pb = toPx(jb);
    const ra = jointRadius(a);
    const rb = jointRadius(b);
    limbs.push(
      limbQuad(pa, ra, pb, rb),
      circle(pa, ra, {}),
      circle(pb, rb, {}),
    );
  }
  const out: SvgElement[] = [el('g', { fill: color, stroke: 'none' }, limbs)];
  for (const [ankleName, foot] of Object.entries(p.feet ?? {})) {
    const ankle = p.joints[ankleName];
    if (!ankle) continue;
    const pa = toPx(ankle);
    out.push(
      line(pa, toPx(foot.toe), {
        stroke: color,
        'stroke-width': '15',
        'stroke-linecap': 'round',
      }),
      circle(pa, 9, { fill: color }),
    );
  }
  const head = p.joints[p.head];
  if (head) {
    const h = toPx(head);
    out.push(
      el('ellipse', {
        cx: num(h[0]),
        cy: num(h[1]),
        rx: '20',
        ry: '23',
        fill: color,
      }),
    );
  }
  return out;
}

// ── per-primitive draw routines ─────────────────────────────────────────────
// Each receives a VALIDATED annotation: arity and relation are guaranteed.

const anchorOf = (a: Annotation): string => anchorRoles(a)[0] as string;
const relationRole = (a: Annotation): string =>
  relationOf(a.relation)?.role ?? '';
/** The roles an annotation draws a mark on, not those it only points at. */
const markedRoles = (a: Annotation): string[] =>
  a.type === 'rotation'
    ? [...anchorRoles(a), relationRole(a)]
    : [...anchorRoles(a)];
const isAway = (a: Annotation): boolean =>
  relationOf(a.relation)?.kind === 'away_from';

// The approved block arrow, in canvas px. `medium` is the approved size.
const ARROW = { low: 120, medium: 150, high: 180 } as const;
const ARROW_MIN = 80;
const ARROW_HEAD = 36;
const EDGE = 8;
/** Closer than this, a limb is already on what it pushes. */
const CONTACT_PX = 90;

/** How far from `o` along `d` stays on the canvas. */
function roomAlong(o: Vec, d: Vec): number {
  const axis = (p: number, v: number, max: number) =>
    v > 0 ? (max - EDGE - p) / v : v < 0 ? (EDGE - p) / v : Infinity;
  return Math.min(axis(o[0], d[0], CANVAS_W), axis(o[1], d[1], CANVAS_H));
}

/**
 * Which way a push goes: along the limb's drive line where the base gives one,
 * otherwise straight at the target. A limb still far away aims at the target too
 * if it is free to go there, or if it points the other way, since its line would
 * show the reverse of the cue.
 */
function pushDirection(a: Annotation, ctx: Ctx): Vec {
  const origin = at(ctx, anchorOf(a));
  const target = at(ctx, relationRole(a));
  const aim = sub(target, origin);
  const drive = driveOf(ctx.base, anchorOf(a));
  if (!drive) return unit(aim);
  const line = sub(
    drive.through === 'anchor' ? origin : target,
    toPx(drive.from),
  );
  const elsewhere =
    len(aim) > CONTACT_PX &&
    (drive.free || line[0] * aim[0] + line[1] * aim[1] <= 0);
  return len(line) < 1 || elsewhere ? unit(aim) : unit(line);
}

/** What an arrow's shaft and head cover: the head is widest at its neck. */
const arrowCovers = (
  from: Vec,
  neck: Vec,
  tip: Vec,
  shaft: number,
): Patch[] => [
  ...along(from, neck, shaft),
  ...along(neck, tip, 20),
  [neck[0], neck[1], 27],
];

/** The block arrow push and pull share, with its word at the tip. */
function blockArrow(a: Annotation, ctx: Ctx, d: Vec, color: string) {
  const o = markAt(ctx, anchorOf(a));
  const l = Math.min(
    ARROW[a.intensity ?? 'medium'],
    Math.max(ARROW_MIN, roomAlong(o, d)),
  );
  const n = perp(d);
  const neck = add(o, scale(d, l - ARROW_HEAD));
  return {
    group: { 'data-fd-anim': 'drive', 'data-fd-dir': dirAttr(d) },
    mark: el('polygon', {
      points: pts([
        add(o, scale(n, 6.3)),
        add(neck, scale(n, 9)),
        add(neck, scale(n, 24)),
        add(o, scale(d, l)),
        add(neck, scale(n, -24)),
        add(neck, scale(n, -9)),
        add(o, scale(n, -6.3)),
      ]),
      fill: color,
      stroke: ctx.palette.outline,
      'stroke-width': '5',
      'stroke-linejoin': 'round',
    }),
    labelAt: add(o, scale(d, l + PILL_GAP)),
    covers: arrowCovers(o, neck, add(o, scale(d, l)), 20),
  };
}

/** Patches of radius `r` from `a` to `b`, close enough to leave no gap. */
function along(a: Vec, b: Vec, r: number): Patch[] {
  const v = sub(b, a);
  const steps = Math.max(1, Math.ceil(len(v) / r));
  return Array.from({ length: steps + 1 }, (_, i): Patch => {
    const p = add(a, scale(v, i / steps));
    return [p[0], p[1], r];
  });
}

/** A thick line with the light outline the block arrow has. */
function boldLine(ps: Vec[], width: number, color: string, ctx: Ctx) {
  const stroke = (ink: string, w: number) =>
    el('polyline', {
      points: pts(ps),
      fill: 'none',
      stroke: ink,
      'stroke-width': num(w),
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    });
  return [stroke(ctx.palette.outline, width + 8), stroke(color, width)];
}

function drawForce(a: Annotation, ctx: Ctx): Drawn {
  const color = ctx.palette.marks.force;
  const { group, mark, labelAt, covers } = blockArrow(
    a,
    ctx,
    pushDirection(a, ctx),
    color,
  );
  return {
    group,
    covers,
    marks: [mark],
    label: {
      at: labelAt,
      text: 'PUSH',
      color,
      pill: true,
      shared: `push ${relationRole(a)}`,
    },
  };
}

/** A pull: the same arrow, with a ring on what is held, so colour is not the only difference from a push. */
function drawPull(a: Annotation, ctx: Ctx): Drawn {
  const color = ctx.palette.marks.pull;
  const origin = at(ctx, anchorOf(a));
  const d = unit(sub(at(ctx, relationRole(a)), origin));
  const { group, mark, labelAt, covers } = blockArrow(a, ctx, d, color);
  return {
    group,
    covers,
    marks: [
      mark,
      circle(markAt(ctx, anchorOf(a)), 17, {
        fill: ctx.palette.outline,
        stroke: color,
        'stroke-width': '8',
      }),
    ],
    label: {
      at: labelAt,
      text: 'PULL',
      color,
      pill: true,
      shared: `pull ${relationRole(a)}`,
    },
  };
}

/**
 * Rotation. With `turnToward`, one arrow from the anchor, swinging to that side.
 * Without it the cue did not say which way, so the arc is symmetric about the
 * anchor with a head at both ends rather than inventing a sense of rotation. (The prototype always swept one way —
 * for the golden "drop your shoulder toward the mat" it swung the shoulder UP
 * and off the canvas.)
 */
function drawRotation(a: Annotation, ctx: Ctx): Drawn {
  const color = ctx.palette.marks.rotation;
  const pivot = markAt(ctx, relationRole(a));
  const anchor = markAt(ctx, anchorOf(a));
  const r = Math.max(ROTATION_MIN_RADIUS, len(sub(anchor, pivot)));
  const mid = Math.atan2(anchor[1] - pivot[1], anchor[0] - pivot[0]);
  const full = Math.min(ROTATION_MAX_SWEEP, ROTATION_ARC_PX / r);
  // Signed: positive is clockwise on screen. Never swings past its target.
  const turn = a.turnToward
    ? turnAngle(
        at(ctx, relationRole(a)),
        at(ctx, anchorOf(a)),
        at(ctx, a.turnToward),
      )
    : 0;
  const sweep = turn ? Math.sign(turn) * Math.min(full, Math.abs(turn)) : full;
  const s = turn ? mid : mid - sweep / 2;
  const e = s + sweep;
  const on = (t: number, k = r): Vec => [
    pivot[0] + k * Math.cos(t),
    pivot[1] + k * Math.sin(t),
  ];
  const way = Math.sign(sweep) || 1;
  // A head bends with the arc: its tip and its neck are both on it.
  const head = Math.min(ARROW_HEAD / r, Math.abs(sweep) * (turn ? 0.6 : 0.35));
  const neckS = turn ? s : s + way * head;
  const neckE = e - way * head;
  const p0 = on(neckS);
  const p1 = on(neckE);
  const shaft = (ink: string, w: number) =>
    el('path', {
      d: `M ${num(p0[0])} ${num(p0[1])} A ${num(r)} ${num(r)} 0 0 ${way > 0 ? 1 : 0} ${num(p1[0])} ${num(p1[1])}`,
      fill: 'none',
      stroke: ink,
      'stroke-width': num(w),
      'stroke-linecap': 'round',
    });
  const headAt = (neck: number, tip: number) =>
    el('polygon', {
      points: pts([on(neck, r + 22), on(tip), on(neck, r - 22)]),
      fill: color,
      stroke: ctx.palette.outline,
      'stroke-width': '5',
      'stroke-linejoin': 'round',
    });
  const apex = on(s + sweep / 2);
  const steps = Math.max(2, Math.ceil((Math.abs(sweep) * r) / 15));
  return {
    marks: [
      shaft(ctx.palette.outline, 19),
      shaft(color, 11),
      headAt(neckE, e),
      ...(turn ? [] : [headAt(neckS, s)]),
    ],
    covers: Array.from({ length: steps + 1 }, (_, i): Patch => {
      const c = on(s + (sweep * i) / steps);
      return [c[0], c[1], 20];
    }),
    label: {
      at: add(apex, scale(unit(sub(apex, pivot)), 45)),
      text: 'TURN',
      color,
      pill: true,
      roams: true,
      shared: `turn ${relationRole(a)}`,
    },
  };
}

// Relative to the approved size, which is `medium`.
const RINGS = { low: 0.8, medium: 1, high: 1.2 } as const;

/** Rings round a small solid core: see-through, so the contact stays visible. */
function drawPressure(a: Annotation, ctx: Ctx): Drawn {
  const color = ctx.palette.marks.pressure;
  const c = markAt(ctx, anchorOf(a));
  const k = RINGS[a.intensity ?? 'medium'];
  const ring = (r: number, opacity: string, anim: AnimationHook) =>
    circle(c, r * k, {
      fill: color,
      'fill-opacity': opacity,
      stroke: color,
      'stroke-width': '5',
      'data-fd-anim': anim,
    });
  return {
    covers: [[c[0], c[1], 43 * k]],
    marks: [
      ring(40, '0.14', 'halo'),
      ring(25, '0.2', 'pulse'),
      circle(c, 9 * k, {
        fill: color,
        stroke: ctx.palette.outline,
        'stroke-width': '3',
      }),
    ],
    label: {
      // Above the rings, or below them where there is no room above.
      at: add(c, [0, c[1] < 72 + PILL_H / 2 + EDGE ? 72 : -72]),
      text: 'PRESSURE',
      color,
      pill: true,
    },
  };
}

const BRACKET_HALF = 36;

/**
 * A bracket: its flat face meets what it holds off, its prongs point away. With
 * `beside`, a second limb framing the same thing right next to the first, one
 * bracket spans them both.
 */
function drawFrame(a: Annotation, ctx: Ctx, beside?: Annotation): Drawn {
  const color = ctx.palette.marks.frame;
  const both = beside ? [a, beside] : [a];
  const ends = both.map((f) => markAt(ctx, anchorOf(f)));
  const anchor = middle(ends);
  const dir: Vec = relationOf(a.relation)
    ? scale(unit(middle(both.map((f) => holdDirection(f, ctx)))), -1)
    : [0, -1];
  const n = perp(dir);
  const reach =
    BRACKET_HALF +
    Math.max(
      ...ends.map((e) => {
        const v = sub(e, anchor);
        return Math.abs(v[0] * n[0] + v[1] * n[1]);
      }),
    );
  const barA = add(anchor, scale(n, reach));
  const barB = sub(anchor, scale(n, reach));
  const endA = add(barA, scale(dir, 28));
  const endB = add(barB, scale(dir, 28));
  return {
    marks: boldLine([endA, barA, barB, endB], 12, color, ctx),
    covers: [
      ...along(barA, barB, 12),
      ...along(barA, endA, 12),
      ...along(barB, endB, 12),
    ],
    label: {
      at: add(anchor, scale(dir, 62)),
      text: 'FRAME',
      color,
      pill: true,
      roams: true,
    },
  };
}

const middle = (ps: Vec[]): Vec =>
  scale(
    ps.reduce((s, p) => add(s, p), [0, 0] as Vec),
    1 / ps.length,
  );

/**
 * Which way a frame faces: at what it holds off or, once the limb is on it,
 * along the limb. The short line between two touching points means nothing.
 */
function holdDirection(a: Annotation, ctx: Ctx): Vec {
  const aim = sub(at(ctx, relationRole(a)), at(ctx, anchorOf(a)));
  return len(aim) > CONTACT_PX ? unit(aim) : pushDirection(a, ctx);
}

/** Two frames holding off the same thing whose brackets would overlap. */
const framesTogether = (a: Annotation, b: Annotation, ctx: Ctx): boolean =>
  a.type === 'frame' &&
  b.type === 'frame' &&
  relationRole(a) === relationRole(b) &&
  len(sub(markAt(ctx, anchorOf(a)), markAt(ctx, anchorOf(b)))) <
    2 * BRACKET_HALF;

function drawBase(a: Annotation, ctx: Ctx): Drawn {
  const color = ctx.palette.marks.base;
  const c = markAt(ctx, anchorOf(a));
  return {
    marks: [
      circle(c, 13, { fill: 'none', stroke: color, 'stroke-width': '3' }),
      circle(c, 3.5, { fill: color }),
    ],
    label: { at: add(c, [0, 30]), text: 'base', color },
  };
}

function drawCounter(a: Annotation, ctx: Ctx): Drawn {
  const color = ctx.palette.marks.counter;
  const origin = markAt(ctx, anchorOf(a));
  const toward = unit(sub(at(ctx, relationRole(a)), at(ctx, anchorOf(a))));
  const d = isAway(a) ? scale(toward, -1) : toward;
  const tip = add(origin, scale(d, 66));
  const n = perp(d);
  // A block "X" partway along their force.
  const bx = add(origin, scale(d, 30));
  const bx2 = add(bx, scale(d, 12));
  return {
    group: { 'data-fd-anim': 'shove', 'data-fd-dir': dirAttr(d) },
    marks: [
      line(origin, sub(tip, scale(d, 9)), {
        stroke: color,
        'stroke-width': '4',
        'stroke-dasharray': '7 6',
      }),
      arrowHead(tip, d, 15, color),
      el(
        'g',
        { stroke: color, 'stroke-width': '3', 'stroke-linecap': 'round' },
        [
          line(add(bx, scale(n, 9)), sub(bx2, scale(n, 9)), {}),
          line(sub(bx, scale(n, 9)), add(bx2, scale(n, 9)), {}),
        ],
      ),
    ],
    label: {
      at: add(tip, scale(d, 10)),
      text: 'blocks their force',
      color: ctx.palette.muted,
      away: d,
    },
  };
}

/**
 * A grip: a ring round what is held, joined to a solid hand when that hand is
 * there. A hand the picture shows somewhere else is left out: a long line from
 * it reads as a pull or a path.
 */
function drawGrip(a: Annotation, ctx: Ctx): Drawn {
  const color = ctx.palette.marks.grip;
  const [handRole, targetRole] = anchorRoles(a) as [string, string];
  const hand = markAt(ctx, handRole);
  const target = markAt(ctx, targetRole);
  const there = len(sub(hand, target)) <= CONTACT_PX;
  return {
    marks: [
      ...(there
        ? [
            ...boldLine([hand, target], 9, color, ctx),
            circle(hand, 12, {
              fill: color,
              stroke: ctx.palette.outline,
              'stroke-width': '4',
            }),
          ]
        : []),
      circle(target, 21, { fill: ctx.palette.outline }),
      circle(target, 14, {
        fill: ctx.palette.outline,
        stroke: color,
        'stroke-width': '7',
      }),
    ],
    covers: [
      ...(there ? along(hand, target, 13) : []),
      [target[0], target[1], 21],
    ],
    label: {
      // On the ring, so the nearest clear place is beside it.
      at: target,
      text: 'GRIP',
      color,
      pill: true,
      roams: true,
      shared: `grip ${targetRole}`,
    },
  };
}

// The prototype computed round(2 + k) chevrons, which is 3 for every
// intensity; this makes intensity visible.
const CHEVRONS = { low: 1, medium: 2, high: 3 } as const;

function drawWeight(a: Annotation, ctx: Ctx): Drawn {
  const color = ctx.palette.marks['weight-distribution'];
  const c = markAt(ctx, anchorOf(a));
  const rows = CHEVRONS[a.intensity ?? 'medium'];
  const chevrons: SvgElement[] = [];
  for (let i = 0; i < rows; i++) {
    const y = c[1] - 26 - i * 12;
    chevrons.push(
      el('polyline', {
        points: pts([
          [c[0] - 12, y],
          [c[0], y + 9],
          [c[0] + 12, y],
        ]),
        fill: 'none',
        stroke: color,
        'stroke-width': '3.5',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        opacity: num(0.5 + i * 0.2),
      }),
    );
  }
  return {
    marks: [...chevrons, circle(c, 6, { fill: color })],
    label: { at: add(c, [0, 22]), text: 'weight', color },
  };
}

/** A path: dots, so it is not read as a push, ending in the arrow's own head. */
function drawMovement(a: Annotation, ctx: Ctx): Drawn {
  const origin = markAt(ctx, anchorOf(a));
  const path = sub(markAt(ctx, relationRole(a)), origin);
  // Long enough for three dots.
  return dottedArrow(a, ctx, unit(path), Math.max(100, len(path)), {
    text: 'MOVE',
    shared: `move ${relationRole(a)}`,
  });
}

/** Hips that lift, whether the spec calls it a movement or a push. */
const isLift = (a: Annotation, ctx: Ctx): boolean =>
  (a.type === 'movement-path' || a.type === 'force') &&
  Boolean(ctx.base.rises?.includes(anchorOf(a))) &&
  roleOwner(ctx.base, relationRole(a)) === 'opp';

const drawLift = (a: Annotation, ctx: Ctx): Drawn =>
  dottedArrow(a, ctx, [0, -1], 130, {
    text: 'LIFT',
    shared: `lift ${anchorOf(a)}`,
  });

function dottedArrow(
  a: Annotation,
  ctx: Ctx,
  d: Vec,
  l: number,
  label: { text: string; shared: string },
): Drawn {
  const color = ctx.palette.marks['movement-path'];
  const origin = markAt(ctx, anchorOf(a));
  const tip = add(origin, scale(d, l));
  const neck = add(origin, scale(d, l - ARROW_HEAD));
  const n = perp(d);
  const dots = (ink: string, w: number) =>
    line(origin, sub(neck, scale(d, 8)), {
      stroke: ink,
      'stroke-width': num(w),
      'stroke-linecap': 'round',
      'stroke-dasharray': '0.1 20',
      'data-fd-anim': 'flow',
    });
  return {
    marks: [
      dots(ctx.palette.outline, 19),
      dots(color, 12),
      el('polygon', {
        points: pts([add(neck, scale(n, 24)), tip, add(neck, scale(n, -24))]),
        fill: color,
        stroke: ctx.palette.outline,
        'stroke-width': '5',
        'stroke-linejoin': 'round',
      }),
    ],
    covers: arrowCovers(origin, neck, tip, 10),
    label: {
      at: add(tip, scale(d, PILL_GAP)),
      color,
      pill: true,
      roams: true,
      ...label,
    },
  };
}

const DRAWERS: Record<PrimitiveName, (a: Annotation, ctx: Ctx) => Drawn> = {
  force: drawForce,
  pull: drawPull,
  rotation: drawRotation,
  pressure: drawPressure,
  frame: drawFrame,
  base: drawBase,
  counter: drawCounter,
  grip: drawGrip,
  'weight-distribution': drawWeight,
  'movement-path': drawMovement,
};

// ── labels ──────────────────────────────────────────────────────────────────

const PILL_H = 38;
/** How far past an arrow's tip its pill is centred. */
const PILL_GAP = 40;
const pillWidth = (l: Label): number => l.text.length * 17 + 26;

const clamp = (v: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, v));

/**
 * Pills, kept on the canvas, off each other and off the marks in `keepClear`.
 *
 * A pill stays where its mark put it if it can. Otherwise it moves the least
 * distance, any way, that clears every pill and mark, its own included. Among
 * pushes, pulls and pressure alone only the pills are kept apart, up or down:
 * that is the approved drawing, unless the edge squeezed the pill onto its own
 * mark. Roaming pills are placed last. With no clear
 * place, a pill stays put.
 */
function layoutPills(
  pills: Label[],
  keepClear: { every: Patch[]; ofRoaming: Patch[] },
): Label[] {
  const placed: Label[] = [];
  const place = (l: Label): Label => {
    const w = pillWidth(l);
    const [minX, maxX] = [w / 2 + 6, CANVAS_W - w / 2 - 6];
    const x0 = clamp(l.at[0], minX, maxX);
    const y0 = clamp(l.at[1], 24, CANVAS_H - 24);
    // Pushed back from the edge past the tip, onto its own arrowhead.
    const squeezed = len(sub([x0, y0], l.at)) > PILL_GAP;
    const free = l.roams || squeezed || keepClear.ofRoaming.length > 0;
    const clear = ([x, y]: Vec, patches: Patch[]) =>
      x >= minX &&
      x <= maxX &&
      y >= 24 &&
      y <= CANVAS_H - 24 &&
      placed.every(
        (p) =>
          Math.abs(p.at[1] - y) >= PILL_H + 4 ||
          Math.abs(p.at[0] - x) >= (pillWidth(p) + w) / 2 + 4,
      ) &&
      patches.every(
        ([px, py, r]) =>
          Math.hypot(
            Math.max(0, Math.abs(px - x) - w / 2),
            Math.max(0, Math.abs(py - y) - PILL_H / 2),
          ) >= r,
      );
    const ways: Vec[] = free
      ? Array.from({ length: 16 }, (_, i): Vec => {
          const t = (i * Math.PI) / 8;
          return [Math.cos(t), Math.sin(t)];
        })
      : [
          [0, 1],
          [0, -1],
        ];
    if (
      clear(
        [x0, y0],
        l.roams || squeezed ? keepClear.every : keepClear.ofRoaming,
      )
    )
      return { ...l, at: [x0, y0] };
    for (let step = 2; step <= CANVAS_H; step += 2) {
      const spot = ways
        .map((d): Vec => add([x0, y0], scale(d, step)))
        .find((v) => clear(v, free ? keepClear.every : []));
      if (spot) return { ...l, at: spot };
    }
    return { ...l, at: [x0, y0] };
  };
  const out: Label[] = [];
  for (const roams of [false, true])
    pills.forEach((l, i) => {
      if (Boolean(l.roams) !== roams) return;
      out[i] = place(l);
      placed.push(out[i]!);
    });
  return out;
}

function pillEl(l: Label, index: number, ink: string): SvgElement {
  const w = pillWidth(l);
  return el('g', { 'data-fd-label': String(index) }, [
    el('rect', {
      x: num(l.at[0] - w / 2),
      y: num(l.at[1] - PILL_H / 2),
      width: num(w),
      height: num(PILL_H),
      rx: num(PILL_H / 2),
      fill: l.color,
      stroke: ink,
      'stroke-width': '3',
    }),
    text(l.at[0], l.at[1] + 9, l.text, {
      'font-size': '25',
      'font-weight': '700',
      fill: ink,
    }),
  ]);
}

/** Nudge labels apart vertically so marks clustered on one contact don't stack their text. */
function layoutLabels(labels: Label[]): Label[] {
  const placed = labels.map((l) => ({ ...l, at: [l.at[0], l.at[1]] as Vec }));
  const order = placed
    .map((l, i) => ({ l, i }))
    .sort((p, q) => p.l.at[1] - q.l.at[1] || p.i - q.i);
  let lastY = -Infinity;
  let lastX = 0;
  for (const { l } of order) {
    if (l.at[1] < lastY + 17 && Math.abs(l.at[0] - lastX) < 190)
      l.at = [l.at[0], lastY + 17];
    lastY = l.at[1];
    lastX = l.at[0];
  }
  return placed;
}

const text = (
  x: number,
  y: number,
  content: string,
  attrs: Record<string, string>,
): SvgElement =>
  el(
    'text',
    {
      x: num(x),
      y: num(y),
      'text-anchor': 'middle',
      'font-family': FONT,
      ...attrs,
    },
    [content],
  );

/**
 * A label element, kept wholly on the canvas. The prototype clamped only the
 * anchor point, so a centred label near an edge was cut off.
 */
function labelEl(l: Label, index: number): SvgElement {
  const anchor = anchorFor(l.away);
  const w = l.text.length * LABEL_CHAR_W;
  const pad = 6;
  const [lo, hi] =
    anchor === 'start'
      ? [pad, CANVAS_W - pad - w]
      : anchor === 'end'
        ? [pad + w, CANVAS_W - pad]
        : [pad + w / 2, CANVAS_W - pad - w / 2];
  return text(
    Math.max(lo, Math.min(hi, l.at[0])),
    Math.max(14, Math.min(CANVAS_H - 6, l.at[1])),
    l.text,
    {
      'text-anchor': anchor,
      'font-size': '12.5',
      'font-weight': '600',
      fill: l.color,
      'data-fd-label': String(index),
    },
  );
}

// ── entry point ─────────────────────────────────────────────────────────────

function buildTree(
  base: DiagramBase,
  spec: ValidatedSpec,
  opts: RenderOptions,
): SvgElement {
  const palette = opts.palette ?? LIGHT_PALETTE;
  const skin = opts.skin ?? 'stickman';
  const ctx: Ctx = { base, palette };
  const drawSkin = skin === 'fleshed' ? drawFleshed : drawStickman;
  const { you, opp } = base.people;

  const groups: SvgElement[] = [];
  const labels: { l: Label; i: number }[] = [];
  const said = new Set<string>();
  const every: Patch[] = [];
  const ofRoaming: Patch[] = [];
  const joined = new Set<Annotation>();
  spec.annotations.forEach((a, i) => {
    if (joined.has(a)) return;
    const beside = spec.annotations
      .slice(i + 1)
      .find((b) => !joined.has(b) && framesTogether(a, b, ctx));
    if (beside) joined.add(beside);
    const d = isLift(a, ctx)
      ? drawLift(a, ctx)
      : beside
        ? drawFrame(a, ctx, beside)
        : DRAWERS[a.type](a, ctx);
    groups.push(
      el(
        'g',
        { 'data-fd-annotation': String(i), 'data-fd-type': a.type, ...d.group },
        d.marks,
      ),
    );
    every.push(...(d.covers ?? []));
    if (d.label.roams) ofRoaming.push(...(d.covers ?? []));
    const { shared } = d.label;
    if (shared && said.has(shared)) return;
    if (shared) said.add(shared);
    labels.push({ l: d.label, i });
  });

  // Text first, pills over it: the pills carry the cue.
  const bare = labels.filter(({ l }) => !l.pill);
  const pills = labels.filter(({ l }) => l.pill);
  const labelEls = [
    ...layoutLabels(bare.map(({ l }) => l)).map((l, k) =>
      labelEl(l, bare[k]!.i),
    ),
    ...layoutPills(
      pills.map(({ l }) => l),
      { every, ofRoaming },
    ).map((l, k) => pillEl(l, pills[k]!.i, palette.outline)),
  ];

  const caption = (who: Person, word: string): SvgElement[] => {
    const h = who.joints[who.head];
    return h
      ? [
          text(toPx(h)[0], CANVAS_H - 8, word, {
            'font-size': '11',
            fill: palette.muted,
          }),
        ]
      : [];
  };

  const figures: SvgElement[] = opts.picture
    ? [
        el('image', {
          href: opts.picture,
          width: String(CANVAS_W),
          height: String(CANVAS_H),
          'data-fd-picture': '',
        }),
      ]
    : [
        line([40, CANVAS_H - 48], [CANVAS_W - 40, CANVAS_H - 48], {
          stroke: palette.mat,
          'stroke-width': '6',
          'stroke-linecap': 'round',
        }),
        el('g', { 'data-fd-figure': 'opp' }, drawSkin(opp, palette.opp)),
        el('g', { 'data-fd-figure': 'you' }, drawSkin(you, palette.you)),
      ];

  return el(
    'svg',
    {
      xmlns: 'http://www.w3.org/2000/svg',
      viewBox: `0 0 ${CANVAS_W} ${CANVAS_H}`,
      role: 'img',
      'data-fd-base': base.id,
      'data-fd-skin': opts.picture ? 'picture' : skin,
    },
    [
      el('title', {}, [opts.title ?? `${base.label} force diagram`]),
      el('rect', {
        width: String(CANVAS_W),
        height: String(CANVAS_H),
        fill: palette.surface,
      }),
      ...figures,
      el('g', { 'data-fd-overlay': '' }, groups),
      el('g', { 'data-fd-labels': '' }, labelEls),
      ...(opts.picture
        ? []
        : [...caption(opp, 'opponent'), ...caption(you, 'you')]),
    ],
  );
}

/**
 * Render a force diagram: validates the base and the spec (the floor), then
 * draws. The same `(base, spec, opts)` always yields byte-identical `svg`.
 * Never throws — `ok: false` means "no diagram, show the cue as text".
 */
export function renderForceDiagram(
  base: DiagramBase,
  spec: unknown,
  opts: RenderOptions = {},
): RenderResult {
  const parsed = parseBase(base);
  if (!parsed.ok)
    return {
      ok: false,
      errors: parsed.errors.map((e) => `base: ${e}`),
      warnings: [],
    };
  const v = validateSpec(spec, parsed.base);
  if (!v.ok) return v;
  const unseen = v.spec.annotations
    .flatMap(markedRoles)
    .filter((role) => parsed.base.shownAt?.[role] === null);
  if (unseen.length > 0)
    return {
      ok: false,
      errors: [...new Set(unseen)].map(
        (role) => `"${role}" cannot be seen in this view`,
      ),
      warnings: v.warnings,
    };
  try {
    const tree = buildTree(parsed.base, v.spec, opts);
    return {
      ok: true,
      svg: serializeSvg(tree),
      tree,
      spec: v.spec,
      warnings: v.warnings,
    };
  } catch (e) {
    return {
      ok: false,
      errors: [`render failed: ${e instanceof Error ? e.message : String(e)}`],
      warnings: v.warnings,
    };
  }
}
