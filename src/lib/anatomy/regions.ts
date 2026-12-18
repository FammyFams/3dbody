import { isPublished, type Id, type ViewerRegion } from './schema';

export interface RegionIndex {
  readonly regions: readonly ViewerRegion[];
  readonly regionsById: ReadonlyMap<Id, ViewerRegion>;
  readonly childrenByParentId: ReadonlyMap<Id, readonly Id[]>;
  getDirectMembers(regionId: Id): ReadonlySet<Id>;
  getExpandedMembers(regionId: Id): ReadonlySet<Id>;
  getRegionsForStructure(structureId: Id): readonly Id[];
  getDirectRegionsForStructure(structureId: Id): readonly Id[];
  getAncestors(regionId: Id): readonly Id[];
  getDescendants(regionId: Id): readonly Id[];
  isStructureInRegion(structureId: Id, regionId: Id): boolean;
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const EMPTY_SET: ReadonlySet<Id> = new Set();

export function buildRegionIndex(
  allRegions: readonly ViewerRegion[],
  publishedStructureIds: ReadonlySet<Id>,
): RegionIndex {
  const publishedRegions = allRegions
    .filter((r) => isPublished(r.verification))
    .slice()
    .sort((a, b) => compareAscii(a.id, b.id));

  const regionsById = new Map<Id, ViewerRegion>();
  for (const region of publishedRegions) {
    regionsById.set(region.id, region);
  }

  // Build parent -> sorted child IDs (only for published parents)
  const childrenMutable = new Map<Id, Id[]>();
  for (const region of publishedRegions) {
    if (region.parentId !== undefined && regionsById.has(region.parentId)) {
      const list = childrenMutable.get(region.parentId);
      if (list) {
        list.push(region.id);
      } else {
        childrenMutable.set(region.parentId, [region.id]);
      }
    }
  }
  const childrenByParentId = new Map<Id, readonly Id[]>();
  for (const [parentId, kids] of childrenMutable.entries()) {
    kids.sort(compareAscii);
    childrenByParentId.set(parentId, kids);
  }

  // Direct published members per region
  const directMembersByRegion = new Map<Id, Set<Id>>();
  const directRegionsByStructureMutable = new Map<Id, Set<Id>>();
  for (const region of publishedRegions) {
    const members = new Set<Id>();
    for (const claim of region.members) {
      if (publishedStructureIds.has(claim.value)) {
        members.add(claim.value);
        let rSet = directRegionsByStructureMutable.get(claim.value);
        if (!rSet) {
          rSet = new Set<Id>();
          directRegionsByStructureMutable.set(claim.value, rSet);
        }
        rSet.add(region.id);
      }
    }
    directMembersByRegion.set(region.id, members);
  }

  // Descendants per region (guarding against any cycle defensively)
  const descendantsCache = new Map<Id, readonly Id[]>();
  const collectDescendants = (regionId: Id, visited: Set<Id>): Id[] => {
    const result: Id[] = [];
    const children = childrenByParentId.get(regionId);
    if (!children) return result;
    for (const childId of children) {
      if (visited.has(childId)) continue;
      visited.add(childId);
      result.push(childId);
      result.push(...collectDescendants(childId, visited));
    }
    return result;
  };

  for (const region of publishedRegions) {
    const desc = collectDescendants(region.id, new Set([region.id]));
    desc.sort(compareAscii);
    descendantsCache.set(region.id, desc);
  }

  // Expanded members per region = union over self + all descendants
  const expandedMembersByRegion = new Map<Id, ReadonlySet<Id>>();
  const reverseRegionsByStructureMutable = new Map<Id, Set<Id>>();

  for (const region of publishedRegions) {
    const expanded = new Set<Id>();
    const own = directMembersByRegion.get(region.id);
    if (own) {
      for (const sId of own) expanded.add(sId);
    }
    const desc = descendantsCache.get(region.id) ?? [];
    for (const descId of desc) {
      const descMembers = directMembersByRegion.get(descId);
      if (descMembers) {
        for (const sId of descMembers) expanded.add(sId);
      }
    }
    expandedMembersByRegion.set(region.id, expanded);

    for (const sId of expanded) {
      let rSet = reverseRegionsByStructureMutable.get(sId);
      if (!rSet) {
        rSet = new Set<Id>();
        reverseRegionsByStructureMutable.set(sId, rSet);
      }
      rSet.add(region.id);
    }
  }

  const reverseRegionsByStructure = new Map<Id, readonly Id[]>();
  for (const [sId, rSet] of reverseRegionsByStructureMutable.entries()) {
    reverseRegionsByStructure.set(sId, Array.from(rSet).sort(compareAscii));
  }

  const directRegionsByStructure = new Map<Id, readonly Id[]>();
  for (const [sId, rSet] of directRegionsByStructureMutable.entries()) {
    directRegionsByStructure.set(sId, Array.from(rSet).sort(compareAscii));
  }

  // Ancestors per region (nearest parent first)
  const ancestorsCache = new Map<Id, readonly Id[]>();
  for (const region of publishedRegions) {
    const ancestors: Id[] = [];
    const seen = new Set<Id>([region.id]);
    let cursor = region.parentId;
    while (cursor !== undefined && regionsById.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor);
      ancestors.push(cursor);
      cursor = regionsById.get(cursor)?.parentId;
    }
    ancestorsCache.set(region.id, ancestors);
  }

  return {
    regions: publishedRegions,
    regionsById,
    childrenByParentId,
    getDirectMembers(regionId: Id): ReadonlySet<Id> {
      return directMembersByRegion.get(regionId) ?? EMPTY_SET;
    },
    getExpandedMembers(regionId: Id): ReadonlySet<Id> {
      return expandedMembersByRegion.get(regionId) ?? EMPTY_SET;
    },
    getRegionsForStructure(structureId: Id): readonly Id[] {
      return reverseRegionsByStructure.get(structureId) ?? [];
    },
    getDirectRegionsForStructure(structureId: Id): readonly Id[] {
      return directRegionsByStructure.get(structureId) ?? [];
    },
    getAncestors(regionId: Id): readonly Id[] {
      return ancestorsCache.get(regionId) ?? [];
    },
    getDescendants(regionId: Id): readonly Id[] {
      return descendantsCache.get(regionId) ?? [];
    },
    isStructureInRegion(structureId: Id, regionId: Id): boolean {
      const members = expandedMembersByRegion.get(regionId);
      return members !== undefined && members.has(structureId);
    },
  };
}
