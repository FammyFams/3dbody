import type { Id } from '@/lib/anatomy/index';

/** Must match `.viewport-label` max-width in Viewport.css. */
export const LABEL_MAX_WIDTH = 240;
/** Vertical distance between stacked labels: pill height plus a small gap. */
export const LABEL_ROW_HEIGHT = 28;
export const LABEL_TOP_MARGIN = 38;
export const LABEL_BOTTOM_MARGIN = 16;
/** Labels further than this many rows from their structure would mislead, so they are hidden. */
const MAX_ROW_SHIFT = 5;
const GAP_X = 6;
/** Deliberately generous, so wider fallback fonts still do not overlap. */
const CHAR_WIDTH = 6.6;
const PILL_PADDING = 22;
const SELECTED_TAG = 'Selected: ';

export interface LabelAnchor {
  readonly id: Id;
  /** Horizontal centre and bottom edge of the label, in viewport pixels. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

export function estimateLabelWidth(text: string, isSelected: boolean): number {
  const chars = text.length + (isSelected ? SELECTED_TAG.length : 0);
  return Math.min(LABEL_MAX_WIDTH, chars * CHAR_WIDTH + PILL_PADDING);
}

/**
 * Places labels in the given order (selected first) so none overlap. Each label takes the free
 * row nearest its anchor, preferring upwards; labels with no free row nearby are left out.
 */
export function layoutLabels(
  anchors: readonly LabelAnchor[],
  viewportHeight: number,
): ReadonlyMap<Id, readonly [number, number]> {
  const maxY = viewportHeight - LABEL_BOTTOM_MARGIN;
  const placed: { x: number; y: number; width: number }[] = [];
  const result = new Map<Id, readonly [number, number]>();

  for (const { id, x, y: anchorY, width } of anchors) {
    for (let step = 0; step <= MAX_ROW_SHIFT * 2; step += 1) {
      const rows = Math.ceil(step / 2) * (step % 2 === 1 ? -1 : 1);
      const y = anchorY + rows * LABEL_ROW_HEIGHT;
      if (step > 0 && (y < LABEL_TOP_MARGIN || y > maxY)) continue;
      const collides = placed.some(
        (other) =>
          Math.abs(other.x - x) < (other.width + width) / 2 + GAP_X &&
          Math.abs(other.y - y) < LABEL_ROW_HEIGHT,
      );
      if (collides) continue;
      placed.push({ x, y, width });
      result.set(id, [x, y]);
      break;
    }
  }
  return result;
}
