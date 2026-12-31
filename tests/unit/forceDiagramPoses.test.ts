/**
 * The approved BJJ poses, the angle picked for each cue, and the bold push /
 * pull / pressure style drawn on them.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { BJJ_DIAGRAM_BASES } from '@/sports/bjj/bjjDiagramBases';
import { BJJ_DIAGRAM_POSES } from '@/sports/bjj/bjjDiagramPoses';
import { positionById } from '@/sports/bjj/bjjPositions';
import {
  CANVAS_H,
  CANVAS_W,
  parseBase,
  roleNames,
  roleOwner,
  toPx,
  type DiagramBase,
  type Vec,
} from '@/visualization/keypoints';
import { rankViews, renderPose, type DiagramPose } from '@/visualization/poses';
import { renderForceDiagram } from '@/visualization/renderer';
import { buildSpecPrompt } from '@/visualization/specStage';
import type { SvgElement } from '@/visualization/svg';
import { APPROVED_CUES } from '../fixtures/forceDiagram/approvedCues';

const PICTURES = join(__dirname, '../../src/sports/bjj/diagrams');
const poseOf = (id: string): DiagramPose =>
  BJJ_DIAGRAM_POSES.find((p) => p.id === id)!;
const VIEWS = BJJ_DIAGRAM_POSES.flatMap((pose) =>
  pose.views.map((view) => ({ name: `${pose.id}/${view.id}`, pose, view })),
);
const specOf = (base: string, annotations: unknown[]) => ({
  specVersion: 1,
  base,
  annotations,
});
const elements = (n: SvgElement): SvgElement[] => [
  n,
  ...n.children.flatMap((c) => (typeof c === 'string' ? [] : elements(c))),
];
const having = (tree: SvgElement, attr: string) =>
  elements(tree).filter((e) => attr in e.attrs);
const dirOf = (g: SvgElement) =>
  g.attrs['data-fd-dir']!.split(',').map(Number) as Vec;
const joint = (b: DiagramBase, who: 'you' | 'opp', name: string) =>
  toPx(b.people[who].joints[name]!);
const cosine = (d: Vec, a: Vec, b: Vec) => {
  const v = [b[0] - a[0], b[1] - a[1]] as const;
  return (d[0] * v[0] + d[1] * v[1]) / Math.hypot(v[0], v[1]);
};

function draw(poseId: string, annotations: unknown[]) {
  const r = renderPose(poseOf(poseId), specOf(poseId, annotations), {
    pictureHref: (f) => f,
  });
  if (!r.ok) throw new Error(r.errors.join('; '));
  return r;
}
/** Pill boxes as [x, y, w, h]. */
const pills = (tree: SvgElement) =>
  having(tree, 'data-fd-label').map((g) => {
    const { x, y, width, height } = (g.children[0] as SvgElement).attrs;
    return [x, y, width, height].map(Number) as [
      number,
      number,
      number,
      number,
    ];
  });

describe('the approved poses', () => {
  it.each(VIEWS)('$name passes the structural gate', ({ pose, view }) => {
    const parsed = parseBase(view.base);
    expect(parsed.ok ? [] : parsed.errors).toEqual([]);
    expect(view.base.id).toBe(pose.id);
    expect(view.base.view).toBe(view.id);
    expect(view.base.youAre).toMatch(/\S/);
  });

  it.each(VIEWS)('$name has an 820:520 picture', ({ view }) => {
    const jpg = readFileSync(join(PICTURES, view.picture));
    // Walk the JPEG segments to the frame header, which holds the size.
    let i = 2;
    while (![0xc0, 0xc2].includes(jpg[i + 1]!))
      i += 2 + jpg.readUInt16BE(i + 2);
    expect(jpg.readUInt16BE(i + 7) / jpg.readUInt16BE(i + 5)).toBeCloseTo(
      CANVAS_W / CANVAS_H,
      3,
    );
  });

  it('has no picture without a view', () => {
    expect(readdirSync(PICTURES).sort()).toEqual(
      VIEWS.map(({ view }) => view.picture).sort(),
    );
  });

  it('gives every view of a pose the same roles, so one spec fits them all', () => {
    for (const { views } of BJJ_DIAGRAM_POSES)
      for (const v of views)
        expect(roleNames(v.base).sort()).toEqual(
          roleNames(views[0].base).sort(),
        );
  });

  it('knows whose body every role is on, which the reversed-arrow check needs', () => {
    for (const { view } of VIEWS)
      for (const role of roleNames(view.base))
        expect(roleOwner(view.base, role)).toBe(
          role.startsWith('opp_') ? 'opp' : 'you',
        );
  });

  it('names a canonical sided position', () => {
    for (const p of BJJ_DIAGRAM_POSES)
      expect(positionById(p.positionId)?.perspective).toBe('bottom');
  });

  it('is not registered: production still has no base and makes no model call', () => {
    expect(Object.keys(BJJ_DIAGRAM_BASES)).toEqual([]);
  });
});

