/**
 * The five BJJ guard POSES the owner approved (2026-12-30), with the camera
 * angle they approved for each kind of cue.
 *
 * NOT REGISTERED. Nothing that ships reads this file: `BJJ_DIAGRAM_BASES` is
 * still empty, so production still makes no diagram model call. Registering a
 * pose turns that call on for every Session at its position, and first needs:
 *   - the cue-to-spec step measured on these poses (the approved arrows were
 *     chosen by hand);
 *   - a way to choose between the two closed guard poses, which are both
 *     `closed-guard-bottom` (upright suits a pull, broken suits a squeeze).
 *
 * Dependency-free on purpose (relative `.ts` imports only), like the rest of
 * `src/sports/bjj/`.
 */

import type { PrimitiveName } from '../../visualization/grammar.ts';
import type {
  DiagramBase,
  Drive,
  Person,
  RoleDef,
  Vec,
} from '../../visualization/keypoints.ts';
import type { DiagramPose, PosedView } from '../../visualization/poses.ts';
import { BJJ_POSE_POINTS } from './bjjPosePoints.ts';
import type { PosePoints } from './bjjPosePoints.ts';

const BONES: [string, string][] = [
  ['neck', 'chest'],
  ['chest', 'hip'],
  ...(['l', 'r'] as const).flatMap((s): [string, string][] => [
    ['neck', `${s}_shoulder`],
    [`${s}_shoulder`, `${s}_elbow`],
    [`${s}_elbow`, `${s}_hand`],
    ['hip', `${s}_hip`],
    [`${s}_hip`, `${s}_knee`],
    [`${s}_knee`, `${s}_foot`],
  ]),
];

const person = (
  joints: Record<string, Vec>,
  toes: Record<string, Vec>,
): Person => ({
  joints,
  bones: BONES,
  head: 'head',
  feet: Object.fromEntries(
    Object.entries(toes).map(([foot, toe]) => [foot, { toe }]),
  ),
});

/** The body parts a cue can name on either player. */
const BODY: Record<string, RoleDef> = Object.fromEntries(
  (
    [
      ['your', 'you'],
      ['opp', 'opp'],
    ] as const
  ).flatMap(([prefix, p]): [string, RoleDef][] => [
    [`${prefix}_hip`, { joint: `${p}.hip` }],
    [`${prefix}_chest`, { joint: `${p}.chest` }],
    [`${prefix}_head`, { joint: `${p}.head` }],
    [`${prefix}_left_knee`, { joint: `${p}.l_knee` }],
    [`${prefix}_right_knee`, { joint: `${p}.r_knee` }],
    [`${prefix}_left_hand`, { joint: `${p}.l_hand` }],
    [`${prefix}_right_hand`, { joint: `${p}.r_hand` }],
    [
      `${prefix}_shoulders`,
      { midpoint: [`${p}.l_shoulder`, `${p}.r_shoulder`] },
    ],
  ]),
);

/**
 * Feet drive along the leg, arms from the shoulder; a hand or elbow is free to
 * go where the cue sends it. A knee has no line of its
 * own, so it aims at its target: two knees squeezing point at each other. Only
 * a knee SHIELD drives from the chest, holding the whole body off.
 */
function drivesFor(
  roles: string[],
  shield?: 'left' | 'right',
): Record<string, Drive> {
  const out: Record<string, Drive> = {};
  for (const role of roles) {
    const m = /^your_(left|right)_(foot|knee|hand|elbow)(_|$)/.exec(role);
    if (!m) continue;
    if (m[2] === 'knee' && m[1] !== shield) continue;
    const s = m[1] === 'left' ? 'l' : 'r';
    out[role] =
      m[2] === 'knee'
        ? { from: 'you.chest', through: 'target' }
        : {
            from: `you.${s}_${m[2] === 'foot' ? 'hip' : 'shoulder'}`,
            through: 'anchor',
            ...(m[2] === 'foot' ? {} : { free: true }),
          };
  }
  return out;
}

interface PoseInfo {
  id: string;
  label: string;
  positionId: string;
  youAre: string;
  /** The knee held across the opponent as a shield, if the pose has one. */
  shield?: 'left' | 'right';
  /** What each hand and foot is on, from the builder's contacts. */
  touches: Record<string, string>;
}

