import {
  buildAtlasIndex,
  type AnatomicalStructure,
  type AssetManifest,
  type AtlasData,
  type AtlasIndex,
  type Concept,
  type MeshBinding,
  type Region,
  type RegionProxy,
  type Relationship,
  type Source,
  type SystemDef,
} from '@/lib/anatomy/index';

import sourcesJson from '@/data/sources.json';
import conceptsJson from '@/data/concepts.json';
import structuresJson from '@/data/structures.json';
import relationshipsJson from '@/data/relationships.json';
import regionsJson from '@/data/regions.json';
import systemsJson from '@/data/systems.json';
import manifestJson from '@/data/assets-manifest.json';
import bindingsJson from '@/data/mesh-bindings.json';
import regionProxiesJson from '@/data/region-proxies.json';

export function loadStaticAtlasData(): AtlasData {
  const regionProxies = (regionProxiesJson.regionProxies ?? []) as unknown as readonly RegionProxy[];
  return {
    sources: (sourcesJson.sources ?? []) as unknown as readonly Source[],
    concepts: (conceptsJson.concepts ?? []) as unknown as readonly Concept[],
    structures: (structuresJson.structures ?? []) as unknown as readonly AnatomicalStructure[],
    relationships: (relationshipsJson.relationships ?? []) as unknown as readonly Relationship[],
    regions: (regionsJson.regions ?? []) as unknown as readonly Region[],
    systems: (systemsJson.systems ?? []) as unknown as readonly SystemDef[],
    manifest: (manifestJson ?? { assets: [] }) as unknown as AssetManifest,
    bindings: (bindingsJson.bindings ?? []) as unknown as readonly MeshBinding[],
    regionProxies,
  };
}

export interface LoadedAtlasBundle {
  readonly data: AtlasData;
  readonly index: AtlasIndex;
  readonly regionProxies: readonly RegionProxy[];
}

export function buildStaticAtlasBundle(): LoadedAtlasBundle {
  const data = loadStaticAtlasData();
  const index = buildAtlasIndex(data);
  return {
    data,
    index,
    regionProxies: data.regionProxies ?? [],
  };
}
