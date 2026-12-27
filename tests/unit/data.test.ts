import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  validateAtlas,
  validateBindings,
  type AtlasData,
  type GeometryInventory,
} from '@/lib/anatomy/index';

import sourcesJson from '@/data/sources.json';
import conceptsJson from '@/data/concepts.json';
import structuresJson from '@/data/structures.json';
import relationshipsJson from '@/data/relationships.json';
import regionsJson from '@/data/regions.json';
import systemsJson from '@/data/systems.json';
import manifestJson from '@/data/assets-manifest.json';
import bindingsJson from '@/data/mesh-bindings.json';
import { ORGAN_COLORS } from '@/viewer/organColors';

import syntheticAtlasJson from '../fixtures/synthetic-atlas.json';
import syntheticInventoryJson from '../fixtures/synthetic-inventory.json';

function cloneFixture(): Record<string, unknown> {
  return structuredClone(syntheticAtlasJson) as Record<string, unknown>;
}

function cloneInventory(): GeometryInventory {
  return structuredClone(syntheticInventoryJson) as unknown as GeometryInventory;
}

describe('src/data real JSON validation', () => {
  it('validates real src/data collections with zero violations', () => {
    const realData = {
      sources: sourcesJson.sources,
      concepts: conceptsJson.concepts,
      structures: structuresJson.structures,
      relationships: relationshipsJson.relationships,
      regions: regionsJson.regions,
      systems: systemsJson.systems,
      manifest: manifestJson,
      bindings: bindingsJson.bindings,
    };

    const issues = validateAtlas(realData);
    expect(issues).toEqual([]);
  });

  it('defines all 14 systems with expected enabled flags, cardiovascular includes, and CSS tokens', () => {
    expect(systemsJson.systems).toHaveLength(14);

    const enabledIds = systemsJson.systems.filter((s) => s.enabled).map((s) => s.id);
    expect(enabledIds).toEqual([
      'nervous',
      'arterial',
      'venous',
      'cardiovascular',
      'skeletal',
      'muscular',
      'digestive',
      'respiratory',
      'lymphatic',
      'urinary',
      'endocrine',
      'reproductive',
    ]);

    const cardio = systemsJson.systems.find((s) => s.id === 'cardiovascular');
    expect(cardio?.includes).toEqual(['arterial', 'venous']);

    const tokensCss = readFileSync(
      resolve(process.cwd(), 'src/styles/tokens.css'),
      'utf8',
    );
    for (const sys of systemsJson.systems) {
      expect(tokensCss).toContain(`${sys.colorToken}:`);
    }
  });
});

