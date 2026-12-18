import {
  EDGE_TYPES,
  expandSystemIds,
  type AssetManifestEntry,
  type AtlasIndex,
  type EdgeType,
  type Id,
  type Many,
} from '@/lib/anatomy/index';
import type { AtlasState } from '@/state/atlas';

export const OVERVIEW_ASSET_ID = 'overview';

/**
 * Default regions loaded when no region is active and nothing outside them is selected.
 * Keeps the initial view matching both upper limbs while preventing bundles
 * from other body regions from downloading on initial load.
 */
export const DEFAULT_UNSCOPED_REGION_IDS: readonly Id[] = [
  'upper_limb_left',
  'upper_limb_right',
];

/**
 * Maximum total manifest bytes kept mounted across active + recently used
 * warm-cached bundles (8 MiB). Keeps overview (~1.25 MB) plus several
 * neighbouring regions mounted without flicker while bounding decoded WebGL
 * geometry memory on mobile browsers.
 */
export const DEFAULT_MOUNTED_BUNDLE_BYTE_CAP = 8 * 1024 * 1024;

/**
 * Fallback per-bundle byte estimate used when a manifest entry does not yet
 * include an explicit `bytes` field.
 */
export const FALLBACK_BUNDLE_BYTES = 512 * 1024;

const ALL_EDGE_TYPES = EDGE_TYPES as unknown as Many<EdgeType>;
const EMPTY_ID_SET: ReadonlySet<Id> = new Set<Id>();

/**
 * Manifest entry optionally carrying its compressed byte length (`bytes`),
 * supported for future manifest metadata and synthetic tests.
 */
export type SizedAssetManifestEntry = AssetManifestEntry & {
  readonly bytes?: number;
};

export type BundleRequestState = Pick<
  AtlasState,
  'activeSystemIds' | 'regionId' | 'selectedId'
>;

export interface RequestedBundlesOptions {
  readonly showSkeletonContext?: boolean;
  readonly defaultRegionIds?: readonly Id[];
}

export interface MountedBundleCacheEntry {
  readonly entry: SizedAssetManifestEntry;
  /** Monotonic recency counter (higher = more recently requested). */
  readonly lastUsedAt: number;
}

export interface MountedBundleCache {
  readonly entries: readonly MountedBundleCacheEntry[];
  readonly tick: number;
}

export interface ReconcileMountedBundlesResult {
  readonly cache: MountedBundleCache;
  readonly mountedEntries: readonly SizedAssetManifestEntry[];
  readonly evictedEntries: readonly SizedAssetManifestEntry[];
  readonly totalBytes: number;
}

