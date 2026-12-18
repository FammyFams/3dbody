import { describe, expect, it } from 'vitest';
import {
  buildAtlasIndex,
  type AssetManifestEntry,
  type AtlasData,
} from '@/lib/anatomy/index';
import { createAtlasStore } from '@/state/atlas';
import {
  createMountedBundleCache,
  MOBILE_STARTING_VIEW_BYTE_BUDGET,
  planStartingView,
  STARTING_BODY_PARTS,
  getRequestedAssetEntries,
  isAssetEntryRequested,
  OVERVIEW_ASSET_ID,
  reconcileLoadedAsset,
  reconcileMountedBundles,
  shouldRenderSkeletonContext,
} from '@/viewer/bundles';
import syntheticAtlasJson from '../fixtures/synthetic-atlas.json';

import sourcesJson from '@/data/sources.json';
import conceptsJson from '@/data/concepts.json';
import structuresJson from '@/data/structures.json';
import relationshipsJson from '@/data/relationships.json';
import regionsJson from '@/data/regions.json';
import systemsJson from '@/data/systems.json';
import manifestJson from '@/data/assets-manifest.json';
import bindingsJson from '@/data/mesh-bindings.json';
import regionProxiesJson from '@/data/region-proxies.json';

const VERIFIED = {
  status: 'ai_source_checked' as const,
  model: 'synthetic-verifier',
  checkedOn: '2026-12-17',
};

const SRC = [{ sourceId: 'test_source_primary', locator: 'Synthetic 1' }] as const;

function makeAsset(
  id: string,
  structureIds: readonly string[] = [],
  bytes = 1024,
): AssetManifestEntry {
  const entry: AssetManifestEntry = {
    id,
    path: `models/${id}.deadbeef.glb`,
    sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    bytes,
    source: 'Synthetic Dataset',
    author: 'Synthetic Author',
    url: 'https://example.invalid/dataset',
    version: '1.0',
    license: {
      id: 'CC-BY-4.0',
      url: 'https://creativecommons.org/licenses/by/4.0/',
      noticeUrl: 'https://example.invalid/notice',
    },
    attribution: 'Synthetic Dataset (CC BY 4.0)',
    modifications: ['Synthetic bundle for testing'],
    structureIds,
    verification: VERIFIED,
  };
  return entry;
}

function buildIndexWithUpperLimbManifest() {
  const cloned = structuredClone(syntheticAtlasJson) as unknown as {
    structures: Array<Record<string, unknown>>;
    regions: Array<Record<string, unknown>>;
    manifest: { assets: AssetManifestEntry[] };
  };

  // Add left-side artery and vein structures so left arterial/venous bundles are driven by
  // manifest structureIds instead of an asset-ID regex special case.
  cloned.structures.push(
    {
      id: 'test_artery_a_left',
      conceptId: 'test_artery_a',
      side: 'left',
      systems: ['arterial'],
      geometry: 'bound',
      sources: SRC,
      verification: VERIFIED,
    },
    {
      id: 'test_vein_a_left',
      conceptId: 'test_vein_a',
      side: 'left',
      systems: ['venous'],
      geometry: 'bound',
      sources: SRC,
      verification: VERIFIED,
    },
  );

  // Attach default upper_limb_left / upper_limb_right roots above the synthetic limb regions.
  for (const region of cloned.regions) {
    if (region['id'] === 'test_region_limb_left') {
      region['parentId'] = 'upper_limb_left';
      const members = region['members'] as Array<Record<string, unknown>>;
      members.push(
        { value: 'test_artery_a_left', sources: SRC },
        { value: 'test_vein_a_left', sources: SRC },
      );
    } else if (region['id'] === 'test_region_limb_right') {
      region['parentId'] = 'upper_limb_right';
    }
  }
  cloned.regions.push(
    {
      id: 'upper_limb_left',
      label: 'Synthetic Left Upper Limb',
      side: 'left',
      members: [],
      sources: SRC,
      verification: VERIFIED,
    },
    {
      id: 'upper_limb_right',
      label: 'Synthetic Right Upper Limb',
      side: 'right',
      members: [],
      sources: SRC,
      verification: VERIFIED,
    },
  );

  cloned.manifest.assets = [
    makeAsset(OVERVIEW_ASSET_ID, ['test_bone_a_right']),
    makeAsset('upper_limb_left_nervous', ['test_nerve_a_left']),
    makeAsset('upper_limb_right_nervous', ['test_nerve_a_right', 'test_nerve_b_right']),
    makeAsset('upper_limb_left_arterial', ['test_artery_a_left']),
    makeAsset('upper_limb_right_arterial', ['test_artery_a_right']),
    makeAsset('upper_limb_left_venous', ['test_vein_a_left']),
    makeAsset('upper_limb_right_venous', ['test_vein_a_right']),
    makeAsset('upper_limb_left_skeletal', []),
    makeAsset('upper_limb_right_skeletal', ['test_bone_a_right', 'test_bone_b_right']),
    makeAsset('upper_limb_left_muscular', ['test_muscle_a_left']),
    makeAsset('upper_limb_right_muscular', ['test_muscle_a_right']),
  ];
  return buildAtlasIndex(cloned as unknown as AtlasData);
}

