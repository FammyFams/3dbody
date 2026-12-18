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

export interface StartingBodyPart {
  readonly label: string;
  readonly regionIds: readonly Id[];
}

/**
 * Body parts of the starting view (no region active), in loading order. The first part always loads;
 * each further part is added while the whole view stays within its byte budget.
 */
export const STARTING_BODY_PARTS: readonly StartingBodyPart[] = [
  { label: 'Arms', regionIds: ['upper_limb_left', 'upper_limb_right'] },
  { label: 'Trunk', regionIds: ['trunk'] },
  { label: 'Legs', regionIds: ['lower_limb_left', 'lower_limb_right'] },
  { label: 'Head and neck', regionIds: ['head_and_neck'] },
];

/** Computers: fits the whole body with every system that exists today (about 30 MB). */
export const STARTING_VIEW_BYTE_BUDGET = 32 * 1024 * 1024;
/** Phones have less memory and slower connections: nerves, arteries, veins or bones one at a time. */
export const MOBILE_STARTING_VIEW_BYTE_BUDGET = 8 * 1024 * 1024;

export function startingByteBudget(isMobile: boolean): number {
  return isMobile ? MOBILE_STARTING_VIEW_BYTE_BUDGET : STARTING_VIEW_BYTE_BUDGET;
}

/**
 * Maximum total manifest bytes kept mounted across active + recently used
 * warm-cached bundles (8 MiB). Keeps overview (~1.25 MB) plus several
 * neighbouring regions mounted without flicker while bounding decoded WebGL
 * geometry memory on mobile browsers.
 */
export const DEFAULT_MOUNTED_BUNDLE_BYTE_CAP = 8 * 1024 * 1024;

const ALL_EDGE_TYPES = EDGE_TYPES as unknown as Many<EdgeType>;
const EMPTY_ID_SET: ReadonlySet<Id> = new Set<Id>();

export type BundleRequestState = Pick<
  AtlasState,
  'activeSystemIds' | 'regionId' | 'selectedId'
>;

export interface RequestedBundlesOptions {
  readonly startingParts?: readonly StartingBodyPart[];
  readonly startingByteBudget?: number;
}

export interface MountedBundleCacheEntry {
  readonly entry: AssetManifestEntry;
  /** Monotonic recency counter (higher = more recently requested). */
  readonly lastUsedAt: number;
}

export interface MountedBundleCache {
  readonly entries: readonly MountedBundleCacheEntry[];
  readonly tick: number;
}

export interface ReconcileMountedBundlesResult {
  readonly cache: MountedBundleCache;
  readonly mountedEntries: readonly AssetManifestEntry[];
  readonly evictedEntries: readonly AssetManifestEntry[];
  readonly totalBytes: number;
}

interface BundleRequestScope {
  readonly expandedSystems: ReadonlySet<Id>;
  readonly selectedId: Id | null;
  readonly activeRegionMembers: ReadonlySet<Id>;
  readonly directRelatedIds: ReadonlySet<Id>;
  readonly startingAssetIds: ReadonlySet<Id>;
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Picks the body parts of the starting view that fit the byte budget, and names the ones that do not. */
export function planStartingView(
  state: BundleRequestState,
  index: AtlasIndex,
  options?: RequestedBundlesOptions,
): { readonly assetIds: ReadonlySet<Id>; readonly omittedParts: readonly string[] } {
  const parts = (options?.startingParts ?? STARTING_BODY_PARTS).map(({ label, regionIds }) => ({
    label,
    members: new Set(regionIds.flatMap((id) => [...index.regions.getExpandedMembers(id)])),
  }));
  // A selection that no part contains (a deep link, for example) does not pull the starting view in.
  const inStartingView =
    state.regionId === null &&
    (state.selectedId === null || parts.some((part) => part.members.has(state.selectedId!)));
  if (!inStartingView) return { assetIds: EMPTY_ID_SET, omittedParts: [] };

  const budget = options?.startingByteBudget ?? STARTING_VIEW_BYTE_BUDGET;
  const expandedSystems = expandSystemIds(state.activeSystemIds, index.systemsById);
  const isActive = (id: Id) =>
    index.structuresById.get(id)?.systems.some((systemId) => expandedSystems.has(systemId)) ?? false;
  const assetIds = new Set<Id>();
  const omittedParts: string[] = [];
  let bytes = index.manifest.assets.find((a) => a.id === OVERVIEW_ASSET_ID)?.bytes ?? 0;

  parts.forEach(({ label, members }, i) => {
    const added = index.manifest.assets.filter(
      (a) =>
        a.id !== OVERVIEW_ASSET_ID &&
        !assetIds.has(a.id) &&
        a.structureIds.some((id) => members.has(id) && isActive(id)),
    );
    const addedBytes = added.reduce((sum, a) => sum + a.bytes, 0);
    if (i > 0 && bytes + addedBytes > budget) {
      omittedParts.push(label);
      return;
    }
    bytes += addedBytes;
    for (const a of added) assetIds.add(a.id);
  });
  return { assetIds, omittedParts };
}

function buildBundleRequestScope(
  state: BundleRequestState,
  index: AtlasIndex,
  options?: RequestedBundlesOptions,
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

  return {
    expandedSystems,
    selectedId,
    activeRegionMembers,
    directRelatedIds,
    startingAssetIds: planStartingView(state, index, options).assetIds,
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
  }

  if (matchesSelected) {
    return { requested: true, priority: 0 };
  }
  if (matchesRegion) {
    return { requested: true, priority: 1 };
  }
  if (matchesRelated || scope.startingAssetIds.has(entry.id)) {
    return { requested: true, priority: 2 };
  }
  return { requested: false, priority: 4 };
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
 *   4. No region is active and it belongs to a body part of the starting view that fits the byte
 *      budget (see `planStartingView`).
 */
export function isAssetEntryRequested(
  entry: AssetManifestEntry,
  state: BundleRequestState,
  index: AtlasIndex,
  options?: RequestedBundlesOptions,
): boolean {
  const scope = buildBundleRequestScope(state, index, options);
  return classifyAssetEntry(entry, scope, index).requested;
}

/**
 * Selects and prioritizes the manifest entries to load for the current atlas state.
 * Priority order:
 * 0. Bundle containing the currently selected structure
 * 1. Bundles overlapping the active region
 * 2. Bundles containing directly related structures (or the starting view)
 * 3. `overview` bundle
 */
export function getRequestedAssetEntries(
  state: BundleRequestState,
  index: AtlasIndex,
  options?: RequestedBundlesOptions,
): readonly AssetManifestEntry[] {
  const scope = buildBundleRequestScope(state, index, options);

  const ranked: { readonly entry: AssetManifestEntry; readonly priority: number }[] = [];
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
  requestedEntries: readonly AssetManifestEntry[],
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
    totalBytes += entry.bytes;
  }

  const inactiveItems: MountedBundleCacheEntry[] = [];
  for (const item of cache.entries) {
    if (requestedIds.has(item.entry.id)) continue;
    inactiveItems.push(item);
    totalBytes += item.entry.bytes;
  }

  // Most recently used first; oldest entries sit at the tail for eviction.
  inactiveItems.sort((a, b) => {
    if (b.lastUsedAt !== a.lastUsedAt) return b.lastUsedAt - a.lastUsedAt;
    return compareAscii(a.entry.id, b.entry.id);
  });

  const evictedEntries: AssetManifestEntry[] = [];
  while (inactiveItems.length > 0 && totalBytes > safeCap) {
    const evicted = inactiveItems.pop();
    if (!evicted) break;
    totalBytes -= evicted.entry.bytes;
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