describe('the angle for a cue', () => {
  it.each(APPROVED_CUES)(
    '$id is drawn from the approved angle',
    ({ pose, view, annotations }) => {
      expect(draw(pose, annotations).view).toBe(view);
    },
  );

  it('falls back to the first view for a mix nobody chose an angle for', () => {
    for (const pose of BJJ_DIAGRAM_POSES)
      for (const spec of [
        specOf(pose.id, [{ type: 'base', anchor: 'your_hip' }]),
        null,
        { annotations: [null, 3] },
      ])
        expect(rankViews(pose, spec)[0]).toBe(pose.views[0]);
  });

  it('tries the next angle when a spec has no direction from the best one', () => {
    const pose = poseOf('half-guard');
    const [best, other] = pose.views;
    const roles = {
      ...best.base.roles,
      opp_chest: best.base.roles.your_left_knee_hook!,
    };
    const lined: DiagramPose = {
      ...pose,
      views: [{ ...best, base: { ...best.base, roles } }, other!],
    };
    const r = renderPose(lined, specOf(pose.id, APPROVED_CUES[3]!.annotations));
    expect(r.ok && r.view).toBe('far');
  });

  it('is no diagram, never a throw, for a bad spec', () => {
    const r = renderPose(poseOf('half-guard'), { annotations: 'x' });
    expect(r.ok).toBe(false);
  });
});

