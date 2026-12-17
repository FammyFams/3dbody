import { describe, expect, it } from 'vitest';
import {
  buildAtlasIndex,
  type AssetManifestEntry,
  type AtlasData,
} from '@/lib/anatomy/index';
import { createAtlasStore } from '@/state/atlas';
import {
  getRequestedAssetEntries,
  OVERVIEW_ASSET_ID,
  parseUpperLimbBundleSystem,
  reconcileLoadedAsset,
  shouldRenderSkeletonContext,
} from '@/viewer/bundles';
import syntheticAtlasJson from '../fixtures/synthetic-atlas.json';

function makeAsset(id: string, structureIds: readonly string[] = []): AssetManifestEntry {
  return {
    id,
    path: `models/${id}.deadbeef.glb`,
    sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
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
    verification: {
      status: 'ai_source_checked',
      model: 'synthetic-verifier',
      checkedOn: '2026-12-17',
    },
  };
}

function buildIndexWithUpperLimbManifest() {
  const cloned = structuredClone(syntheticAtlasJson) as unknown as {
    manifest: { assets: AssetManifestEntry[] };
  };
  cloned.manifest.assets = [
    makeAsset(OVERVIEW_ASSET_ID, ['test_bone_a_right']),
    makeAsset('upper_limb_left_nervous', ['test_nerve_a_left']),
    makeAsset('upper_limb_right_nervous', ['test_nerve_a_right', 'test_nerve_b_right']),
    makeAsset('upper_limb_left_arterial', []),
    makeAsset('upper_limb_right_arterial', ['test_artery_a_right']),
    makeAsset('upper_limb_left_venous', []),
    makeAsset('upper_limb_right_venous', ['test_vein_a_right']),
    makeAsset('upper_limb_left_skeletal', []),
    makeAsset('upper_limb_right_skeletal', ['test_bone_a_right', 'test_bone_b_right']),
    makeAsset('upper_limb_left_muscular', ['test_muscle_a_left']),
    makeAsset('upper_limb_right_muscular', ['test_muscle_a_right']),
  ];
  return buildAtlasIndex(cloned as unknown as AtlasData);
}

describe('viewer bundle selection and reconciliation (src/viewer/bundles.ts)', () => {
  it('parses standard upper-limb bundle system IDs', () => {
    expect(parseUpperLimbBundleSystem('upper_limb_right_nervous')).toBe('nervous');
    expect(parseUpperLimbBundleSystem('upper_limb_left_arterial')).toBe('arterial');
    expect(parseUpperLimbBundleSystem('overview')).toBeNull();
    expect(parseUpperLimbBundleSystem('test_bundle_right')).toBeNull();
  });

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

  it('matches synthetic non-upper-limb manifest bundles by structureIds', () => {
    const index = buildAtlasIndex(
      structuredClone(syntheticAtlasJson) as unknown as AtlasData,
    );
    const store = createAtlasStore(index); // nervous active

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
