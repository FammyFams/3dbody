import { describe, expect, it } from 'vitest';
import {
  CLICK_DISPLACEMENT_THRESHOLD_PX,
  PointerGestureTracker,
  resolveStructureIdFromObject,
} from '@/viewer/picking';

describe('pointer picking threshold logic (src/viewer/picking.ts)', () => {
  it('commits selection when pointer displacement stays within 5 CSS px on the same target', () => {
    const tracker = new PointerGestureTracker();
    tracker.begin(1, 100, 100, 'struct:median_nerve_right', true);
    tracker.move(1, 103, 104); // hypot(3, 4) === 5 <= 5
    const result = tracker.end(1, 103, 104, 'struct:median_nerve_right');

    expect(CLICK_DISPLACEMENT_THRESHOLD_PX).toBe(5);
    expect(result).toEqual({ kind: 'select', id: 'struct:median_nerve_right' });
  });

  it('cancels selection when drag exceeds 5 CSS px', () => {
    const tracker = new PointerGestureTracker();
    tracker.begin(1, 100, 100, 'struct:median_nerve_right', true);
    tracker.move(1, 106, 100); // 6px > 5px
    const result = tracker.end(1, 106, 100, 'struct:median_nerve_right');

    expect(result).toEqual({ kind: 'cancelled' });
  });

  it('fails when a drag exceeds 5 CSS px and returns to its exact starting coordinate', () => {
    const tracker = new PointerGestureTracker();
    tracker.begin(1, 200, 200, 'struct:median_nerve_right', true);
    tracker.move(1, 225, 200); // orbit drag
    tracker.move(1, 200, 200); // returns to start
    const result = tracker.end(1, 200, 200, 'struct:median_nerve_right');

    expect(result).toEqual({ kind: 'cancelled' });
  });

  it('applies the exact same 5 px threshold to empty-space deselection', () => {
    const tracker = new PointerGestureTracker();

    tracker.begin(1, 50, 50, null, true);
    tracker.move(1, 52, 51);
    expect(tracker.end(1, 52, 51, null)).toEqual({ kind: 'deselect' });

    tracker.begin(2, 50, 50, null, true);
    tracker.move(2, 70, 50);
    expect(tracker.end(2, 50, 50, null)).toEqual({ kind: 'cancelled' });
  });

  it('cancels on target mismatch, second touch, or explicit cancel', () => {
    const tracker = new PointerGestureTracker();

    // Target mismatch between down and up
    tracker.begin(1, 10, 10, 'struct:a', true);
    expect(tracker.end(1, 10, 10, 'struct:b')).toEqual({ kind: 'cancelled' });

    // Multi-touch (second pointer down cancels primary tap)
    tracker.begin(1, 10, 10, 'struct:a', true);
    tracker.begin(2, 40, 40, null, false);
    expect(tracker.end(2, 40, 40, null)).toEqual({ kind: 'cancelled' });
    expect(tracker.end(1, 10, 10, 'struct:a')).toEqual({ kind: 'cancelled' });

    // Explicit pointercancel / lost capture
    tracker.begin(3, 10, 10, 'struct:a', true);
    tracker.cancel(3);
    expect(tracker.end(3, 10, 10, 'struct:a')).toEqual({ kind: 'cancelled' });
  });

  it('resolves structure IDs from binding map, extras.structureId, and ancestor s__ names', () => {
    const bindingMap = new Map([['custom_node_name', 'test_nerve_a_right']]);

    expect(
      resolveStructureIdFromObject({ name: 'custom_node_name' }, bindingMap),
    ).toBe('test_nerve_a_right');

    expect(
      resolveStructureIdFromObject({
        name: 'child_prim',
        parent: { name: 'parent_node', userData: { structureId: 'test_artery_a_right' } },
      }),
    ).toBe('test_artery_a_right');

    expect(
      resolveStructureIdFromObject({
        name: 'mesh_0',
        parent: { name: 's__test_muscle_a_left__2' },
      }),
    ).toBe('test_muscle_a_left');

    expect(resolveStructureIdFromObject({ name: 'unmapped_helper' })).toBeNull();
  });
});
