import { describe, expect, it } from 'vitest';
import { buildAtlasIndex, type AtlasData } from '@/lib/anatomy/index';
import { parseUrlState, serializeUrlState } from '@/lib/urlState';
import {
  createAtlasStore,
  DEFAULT_RELATION_DEPTH,
  getRelatedHits,
  getVisibleStructureIds,
  isSelectedOutsideRegion,
} from '@/state/atlas';
import syntheticAtlasJson from '../fixtures/synthetic-atlas.json';

function getIndex() {
  return buildAtlasIndex(structuredClone(syntheticAtlasJson) as unknown as AtlasData);
}

describe('URL state parse/serialize (src/lib/urlState.ts)', () => {
  it('round-trips valid state, sorts systems, and preserves base path', () => {
    const index = getIndex();
    const url = serializeUrlState(
      {
        regionId: 'test_region_upper_right',
        activeSystemIds: ['skeletal', 'arterial', 'arterial'],
        selectedId: 'test_artery_a_right',
      },
      '/3dbody/',
    );

    expect(url.startsWith('/3dbody/?')).toBe(true);
    const parsed = parseUrlState(url, index);
    expect(parsed).toEqual({
      regionId: 'test_region_upper_right',
      activeSystemIds: ['arterial', 'skeletal'],
      selectedId: 'test_artery_a_right',
      wasNormalized: false,
    });
  });

  it('drops unknown and disabled IDs and defaults empty systems to the first enabled system', () => {
    const index = getIndex();
    const parsed = parseUrlState(
      '?region=unknown_region&systems=lymphatic,bogus&structure=missing_struct&extra=1',
      index,
    );
    expect(parsed.regionId).toBeNull();
    expect(parsed.activeSystemIds).toEqual(['nervous']);
    expect(parsed.selectedId).toBeNull();
    expect(parsed.wasNormalized).toBe(true);
  });

  it('serializes bare base path when state has no query params', () => {
    expect(
      serializeUrlState(
        { regionId: null, activeSystemIds: [], selectedId: null },
        '/3dbody/',
      ),
    ).toBe('/3dbody/');
    expect(
      serializeUrlState({ regionId: null, activeSystemIds: [], selectedId: null }),
    ).toBe('');
  });
});

