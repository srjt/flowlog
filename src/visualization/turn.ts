/**
 * Which way a turn goes, from three points. Shared by the validator (is there a
 * clear direction?) and the renderer (draw it), so the two cannot disagree.
 */
import type { Vec } from './keypoints.ts';

/**
 * Signed angle, in (-PI, PI], from `from` to `to` about `pivot`. Positive is
 * clockwise on screen (y grows downward). Zero if either is on the pivot.
 */
export function turnAngle(pivot: Vec, from: Vec, to: Vec): number {
  const a: Vec = [from[0] - pivot[0], from[1] - pivot[1]];
  const b: Vec = [to[0] - pivot[0], to[1] - pivot[1]];
  return Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]);
}
