import {
  structureMatchesActiveSystems,
  type AtlasIndex,
  type Id,
} from '@/lib/anatomy/index';
import { getRelatedHits, type AtlasState } from '@/state/atlas';
import { organHidesSelection } from './organCovers';

export type StructureAppearance =
  | 'hidden'
  | 'selected'
  | 'hovered'
  | 'related_direct'
  | 'related_extended'
  | 'region_member'
  | 'normal'
  | 'dimmed'
  | 'ghost'
  | 'see_through';

/** Context opacity below this threshold switches dimmed context into transparent non-pickable ghost mode. */
export const GHOST_OPACITY_THRESHOLD = 0.6;
export const DEFAULT_CONTEXT_OPACITY = 0.85;
/** Ghost opacity while `focusOnly` is active, so deep highlighted structures show through. */
export const FOCUS_ONLY_OPACITY = 0.15;

export interface ResolveAppearanceOptions {
  readonly hoveredId?: Id | null;
  readonly contextOpacity?: number;
  /** Ghosts everything except selected, hovered and related structures, including region members. */
  readonly focusOnly?: boolean;
  readonly relatedDepthById?: ReadonlyMap<Id, number>;
}

/**
 * Builds a map of `structureId -> depth` for all related graph hits (depth > 0)
 * in the current selection and relationship scope. Call once per state change and
 * pass to `resolveAppearance` for O(1) per-structure resolution.
 */
export function buildRelatedDepthMap(
  state: AtlasState,
  index: AtlasIndex,
): ReadonlyMap<Id, number> {
  const map = new Map<Id, number>();
  if (state.selectedId === null) {
    return map;
  }
  const { hits } = getRelatedHits(state, index);
  for (const hit of hits) {
    if (hit.depth > 0 && index.structuresById.has(hit.id)) {
      map.set(hit.id, hit.depth);
    }
  }
  return map;
}

/**
 * Pure appearance resolver per architecture §5:
 * hidden > selected > hovered > related (direct / extended) > region member > dimmed / ghost context.
 *
 * - Structures not in an active system, excluded by isolation, or in `hiddenIds` resolve to `'hidden'`.
 * - Hover preserves `'selected'` styling on the selected structure.
 * - Without an active region, non-highlighted active structures resolve to `'normal'` unless
 *   a selection is active and `contextOpacity < 1` (dimmed at >= 0.6, ghost below 0.6).
 * - With an active region, structures inside the region resolve to `'region_member'` and
 *   structures outside resolve to `'dimmed'` (>= 0.6) or `'ghost'` (< 0.6).
 * - An organ that covers the selected structure is `'see_through'`, whatever the context opacity.
 * - With `focusOnly` and a selection, all remaining context (region members too) is `'ghost'`.
 */
export function resolveAppearance(
  structureId: Id,
  state: AtlasState,
  index: AtlasIndex,
  options?: ResolveAppearanceOptions,
): StructureAppearance {
  const structure = index.structuresById.get(structureId);
  if (!structure) {
    return 'hidden';
  }

  if (!structureMatchesActiveSystems(structure, state.activeSystemIds, index.systemsById)) {
    return 'hidden';
  }

  if (state.isolateIds !== null && !state.isolateIds.includes(structureId)) {
    return 'hidden';
  }

  if (state.hiddenIds.includes(structureId)) {
    return 'hidden';
  }

  if (state.selectedId === structureId) {
    return 'selected';
  }

  const hoveredId = options?.hoveredId ?? null;
  if (hoveredId === structureId) {
    return 'hovered';
  }

  const relatedMap = options?.relatedDepthById ?? buildRelatedDepthMap(state, index);
  const relatedDepth = relatedMap.get(structureId);
  if (relatedDepth !== undefined && relatedDepth > 0) {
    return relatedDepth === 1 ? 'related_direct' : 'related_extended';
  }

  if (options?.focusOnly === true && state.selectedId !== null) {
    return 'ghost';
  }

  if (state.selectedId !== null && organHidesSelection(structureId, state.selectedId, index)) {
    return 'see_through';
  }

  const contextOpacity = options?.contextOpacity ?? 1;

  if (state.regionId !== null) {
    if (index.regions.isStructureInRegion(structureId, state.regionId)) {
      return 'region_member';
    }
    return contextOpacity < GHOST_OPACITY_THRESHOLD ? 'ghost' : 'dimmed';
  }

  if (state.selectedId !== null) {
    if (contextOpacity < GHOST_OPACITY_THRESHOLD) {
      return 'ghost';
    }
    if (contextOpacity < 1) {
      return 'dimmed';
    }
  }

  return 'normal';
}

export function isAppearancePickable(appearance: StructureAppearance): boolean {
  return appearance !== 'hidden' && appearance !== 'ghost' && appearance !== 'see_through';
}
