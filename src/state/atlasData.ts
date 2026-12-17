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

interface RegionProxiesFile {
  readonly default?: { readonly proxies?: readonly RegionProxy[] };
  readonly proxies?: readonly RegionProxy[];
}

// Optional eager glob so the app builds cleanly both before and after M02 creates `src/data/region-proxies.json`.
const proxyModules = import.meta.glob<RegionProxiesFile>('../data/region-proxies.json', {
  eager: true,
});

function loadRegionProxies(): readonly RegionProxy[] {
  for (const mod of Object.values(proxyModules)) {
    const list = mod.default?.proxies ?? mod.proxies;
    if (Array.isArray(list)) {
      return list;
    }
  }
  return [];
}

export function loadStaticAtlasData(): AtlasData {
  const regionProxies = loadRegionProxies();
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
