/**
 * BJJ words that make a claim about a grip, hook or frame.
 *
 * If Extraction lists one of these and the athlete never said it, the grip is
 * dropped (`spokenControls` in `../athleteControls.ts`). Letters only, no
 * spaces: "knee shield", "knee-shield" and "kneeshield" all match `kneeshield`.
 *
 * Leave out words Extraction uses to paraphrase ("cross-body", "far-side",
 * "grip", "arm"): dropping those would lose grips the athlete did describe.
 *
 * Dependency-free: the edge function imports it too.
 */
export const BJJ_CONTROL_TERMS = [
  // What is gripped
  'collar',
  'lapel',
  'sleeve',
  'belt',
  'pant',
  'wrist',
  'ankle',
  // Hooks, ties and frames
  'hook',
  'underhook',
  'overhook',
  'whizzer',
  'crossface',
  'seatbelt',
  'bodylock',
  'bodytriangle',
  'kneeshield',
  'frame',
  'lockdown',
  'gable',
  // Guards that name a hook or grip
  'butterfly',
  'delariva',
  'deephalf',
  'lasso',
  'spider',
  // Submissions held as a grip
  'kimura',
  'americana',
  'armbar',
  'triangle',
  'guillotine',
  'headlock',
  'darce',
  'anaconda',
  'omoplata',
  'bowandarrow',
  'choke',
];
