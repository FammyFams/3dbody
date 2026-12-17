import type { Id } from '@/lib/anatomy/schema';

/** Maximum pointer travel (in CSS pixels) that still counts as a click/tap rather than an orbit drag. */
export const CLICK_DISPLACEMENT_THRESHOLD_PX = 5;

const NODE_NAME_REGEX = /^s__([a-z0-9]+(?:_[a-z0-9]+)*)__\d+$/;

export type PointerCommitResult =
  | { readonly kind: 'select'; readonly id: Id }
  | { readonly kind: 'deselect' }
  | { readonly kind: 'cancelled' };

interface ActiveGesture {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly downTargetId: Id | null;
  maxDisplacementPx: number;
  cancelled: boolean;
}

/**
 * Pure pointer gesture state machine for click-vs-orbit disambiguation.
 *
 * Rules (architecture §5):
 * - Record primary pointer ID, hit ID, and client coordinates on pointerdown.
 * - Track maximum displacement across pointermove events (so a drag that returns
 *   to its start point still exceeds the 5 CSS px threshold and fails).
 * - Cancel immediately on a second simultaneous touch, pointercancel, lost capture,
 *   or release outside the canvas.
 * - Commit on pointerup only for the same pointer ID, non-cancelled gesture,
 *   final & max displacement <= 5 CSS px, and matching target ID.
 * - Empty-space deselection uses the exact same threshold check.
 */
export class PointerGestureTracker {
  private active: ActiveGesture | null = null;
  private readonly activePointerIds = new Set<number>();
  private readonly thresholdPx: number;

  constructor(thresholdPx: number = CLICK_DISPLACEMENT_THRESHOLD_PX) {
    this.thresholdPx = thresholdPx;
  }

  begin(
    pointerId: number,
    clientX: number,
    clientY: number,
    hitId: Id | null,
    isPrimary: boolean = true,
  ): void {
    this.activePointerIds.add(pointerId);

    // Multi-touch (second finger down) cancels any pending tap gesture.
    if (this.activePointerIds.size > 1 || !isPrimary) {
      if (this.active) {
        this.active.cancelled = true;
      }
      return;
    }

    this.active = {
      pointerId,
      startX: clientX,
      startY: clientY,
      downTargetId: hitId,
      maxDisplacementPx: 0,
      cancelled: false,
    };
  }

  move(pointerId: number, clientX: number, clientY: number): void {
    if (!this.active || this.active.pointerId !== pointerId) {
      return;
    }
    const dist = Math.hypot(clientX - this.active.startX, clientY - this.active.startY);
    if (dist > this.active.maxDisplacementPx) {
      this.active.maxDisplacementPx = dist;
    }
    if (this.active.maxDisplacementPx > this.thresholdPx) {
      this.active.cancelled = true;
    }
  }

  end(
    pointerId: number,
    clientX: number,
    clientY: number,
    upHitId: Id | null,
  ): PointerCommitResult {
    this.activePointerIds.delete(pointerId);

    if (!this.active || this.active.pointerId !== pointerId) {
      return { kind: 'cancelled' };
    }

    const gesture = this.active;
    this.active = null;

    const finalDist = Math.hypot(clientX - gesture.startX, clientY - gesture.startY);
    const maxDist = Math.max(gesture.maxDisplacementPx, finalDist);

    if (gesture.cancelled || maxDist > this.thresholdPx) {
      return { kind: 'cancelled' };
    }

    if (gesture.downTargetId !== upHitId) {
      return { kind: 'cancelled' };
    }

    if (upHitId === null) {
      return { kind: 'deselect' };
    }

    return { kind: 'select', id: upHitId };
  }

  cancel(pointerId?: number): void {
    if (pointerId !== undefined) {
      this.activePointerIds.delete(pointerId);
    } else {
      this.activePointerIds.clear();
    }
    if (this.active) {
      this.active.cancelled = true;
      if (pointerId === undefined || this.active.pointerId === pointerId) {
        this.active = null;
      }
    }
  }

  isActive(): boolean {
    return this.active !== null && !this.active.cancelled;
  }
}

export interface ObjectHierarchyLike {
  readonly name?: string;
  readonly userData?: Record<string, unknown>;
  readonly parent?: ObjectHierarchyLike | null;
}

/**
 * Resolves a Three.js object (or ancestor node) to a published structure ID using:
 * 1. Explicit `(assetId, nodeName) -> structureId` binding map
 * 2. Node `userData.structureId` (glTF `extras.structureId`)
 * 3. Canonical `s__<structureId>__<partIndex>` node naming convention
 *
 * Never falls back to array order, UUID, material, or display label.
 */
export function resolveStructureIdFromObject(
  object: ObjectHierarchyLike | null,
  nodeNameToStructureId?: ReadonlyMap<string, Id>,
): Id | null {
  let cursor: ObjectHierarchyLike | null | undefined = object;
  while (cursor) {
    if (cursor.name && nodeNameToStructureId) {
      const mapped = nodeNameToStructureId.get(cursor.name);
      if (mapped !== undefined) {
        return mapped;
      }
    }
    const extraId = cursor.userData?.['structureId'];
    if (typeof extraId === 'string' && extraId.length > 0) {
      return extraId;
    }
    if (cursor.name) {
      const match = NODE_NAME_REGEX.exec(cursor.name);
      if (match?.[1]) {
        return match[1];
      }
    }
    cursor = cursor.parent;
  }
  return null;
}

/**
 * Returns true if the current environment supports fine pointer hover (`pointer: fine`).
 */
export function supportsFinePointerHover(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(pointer: fine)').matches;
}
