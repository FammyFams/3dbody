import {
  expandSystemIds,
  structureMatchesActiveSystems,
  type AssetManifestEntry,
  type AtlasIndex,
  type Id,
} from '@/lib/anatomy/index';
import type { AtlasState } from '@/state/atlas';

export const OVERVIEW_ASSET_ID = 'overview';

const UPPER_LIMB_BUNDLE_REGEX = /^upper_limb_(?:left|right)_([a-z0-9_]+)$/;

export interface RequestedBundlesOptions {
  readonly showSkeletonContext?: boolean;
}

/**
 * Extracts the system ID from a standard `upper_limb_<left|right>_<system>` asset ID,
 * or returns null for non-matching asset IDs (e.g. `overview` or synthetic test bundles).
 */
export function parseUpperLimbBundleSystem(assetId: Id): Id | null {
  const match = UPPER_LIMB_BUNDLE_REGEX.exec(assetId);
  return match?.[1] ?? null;
}

/**
 * Determines whether a manifest asset entry is needed for the current active systems
 * and skeleton-context setting.
 *
 * Rules:
 * - `overview` is always requested when present in the manifest (visibility of its
 *   skeleton meshes is controlled by whether `skeletal` is active or `showSkeletonContext` is on).
 * - For each active system (expanding composite systems like `cardiovascular` -> `arterial`, `venous`),
 *   upper-limb bundles for both sides (`upper_limb_left_<sys>`, `upper_limb_right_<sys>`) are requested.
 * - Any other manifest asset whose `structureIds` intersect published structures matching
 *   the active systems is also requested (supports synthetic bundles and future regions).
 */
export function isAssetEntryRequested(
  entry: AssetManifestEntry,
  activeSystemIds: readonly Id[],
  index: AtlasIndex,
): boolean {
  if (entry.id === OVERVIEW_ASSET_ID) {
    return true;
  }

  const expandedSystems = expandSystemIds(activeSystemIds, index.systemsById);
  const parsedSystem = parseUpperLimbBundleSystem(entry.id);
  if (parsedSystem !== null && expandedSystems.has(parsedSystem)) {
    return true;
  }

  for (const structureId of entry.structureIds) {
    const structure = index.structuresById.get(structureId);
    if (structure && structureMatchesActiveSystems(structure, activeSystemIds, index.systemsById)) {
      return true;
    }
  }

  return false;
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Selects and prioritizes the manifest entries to load for the current atlas state.
 * Priority order:
 * 0. Bundle containing the currently selected structure
 * 1. Bundles overlapping the active region
 * 2. Active system bundles (both sides)
 * 3. `overview` bundle
 */
export function getRequestedAssetEntries(
  state: Pick<AtlasState, 'activeSystemIds' | 'regionId' | 'selectedId'>,
  index: AtlasIndex,
): readonly AssetManifestEntry[] {
  const requested = index.manifest.assets.filter((entry) =>
    isAssetEntryRequested(entry, state.activeSystemIds, index),
  );

  const selectedAssetIds = new Set<Id>();
  if (state.selectedId !== null) {
    const bindings = index.bindingsByStructureId.get(state.selectedId);
    if (bindings) {
      for (const b of bindings) selectedAssetIds.add(b.assetId);
    }
    for (const entry of requested) {
      if (entry.structureIds.includes(state.selectedId)) {
        selectedAssetIds.add(entry.id);
      }
    }
  }

  const regionAssetIds = new Set<Id>();
  if (state.regionId !== null) {
    const members = index.regions.getExpandedMembers(state.regionId);
    for (const entry of requested) {
      if (entry.id === OVERVIEW_ASSET_ID) continue;
      for (const sId of entry.structureIds) {
        if (members.has(sId)) {
          regionAssetIds.add(entry.id);
          break;
        }
      }
    }
  }

  const priorityOf = (entry: AssetManifestEntry): number => {
    if (selectedAssetIds.has(entry.id)) return 0;
    if (regionAssetIds.has(entry.id)) return 1;
    if (entry.id !== OVERVIEW_ASSET_ID) return 2;
    return 3;
  };

  return requested.slice().sort((a, b) => {
    const pDiff = priorityOf(a) - priorityOf(b);
    if (pDiff !== 0) return pDiff;
    return compareAscii(a.id, b.id);
  });
}

/**
 * Reconciles an asynchronous asset load completion against the latest requested set.
 * Returns `false` if the bundle is no longer in the requested set (e.g. user toggled
 * the system off while the GLB was still in flight) so stale completions cannot
 * resurrect hidden systems or steal focus.
 */
export function reconcileLoadedAsset(
  assetId: Id,
  requestedAssetIds: ReadonlySet<Id>,
): boolean {
  return requestedAssetIds.has(assetId);
}

/**
 * Returns true if the overview skeleton should be rendered as faint context
 * (only when the skeletal system is inactive and the user enabled the toggle).
 */
export function shouldRenderSkeletonContext(
  activeSystemIds: readonly Id[],
  showSkeletonContext: boolean,
  index: AtlasIndex,
): boolean {
  if (!showSkeletonContext) {
    return false;
  }
  const expanded = expandSystemIds(activeSystemIds, index.systemsById);
  return !expanded.has('skeletal');
}