interface BundleRequestScope {
  readonly expandedSystems: ReadonlySet<Id>;
  readonly selectedId: Id | null;
  readonly activeRegionMembers: ReadonlySet<Id>;
  readonly directRelatedIds: ReadonlySet<Id>;
  readonly useDefaultScope: boolean;
  readonly defaultScopeMembers: ReadonlySet<Id>;
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function buildBundleRequestScope(
  state: BundleRequestState,
  index: AtlasIndex,
  defaultRegionIds: readonly Id[],
): BundleRequestScope {
  const expandedSystems = expandSystemIds(state.activeSystemIds, index.systemsById);
  const selectedId =
    state.selectedId !== null && index.structuresById.has(state.selectedId)
      ? state.selectedId
      : null;

  const activeRegionMembers =
    state.regionId !== null
      ? index.regions.getExpandedMembers(state.regionId)
      : EMPTY_ID_SET;

  const directRelatedIds = new Set<Id>();
  if (selectedId !== null && index.graph.hasNode(selectedId)) {
    const neighbors = index.graph.getNeighbors(selectedId, ALL_EDGE_TYPES, 'both');
    for (const step of neighbors) {
      if (step.to !== selectedId && index.structuresById.has(step.to)) {
        directRelatedIds.add(step.to);
      }
    }
  }

  const defaultScopeMembers = new Set<Id>();
  if (state.regionId === null) {
    for (const regionId of defaultRegionIds) {
      const members = index.regions.getExpandedMembers(regionId);
      for (const structureId of members) {
        defaultScopeMembers.add(structureId);
      }
    }
  }
  // Selecting something in the starting view must not make the rest of that view disappear. A
  // selection elsewhere in the body (e.g. a deep link) does not pull the starting view in.
  const useDefaultScope =
    state.regionId === null &&
    (state.selectedId === null || defaultScopeMembers.has(state.selectedId));

  return {
    expandedSystems,
    selectedId,
    activeRegionMembers,
    directRelatedIds,
    useDefaultScope,
    defaultScopeMembers,
  };
}

function classifyAssetEntry(
  entry: AssetManifestEntry,
  scope: BundleRequestScope,
  index: AtlasIndex,
): { readonly requested: boolean; readonly priority: number } {
  if (entry.id === OVERVIEW_ASSET_ID) {
    return { requested: true, priority: 3 };
  }

  let matchesSelected = false;
  let matchesRegion = false;
  let matchesRelated = false;
  let matchesDefault = false;

  for (const structureId of entry.structureIds) {
    const structure = index.structuresById.get(structureId);
    if (!structure) continue;

    let matchesSystem = false;
    for (const sysId of structure.systems) {
      if (scope.expandedSystems.has(sysId)) {
        matchesSystem = true;
        break;
      }
    }
    if (!matchesSystem) continue;

    if (scope.selectedId !== null && structureId === scope.selectedId) {
      matchesSelected = true;
    }
    if (scope.activeRegionMembers.has(structureId)) {
      matchesRegion = true;
    }
    if (scope.directRelatedIds.has(structureId)) {
      matchesRelated = true;
    }
    if (scope.useDefaultScope && scope.defaultScopeMembers.has(structureId)) {
      matchesDefault = true;
    }
  }

  if (matchesSelected) {
    return { requested: true, priority: 0 };
  }
  if (matchesRegion) {
    return { requested: true, priority: 1 };
  }
  if (matchesRelated || matchesDefault) {
    return { requested: true, priority: 2 };
  }
  return { requested: false, priority: 4 };
}

/**
 * Returns the byte cost of a manifest entry, falling back to `FALLBACK_BUNDLE_BYTES`
 * when the manifest entry does not specify a finite non-negative `bytes` value.
 */
export function getAssetEntryBytes(entry: SizedAssetManifestEntry): number {
  if (typeof entry.bytes === 'number' && Number.isFinite(entry.bytes) && entry.bytes >= 0) {
    return entry.bytes;
  }
  return FALLBACK_BUNDLE_BYTES;
}

/**
 * Determines whether a manifest asset entry should be requested for the current atlas state.
 *
 * Rules:
 * - `overview` is always requested when present in the manifest.
 * - Any other bundle is requested only if its `structureIds` contain a published structure
 *   matching an active system (expanding composite systems like `cardiovascular`) AND at
 *   least one of the following holds:
 *   1. It contains the selected structure.
 *   2. It contains a member of the active region (expanded members).
 *   3. It contains a structure directly related (depth 1) to the selected structure.
 *   4. No region is active, nothing outside `defaultRegionIds` is selected, and it overlaps
 *      `defaultRegionIds`.
 */
export function isAssetEntryRequested(
  entry: AssetManifestEntry,
  state: BundleRequestState,
  index: AtlasIndex,
  options?: RequestedBundlesOptions,
): boolean {
  const defaultRegionIds = options?.defaultRegionIds ?? DEFAULT_UNSCOPED_REGION_IDS;
  const scope = buildBundleRequestScope(state, index, defaultRegionIds);
  return classifyAssetEntry(entry, scope, index).requested;
}

/**
 * Selects and prioritizes the manifest entries to load for the current atlas state.
 * Priority order:
 * 0. Bundle containing the currently selected structure
 * 1. Bundles overlapping the active region
 * 2. Bundles containing directly related structures (or default unscoped regions)
 * 3. `overview` bundle
 */
export function getRequestedAssetEntries(
  state: BundleRequestState,
  index: AtlasIndex,
  options?: RequestedBundlesOptions,
): readonly SizedAssetManifestEntry[] {
  const defaultRegionIds = options?.defaultRegionIds ?? DEFAULT_UNSCOPED_REGION_IDS;
  const scope = buildBundleRequestScope(state, index, defaultRegionIds);

  const ranked: { readonly entry: SizedAssetManifestEntry; readonly priority: number }[] = [];
  for (const entry of index.manifest.assets) {
    const classification = classifyAssetEntry(entry, scope, index);
    if (classification.requested) {
      ranked.push({ entry, priority: classification.priority });
    }
  }

  ranked.sort((a, b) => {
    const pDiff = a.priority - b.priority;
    if (pDiff !== 0) return pDiff;
    return compareAscii(a.entry.id, b.entry.id);
  });

  return ranked.map((item) => item.entry);
}

/** Creates an empty LRU mounted-bundle cache. */
export function createMountedBundleCache(): MountedBundleCache {
  return { entries: [], tick: 0 };
}

/**
 * Updates the mounted-bundle LRU cache for the latest requested entries while
 * keeping recently used inactive bundles mounted up to `byteCap` total bytes.
 *
 * Currently requested entries are never evicted, even if they alone exceed `byteCap`.
 * Inactive cached entries are evicted least-recently-used first until total mounted
 * bytes are within `byteCap`.
 */
export function reconcileMountedBundles(
  cache: MountedBundleCache,
  requestedEntries: readonly SizedAssetManifestEntry[],
  byteCap: number = DEFAULT_MOUNTED_BUNDLE_BYTE_CAP,
): ReconcileMountedBundlesResult {
  const safeCap =
    Number.isFinite(byteCap) && byteCap >= 0 ? byteCap : DEFAULT_MOUNTED_BUNDLE_BYTE_CAP;
  const nextTick = cache.tick + 1;

  const requestedIds = new Set<Id>();
  const activeItems: MountedBundleCacheEntry[] = [];
  let totalBytes = 0;

  for (const entry of requestedEntries) {
    if (requestedIds.has(entry.id)) continue;
    requestedIds.add(entry.id);
    activeItems.push({ entry, lastUsedAt: nextTick });
    totalBytes += getAssetEntryBytes(entry);
  }

  const inactiveItems: MountedBundleCacheEntry[] = [];
  for (const item of cache.entries) {
    if (requestedIds.has(item.entry.id)) continue;
    inactiveItems.push(item);
    totalBytes += getAssetEntryBytes(item.entry);
  }

  // Most recently used first; oldest entries sit at the tail for eviction.
  inactiveItems.sort((a, b) => {
    if (b.lastUsedAt !== a.lastUsedAt) return b.lastUsedAt - a.lastUsedAt;
    return compareAscii(a.entry.id, b.entry.id);
  });

  const evictedEntries: SizedAssetManifestEntry[] = [];
  while (inactiveItems.length > 0 && totalBytes > safeCap) {
    const evicted = inactiveItems.pop();
    if (!evicted) break;
    totalBytes -= getAssetEntryBytes(evicted.entry);
    evictedEntries.push(evicted.entry);
  }

  const nextEntries: readonly MountedBundleCacheEntry[] = [...activeItems, ...inactiveItems];

  return {
    cache: {
      entries: nextEntries,
      tick: nextTick,
    },
    mountedEntries: nextEntries.map((item) => item.entry),
    evictedEntries,
    totalBytes,
  };
}

/**
 * Reconciles an asynchronous asset load completion against the latest requested set.
 * Returns `false` if the bundle is no longer in the requested set (e.g. user toggled
 * the system off or switched regions while the GLB was still in flight) so stale
 * completions cannot resurrect hidden systems or steal focus.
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
