import type { AtlasIndex, Id } from './anatomy/index';

export interface UrlStateInput {
  readonly regionId: Id | null;
  readonly activeSystemIds: readonly Id[];
  readonly selectedId: Id | null;
}

export interface ParsedUrlState {
  readonly regionId: Id | null;
  readonly activeSystemIds: readonly Id[];
  readonly selectedId: Id | null;
  readonly wasNormalized: boolean;
}

const ALLOWED_PARAMS = new Set(['region', 'systems', 'structure']);

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function extractQueryString(input: string): string {
  const hashIdx = input.indexOf('#');
  const withoutHash = hashIdx >= 0 ? input.slice(0, hashIdx) : input;
  const qIdx = withoutHash.indexOf('?');
  if (qIdx >= 0) {
    return withoutHash.slice(qIdx + 1);
  }
  return withoutHash;
}

/**
 * Parses `?region=&systems=&structure=` against a validated AtlasIndex.
 * Drops unknown or disabled IDs, sorts systems deterministically, and defaults
 * empty systems to the first enabled system (ordered by `order`, tie-break `id`).
 */
export function parseUrlState(search: string, index: AtlasIndex): ParsedUrlState {
  const query = extractQueryString(search);
  const params = new URLSearchParams(query);
  let wasNormalized = false;

  for (const key of params.keys()) {
    if (!ALLOWED_PARAMS.has(key)) {
      wasNormalized = true;
    }
  }

  // Region
  let regionId: Id | null = null;
  const rawRegion = params.get('region');
  if (rawRegion !== null) {
    const trimmed = rawRegion.trim();
    if (trimmed.length === 0) {
      wasNormalized = true;
    } else if (index.regions.regionsById.has(trimmed)) {
      regionId = trimmed;
    } else {
      wasNormalized = true;
    }
  }

  // Systems (only enabled systems are accepted)
  const enabledSet = new Set<Id>(index.enabledSystems.map((s) => s.id));
  const rawSystems = params.get('systems');
  const validSystems: Id[] = [];
  const seenSystems = new Set<Id>();

  if (rawSystems !== null) {
    const parts = rawSystems.split(',');
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.length === 0) {
        wasNormalized = true;
        continue;
      }
      if (!enabledSet.has(trimmed)) {
        wasNormalized = true;
        continue;
      }
      if (seenSystems.has(trimmed)) {
        wasNormalized = true;
        continue;
      }
      seenSystems.add(trimmed);
      validSystems.push(trimmed);
    }
    const sorted = validSystems.slice().sort(compareAscii);
    if (sorted.join(',') !== validSystems.join(',')) {
      wasNormalized = true;
    }
    validSystems.length = 0;
    validSystems.push(...sorted);
  }

  if (validSystems.length === 0 && index.enabledSystems.length > 0) {
    const first = index.enabledSystems[0];
    if (first) {
      validSystems.push(first.id);
    }
    if (rawSystems !== null) {
      wasNormalized = true;
    }
  }

  // Structure
  let selectedId: Id | null = null;
  const rawStructure = params.get('structure');
  if (rawStructure !== null) {
    const trimmed = rawStructure.trim();
    if (trimmed.length === 0) {
      wasNormalized = true;
    } else if (index.structuresById.has(trimmed)) {
      selectedId = trimmed;
    } else {
      wasNormalized = true;
    }
  }

  return {
    regionId,
    activeSystemIds: validSystems,
    selectedId,
    wasNormalized,
  };
}

/**
 * Serializes atlas selection state into `?region=&systems=&structure=` using
 * URLSearchParams, preserving `basePath` when provided and sorting system IDs.
 */
export function serializeUrlState(state: UrlStateInput, basePath?: string): string {
  const params = new URLSearchParams();

  if (state.regionId !== null && state.regionId.trim().length > 0) {
    params.set('region', state.regionId.trim());
  }

  if (state.activeSystemIds.length > 0) {
    const uniqueSorted = Array.from(
      new Set(state.activeSystemIds.map((id) => id.trim()).filter((id) => id.length > 0)),
    ).sort(compareAscii);
    if (uniqueSorted.length > 0) {
      params.set('systems', uniqueSorted.join(','));
    }
  }

  if (state.selectedId !== null && state.selectedId.trim().length > 0) {
    params.set('structure', state.selectedId.trim());
  }

  const queryString = params.toString();

  if (basePath !== undefined) {
    const cleanBase = basePath.replace(/\?.*$/, '');
    return queryString.length > 0 ? `${cleanBase}?${queryString}` : cleanBase;
  }

  return queryString.length > 0 ? `?${queryString}` : '';
}