describe('validateAtlas on synthetic fixture and single-mutation rejections', () => {
  it('accepts the clean synthetic fixture with zero violations', () => {
    expect(validateAtlas(syntheticAtlasJson)).toEqual([]);
  });

  it('rejects unknown top-level and record keys', () => {
    const d1 = cloneFixture();
    d1['unexpectedRootKey'] = 123;
    expect(validateAtlas(d1).some((i) => i.field === 'unexpectedRootKey')).toBe(true);

    const d2 = cloneFixture() as unknown as { concepts: Record<string, unknown>[] };
    d2.concepts[0]!['extraField'] = 'nope';
    expect(validateAtlas(d2).some((i) => i.field === 'extraField')).toBe(true);

    // Kind-specific prose field on wrong kind (action on nerve)
    const d3 = cloneFixture() as unknown as {
      concepts: { description: Record<string, unknown> }[];
    };
    d3.concepts[0]!.description['action'] = [
      { value: 'Wrong field', sources: [{ sourceId: 'test_source_primary', locator: 'p1' }] },
    ];
    expect(validateAtlas(d3).some((i) => i.field === 'description.action')).toBe(true);
  });

  it('accepts clinical and variations prose on every kind and course on nerve, artery, and vein', () => {
    const claim = (text: string) => [
      { value: text, sources: [{ sourceId: 'test_source_primary', locator: 'Section X' }] },
    ];

    const d = cloneFixture() as unknown as {
      concepts: { id: string; description: Record<string, unknown> }[];
    };
    for (const concept of d.concepts) {
      concept.description['clinical'] = claim(`Clinical note for ${concept.id}.`);
      concept.description['variations'] = claim(`Variation note for ${concept.id}.`);
      const kind = concept.description['kind'];
      if (kind === 'artery' || kind === 'vein') {
        concept.description['course'] = claim(`Course note for ${concept.id}.`);
      }
    }
    expect(validateAtlas(d)).toEqual([]);

    // `course` remains rejected on non-neurovascular kinds (e.g. bone)
    const dBadCourse = cloneFixture() as unknown as {
      concepts: { id: string; description: Record<string, unknown> }[];
    };
    const boneConcept = dBadCourse.concepts.find((c) => c.description['kind'] === 'bone')!;
    boneConcept.description['course'] = claim('Invalid course on bone.');
    expect(
      validateAtlas(dBadCourse).some(
        (i) => i.recordId === boneConcept.id && i.field === 'description.course',
      ),
    ).toBe(true);

    // Empty prose array for clinical / variations is rejected
    const dEmptyClinical = cloneFixture() as unknown as {
      concepts: { id: string; description: Record<string, unknown> }[];
    };
    dEmptyClinical.concepts[0]!.description['clinical'] = [];
    expect(
      validateAtlas(dEmptyClinical).some((i) => i.field === 'description.clinical'),
    ).toBe(true);
  });

  it('rejects duplicate IDs across collections', () => {
    const d = cloneFixture() as unknown as { sources: { id: string }[] };
    d.sources.push(structuredClone(d.sources[0]!));
    expect(
      validateAtlas(d).some((i) => i.file === 'sources.json' && /Duplicate/.test(i.reason)),
    ).toBe(true);
  });

  it('rejects dangling references', () => {
    const d1 = cloneFixture() as unknown as { structures: { conceptId: string }[] };
    d1.structures[0]!.conceptId = 'missing_concept';
    expect(
      validateAtlas(d1).some(
        (i) => i.field === 'conceptId' && /Dangling/.test(i.reason),
      ),
    ).toBe(true);

    const d2 = cloneFixture() as unknown as {
      relationships: { to: string }[];
    };
    d2.relationships[0]!.to = 'missing_target_right';
    expect(
      validateAtlas(d2).some((i) => i.field === 'to' && /Dangling/.test(i.reason)),
    ).toBe(true);

    const d3 = cloneFixture() as unknown as {
      concepts: { name: { sources: { sourceId: string }[] } }[];
    };
    d3.concepts[0]!.name.sources[0]!.sourceId = 'missing_source';
    expect(
      validateAtlas(d3).some((i) => /Dangling source/.test(i.reason)),
    ).toBe(true);
  });

  it('enforces slug rules and matching side suffix', () => {
    const d1 = cloneFixture() as unknown as { sources: { id: string }[] };
    d1.sources[0]!.id = 'Bad-Slug__Name';
    expect(validateAtlas(d1).some((i) => i.file === 'sources.json' && i.field === 'id')).toBe(
      true,
    );

    const d2 = cloneFixture() as unknown as {
      structures: { id: string; side: string }[];
    };
    d2.structures[1]!.side = 'right'; // id is test_nerve_a_left
    expect(
      validateAtlas(d2).some(
        (i) => i.file === 'structures.json' && i.recordId === 'test_nerve_a_left',
      ),
    ).toBe(true);

    const d3 = cloneFixture() as unknown as { regions: { id: string; side: string }[] };
    d3.regions[3]!.side = 'right'; // id is test_region_limb_left
    expect(
      validateAtlas(d3).some(
        (i) => i.file === 'regions.json' && /contradicts side/.test(i.reason),
      ),
    ).toBe(true);
  });

  it('rejects disallowed kind pairs across edge types', () => {
    const d1 = cloneFixture() as unknown as {
      relationships: { id: string; type: string; from: string; to: string; sources: unknown[]; verification: unknown }[];
    };
    d1.relationships.push({
      id: 'rel_bad_kind_pair',
      type: 'innervates',
      from: 'test_artery_a_right',
      to: 'test_muscle_a_right',
      sources: [{ sourceId: 'test_source_primary', locator: 'Bad' }],
      verification: { status: 'ai_source_checked', model: 'm', checkedOn: '2026-12-17' },
    });
    expect(
      validateAtlas(d1).some(
        (i) => i.recordId === 'rel_bad_kind_pair' && /Disallowed kind pair/.test(i.reason),
      ),
    ).toBe(true);

    // Vein cannot `drains` another vein (must use `drains_into`)
    const d2 = cloneFixture() as unknown as {
      relationships: { id: string; type: string; from: string; to: string; sources: unknown[]; verification: unknown }[];
    };
    d2.relationships.push({
      id: 'rel_bad_vein_drains_vein',
      type: 'drains',
      from: 'test_vein_a_right',
      to: 'test_vein_c_right',
      sources: [{ sourceId: 'test_source_primary', locator: 'Bad' }],
      verification: { status: 'ai_source_checked', model: 'm', checkedOn: '2026-12-17' },
    });
    expect(
      validateAtlas(d2).some(
        (i) =>
          i.recordId === 'rel_bad_vein_drains_vein' && /Disallowed kind pair/.test(i.reason),
      ),
    ).toBe(true);
  });

  it('rejects self edges, duplicate triples, and mirrored symmetric duplicates', () => {
    const dSelf = cloneFixture() as unknown as {
      relationships: Record<string, unknown>[];
    };
    dSelf.relationships.push({
      id: 'rel_self',
      type: 'adjacent_to',
      from: 'test_nerve_a_right',
      to: 'test_nerve_a_right',
      sources: [{ sourceId: 'test_source_primary', locator: 'Self' }],
      verification: { status: 'ai_source_checked', model: 'm', checkedOn: '2026-12-17' },
    });
    expect(validateAtlas(dSelf).some((i) => /Self edge/.test(i.reason))).toBe(true);

    const dDup = cloneFixture() as unknown as {
      relationships: Record<string, unknown>[];
    };
    dDup.relationships.push({
      ...structuredClone(dDup.relationships[0]!),
      id: 'rel_dup_triple',
    });
    expect(validateAtlas(dDup).some((i) => /Duplicate relationship triple/.test(i.reason))).toBe(
      true,
    );

    const dSym = cloneFixture() as unknown as {
      relationships: Record<string, unknown>[];
    };
    dSym.relationships.push({
      id: 'rel_mirrored_sym',
      type: 'articulates_with',
      from: 'test_bone_b_right',
      to: 'test_bone_a_right',
      sources: [{ sourceId: 'test_source_primary', locator: 'Mirror' }],
      verification: { status: 'ai_source_checked', model: 'm', checkedOn: '2026-12-17' },
    });
    expect(
      validateAtlas(dSym).some((i) => /Duplicate symmetric relationship/.test(i.reason)),
    ).toBe(true);
  });

  it('rejects opposite-side paired edges unless crossesMidline: true with sources', () => {
    const dReject = cloneFixture() as unknown as {
      relationships: Record<string, unknown>[];
    };
    dReject.relationships.push({
      id: 'rel_cross_forbidden',
      type: 'innervates',
      from: 'test_nerve_a_right',
      to: 'test_muscle_a_left',
      sources: [{ sourceId: 'test_source_primary', locator: 'Cross' }],
      verification: { status: 'ai_source_checked', model: 'm', checkedOn: '2026-12-17' },
    });
    expect(
      validateAtlas(dReject).some(
        (i) => i.recordId === 'rel_cross_forbidden' && /crossesMidline/.test(i.reason),
      ),
    ).toBe(true);

    const dAllow = cloneFixture() as unknown as {
      relationships: Record<string, unknown>[];
    };
    dAllow.relationships.push({
      id: 'rel_cross_allowed',
      type: 'innervates',
      from: 'test_nerve_a_right',
      to: 'test_muscle_a_left',
      crossesMidline: true,
      sources: [{ sourceId: 'test_source_primary', locator: 'Cross cited' }],
      verification: { status: 'ai_source_checked', model: 'm', checkedOn: '2026-12-17' },
    });
    expect(validateAtlas(dAllow)).toEqual([]);
  });

  it('rejects incomplete sources and claims with zero sources', () => {
    const dSrc = cloneFixture() as unknown as {
      sources: Record<string, unknown>[];
    };
    delete dSrc.sources[0]!['url'];
    expect(
      validateAtlas(dSrc).some((i) => i.field === 'url|doi|isbn'),
    ).toBe(true);

    const dClaim = cloneFixture() as unknown as {
      concepts: { name: { sources: unknown[] } }[];
    };
    dClaim.concepts[0]!.name.sources = [];
    expect(
      validateAtlas(dClaim).some((i) => i.field === 'name.sources'),
    ).toBe(true);
  });

  it('rejects region parent cycles and part_of cycles', () => {
    const dRegCycle = cloneFixture() as unknown as {
      regions: { id: string; parentId?: string }[];
    };
    dRegCycle.regions[0]!.parentId = 'test_region_upper_right';
    expect(
      validateAtlas(dRegCycle).some((i) => /Region parent cycle/.test(i.reason)),
    ).toBe(true);

    const dPartCycle = cloneFixture() as unknown as {
      relationships: Record<string, unknown>[];
    };
    dPartCycle.relationships.push(
      {
        id: 'rel_part_1',
        type: 'part_of',
        from: 'test_bone_a_right',
        to: 'test_bone_b_right',
        sources: [{ sourceId: 'test_source_primary', locator: 'P1' }],
        verification: { status: 'ai_source_checked', model: 'm', checkedOn: '2026-12-17' },
      },
      {
        id: 'rel_part_2',
        type: 'part_of',
        from: 'test_bone_b_right',
        to: 'test_bone_a_right',
        sources: [{ sourceId: 'test_source_primary', locator: 'P2' }],
        verification: { status: 'ai_source_checked', model: 'm', checkedOn: '2026-12-17' },
      },
    );
    expect(
      validateAtlas(dPartCycle).some((i) => /part_of cycle/.test(i.reason)),
    ).toBe(true);
  });

  it('rejects published structures with no enabled system', () => {
    const d = cloneFixture() as unknown as {
      structures: { id: string; systems: string[] }[];
    };
    const target = d.structures.find((s) => s.id === 'test_nerve_b_right')!;
    target.systems = ['lymphatic']; // disabled
    expect(
      validateAtlas(d).some(
        (i) =>
          i.recordId === 'test_nerve_b_right' && /at least one enabled system/.test(i.reason),
      ),
    ).toBe(true);
  });

  it('validates RegionProxy geometry descriptors', () => {
    const d = cloneFixture() as unknown as {
      regionProxies: Record<string, unknown>[];
    };
    d.regionProxies[0]!['radius'] = -0.1;
    expect(
      validateAtlas(d).some((i) => i.file === 'region-proxies.json' && i.field === 'radius'),
    ).toBe(true);

    const { regionId, side } = d.regionProxies[0]!;
    const zoneIssues = (zone: Record<string, unknown>) => {
      d.regionProxies[0] = { regionId, side, ...zone };
      return validateAtlas(d).filter((i) => i.file === 'region-proxies.json').map((i) => i.field);
    };
    expect(zoneIssues({ kind: 'ellipsoid', center: [0, 1, 0], radii: [0.1, 0.2, 0.1] })).toEqual([]);
    expect(zoneIssues({ kind: 'ellipsoid', center: [0, 1], radii: [0.1, 0, 0.1] })).toEqual(['center', 'radii']);
    expect(zoneIssues({ kind: 'ellipsoid', center: [0, 1, 0], radii: [0.1, 0.2, 0.1], radius: 1 })).toEqual(['radius']);
    expect(zoneIssues({ kind: 'box' })).toContain('kind');
  });
});