describe('push, pull and pressure on the poses', () => {
  it.each(APPROVED_CUES)(
    '$id: every mark and pill is on the canvas, and no pills overlap',
    ({ pose, annotations }) => {
      const { tree } = draw(pose, annotations);
      expect(having(tree, 'data-fd-annotation')).toHaveLength(
        annotations.length,
      );
      for (const p of elements(tree).filter((e) => e.tag === 'polygon'))
        for (const xy of p.attrs.points!.split(' ')) {
          const [x, y] = xy.split(',').map(Number) as [number, number];
          expect(x >= 0 && x <= CANVAS_W && y >= 0 && y <= CANVAS_H).toBe(true);
        }
      const boxes = pills(tree);
      expect(boxes.length).toBeGreaterThan(0);
      boxes.forEach(([x, y, w, h], i) => {
        expect(x >= 0 && y >= 0 && x + w <= CANVAS_W && y + h <= CANVAS_H).toBe(
          true,
        );
        for (const [x2, y2, w2, h2] of boxes.slice(i + 1))
          expect(
            x + w <= x2 || x2 + w2 <= x || y + h <= y2 || y2 + h2 <= y,
          ).toBe(true);
      });
    },
  );

  it('drives a push from a foot along the leg, not at the middle of the hips', () => {
    for (const [poseId, foot] of [
      ['de-la-riva-bottom', 'l'],
      ['open-guard-bottom-standing', 'r'],
    ] as const) {
      const cue = APPROVED_CUES.find(
        (c) => c.pose === poseId && c.view === 'side',
      )!;
      const r = draw(poseId, cue.annotations);
      const base = poseOf(poseId).views.find((v) => v.id === 'side')!.base;
      const d = dirOf(having(r.tree, 'data-fd-dir')[0]!);
      expect(
        cosine(
          d,
          joint(base, 'you', `${foot}_hip`),
          joint(base, 'you', `${foot}_foot`),
        ),
      ).toBeGreaterThan(0.99);
    }
  });

  it('drives a knee shield from your chest at theirs', () => {
    const r = draw('half-guard', APPROVED_CUES[3]!.annotations);
    const base = poseOf('half-guard').views[0].base;
    expect(
      cosine(
        dirOf(having(r.tree, 'data-fd-dir')[0]!),
        joint(base, 'you', 'chest'),
        joint(base, 'opp', 'chest'),
      ),
    ).toBeGreaterThan(0.99);
  });

  it('points two squeezing knees at each other, not down the legs', () => {
    // The shield's chest line sent one of these at the feet.
    const { tree } = draw(
      'closed-guard-bottom',
      ['left', 'right'].map((s) => ({
        type: 'force',
        anchor: `your_${s}_knee`,
        relation: { toward: 'opp_hip' },
      })),
    );
    const [l, r] = having(tree, 'data-fd-dir').map(dirOf) as [Vec, Vec];
    const { base } = poseOf('closed-guard-bottom').views[0];
    const [lk, rk] = ['l_knee', 'r_knee'].map((k) => joint(base, 'you', k)) as [
      Vec,
      Vec,
    ];
    expect(cosine(l, lk, rk)).toBeGreaterThan(0.9);
    expect(cosine(r, rk, lk)).toBeGreaterThan(0.9);
  });

  it('never points a far push away from what it names', () => {
    for (const { view } of VIEWS)
      for (const anchor of Object.keys(view.base.drives ?? {}))
        for (const toward of ['opp_head', 'opp_chest', 'opp_hip']) {
          const r = renderForceDiagram(
            view.base,
            specOf(view.base.id, [
              { type: 'force', anchor, relation: { toward } },
            ]),
          );
          if (!r.ok) continue;
          const d = dirOf(having(r.tree, 'data-fd-dir')[0]!);
          const def = view.base.roles[anchor]!;
          const o =
            'point' in def
              ? toPx(def.point)
              : joint(
                  view.base,
                  'you',
                  (def as { joint: string }).joint.slice(4),
                );
          const t = joint(view.base, 'opp', toward.slice(4));
          if (Math.hypot(t[0] - o[0], t[1] - o[1]) > 90)
            expect(cosine(d, o, t)).toBeGreaterThan(0);
        }
  });

  it('gives two feet into the same hips one shared pill, two knees one each', () => {
    const count = (id: string) => {
      const c = APPROVED_CUES.find((x) => x.id === id)!;
      return pills(draw(c.pose, c.annotations).tree).length;
    };
    expect(count('feet')).toBe(1);
    expect(count('squeeze')).toBe(2);
    expect(count('dlr')).toBe(2);
  });

  it('draws over the picture instead of the skin, with the same marks', () => {
    const { pose, annotations } = APPROVED_CUES[5]!;
    const spec = specOf(pose, annotations);
    const photo = draw(pose, annotations);
    const plain = renderPose(poseOf(pose), spec);
    expect(photo.svg).toContain('href="de-la-riva-bottom--side.jpg"');
    expect(photo.svg).not.toContain('data-fd-figure');
    expect(plain.ok && plain.svg).toContain('data-fd-figure');
    const overlay = (t: SvgElement) => having(t, 'data-fd-overlay')[0];
    expect(plain.ok && overlay(plain.tree)).toEqual(overlay(photo.tree));
  });
});

describe('frame, grip and movement on the poses', () => {
  const pose = (id: string) => BJJ_DIAGRAM_POSES.find((p) => p.id === id)!;
  const draw = (id: string, annotations: unknown[]) => {
    const r = renderPose(pose(id), { specVersion: 1, base: id, annotations });
    if (!r.ok) throw new Error(r.errors.join('; '));
    return r;
  };
  const frame = {
    type: 'frame',
    anchor: 'your_left_foot_frame',
    relation: { away_from: 'opp_hip' },
  };

  it('are outlined and named in one word, like the arrows', () => {
    const { svg } = draw('de-la-riva-bottom', [
      frame,
      { type: 'grip', anchor: ['your_left_hand_grip', 'opp_hip'] },
      {
        type: 'movement-path',
        anchor: 'your_right_foot_hook',
        relation: { toward: 'opp_hip' },
      },
    ]);
    for (const word of ['FRAME', 'GRIP', 'MOVE'])
      expect(svg).toContain(`>${word}<`);
    expect(svg).not.toContain('font-size="12.5"');
  });

  it('puts no pill on a mark, even where two marks are close', () => {
    // The pressure pill used to hide the frame beside it.
    const { tree } = draw('de-la-riva-bottom', [
      { type: 'pressure', anchor: 'your_right_foot_hook' },
      frame,
    ]);
    const nodes = elements(tree);
    const pills = nodes
      .filter((n) => n.tag === 'rect' && n.attrs.rx)
      .map((n) => ['x', 'y', 'width', 'height'].map((k) => +n.attrs[k]!));
    const bracket = nodes
      .find((n) => n.tag === 'polyline')!
      .attrs.points!.split(' ')
      .map((xy) => xy.split(',').map(Number));
    const core = nodes.find((n) => n.tag === 'circle')!.attrs;
    expect(pills).toHaveLength(2);
    for (const [x, y, w, h] of pills as [number, number, number, number][])
      for (const [px, py] of [...bracket, [+core.cx!, +core.cy!]])
        expect(px! > x && px! < x + w && py! > y && py! < y + h).toBe(false);
  });

  it('gives two feet moving to one place a single pill', () => {
    const { svg } = draw(
      'closed-guard-bottom',
      ['left', 'right'].map((side) => ({
        type: 'movement-path',
        anchor: `your_${side}_foot_hook`,
        relation: { toward: 'opp_shoulders' },
      })),
    );
    expect(svg.match(/>MOVE</g)).toHaveLength(1);
  });
});