/**
 * Builds a synthetic atlas with three top-level body regions (`upper_limb_left`,
 * `upper_limb_right`, `lower_limb_right`), nested sub-regions, cross-region direct
 * and 2-hop relations, and explicit per-bundle `bytes`. None of the bundle IDs use
 * an `upper_limb_` prefix so all matching is strictly driven by `structureIds`.
 */
function buildThreeRegionAtlasIndex() {
  const data = {
    sources: [
      {
        id: 'test_source_primary',
        title: 'Synthetic 3-Region Atlas',
        author: 'Test Author',
        version: '1.0',
        url: 'https://example.invalid/three-region',
        accessedOn: '2026-12-17',
      },
    ],
    systems: [
      { id: 'nervous', label: 'Nervous', colorToken: '--c-nerve', order: 1, enabled: true },
      { id: 'arterial', label: 'Arterial', colorToken: '--c-artery', order: 2, enabled: true },
      { id: 'venous', label: 'Venous', colorToken: '--c-vein', order: 3, enabled: true },
      {
        id: 'cardiovascular',
        label: 'Cardiovascular',
        colorToken: '--c-cv',
        order: 4,
        enabled: true,
        includes: ['arterial', 'venous'],
      },
      { id: 'muscular', label: 'Muscular', colorToken: '--c-muscle', order: 5, enabled: true },
    ],
    concepts: [
      {
        id: 'c_nerve',
        name: { value: 'Test Nerve', sources: SRC },
        description: { kind: 'nerve' },
        verification: VERIFIED,
      },
      {
        id: 'c_nerve_distal',
        name: { value: 'Test Distal Nerve', sources: SRC },
        description: { kind: 'nerve' },
        verification: VERIFIED,
      },
      {
        id: 'c_artery',
        name: { value: 'Test Artery', sources: SRC },
        description: { kind: 'artery' },
        verification: VERIFIED,
      },
      {
        id: 'c_muscle',
        name: { value: 'Test Muscle', sources: SRC },
        description: { kind: 'muscle' },
        verification: VERIFIED,
      },
    ],
    structures: [
      {
        id: 'ul_nerve_left',
        conceptId: 'c_nerve',
        side: 'left',
        systems: ['nervous'],
        geometry: 'bound',
        sources: SRC,
        verification: VERIFIED,
      },
      {
        id: 'ul_artery_left',
        conceptId: 'c_artery',
        side: 'left',
        systems: ['arterial'],
        geometry: 'bound',
        sources: SRC,
        verification: VERIFIED,
      },
      {
        id: 'ul_nerve_right',
        conceptId: 'c_nerve',
        side: 'right',
        systems: ['nervous'],
        geometry: 'bound',
        sources: SRC,
        verification: VERIFIED,
      },
      {
        id: 'ul_artery_right',
        conceptId: 'c_artery',
        side: 'right',
        systems: ['arterial'],
        geometry: 'bound',
        sources: SRC,
        verification: VERIFIED,
      },
      {
        id: 'll_nerve_right',
        conceptId: 'c_nerve',
        side: 'right',
        systems: ['nervous'],
        geometry: 'bound',
        sources: SRC,
        verification: VERIFIED,
      },
      {
        id: 'll_nerve_distal_right',
        conceptId: 'c_nerve_distal',
        side: 'right',
        systems: ['nervous'],
        geometry: 'bound',
        sources: SRC,
        verification: VERIFIED,
      },
      {
        id: 'll_artery_right',
        conceptId: 'c_artery',
        side: 'right',
        systems: ['arterial'],
        geometry: 'bound',
        sources: SRC,
        verification: VERIFIED,
      },
      {
        id: 'll_muscle_right',
        conceptId: 'c_muscle',
        side: 'right',
        systems: ['muscular'],
        geometry: 'bound',
        sources: SRC,
        verification: VERIFIED,
      },
    ],
    regions: [
      {
        id: 'upper_limb_left',
        label: 'Left Upper Limb',
        side: 'left',
        members: [],
        sources: SRC,
        verification: VERIFIED,
      },
      {
        id: 'forearm_left',
        label: 'Left Forearm',
        side: 'left',
        parentId: 'upper_limb_left',
        members: [
          { value: 'ul_nerve_left', sources: SRC },
          { value: 'ul_artery_left', sources: SRC },
        ],
        sources: SRC,
        verification: VERIFIED,
      },
      {
        id: 'upper_limb_right',
        label: 'Right Upper Limb',
        side: 'right',
        members: [],
        sources: SRC,
        verification: VERIFIED,
      },
      {
        id: 'forearm_right',
        label: 'Right Forearm',
        side: 'right',
        parentId: 'upper_limb_right',
        members: [
          { value: 'ul_nerve_right', sources: SRC },
          { value: 'ul_artery_right', sources: SRC },
        ],
        sources: SRC,
        verification: VERIFIED,
      },
      {
        id: 'lower_limb_right',
        label: 'Right Lower Limb',
        side: 'right',
        members: [],
        sources: SRC,
        verification: VERIFIED,
      },
      {
        id: 'leg_right',
        label: 'Right Leg',
        side: 'right',
        parentId: 'lower_limb_right',
        members: [
          { value: 'll_nerve_right', sources: SRC },
          { value: 'll_artery_right', sources: SRC },
          { value: 'll_muscle_right', sources: SRC },
        ],
        sources: SRC,
        verification: VERIFIED,
      },
      {
        id: 'foot_right',
        label: 'Right Foot',
        side: 'right',
        parentId: 'lower_limb_right',
        members: [{ value: 'll_nerve_distal_right', sources: SRC }],
        sources: SRC,
        verification: VERIFIED,
      },
    ],
    relationships: [
      // Direct cross-region nervous relation (ul_nerve_right <-> ll_nerve_right)
      {
        id: 'rel_ul_to_ll_nerve',
        type: 'adjacent_to',
        from: 'ul_nerve_right',
        to: 'll_nerve_right',
        sources: SRC,
        verification: VERIFIED,
      },
      // Direct cross-region + cross-system relation (ul_nerve_right -> ll_muscle_right)
      {
        id: 'rel_ul_nerve_innervates_ll_muscle',
        type: 'innervates',
        from: 'ul_nerve_right',
        to: 'll_muscle_right',
        sources: SRC,
        verification: VERIFIED,
      },
      // 2nd-hop relation from ul_nerve_right (ll_nerve_right -> ll_nerve_distal_right)
      {
        id: 'rel_ll_nerve_continues_distal',
        type: 'continues_as',
        from: 'll_nerve_right',
        to: 'll_nerve_distal_right',
        sources: SRC,
        verification: VERIFIED,
      },
    ],
    manifest: {
      assets: [
        makeAsset(OVERVIEW_ASSET_ID, [], 500_000),
        makeAsset('bundle_a_nervous', ['ul_nerve_left'], 300_000),
        makeAsset('bundle_a_arterial', ['ul_artery_left'], 200_000),
        makeAsset('bundle_b_nervous', ['ul_nerve_right'], 300_000),
        makeAsset('bundle_b_arterial', ['ul_artery_right'], 200_000),
        makeAsset('bundle_c_nervous', ['ll_nerve_right'], 400_000),
        makeAsset('bundle_c_distal_nervous', ['ll_nerve_distal_right'], 250_000),
        makeAsset('bundle_c_arterial', ['ll_artery_right'], 250_000),
        makeAsset('bundle_c_muscular', ['ll_muscle_right'], 500_000),
      ],
    },
    bindings: [],
  };

  return buildAtlasIndex(data as unknown as AtlasData);
}