function view(
  pose: PoseInfo,
  id: string,
  p: PosePoints,
  suits: PrimitiveName[],
): PosedView {
  const roles: Record<string, RoleDef> = { ...BODY };
  for (const [role, point] of Object.entries(p.contacts))
    roles[role] = { point };
  const base: DiagramBase = {
    id: pose.id,
    label: pose.label,
    view: id,
    youAre: pose.youAre,
    people: {
      you: person(p.you, p.toes.you),
      opp: person(p.opp, p.toes.opp),
    },
    roles,
    touches: pose.touches,
    drives: drivesFor(Object.keys(roles), pose.shield),
    // You are on your back in every pose, so your hips lift into them.
    rises: ['your_hip'],
    shownAt: p.shownAt,
  };
  return { id, suits, picture: `${pose.id}--${id}.jpg`, base };
}

const P = BJJ_POSE_POINTS;

const CLOSED_UPRIGHT: PoseInfo = {
  id: 'closed-guard',
  label: 'Closed guard, opponent upright',
  positionId: 'closed-guard-bottom',
  youAre:
    'the bottom player, on your back with your legs locked around their waist',
  touches: {
    your_left_hand_grip: 'gripping their right sleeve',
    your_right_hand_grip: 'gripping their left sleeve',
    your_left_foot_hook: 'locked behind their back',
    your_right_foot_hook: 'locked behind their back',
  },
};
const CLOSED_BROKEN: PoseInfo = {
  id: 'closed-guard-bottom',
  label: 'Closed guard, posture broken',
  positionId: 'closed-guard-bottom',
  youAre:
    'the bottom player, on your back with your legs locked around them and their posture broken down onto you',
  touches: {
    your_left_hand_grip: 'gripping their right sleeve',
    your_right_hand_grip: 'behind their neck',
    your_left_foot_hook: 'locked behind their back',
    your_right_foot_hook: 'locked behind their back',
  },
};
const HALF_SHIELD: PoseInfo = {
  id: 'half-guard',
  label: 'Half guard, knee shield',
  positionId: 'knee-shield-half-guard-bottom',
  shield: 'left',
  youAre:
    'the bottom player, with your left knee as a shield between you and your right leg hooking theirs',
  touches: {
    your_left_hand_grip: 'gripping their right upper arm',
    your_right_hand_grip: 'gripping their left sleeve',
    your_right_foot_hook: 'hooking their trapped leg',
  },
};
const DE_LA_RIVA: PoseInfo = {
  id: 'de-la-riva-bottom',
  label: 'De La Riva',
  positionId: 'de-la-riva-bottom',
  youAre:
    'the guard player, on your back with your right leg wrapped around their lead leg and your left foot on their far hip',
  touches: {
    your_left_hand_grip: 'gripping their right sleeve',
    your_right_hand_grip: 'gripping the ankle of their lead leg, the left',
    your_left_foot_frame: 'on their far hip',
    your_right_foot_hook: 'hooking the inner thigh of their lead leg',
  },
};
const OPEN_STANDING: PoseInfo = {
  id: 'open-guard-bottom-standing',
  label: 'Open guard, opponent standing',
  positionId: 'open-guard-bottom',
  youAre:
    'the guard player, on your back with both feet on their hips and a grip on each ankle',
  touches: {
    your_left_hand_grip: 'gripping their right ankle',
    your_right_hand_grip: 'gripping their left ankle',
    your_left_foot_frame: 'on their hip',
    your_right_foot_frame: 'on their hip',
  },
};

/** Approved poses. The first view of each is its default. */
export const BJJ_DIAGRAM_POSES: readonly DiagramPose[] = [
  {
    ...CLOSED_UPRIGHT,
    views: [view(CLOSED_UPRIGHT, 'side', P['closed-guard'].side, ['pull'])],
  },
  {
    ...CLOSED_BROKEN,
    views: [
      view(CLOSED_BROKEN, 'above', P['closed-guard-bottom'].above, [
        'pressure',
      ]),
    ],
  },
  {
    ...HALF_SHIELD,
    views: [
      view(HALF_SHIELD, 'shoulder', P['half-guard'].shoulder, ['force']),
      view(HALF_SHIELD, 'far', P['half-guard'].far, ['pull']),
    ],
  },
  {
    ...DE_LA_RIVA,
    views: [
      view(DE_LA_RIVA, 'side', P['de-la-riva-bottom'].side, ['force', 'pull']),
      view(DE_LA_RIVA, 'behind', P['de-la-riva-bottom'].behind, ['pressure']),
    ],
  },
  {
    ...OPEN_STANDING,
    views: [
      view(OPEN_STANDING, 'above', P['open-guard-bottom-standing'].above, [
        'force',
      ]),
      view(OPEN_STANDING, 'side', P['open-guard-bottom-standing'].side, [
        'force',
        'pull',
      ]),
    ],
  },
];