describe('marks a reviewer found drawn badly', () => {
  const marksOf = (tree: SvgElement) => having(tree, 'data-fd-annotation');
  const count = (svg: string, word: string) =>
    svg.split(`>${word}<`).length - 1;
  const tags = (n: SvgElement, tag: string) =>
    elements(n).filter((e) => e.tag === tag);

  it('joins a grip to its hand only when the hand is there', () => {
    const grip = (hand: string, held: string) =>
      marksOf(
        draw('closed-guard', [{ type: 'grip', anchor: [hand, held] }]).tree,
      )[0]!;
    const near = grip('your_left_hand_grip', 'opp_right_hand');
    const far = grip('your_right_hand', 'opp_head');
    expect(tags(near, 'polyline')).toHaveLength(2);
    expect(tags(far, 'polyline')).toHaveLength(0);
    // What is held keeps its ring either way.
    expect(tags(far, 'circle')).toHaveLength(2);
  });

  it.each(['movement-path', 'force'])(
    'lifts your hips straight up when a %s sends them into the opponent',
    (type) => {
      const { svg, tree } = draw('closed-guard', [
        { type, anchor: 'your_hip', relation: { toward: 'opp_hip' } },
      ]);
      expect(count(svg, 'LIFT')).toBe(1);
      expect(svg).not.toMatch(/>(MOVE|PUSH)</);
      const dots = tags(marksOf(tree)[0]!, 'line')[0]!.attrs;
      expect(dots.x2).toBe(dots.x1);
      expect(Number(dots.y2)).toBeLessThan(Number(dots.y1));
    },
  );

  it('leaves every other movement going where it is sent', () => {
    const { svg } = draw('closed-guard-bottom', [
      {
        type: 'movement-path',
        anchor: 'your_left_foot_hook',
        relation: { toward: 'opp_shoulders' },
      },
    ]);
    expect(svg).toContain('>MOVE<');
    expect(svg).not.toContain('>LIFT<');
  });

  it('aims a hand that is still far away at what it pushes', () => {
    const { tree } = draw('de-la-riva-bottom', [
      {
        type: 'force',
        anchor: 'your_left_hand',
        relation: { toward: 'opp_right_knee' },
      },
    ]);
    const { base } = poseOf('de-la-riva-bottom').views[0];
    expect(
      cosine(
        dirOf(having(tree, 'data-fd-dir')[0]!),
        joint(base, 'you', 'l_hand'),
        joint(base, 'opp', 'r_knee'),
      ),
    ).toBeGreaterThan(0.99);
  });

  it('spans two feet framing the same hips with one bracket, and keeps separate frames apart', () => {
    const frame = (anchor: string, away_from: string) => ({
      type: 'frame',
      anchor,
      relation: { away_from },
    });
    const feet = draw('open-guard-bottom-standing', [
      frame('your_left_foot_frame', 'opp_hip'),
      frame('your_right_foot_frame', 'opp_hip'),
    ]);
    expect(count(feet.svg, 'FRAME')).toBe(1);
    expect(marksOf(feet.tree)).toHaveLength(1);
    const apart = draw('half-guard', [
      frame('your_left_hand', 'opp_shoulders'),
      frame('your_left_knee', 'opp_chest'),
    ]);
    expect(count(apart.svg, 'FRAME')).toBe(2);
  });

  it('faces a frame along the leg once the foot is on what it holds off', () => {
    const { base } = poseOf('de-la-riva-bottom').views[0];
    const r = renderForceDiagram(
      base,
      specOf(base.id, [
        {
          type: 'frame',
          anchor: 'your_left_foot_frame',
          relation: { away_from: 'opp_hip' },
        },
      ]),
    );
    if (!r.ok) throw new Error(r.errors.join('; '));
    const [endA, barA] = tags(r.tree, 'polyline')[0]!
      .attrs.points!.split(' ')
      .map((xy) => xy.split(',').map(Number) as Vec) as [Vec, Vec];
    const prong: Vec = [barA[0] - endA[0], barA[1] - endA[1]];
    const size = Math.hypot(...prong);
    const foot = base.roles.your_left_foot_frame as { point: Vec };
    expect(
      cosine(
        [prong[0] / size, prong[1] / size],
        joint(base, 'you', 'l_hip'),
        toPx(foot.point),
      ),
    ).toBeGreaterThan(0.99);
  });

  it('never lets the edge push a pill onto its own arrowhead', () => {
    const { tree } = draw('half-guard', [
      {
        type: 'force',
        anchor: 'your_left_hand',
        relation: { toward: 'opp_shoulders' },
      },
    ]);
    const [x, y, w, h] = pills(tree)[0]!;
    const [px, py] = tags(marksOf(tree)[0]!, 'polygon')[0]!
      .attrs.points!.split(' ')[3]!
      .split(',')
      .map(Number) as Vec;
    expect(px > x! && px < x! + w! && py > y! && py < y! + h!).toBe(false);
  });

  it('draws a turn as boldly as the other marks', () => {
    const { svg } = draw('half-guard', [
      {
        type: 'rotation',
        anchor: 'your_left_knee',
        relation: { around: 'your_hip' },
      },
    ]);
    expect(svg).toContain('>TURN<');
    expect(svg).not.toContain('font-size="12.5"');
  });
});

