import { describe, expect, it } from 'vitest';
import {
  estimateLabelWidth,
  LABEL_BOTTOM_MARGIN,
  LABEL_MAX_WIDTH,
  LABEL_ROW_HEIGHT,
  LABEL_TOP_MARGIN,
  layoutLabels,
  type LabelAnchor,
} from '@/viewer/labelLayout';

const HEIGHT = 800;

function expectNoOverlap(anchors: readonly LabelAnchor[], height = HEIGHT) {
  const result = layoutLabels(anchors, height);
  const placed = anchors.flatMap((a) => {
    const pos = result.get(a.id);
    return pos ? [{ id: a.id, x: pos[0], y: pos[1], width: a.width }] : [];
  });
  placed.forEach((a, i) => {
    for (const b of placed.slice(i + 1)) {
      const apart =
        Math.abs(a.x - b.x) >= (a.width + b.width) / 2 || Math.abs(a.y - b.y) >= LABEL_ROW_HEIGHT;
      expect(apart, `${a.id} overlaps ${b.id}`).toBe(true);
    }
  });
  return result;
}

describe('3D label layout (src/viewer/labelLayout.ts)', () => {
  it('leaves labels alone when they do not collide', () => {
    const result = layoutLabels(
      [
        { id: 'a', x: 200, y: 300, width: 120 },
        { id: 'b', x: 600, y: 300, width: 120 },
      ],
      HEIGHT,
    );
    expect(result.get('a')).toEqual([200, 300]);
    expect(result.get('b')).toEqual([600, 300]);
  });

  it('separates wide labels whose centres are more than 150px apart', () => {
    const result = expectNoOverlap([
      { id: 'a', x: 300, y: 300, width: 240 },
      { id: 'b', x: 480, y: 300, width: 240 },
    ]);
    expect(result.get('b')).toEqual([480, 300 - LABEL_ROW_HEIGHT]);
  });

  it('stacks downwards when labels pile up at the top edge', () => {
    const anchors = ['selected', 'b', 'c', 'd', 'e'].map((id) => ({
      id,
      x: 400,
      y: LABEL_TOP_MARGIN,
      width: 200,
    }));
    const result = expectNoOverlap(anchors);
    expect(result.size).toBe(5);
    expect(result.get('selected')).toEqual([400, LABEL_TOP_MARGIN]);
  });

  it('always keeps the selected (first) label and hides labels with no room', () => {
    const anchors = Array.from({ length: 7 }, (_, i) => ({ id: `l${i}`, x: 100, y: 60, width: 200 }));
    const height = 120;
    const result = expectNoOverlap(anchors, height);
    expect(result.get('l0')).toEqual([100, 60]);
    expect(result.size).toBeLessThan(7);
    for (const [, y] of result.values()) {
      expect(y).toBeGreaterThanOrEqual(LABEL_TOP_MARGIN);
      expect(y).toBeLessThanOrEqual(height - LABEL_BOTTOM_MARGIN);
    }
  });

  it('estimates width from the text, capped at the CSS maximum', () => {
    expect(estimateLabelWidth('Ulna (right)', true)).toBeGreaterThan(
      estimateLabelWidth('Ulna (right)', false),
    );
    expect(estimateLabelWidth('x'.repeat(200), false)).toBe(LABEL_MAX_WIDTH);
  });
});
