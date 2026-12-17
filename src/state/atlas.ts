import { createStore, type StoreApi } from 'zustand/vanilla';
import { useStore } from 'zustand';
import {
  DEFAULT_MAX_NODES,
  EDGE_TYPES,
  HARD_MAX_DEPTH,
  getFirstEnabledSystemForStructure,
  structureMatchesActiveSystems,
  type AtlasIndex,
  type Direction,
  type EdgeType,
  type Id,
  type Many,
  type TraverseResult,
} from '@/lib/anatomy/index';
import { parseUrlState, type ParsedUrlState } from '@/lib/urlState';

export type RelationScope = 'selected' | 'direct' | 'extended' | 'region';

export const DEFAULT_RELATION_DEPTH = 2;
export const MAX_RELATION_DEPTH = HARD_MAX_DEPTH;

export interface AtlasState {
  readonly regionId: Id | null;
  readonly activeSystemIds: readonly Id[];
  readonly selectedId: Id | null;
  readonly hiddenIds: readonly Id[];
  readonly isolateIds: readonly Id[] | null;
  readonly relationScope: RelationScope;
  readonly relationDepth: number;
}

export interface IsolateOptions {
  readonly includeRelated?: boolean;
}

export interface AtlasActions {
  setRegion(regionId: Id | null): void;
  toggleSystem(systemId: Id): void;
  select(structureId: Id | null): void;
  hide(ids: Id | readonly Id[]): void;
  isolate(ids?: readonly Id[], options?: IsolateOptions): void;
  restore(): void;
  setRelationScope(scope: RelationScope): void;
  setRelationDepth(depth: number): void;
  applyUrlState(search: string): ParsedUrlState;
}

export type AtlasStoreState = AtlasState & AtlasActions;
export type AtlasStore = StoreApi<AtlasStoreState>;