describe('Atlas Zustand store transitions (src/state/atlas.ts)', () => {
  it('initializes with first enabled system and default relationDepth 2', () => {
    const index = getIndex();
    const store = createAtlasStore(index);
    const s = store.getState();

    expect(s.regionId).toBeNull();
    expect(s.activeSystemIds).toEqual(['nervous']);
    expect(s.selectedId).toBeNull();
    expect(s.relationDepth).toBe(DEFAULT_RELATION_DEPTH);
    expect(s.relationDepth).toBe(2);
  });

  it('persists region across system toggles and cannot disable the last system', () => {
    const index = getIndex();
    const store = createAtlasStore(index);

    store.getState().setRegion('test_region_upper_right');
    store.getState().select('test_nerve_a_right');
    store.getState().hide('test_nerve_b_right');

    // Attempt to disable the last active system -> no-op
    store.getState().toggleSystem('nervous');
    expect(store.getState().activeSystemIds).toEqual(['nervous']);
    expect(store.getState().regionId).toBe('test_region_upper_right');

    // Enable arterial, then disable nervous -> region and hiddenIds persist, selection clears
    store.getState().toggleSystem('arterial');
    expect(store.getState().activeSystemIds).toEqual(['nervous', 'arterial']);
    expect(store.getState().regionId).toBe('test_region_upper_right');

    store.getState().toggleSystem('nervous');
    expect(store.getState().activeSystemIds).toEqual(['arterial']);
    expect(store.getState().regionId).toBe('test_region_upper_right');
    expect(store.getState().hiddenIds).toEqual(['test_nerve_b_right']);
    expect(store.getState().selectedId).toBeNull();

    // Disabled system toggle is ignored
    store.getState().toggleSystem('lymphatic');
    expect(store.getState().activeSystemIds).toEqual(['arterial']);
  });

  it('supports composite cardiovascular system matching arterial and venous structures', () => {
    const index = getIndex();
    const store = createAtlasStore(index);

    store.getState().toggleSystem('cardiovascular');
    store.getState().toggleSystem('nervous');
    expect(store.getState().activeSystemIds).toEqual(['cardiovascular']);

    const visible = getVisibleStructureIds(store.getState(), index);
    expect(visible).toContain('test_artery_a_right');
    expect(visible).toContain('test_vein_a_right');
    expect(visible).not.toContain('test_nerve_a_right');

    // Selecting an artery while cardiovascular is active does not need to add arterial separately
    store.getState().select('test_artery_a_right');
    expect(store.getState().selectedId).toBe('test_artery_a_right');
    expect(store.getState().activeSystemIds).toEqual(['cardiovascular']);
  });

  it('handles setRegion resetting visibility overrides and clearing out-of-region selection', () => {
    const index = getIndex();
    const store = createAtlasStore(index);

    store.getState().select('test_nerve_a_right');
    store.getState().hide('test_nerve_b_right');
    store.getState().isolate(['test_nerve_a_right']);

    // Switch to a region containing test_nerve_a_right -> keeps selection, resets overrides
    store.getState().setRegion('test_region_upper_right');
    expect(store.getState().selectedId).toBe('test_nerve_a_right');
    expect(store.getState().hiddenIds).toEqual([]);
    expect(store.getState().isolateIds).toBeNull();

    // Switch to left limb region (does not contain test_nerve_a_right) -> clears selection
    store.getState().setRegion('test_region_limb_left');
    expect(store.getState().selectedId).toBeNull();
  });

  it('handles pick enabling system, unhiding, exiting conflicting isolation, and preserving region', () => {
    const index = getIndex();
    const store = createAtlasStore(index);

    store.getState().setRegion('test_region_upper_right');
    store.getState().hide('test_muscle_a_left');
    store.getState().isolate(['test_nerve_a_right']);

    // Pick a muscle on the left side (outside right upper region, muscular not active, hidden, not in isolate)
    store.getState().select('test_muscle_a_left');
    const s = store.getState();

    expect(s.selectedId).toBe('test_muscle_a_left');
    expect(s.regionId).toBe('test_region_upper_right');
    expect(s.activeSystemIds).toContain('muscular');
    expect(s.hiddenIds).not.toContain('test_muscle_a_left');
    expect(s.isolateIds).toBeNull();
    expect(isSelectedOutsideRegion(s, index)).toBe(true);
  });

  it('handles hide, isolate (with optional trace snapshot), and restore', () => {
    const index = getIndex();
    const store = createAtlasStore(index);

    store.getState().select('test_nerve_a_right');
    store.getState().isolate(undefined, { includeRelated: true });

    const iso = store.getState().isolateIds ?? [];
    expect(iso).toContain('test_nerve_a_right');
    expect(iso).toContain('test_nerve_b_right');

    // Hide the selected structure -> clears selection and subtracts from visible set
    store.getState().hide('test_nerve_a_right');
    expect(store.getState().selectedId).toBeNull();
    expect(getVisibleStructureIds(store.getState(), index)).not.toContain('test_nerve_a_right');

    // Restore clears both overrides while preserving region and systems
    store.getState().setRegion('test_region_upper_right');
    store.getState().hide('test_nerve_a_right');
    store.getState().isolate(['test_nerve_b_right']);
    store.getState().restore();
    expect(store.getState().hiddenIds).toEqual([]);
    expect(store.getState().isolateIds).toBeNull();
    expect(store.getState().regionId).toBe('test_region_upper_right');
  });

  it('computes bounded getRelatedHits across scopes independently of hiddenIds', () => {
    const index = getIndex();
    const store = createAtlasStore(index);

    store.getState().setRegion('test_region_upper_right');
    store.getState().select('test_nerve_a_right');
    store.getState().hide('test_nerve_b_right');

    store.getState().setRelationScope('selected');
    expect(getRelatedHits(store.getState(), index).hits.map((h) => h.id)).toEqual([
      'test_nerve_a_right',
    ]);

    store.getState().setRelationScope('direct');
    const directIds = getRelatedHits(store.getState(), index).hits.map((h) => h.id);
    // Includes hidden neighbor test_nerve_b_right so panel can offer reveal
    expect(directIds).toContain('test_nerve_b_right');
    expect(directIds).not.toContain('test_nerve_c_right');

    store.getState().setRelationScope('extended');
    store.getState().setRelationDepth(2);
    const extIds = getRelatedHits(store.getState(), index).hits.map((h) => h.id);
    expect(extIds).toContain('test_nerve_c_right');

    // Depth clamps to max 8
    store.getState().setRelationDepth(99);
    expect(store.getState().relationDepth).toBe(8);

    // Region scope filters related hits to active region (+ selected)
    store.getState().setRelationScope('region');
    const regIds = getRelatedHits(store.getState(), index).hits.map((h) => h.id);
    expect(regIds).toContain('test_nerve_a_right');
    expect(regIds).toContain('test_muscle_a_right');
    expect(regIds).not.toContain('test_nerve_c_right');
  });

  it('applies URL state by validating IDs, resolving selection as pick, and resetting overrides', () => {
    const index = getIndex();
    const store = createAtlasStore(index);

    store.getState().hide('test_muscle_a_right');
    store.getState().isolate(['test_nerve_a_right']);

    // URL asks for nervous system + a muscular structure -> pick resolution enables muscular too
    const parsed = store
      .getState()
      .applyUrlState(
        '?region=test_region_upper_right&systems=nervous&structure=test_muscle_a_right',
      );
    expect(parsed.wasNormalized).toBe(false);

    const s = store.getState();
    expect(s.regionId).toBe('test_region_upper_right');
    expect(s.selectedId).toBe('test_muscle_a_right');
    expect(s.activeSystemIds).toEqual(['nervous', 'muscular']);
    expect(s.hiddenIds).toEqual([]);
    expect(s.isolateIds).toBeNull();
  });
});