describe('viewer bundle selection and reconciliation (src/viewer/bundles.ts)', () => {
  it('always includes overview and both sides for each active system', () => {
    const index = buildIndexWithUpperLimbManifest();
    const store = createAtlasStore(index); // default active: ['nervous']

    const entries = getRequestedAssetEntries(store.getState(), index);
    const ids = entries.map((e) => e.id);

    expect(ids).toContain('overview');
    expect(ids).toContain('upper_limb_left_nervous');
    expect(ids).toContain('upper_limb_right_nervous');
    expect(ids).not.toContain('upper_limb_right_arterial');
    expect(ids).not.toContain('upper_limb_left_muscular');
  });

  it('expands composite cardiovascular system into arterial and venous bundles on both sides', () => {
    const index = buildIndexWithUpperLimbManifest();
    const store = createAtlasStore(index);
    store.getState().toggleSystem('cardiovascular');
    store.getState().toggleSystem('nervous');

    const ids = getRequestedAssetEntries(store.getState(), index).map((e) => e.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'overview',
        'upper_limb_left_arterial',
        'upper_limb_right_arterial',
        'upper_limb_left_venous',
        'upper_limb_right_venous',
      ]),
    );
    expect(ids).not.toContain('upper_limb_right_nervous');
  });

  it('prioritizes selected structure bundle first, then active region bundles, then overview last', () => {
    const index = buildIndexWithUpperLimbManifest();
    const store = createAtlasStore(index);
    store.getState().setRegion('test_region_upper_right');
    store.getState().toggleSystem('arterial');
    store.getState().select('test_nerve_a_right');

    const ids = getRequestedAssetEntries(store.getState(), index).map((e) => e.id);
    expect(ids[0]).toBe('upper_limb_right_nervous');
    expect(ids[1]).toBe('upper_limb_right_arterial');
    expect(ids[ids.length - 1]).toBe('overview');
  });

  it('matches synthetic non-upper-limb manifest bundles by structureIds within active region', () => {
    const index = buildAtlasIndex(
      structuredClone(syntheticAtlasJson) as unknown as AtlasData,
    );
    const store = createAtlasStore(index); // nervous active
    store.getState().setRegion('test_region_upper_right');

    const ids = getRequestedAssetEntries(store.getState(), index).map((e) => e.id);
    expect(ids).toEqual(['test_bundle_right']);
  });

  it('reconciles late asset loads against the latest requested set', () => {
    const requested = new Set(['overview', 'upper_limb_left_arterial', 'upper_limb_right_arterial']);
    expect(reconcileLoadedAsset('upper_limb_right_arterial', requested)).toBe(true);
    expect(reconcileLoadedAsset('upper_limb_right_nervous', requested)).toBe(false);
  });

  it('renders skeleton context only when toggle is enabled and skeletal system is inactive', () => {
    const index = buildIndexWithUpperLimbManifest();
    expect(shouldRenderSkeletonContext(['nervous'], true, index)).toBe(true);
    expect(shouldRenderSkeletonContext(['nervous'], false, index)).toBe(false);
    expect(shouldRenderSkeletonContext(['nervous', 'skeletal'], true, index)).toBe(false);
  });
});