export interface RelatedHitsOptions {
  readonly edgeTypes?: Many<EdgeType>;
  readonly direction?: Direction;
  readonly maxNodes?: number;
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortUniqueIds(ids: Iterable<Id>): readonly Id[] {
  return Array.from(new Set(ids)).sort(compareAscii);
}

function sortSystemIdsByOrder(
  ids: Iterable<Id>,
  index: AtlasIndex,
): readonly Id[] {
  return Array.from(new Set(ids)).sort((a, b) => {
    const defA = index.systemsById.get(a);
    const defB = index.systemsById.get(b);
    const orderA = defA?.order ?? Number.MAX_SAFE_INTEGER;
    const orderB = defB?.order ?? Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    return compareAscii(a, b);
  });
}

function clampRelationDepth(depth: number): number {
  if (!Number.isFinite(depth)) return DEFAULT_RELATION_DEPTH;
  const rounded = Math.trunc(depth);
  if (rounded < 0) return 0;
  if (rounded > MAX_RELATION_DEPTH) return MAX_RELATION_DEPTH;
  return rounded;
}

/**
 * Computes effective visible structure IDs:
 * structures matching any active system (including composite `includes`),
 * intersected with `isolateIds` if active, then subtracting `hiddenIds`.
 */
export function getVisibleStructureIds(
  state: AtlasState,
  index: AtlasIndex,
): readonly Id[] {
  const hiddenSet = new Set<Id>(state.hiddenIds);
  const isolateSet = state.isolateIds !== null ? new Set<Id>(state.isolateIds) : null;
  const visible: Id[] = [];

  for (const structure of index.structures) {
    if (!structureMatchesActiveSystems(structure, state.activeSystemIds, index.systemsById)) {
      continue;
    }
    if (isolateSet !== null && !isolateSet.has(structure.id)) {
      continue;
    }
    if (hiddenSet.has(structure.id)) {
      continue;
    }
    visible.push(structure.id);
  }

  return visible;
}

/**
 * Returns true when a structure is selected while a region is active and the
 * selected structure lies outside that region (panel displays an exception note).
 */
export function isSelectedOutsideRegion(
  state: AtlasState,
  index: AtlasIndex,
): boolean {
  if (state.selectedId === null || state.regionId === null) {
    return false;
  }
  return !index.regions.isStructureInRegion(state.selectedId, state.regionId);
}

/**
 * Derives related graph hits for the current selection and `relationScope`.
 * Traverses the published graph independently of `hiddenIds` so hidden results
 * can be surfaced in the panel with a reveal action.
 */
export function getRelatedHits(
  state: AtlasState,
  index: AtlasIndex,
  options?: RelatedHitsOptions,
): TraverseResult {
  if (state.selectedId === null || !index.structuresById.has(state.selectedId)) {
    return { hits: [], truncated: false };
  }

  if (state.relationScope === 'selected') {
    return {
      hits: [{ id: state.selectedId, depth: 0, path: [] }],
      truncated: false,
    };
  }

  const edgeTypes: Many<EdgeType> =
    options?.edgeTypes ?? (EDGE_TYPES as unknown as Many<EdgeType>);
  const direction: Direction = options?.direction ?? 'both';
  const maxNodes = options?.maxNodes ?? DEFAULT_MAX_NODES;

  if (state.relationScope === 'direct') {
    return index.graph.traverse({
      start: state.selectedId,
      edgeTypes,
      direction,
      maxDepth: 1,
      maxNodes,
    });
  }

  const boundedDepth = clampRelationDepth(state.relationDepth);
  const result = index.graph.traverse({
    start: state.selectedId,
    edgeTypes,
    direction,
    maxDepth: boundedDepth,
    maxNodes,
  });

  if (state.relationScope === 'region' && state.regionId !== null) {
    const activeRegionId = state.regionId;
    const filteredHits = result.hits.filter(
      (hit) =>
        hit.id === state.selectedId ||
        index.regions.isStructureInRegion(hit.id, activeRegionId),
    );
    return { hits: filteredHits, truncated: result.truncated };
  }

  return result;
}

function resolvePickState(
  prev: AtlasState,
  structureId: Id,
  index: AtlasIndex,
): Partial<AtlasState> | null {
  const structure = index.structuresById.get(structureId);
  if (!structure) return null;

  let nextSystems = prev.activeSystemIds;
  if (!structureMatchesActiveSystems(structure, nextSystems, index.systemsById)) {
    const firstEnabled = getFirstEnabledSystemForStructure(structure, index);
    if (firstEnabled !== null) {
      nextSystems = sortSystemIdsByOrder([...nextSystems, firstEnabled], index);
    }
  }

  const nextHidden = prev.hiddenIds.includes(structureId)
    ? prev.hiddenIds.filter((id) => id !== structureId)
    : prev.hiddenIds;

  const nextIsolate =
    prev.isolateIds !== null && !prev.isolateIds.includes(structureId)
      ? null
      : prev.isolateIds;

  return {
    selectedId: structureId,
    activeSystemIds: nextSystems,
    hiddenIds: nextHidden,
    isolateIds: nextIsolate,
  };
}

/**
 * Factory creating a vanilla Zustand store wired to an injected, validated AtlasIndex.
 */
export function createAtlasStore(index: AtlasIndex): AtlasStore {
  const defaultSystemIds: readonly Id[] =
    index.enabledSystems.length > 0 && index.enabledSystems[0]
      ? [index.enabledSystems[0].id]
      : [];

  const enabledSystemSet = new Set<Id>(index.enabledSystems.map((s) => s.id));

  return createStore<AtlasStoreState>((set, get) => ({
    regionId: null,
    activeSystemIds: defaultSystemIds,
    selectedId: null,
    hiddenIds: [],
    isolateIds: null,
    relationScope: 'direct',
    relationDepth: DEFAULT_RELATION_DEPTH,

    setRegion(regionId) {
      if (regionId !== null && !index.regions.regionsById.has(regionId)) {
        return;
      }
      set((state) => {
        const keepSelected =
          state.selectedId !== null &&
          (regionId === null || index.regions.isStructureInRegion(state.selectedId, regionId));

        return {
          regionId,
          hiddenIds: [],
          isolateIds: null,
          selectedId: keepSelected ? state.selectedId : null,
        };
      });
    },

    toggleSystem(systemId) {
      if (!enabledSystemSet.has(systemId)) {
        return;
      }
      set((state) => {
        const isActive = state.activeSystemIds.includes(systemId);
        if (isActive && state.activeSystemIds.length <= 1) {
          // Cannot disable the last active system.
          return state;
        }

        const nextSystems = isActive
          ? state.activeSystemIds.filter((id) => id !== systemId)
          : sortSystemIdsByOrder([...state.activeSystemIds, systemId], index);

        let nextSelected = state.selectedId;
        if (nextSelected !== null) {
          const selectedStructure = index.structuresById.get(nextSelected);
          if (
            !selectedStructure ||
            !structureMatchesActiveSystems(selectedStructure, nextSystems, index.systemsById)
          ) {
            nextSelected = null;
          }
        }

        return {
          activeSystemIds: nextSystems,
          isolateIds: null,
          selectedId: nextSelected,
        };
      });
    },

    select(structureId) {
      if (structureId === null) {
        set({ selectedId: null });
        return;
      }
      set((state) => {
        const patch = resolvePickState(state, structureId, index);
        return patch ?? state;
      });
    },

    hide(ids) {
      const list = Array.isArray(ids) ? ids : [ids];
      const validIds = list.filter((id) => index.structuresById.has(id));
      if (validIds.length === 0) return;

      set((state) => {
        const nextHidden = sortUniqueIds([...state.hiddenIds, ...validIds]);
        const suppressed =
          state.selectedId !== null && nextHidden.includes(state.selectedId);
        return {
          hiddenIds: nextHidden,
          selectedId: suppressed ? null : state.selectedId,
        };
      });
    },

    isolate(ids, options) {
      set((state) => {
        let targetIds: Id[] = [];
        if (ids !== undefined) {
          targetIds = ids.filter((id) => index.structuresById.has(id));
        } else if (state.selectedId !== null) {
          targetIds.push(state.selectedId);
          if (options?.includeRelated) {
            const hiddenSet = new Set<Id>(state.hiddenIds);
            const { hits } = getRelatedHits(state, index);
            for (const hit of hits) {
              if (index.structuresById.has(hit.id) && !hiddenSet.has(hit.id)) {
                targetIds.push(hit.id);
              }
            }
          }
        }

        if (targetIds.length === 0) {
          return state;
        }

        const nextIsolate = sortUniqueIds(targetIds);
        const hiddenSet = new Set<Id>(state.hiddenIds);
        const selectedAllowed =
          state.selectedId !== null &&
          nextIsolate.includes(state.selectedId) &&
          !hiddenSet.has(state.selectedId);

        return {
          isolateIds: nextIsolate,
          selectedId: selectedAllowed ? state.selectedId : null,
        };
      });
    },

    restore() {
      set({
        hiddenIds: [],
        isolateIds: null,
      });
    },

    setRelationScope(scope) {
      set({ relationScope: scope });
    },

    setRelationDepth(depth) {
      set({ relationDepth: clampRelationDepth(depth) });
    },

    applyUrlState(search) {
      const parsed = parseUrlState(search, index);
      const baseState: AtlasState = {
        ...get(),
        regionId: parsed.regionId,
        activeSystemIds: sortSystemIdsByOrder(parsed.activeSystemIds, index),
        selectedId: null,
        hiddenIds: [],
        isolateIds: null,
      };

      if (parsed.selectedId !== null) {
        const pickPatch = resolvePickState(baseState, parsed.selectedId, index);
        if (pickPatch) {
          set({
            regionId: baseState.regionId,
            activeSystemIds: pickPatch.activeSystemIds ?? baseState.activeSystemIds,
            selectedId: pickPatch.selectedId ?? null,
            hiddenIds: pickPatch.hiddenIds ?? [],
            isolateIds: pickPatch.isolateIds ?? null,
          });
          return parsed;
        }
      }

      set({
        regionId: baseState.regionId,
        activeSystemIds: baseState.activeSystemIds,
        selectedId: null,
        hiddenIds: [],
        isolateIds: null,
      });
      return parsed;
    },
  }));
}

/**
 * React hook adapter for reading state from an AtlasStore instance.
 */
export function useAtlasStore<T>(
  store: AtlasStore,
  selector: (state: AtlasStoreState) => T,
): T {
  return useStore(store, selector);
}
