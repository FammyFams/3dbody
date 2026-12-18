import { describe, expect, it } from 'vitest';
import { buildAtlasIndex, type AtlasData } from '@/lib/anatomy/index';
import { createAtlasStore } from '@/state/atlas';
import {
  buildRelatedDepthMap,
  isAppearancePickable,
  resolveAppearance,
} from '@/viewer/appearance';
import syntheticAtlasJson from '../fixtures/synthetic-atlas.json';

function makeIndex() {
  return buildAtlasIndex(structuredClone(syntheticAtlasJson) as unknown as AtlasData);
}

describe('appearance resolution (src/viewer/appearance.ts)', () => {
  it('returns normal for structures in active systems when no region or selection is active', () => {
    const index = makeIndex();
    const store = createAtlasStore(index); // active: ['nervous']

    expect(resolveAppearance('test_nerve_a_right', store.getState(), index)).toBe('normal');
    expect(resolveAppearance('test_artery_a_right', store.getState(), index)).toBe('hidden');
    expect(resolveAppearance('unknown_structure', store.getState(), index)).toBe('hidden');
  });

  it('enforces priority hidden > selected > hovered > related_direct > related_extended > region_member > dimmed', () => {
    const index = makeIndex();
    const store = createAtlasStore(index);

    // Enable nervous + muscular + arterial
    store.getState().toggleSystem('muscular');
    store.getState().toggleSystem('arterial');
    store.getState().setRegion('test_region_upper_right');
    store.getState().setRelationScope('extended');
    store.getState().setRelationDepth(2);
    store.getState().select('test_nerve_a_right');
    store.getState().hide('test_skin_a_right');

    const state = store.getState();
    const relatedDepthById = buildRelatedDepthMap(state, index);

    // Hidden beats everything (even if hovered or related)
    expect(
      resolveAppearance('test_skin_a_right', state, index, {
        hoveredId: 'test_skin_a_right',
        relatedDepthById,
      }),
    ).toBe('hidden');

    // Selected beats hovered
    expect(
      resolveAppearance('test_nerve_a_right', state, index, {
        hoveredId: 'test_nerve_a_right',
        relatedDepthById,
      }),
    ).toBe('selected');

    // Hovered beats related_direct
    expect(
      resolveAppearance('test_nerve_b_right', state, index, {
        hoveredId: 'test_nerve_b_right',
        relatedDepthById,
      }),
    ).toBe('hovered');

    // Direct relation (depth 1)
    expect(
      resolveAppearance('test_nerve_b_right', state, index, {
        hoveredId: null,
        relatedDepthById,
      }),
    ).toBe('related_direct');

    // Extended relation (depth 2: test_nerve_a_right -> test_nerve_b_right -> test_nerve_c_right)
    expect(
      resolveAppearance('test_nerve_c_right', state, index, {
        hoveredId: null,
        relatedDepthById,
      }),
    ).toBe('related_extended');

    // Region member (test_muscle_a_right is direct neighbor of nerve_a, so switch to selected-only scope
    // to verify region_member vs dimmed context cleanly)
    store.getState().setRelationScope('selected');
    const selectedOnlyState = store.getState();
    expect(
      resolveAppearance('test_muscle_a_right', selectedOnlyState, index, {
        contextOpacity: 0.8,
      }),
    ).toBe('region_member');

    // Out-of-region active structure is dimmed when contextOpacity >= 0.6
    expect(
      resolveAppearance('test_nerve_a_left', selectedOnlyState, index, {
        contextOpacity: 0.8,
      }),
    ).toBe('dimmed');

    // Out-of-region active structure switches to ghost below 0.6
    expect(
      resolveAppearance('test_nerve_a_left', selectedOnlyState, index, {
        contextOpacity: 0.4,
      }),
    ).toBe('ghost');
  });

  it('respects isolation overrides and ghost pickability', () => {
    const index = makeIndex();
    const store = createAtlasStore(index);
    store.getState().select('test_nerve_a_right');
    store.getState().isolate(['test_nerve_a_right']);

    expect(resolveAppearance('test_nerve_a_right', store.getState(), index)).toBe('selected');
    expect(resolveAppearance('test_nerve_b_right', store.getState(), index)).toBe('hidden');

    expect(isAppearancePickable('hidden')).toBe(false);
    expect(isAppearancePickable('ghost')).toBe(false);
    expect(isAppearancePickable('dimmed')).toBe(true);
    expect(isAppearancePickable('normal')).toBe(true);
    expect(isAppearancePickable('selected')).toBe(true);
  });

  it('switches non-highlighted structures to ghost below 0.6 even without an active region', () => {
    const index = makeIndex();
    const store = createAtlasStore(index);
    store.getState().setRelationScope('selected');
    store.getState().select('test_nerve_a_right');

    const state = store.getState();
    expect(resolveAppearance('test_nerve_a_left', state, index, { contextOpacity: 1 })).toBe(
      'normal',
    );
    expect(resolveAppearance('test_nerve_a_left', state, index, { contextOpacity: 0.75 })).toBe(
      'dimmed',
    );
    expect(resolveAppearance('test_nerve_a_left', state, index, { contextOpacity: 0.59 })).toBe(
      'ghost',
    );
  });

  it('focusOnly ghosts region members and context but keeps selected and related structures', () => {
    const index = makeIndex();
    const store = createAtlasStore(index);
    store.getState().toggleSystem('muscular');
    store.getState().setRegion('test_region_upper_right');
    store.getState().setRelationScope('selected');
    const focus = { contextOpacity: 0.85, focusOnly: true };

    // Nothing is highlighted yet, so there is nothing to focus on.
    expect(resolveAppearance('test_muscle_a_right', store.getState(), index, focus)).toBe(
      'region_member',
    );

    store.getState().select('test_nerve_a_right');
    expect(resolveAppearance('test_nerve_a_right', store.getState(), index, focus)).toBe('selected');
    expect(resolveAppearance('test_muscle_a_right', store.getState(), index, focus)).toBe('ghost');
    expect(resolveAppearance('test_nerve_a_left', store.getState(), index, focus)).toBe('ghost');

    store.getState().setRelationScope('direct');
    expect(resolveAppearance('test_muscle_a_right', store.getState(), index, focus)).toBe(
      'related_direct',
    );
  });
});
