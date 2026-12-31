/**
 * The nine cue drawings the owner approved on the 3D poses (2026-12-30), with
 * the angle they picked for each. The arrows were chosen by hand; this says the
 * PICTURE is right for the cue, not that the model would choose these arrows.
 * Named by mechanic only: the cue texts are session data and stay out of the
 * repo.
 */
import type { Annotation } from '@/visualization/grammar';

export interface ApprovedCue {
  id: string;
  pose: string;
  view: string;
  annotations: Annotation[];
}

const push = (anchor: string, toward: string): Annotation => ({
  type: 'force',
  anchor,
  relation: { toward },
});
const pull = (anchor: string, toward: string): Annotation => ({
  type: 'pull',
  anchor,
  relation: { toward },
});
const press = (anchor: string): Annotation => ({ type: 'pressure', anchor });

export const APPROVED_CUES: ApprovedCue[] = [
  {
    id: 'head',
    pose: 'closed-guard',
    view: 'side',
    annotations: [pull('opp_head', 'your_chest')],
  },
  {
    id: 'heels',
    pose: 'closed-guard',
    view: 'side',
    annotations: [pull('your_left_foot_hook', 'your_hip')],
  },
  {
    id: 'squeeze',
    pose: 'closed-guard-bottom',
    view: 'above',
    annotations: [press('your_left_knee_hook'), press('your_right_knee_hook')],
  },
  {
    id: 'shield',
    pose: 'half-guard',
    view: 'shoulder',
    annotations: [push('your_left_knee_hook', 'opp_chest')],
  },
  {
    id: 'trap',
    pose: 'half-guard',
    view: 'far',
    annotations: [pull('your_right_foot_hook', 'your_hip')],
  },
  {
    id: 'dlr',
    pose: 'de-la-riva-bottom',
    view: 'side',
    annotations: [
      push('your_left_foot_frame', 'opp_hip'),
      pull('your_right_hand_grip', 'your_hip'),
    ],
  },
  {
    id: 'hook',
    pose: 'de-la-riva-bottom',
    view: 'behind',
    annotations: [press('your_right_foot_hook')],
  },
  {
    id: 'feet',
    pose: 'open-guard-bottom-standing',
    view: 'above',
    annotations: [
      push('your_left_foot_frame', 'opp_hip'),
      push('your_right_foot_frame', 'opp_hip'),
    ],
  },
  {
    id: 'tip',
    pose: 'open-guard-bottom-standing',
    view: 'side',
    annotations: [
      push('your_right_foot_frame', 'opp_hip'),
      pull('your_right_hand_grip', 'your_hip'),
    ],
  },
];