describe('what rises', () => {
  const base = poseOf('closed-guard').views[0].base;
  it('must be a list of roles', () => {
    const errors = (rises: unknown) => {
      const p = parseBase({ ...base, rises });
      return p.ok ? [] : p.errors;
    };
    expect(errors(['your_hip'])).toEqual([]);
    expect(errors(['nobody'])).toEqual(['rises: no such role "nobody"']);
    expect(errors('your_hip')).toEqual(['rises: not a list']);
  });
});

describe('a drive', () => {
  const base = poseOf('half-guard').views[0].base;
  const errors = (drives: unknown) => {
    const p = parseBase({ ...base, drives });
    return p.ok ? [] : p.errors;
  };
  it('must name a role, a joint and a line', () => {
    expect(errors({ nobody: { from: 'you.hip', through: 'anchor' } })).toEqual([
      'drives.nobody: no such role',
    ]);
    expect(
      errors({ your_hip: { from: 'you.tail', through: 'anchor' } }),
    ).toEqual(['drives.your_hip.from: joint does not exist']);
    expect(errors({ your_hip: { from: 'you.hip', through: 'up' } })).toEqual([
      'drives.your_hip.through: not "anchor" or "target"',
    ]);
    expect(
      errors({ your_hip: { from: 'you.hip', through: 'anchor', free: 1 } }),
    ).toEqual(['drives.your_hip.free: not true or false']);
    expect(errors([])).toEqual(['drives: not an object']);
  });
});

describe('what a contact touches', () => {
  const base = poseOf('de-la-riva-bottom').views[0].base;
  it('survives parsing and reaches the prompt beside its role', () => {
    const p = parseBase(base);
    expect(p.ok && p.base.touches).toEqual(base.touches);
    expect(buildSpecPrompt(base, 'x')).toContain(
      '- your_right_hand_grip (gripping the ankle of their lead leg, the left)\n',
    );
  });
  it('must name a role, in one line', () => {
    const errors = (touches: unknown) => {
      const p = parseBase({ ...base, touches });
      return p.ok ? [] : p.errors;
    };
    expect(errors({ nobody: 'x' })).toEqual(['touches.nobody: no such role']);
    for (const bad of ['', ' ', 'a\nb', 3])
      expect(errors({ your_hip: bad })).toEqual([
        'touches.your_hip: not one line of text',
      ]);
    expect(errors([])).toEqual(['touches: not an object']);
  });
});