describe('validateBindings with synthetic geometry inventory', () => {
  it('passes when inventory matches manifest, bindings, structures, and regions', () => {
    const data = syntheticAtlasJson as unknown as AtlasData;
    expect(validateBindings(data, cloneInventory())).toEqual([]);
  });

  it('rejects sha256 mismatch, mismatched extras, unexpected mesh, and missing node', () => {
    const data = syntheticAtlasJson as unknown as AtlasData;

    const invHash = cloneInventory() as unknown as { sha256: string }[];
    invHash[0]!.sha256 = 'f'.repeat(64);
    expect(
      validateBindings(data, invHash as unknown as GeometryInventory).some(
        (i) => i.field === 'sha256',
      ),
    ).toBe(true);

    const invExtras = cloneInventory() as unknown as {
      nodes: { extras: { structureId: string } }[];
    }[];
    invExtras[0]!.nodes[0]!.extras.structureId = 'test_nerve_a_left';
    expect(
      validateBindings(data, invExtras as unknown as GeometryInventory).some(
        (i) => i.field === 'extras.structureId',
      ),
    ).toBe(true);

    const invExtraMesh = cloneInventory() as unknown as {
      nodes: Record<string, unknown>[];
    }[];
    invExtraMesh[0]!.nodes.push({
      nodeName: 's__rogue_mesh__0',
      extras: { structureId: 'rogue_mesh' },
      bounds: { min: [0, 0, 0], max: [1, 1, 1] },
    });
    expect(
      validateBindings(data, invExtraMesh as unknown as GeometryInventory).some((i) =>
        /Unexpected unbound mesh/.test(i.reason),
      ),
    ).toBe(true);

    const invMissingNode = cloneInventory() as unknown as { nodes: unknown[] }[];
    invMissingNode[0]!.nodes.pop();
    expect(
      validateBindings(data, invMissingNode as unknown as GeometryInventory).some((i) =>
        /Missing reachable decoded node/.test(i.reason),
      ),
    ).toBe(true);
  });

  it('rejects bad proxy region names and bound structures with zero bindings', () => {
    const data = syntheticAtlasJson as unknown as AtlasData;
    const invBadProxy = cloneInventory() as unknown as { proxyNodeNames: string[] }[];
    invBadProxy[0]!.proxyNodeNames = ['region__unknown_region_right'];
    expect(
      validateBindings(data, invBadProxy as unknown as GeometryInventory).some((i) =>
        /unknown region/.test(i.reason),
      ),
    ).toBe(true);

    const badData = cloneFixture() as {
      structures: { id: string; geometry: string }[];
    };
    badData.structures.find((s) => s.id === 'test_nerve_b_right')!.geometry = 'bound';
    expect(
      validateBindings(badData as unknown as AtlasData, cloneInventory()).some(
        (i) =>
          i.recordId === 'test_nerve_b_right' && /zero mesh bindings/.test(i.reason),
      ),
    ).toBe(true);
  });
});

describe('source registry hygiene', () => {
  it('registers each publication once (no two source IDs share a URL or DOI)', () => {
    const seen = new Map<string, string>();
    const duplicates: string[] = [];
    for (const source of sourcesJson.sources as readonly { id: string; url?: string; doi?: string }[]) {
      for (const key of [source.url, source.doi && `doi:${source.doi.toLowerCase()}`]) {
        if (!key) continue;
        const previous = seen.get(key);
        if (previous) duplicates.push(`${previous} and ${source.id} share ${key}`);
        else seen.set(key, source.id);
      }
    }
    expect(duplicates).toEqual([]);
  });
});

describe('organ colours', () => {
  it('names only concepts that exist, as six-digit hex colours', () => {
    const ids = new Set(conceptsJson.concepts.map((c) => c.id));
    for (const [id, color] of Object.entries(ORGAN_COLORS)) {
      expect(ids.has(id), id).toBe(true);
      expect(color).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});
