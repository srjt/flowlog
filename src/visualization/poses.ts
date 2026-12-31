/**
 * Diagram POSES: one certified figure seen from several angles, and which angle
 * a spec is drawn from.
 *
 * The clearest angle depends on the CUE, not only on the position: a half guard
 * knee-shield push reads from over your shoulder, a leg trap in the same pose
 * from the far side. A spec names roles and never a view, so one spec is valid
 * on every view of its pose, and the view is picked here, after the model has
 * answered, from what the spec says.
 *
 * Sport-agnostic; a sport's poses live in `src/sports/{sport}/`. Dependency-free
 * on purpose (relative `.ts` imports only), like the rest of this folder.
 */

import type { PrimitiveName } from './grammar.ts';
import type { DiagramBase } from './keypoints.ts';
import { renderForceDiagram } from './renderer.ts';
import type { RenderOptions, RenderResult } from './renderer.ts';

export interface PosedView {
  /** `side`, `above`, ...: unique within the pose, and the base's `view`. */
  id: string;
  /** The primitives in the approved cue this angle was chosen for. */
  suits: readonly PrimitiveName[];
  /** File name of the picture the keypoints sit on, 820:520. */
  picture: string;
  base: DiagramBase;
}

export interface DiagramPose {
  id: string;
  label: string;
  /** The canonical sided position the pose shows. Two poses may share one. */
  positionId: string;
  /** Best general view first: it wins ties and any spec no view was chosen for. */
  views: readonly [PosedView, ...PosedView[]];
}

/** The primitive names in an unvalidated spec. Never throws. */
function typesIn(spec: unknown): Set<unknown> {
  const list = (spec as { annotations?: unknown } | null | undefined)
    ?.annotations;
  return new Set(
    Array.isArray(list)
      ? list.map((a) => (a as { type?: unknown } | null | undefined)?.type)
      : [],
  );
}

/** Shared primitives over all primitives: 1 = the same mix, 0 = nothing alike. */
function likeness(types: Set<unknown>, suits: readonly PrimitiveName[]) {
  const shared = suits.filter((t) => types.has(t)).length;
  return shared / (types.size + suits.length - shared || 1);
}

/** The pose's views, best angle for this spec first. */
export function rankViews(pose: DiagramPose, spec: unknown): PosedView[] {
  const types = typesIn(spec);
  return pose.views
    .map((v, i) => ({ v, i, k: likeness(types, v.suits) }))
    .sort((a, b) => b.k - a.k || a.i - b.i)
    .map(({ v }) => v);
}

export interface PoseRenderOptions extends Omit<RenderOptions, 'picture'> {
  /** Where a picture file can be loaded from. Omitted = draw the skin. */
  pictureHref?: (file: string) => string;
}

/**
 * Render a spec on the pose's best angle for it. A spec can fail on one view
 * alone (two roles that line up from there have no direction between them, or
 * the limb to mark is out of sight), so the next best is tried before giving
 * up. Never throws.
 */
export function renderPose(
  pose: DiagramPose,
  spec: unknown,
  { pictureHref, ...opts }: PoseRenderOptions = {},
): RenderResult & { view?: string } {
  let first: RenderResult | undefined;
  for (const view of rankViews(pose, spec)) {
    const r = renderForceDiagram(view.base, spec, {
      ...opts,
      ...(pictureHref ? { picture: pictureHref(view.picture) } : {}),
    });
    if (r.ok) return { ...r, view: view.id };
    first ??= r;
  }
  return (
    first ?? { ok: false, errors: ['the pose has no views'], warnings: [] }
  );
}