it('nothing that ships imports the poses yet', () => {
  const root = join(__dirname, '../..');
  const files = ['src', 'app', 'supabase/functions'].flatMap((d) =>
    (readdirSync(join(root, d), { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !/bjjDiagramPoses\.ts$/.test(f))
      .map((f) => join(root, d, f)),
  );
  expect(files.length).toBeGreaterThan(50);
  expect(existsSync(join(root, 'src/sports/bjj/bjjDiagramPoses.ts'))).toBe(
    true,
  );
  expect(
    files.filter((f) =>
      /from '[^']*bjjDiagramPoses/.test(readFileSync(f, 'utf8')),
    ),
  ).toEqual([]);
});

describe('a limb another body part covers', () => {
  const plain = poseOf('half-guard').views.find((v) => v.id === 'far')!.base;
  const covering = (shownAt: DiagramBase['shownAt']): DiagramBase => ({
    ...plain,
    shownAt,
  });
  const render = (base: DiagramBase, a: unknown) =>
    renderForceDiagram(base, specOf(base.id, [a]));
  const group = (base: DiagramBase, a: unknown) => {
    const r = render(base, a);
    if (!r.ok) throw new Error(r.errors.join('; '));
    return having(r.tree, 'data-fd-annotation')[0]!;
  };
  const toward = { toward: 'opp_chest' };
  const home = { toward: 'your_hip' };
  const MARKED = [
    { type: 'force', anchor: 'your_left_knee', relation: toward },
    { type: 'pull', anchor: 'your_left_knee', relation: home },
    { type: 'pressure', anchor: 'your_left_knee' },
    {
      type: 'frame',
      anchor: 'your_left_knee',
      relation: { away_from: 'opp_chest' },
    },
    { type: 'base', anchor: 'your_left_knee' },
    { type: 'weight-distribution', anchor: 'your_left_knee' },
    { type: 'movement-path', anchor: 'your_left_knee', relation: toward },
    { type: 'grip', anchor: ['your_left_knee', 'opp_chest'] },
    {
      type: 'rotation',
      anchor: 'your_left_knee',
      relation: { around: 'opp_chest' },
    },
    { type: 'counter', anchor: 'your_left_knee', relation: home },
  ];

  it.each(MARKED)('moves a $type mark to the visible part', (a) => {
    const bare = covering(undefined);
    const moved = covering({ your_left_knee: [0.3, 0.6] });
    expect(group(moved, a)).not.toEqual(group(bare, a));
  });

  it.each(MARKED)('draws no $type mark on a limb out of sight', (a) => {
    const r = render(covering({ your_left_knee: null }), a);
    expect(r.ok ? [] : r.errors).toEqual([
      '"your_left_knee" cannot be seen in this view',
    ]);
  });

  it('keeps the true direction of a push and a pull', () => {
    for (const a of MARKED.slice(0, 2)) {
      expect(
        group(covering({ your_left_knee: [0.3, 0.6] }), a).attrs['data-fd-dir'],
      ).toBe(group(covering(undefined), a).attrs['data-fd-dir']);
    }
  });

  it('may still point at something out of sight', () => {
    const a = { type: 'force', anchor: 'your_left_knee', relation: toward };
    expect(render(covering({ opp_chest: null }), a).ok).toBe(true);
  });

  it('uses the angle that shows the limb', () => {
    // From over your shoulder his arm hides the trapped knee.
    const a = {
      type: 'movement-path',
      anchor: 'your_right_knee',
      relation: { toward: 'opp_hip' },
    };
    expect(draw('half-guard', [a]).view).toBe('far');
  });

  it('gives no diagram when no angle shows every mark', () => {
    const r = renderPose(
      poseOf('closed-guard-bottom'),
      specOf('closed-guard-bottom', [{ type: 'base', anchor: 'your_hip' }]),
    );
    expect(r.ok).toBe(false);
  });

  it('leaves the marks of the approved cues where they were approved', () => {
    for (const { pose, view, annotations } of APPROVED_CUES) {
      const { base } = poseOf(pose).views.find((v) => v.id === view)!;
      for (const a of annotations)
        for (const role of [a.anchor].flat())
          expect(Object.keys(base.shownAt ?? {})).not.toContain(role);
    }
  });

  it('is checked with the base', () => {
    const errors = (shownAt: unknown) => {
      const p = parseBase({ ...plain, shownAt });
      return p.ok ? [] : p.errors;
    };
    expect(errors({ your_hip: null, opp_hip: [0.5, 0.5] })).toEqual([]);
    expect(errors({ nobody: null })).toEqual(['shownAt.nobody: no such role']);
    expect(errors({ your_hip: [2, 0] })).toEqual([
      'shownAt.your_hip: not a point on the canvas, or null',
    ]);
    expect(errors([])).toEqual(['shownAt: not an object']);
  });
});