describe('region-scoped bundle loading and LRU byte cap (three-region synthetic manifest)', () => {
  it('loads the body parts of the starting view that fit the byte budget, always including the first', () => {
    const index = buildThreeRegionAtlasIndex();
    const store = createAtlasStore(index); // active: ['nervous'], region: null, selected: null

    const startingParts = [
      { label: 'Arms', regionIds: ['upper_limb_left', 'upper_limb_right'] },
      { label: 'Leg', regionIds: ['lower_limb_right'] },
    ];
    const ids = getRequestedAssetEntries(store.getState(), index, { startingParts, startingByteBudget: 1 }).map((e) => e.id);
    expect(planStartingView(store.getState(), index, { startingParts, startingByteBudget: 1 }).omittedParts).toEqual(['Leg']);
    const all = getRequestedAssetEntries(store.getState(), index, { startingParts }).map((e) => e.id);
    expect(all).toEqual(['bundle_a_nervous', 'bundle_b_nervous', 'bundle_c_distal_nervous', 'bundle_c_nervous', 'overview']);
    expect(ids).toEqual(['bundle_a_nervous', 'bundle_b_nervous', 'overview']);
    expect(ids).not.toContain('bundle_c_nervous');
    expect(ids).not.toContain('bundle_c_distal_nervous');
    expect(ids).not.toContain('bundle_a_arterial');

    // Works without hard-coding region names
    const customIds = getRequestedAssetEntries(store.getState(), index, {
      startingParts: [{ label: 'Leg', regionIds: ['lower_limb_right'] }],
    }).map((e) => e.id);
    expect(customIds).toEqual(['bundle_c_distal_nervous', 'bundle_c_nervous', 'overview']);
  });

  it('scopes requested bundles to expanded members on region change', () => {
    const index = buildThreeRegionAtlasIndex();
    const store = createAtlasStore(index); // active: ['nervous']

    // Child region loads only that side's bundle
    store.getState().setRegion('forearm_right');
    expect(getRequestedAssetEntries(store.getState(), index).map((e) => e.id)).toEqual([
      'bundle_b_nervous',
      'overview',
    ]);

    // Parent region expands descendants (leg_right + foot_right)
    store.getState().setRegion('lower_limb_right');
    expect(getRequestedAssetEntries(store.getState(), index).map((e) => e.id)).toEqual([
      'bundle_c_distal_nervous',
      'bundle_c_nervous',
      'overview',
    ]);

    // Narrow child region loads only its own bundle
    store.getState().setRegion('leg_right');
    expect(getRequestedAssetEntries(store.getState(), index).map((e) => e.id)).toEqual([
      'bundle_c_nervous',
      'overview',
    ]);

    // Switching back to left region drops lower limb bundles
    store.getState().setRegion('upper_limb_left');
    expect(getRequestedAssetEntries(store.getState(), index).map((e) => e.id)).toEqual([
      'bundle_a_nervous',
      'overview',
    ]);
  });

  it('requests a selected structure in another region at priority 0 alongside the active region', () => {
    const index = buildThreeRegionAtlasIndex();
    const store = createAtlasStore(index);
    store.getState().setRegion('forearm_right');
    store.getState().select('ul_nerve_left'); // unrelated left-side structure

    const ids = getRequestedAssetEntries(store.getState(), index).map((e) => e.id);
    expect(ids).toEqual(['bundle_a_nervous', 'bundle_b_nervous', 'overview']);
    expect(ids).not.toContain('bundle_c_nervous');

    // With no starting view, a selection loads only itself and what it is directly related to
    store.getState().setRegion(null);
    store.getState().select('ll_nerve_distal_right');
    // Directly related to ll_nerve_right (bundle_c_nervous), not to the upper limbs
    expect(getRequestedAssetEntries(store.getState(), index, { startingParts: [] }).map((e) => e.id)).toEqual([
      'bundle_c_distal_nervous',
      'bundle_c_nervous',
      'overview',
    ]);
  });

  it('requests bundles containing directly related active-system structures in another region, but not inactive systems or 2-hop structures', () => {
    const index = buildThreeRegionAtlasIndex();
    const store = createAtlasStore(index);
    store.getState().setRegion('forearm_right');
    store.getState().select('ul_nerve_right');

    // With only nervous active: ul_nerve_right -> ll_nerve_right (depth 1, nervous) IS requested;
    // ll_muscle_right (depth 1, muscular inactive) and ll_nerve_distal_right (depth 2) are NOT.
    const nervousOnlyIds = getRequestedAssetEntries(store.getState(), index).map((e) => e.id);
    expect(nervousOnlyIds).toEqual(['bundle_b_nervous', 'bundle_c_nervous', 'overview']);
    expect(nervousOnlyIds).not.toContain('bundle_c_muscular');
    expect(nervousOnlyIds).not.toContain('bundle_c_distal_nervous');
    expect(nervousOnlyIds).not.toContain('bundle_a_nervous');

    // Enabling muscular brings in the directly related muscle bundle in lower_limb_right
    store.getState().toggleSystem('muscular');
    const withMuscularIds = getRequestedAssetEntries(store.getState(), index).map((e) => e.id);
    expect(withMuscularIds).toEqual([
      'bundle_b_nervous',
      'bundle_c_muscular',
      'bundle_c_nervous',
      'overview',
    ]);
  });

  it('updates requested bundles on system toggles without pulling other regions and rejects stale late loads', () => {
    const index = buildThreeRegionAtlasIndex();
    const store = createAtlasStore(index);
    store.getState().setRegion('leg_right');

    expect(getRequestedAssetEntries(store.getState(), index).map((e) => e.id)).toEqual([
      'bundle_c_nervous',
      'overview',
    ]);

    // Turning on composite cardiovascular adds only leg_right arterial (not upper-limb arterial)
    store.getState().toggleSystem('cardiovascular');
    expect(getRequestedAssetEntries(store.getState(), index).map((e) => e.id)).toEqual([
      'bundle_c_arterial',
      'bundle_c_nervous',
      'overview',
    ]);

    // Turning off nervous removes bundle_c_nervous; late completion is rejected
    store.getState().toggleSystem('nervous');
    const requested = getRequestedAssetEntries(store.getState(), index);
    const requestedIds = new Set(requested.map((e) => e.id));
    expect(Array.from(requestedIds)).toEqual(['bundle_c_arterial', 'overview']);
    expect(reconcileLoadedAsset('bundle_c_nervous', requestedIds)).toBe(false);
    expect(reconcileLoadedAsset('bundle_c_arterial', requestedIds)).toBe(true);

    const nerveBundle = index.manifest.assets.find((a) => a.id === 'bundle_c_nervous')!;
    expect(isAssetEntryRequested(nerveBundle, store.getState(), index)).toBe(false);
  });

  it('keeps recently visited bundles mounted across region changes and evicts LRU entries over the byte cap', () => {
    const index = buildThreeRegionAtlasIndex();
    const store = createAtlasStore(index);
    const byteCap = 1_250_000; // overview (500k) + current (300-400k) + one warm neighbour (300k)
    let cache = createMountedBundleCache();

    // 1. Visit forearm_left: overview (500k) + bundle_a_nervous (300k) = 800k
    store.getState().setRegion('forearm_left');
    let res = reconcileMountedBundles(cache, getRequestedAssetEntries(store.getState(), index), byteCap);
    cache = res.cache;
    expect(res.mountedEntries.map((e) => e.id)).toEqual(['bundle_a_nervous', 'overview']);
    expect(res.evictedEntries).toEqual([]);
    expect(res.totalBytes).toBe(800_000);

    // 2. Move to forearm_right: bundle_b_nervous (300k) + overview (500k) + warm bundle_a_nervous (300k) = 1.1M <= 1.25M
    store.getState().setRegion('forearm_right');
    res = reconcileMountedBundles(cache, getRequestedAssetEntries(store.getState(), index), byteCap);
    cache = res.cache;
    expect(res.mountedEntries.map((e) => e.id)).toEqual([
      'bundle_b_nervous',
      'overview',
      'bundle_a_nervous',
    ]);
    expect(res.evictedEntries).toEqual([]);
    expect(res.totalBytes).toBe(1_100_000);

    // 3. Move to leg_right: bundle_c_nervous (400k) + overview (500k) + warm B (300k) + warm A (300k) = 1.5M > 1.25M
    // Oldest (bundle_a_nervous) is evicted; more recent neighbour (bundle_b_nervous) stays mounted (1.2M <= 1.25M)
    store.getState().setRegion('leg_right');
    res = reconcileMountedBundles(cache, getRequestedAssetEntries(store.getState(), index), byteCap);
    cache = res.cache;
    expect(res.mountedEntries.map((e) => e.id)).toEqual([
      'bundle_c_nervous',
      'overview',
      'bundle_b_nervous',
    ]);
    expect(res.evictedEntries.map((e) => e.id)).toEqual(['bundle_a_nervous']);
    expect(res.totalBytes).toBe(1_200_000);

    // 4. Touch forearm_right again (refreshes B recency), then revisit forearm_left:
    // Moving back to forearm_right keeps C warm (500k + 300k + 400k = 1.2M <= 1.25M).
    store.getState().setRegion('forearm_right');
    res = reconcileMountedBundles(cache, getRequestedAssetEntries(store.getState(), index), byteCap);
    cache = res.cache;
    expect(res.mountedEntries.map((e) => e.id)).toEqual([
      'bundle_b_nervous',
      'overview',
      'bundle_c_nervous',
    ]);
    expect(res.evictedEntries).toEqual([]);

    // Moving to forearm_left now evicts C (older than B) and keeps B warm (500k + 300k + 300k = 1.1M <= 1.25M).
    store.getState().setRegion('forearm_left');
    res = reconcileMountedBundles(cache, getRequestedAssetEntries(store.getState(), index), byteCap);
    cache = res.cache;
    expect(res.mountedEntries.map((e) => e.id)).toEqual([
      'bundle_a_nervous',
      'overview',
      'bundle_b_nervous',
    ]);
    expect(res.evictedEntries.map((e) => e.id)).toEqual(['bundle_c_nervous']);
    expect(res.totalBytes).toBe(1_100_000);

    // 5. Currently requested entries (including overview) are never evicted even below their combined cap
    const tinyCap = 100_000;
    res = reconcileMountedBundles(cache, getRequestedAssetEntries(store.getState(), index), tinyCap);
    expect(res.mountedEntries.map((e) => e.id)).toEqual(['bundle_a_nervous', 'overview']);
    expect(res.evictedEntries.map((e) => e.id)).toEqual(['bundle_b_nervous']);
  });

  it('matches the expected requested asset IDs on the real published manifest', () => {
    const realIndex = buildAtlasIndex({
      sources: sourcesJson.sources,
      concepts: conceptsJson.concepts,
      structures: structuresJson.structures,
      relationships: relationshipsJson.relationships,
      regions: regionsJson.regions,
      systems: systemsJson.systems,
      manifest: manifestJson,
      bindings: bindingsJson.bindings,
      regionProxies: regionProxiesJson.regionProxies,
    } as unknown as AtlasData);

    // Scenario 1: no region + default systems (['nervous']) shows the nerves of the whole body
    const store = createAtlasStore(realIndex);
    const wholeBodyNerves = realIndex.manifest.assets
      .map((a) => a.id)
      .filter((id) => id.endsWith('_nervous') || id === 'overview')
      .sort();
    const requested = () => getRequestedAssetEntries(store.getState(), realIndex).map((e) => e.id).sort();
    expect(requested()).toEqual(wholeBodyNerves);

    // Selecting a nerve without a region keeps the rest of the body in view
    store.getState().select('median_nerve_left');
    expect(requested()).toEqual(wholeBodyNerves);
    // ...but a selection outside the starting view does not load it
    expect(
      getRequestedAssetEntries(store.getState(), realIndex, {
        startingParts: [{ label: 'Hand', regionIds: ['hand_right'] }],
      }).map((e) => e.id),
    ).toEqual(['upper_limb_left_nervous', 'overview']);
    store.getState().select(null);

    // Phones get the whole body for nerves alone; only computers get it for every system together
    const omitted = (startingByteBudget?: number) =>
      planStartingView(store.getState(), realIndex, startingByteBudget ? { startingByteBudget } : undefined).omittedParts;
    expect(omitted(MOBILE_STARTING_VIEW_BYTE_BUDGET)).toEqual([]);
    for (const id of ['arterial', 'venous', 'skeletal', 'muscular']) store.getState().toggleSystem(id);
    expect(omitted()).toEqual([]);
    expect(omitted(MOBILE_STARTING_VIEW_BYTE_BUDGET)).toContain('Head and neck');
    expect(omitted(MOBILE_STARTING_VIEW_BYTE_BUDGET).length).toBeLessThan(STARTING_BODY_PARTS.length);
    for (const id of ['arterial', 'venous', 'skeletal', 'muscular']) store.getState().toggleSystem(id);

    // Scenario 2: forearm_right + nervous
    store.getState().setRegion('forearm_right');
    expect(getRequestedAssetEntries(store.getState(), realIndex).map((e) => e.id)).toEqual([
      'upper_limb_right_nervous',
      'overview',
    ]);

    // Scenario 3: forearm_right + nervous with a left-side structure selected
    store.getState().select('median_nerve_left');
    expect(getRequestedAssetEntries(store.getState(), realIndex).map((e) => e.id)).toEqual([
      'upper_limb_left_nervous',
      'upper_limb_right_nervous',
      'overview',
    ]);
  });
});
