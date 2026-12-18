import {
  isPublished,
  type AnatomicalStructure,
  type AssetManifest,
  type AtlasData,
  type Concept,
  type Id,
  type MeshBinding,
  type ViewerBinding,
  type Relationship,
  type Source,
  type SystemDef,
} from './schema';
import { EDGE_RULES } from './rules';
import { buildRegionIndex, type RegionIndex } from './regions';
import { buildGraph, type Graph } from './graph';
import { buildSearchIndex, type SearchIndex } from './search';

export interface AtlasIndex {
  readonly sourcesById: ReadonlyMap<Id, Source>;
  readonly systems: readonly SystemDef[];
  readonly enabledSystems: readonly SystemDef[];
  readonly systemsById: ReadonlyMap<Id, SystemDef>;
  readonly conceptsById: ReadonlyMap<Id, Concept>;
  readonly structures: readonly AnatomicalStructure[];
  readonly structuresById: ReadonlyMap<Id, AnatomicalStructure>;
  readonly relationships: readonly Relationship[];
  readonly relationshipsById: ReadonlyMap<Id, Relationship>;
  readonly regions: RegionIndex;
  readonly graph: Graph;
  readonly searchIndex: SearchIndex;
  readonly manifest: AssetManifest;
  readonly bindingsByStructureId: ReadonlyMap<Id, readonly ViewerBinding[]>;
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareSystemDefs(a: SystemDef, b: SystemDef): number {
  if (a.order !== b.order) return a.order - b.order;
  return compareAscii(a.id, b.id);
}

/**
 * Expands a list of system IDs through any `includes` definitions
 * (e.g. `cardiovascular` expands to `cardiovascular`, `arterial`, `venous`).
 */
export function expandSystemIds(
  systemIds: Iterable<Id>,
  systemsById: ReadonlyMap<Id, SystemDef>,
): ReadonlySet<Id> {
  const expanded = new Set<Id>();
  const visit = (id: Id, stack: Set<Id>): void => {
    if (expanded.has(id) || stack.has(id)) return;
    expanded.add(id);
    const def = systemsById.get(id);
    if (!def?.includes) return;
    stack.add(id);
    for (const childId of def.includes) {
      visit(childId, stack);
    }
    stack.delete(id);
  };
  for (const id of systemIds) {
    visit(id, new Set());
  }
  return expanded;
}

/**
 * Returns true if the structure belongs to any system covered by `activeSystemIds`
 * (including composite systems via `SystemDef.includes`).
 */
export function structureMatchesActiveSystems(
  structure: AnatomicalStructure,
  activeSystemIds: Iterable<Id>,
  systemsById: ReadonlyMap<Id, SystemDef>,
): boolean {
  const expanded = expandSystemIds(activeSystemIds, systemsById);
  for (const sysId of structure.systems) {
    if (expanded.has(sysId)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns the first enabled system (ordered by `order`, tie-break `id`) that
 * exposes the given structure, preferring directly assigned enabled systems first
 * before composite systems.
 */
export function getFirstEnabledSystemForStructure(
  structure: AnatomicalStructure,
  index: Pick<AtlasIndex, 'enabledSystems' | 'systemsById'>,
): Id | null {
  const assigned = new Set<Id>(structure.systems);
  for (const sys of index.enabledSystems) {
    if (assigned.has(sys.id)) {
      return sys.id;
    }
  }
  for (const sys of index.enabledSystems) {
    if (sys.includes) {
      const covered = expandSystemIds([sys.id], index.systemsById);
      for (const sId of assigned) {
        if (covered.has(sId)) {
          return sys.id;
        }
      }
    }
  }
  return null;
}

/**
 * Builds the published read-only runtime index from validated AtlasData.
 * Filters out all `draft` records, structures without any enabled system,
 * and relationships whose endpoints are not published.
 */
export function buildAtlasIndex(data: AtlasData): AtlasIndex {
  const sourcesById = new Map<Id, Source>();
  for (const src of data.sources) {
    sourcesById.set(src.id, src);
  }

  const systems = data.systems.slice().sort(compareSystemDefs);
  const systemsById = new Map<Id, SystemDef>();
  for (const sys of systems) {
    systemsById.set(sys.id, sys);
  }
  const enabledSystems = systems.filter((s) => s.enabled);
  const enabledExpandedIds = expandSystemIds(
    enabledSystems.map((s) => s.id),
    systemsById,
  );

  // Published concepts
  const conceptsById = new Map<Id, Concept>();
  for (const concept of data.concepts) {
    if (isPublished(concept.verification)) {
      conceptsById.set(concept.id, concept);
    }
  }

  // Published structures (non-draft, published concept, at least one enabled system)
  const structures: AnatomicalStructure[] = [];
  const structuresById = new Map<Id, AnatomicalStructure>();
  for (const structure of data.structures) {
    if (!isPublished(structure.verification)) continue;
    if (!conceptsById.has(structure.conceptId)) continue;
    const hasEnabled = structure.systems.some((sysId) => enabledExpandedIds.has(sysId));
    if (!hasEnabled) continue;
    structures.push(structure);
    structuresById.set(structure.id, structure);
  }
  structures.sort((a, b) => compareAscii(a.id, b.id));

  const publishedStructureIds = new Set<Id>(structuresById.keys());
  const regions = buildRegionIndex(data.regions, publishedStructureIds);

  // Published relationships (non-draft, both endpoints published)
  const relationships: Relationship[] = [];
  const relationshipsById = new Map<Id, Relationship>();
  for (const rel of data.relationships) {
    if (!isPublished(rel.verification)) continue;
    if (!structuresById.has(rel.from)) continue;
    const rule = EDGE_RULES[rel.type];
    const toIsPublished =
      structuresById.has(rel.to) ||
      (rule.allowsRegionTarget && regions.regionsById.has(rel.to));
    if (!toIsPublished) continue;
    relationships.push(rel);
    relationshipsById.set(rel.id, rel);
  }
  relationships.sort((a, b) => compareAscii(a.id, b.id));

  // Graph node set includes all published structures plus any published regions
  // referenced as targets of spatial `passes_through` edges.
  const graphNodeIds = new Set<Id>(publishedStructureIds);
  for (const regionId of regions.regionsById.keys()) {
    graphNodeIds.add(regionId);
  }
  const graph = buildGraph(graphNodeIds, relationships);
  const searchIndex = buildSearchIndex(structures, conceptsById, enabledSystems, regions);

  // Published manifest assets and mesh bindings
  const publishedAssets = data.manifest.assets.filter((a) => isPublished(a.verification));
  const publishedAssetIds = new Set<Id>(publishedAssets.map((a) => a.id));
  const bindingsMutable = new Map<Id, MeshBinding[]>();
  for (const binding of data.bindings) {
    if (!isPublished(binding.verification)) continue;
    if (!structuresById.has(binding.structureId)) continue;
    if (!publishedAssetIds.has(binding.assetId)) continue;
    const list = bindingsMutable.get(binding.structureId);
    if (list) {
      list.push(binding);
    } else {
      bindingsMutable.set(binding.structureId, [binding]);
    }
  }
  const bindingsByStructureId = new Map<Id, readonly ViewerBinding[]>();
  for (const [sId, list] of bindingsMutable.entries()) {
    list.sort((a, b) => compareAscii(a.nodeName, b.nodeName));
    bindingsByStructureId.set(sId, list);
  }

  return {
    sourcesById,
    systems,
    enabledSystems,
    systemsById,
    conceptsById,
    structures,
    structuresById,
    relationships,
    relationshipsById,
    regions,
    graph,
    searchIndex,
    manifest: { assets: publishedAssets },
    bindingsByStructureId,
  };
}

export * from './schema';
export * from './rules';
export * from './validate';
export * from './regions';
export * from './graph';
export * from './details';
export * from './search';
export * from './references';
