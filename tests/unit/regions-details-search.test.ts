import { describe, expect, it } from 'vitest';
import {
  buildAtlasIndex,
  getStructureDetails,
  normalizeSearchText,
  searchStructures,
  type AtlasData,
} from '@/lib/anatomy/index';
import syntheticAtlasJson from '../fixtures/synthetic-atlas.json';

function getIndex() {
  return buildAtlasIndex(structuredClone(syntheticAtlasJson) as unknown as AtlasData);
}

describe('regions index (M05/M04)', () => {
  it('expands parent regions by union over descendants and builds reverse index', () => {
    const index = getIndex();

    const directLimb = index.regions.getDirectMembers('test_region_limb_right');
    expect(Array.from(directLimb)).toEqual(['test_bone_a_right']);

    const expandedLimb = index.regions.getExpandedMembers('test_region_limb_right');
    expect(Array.from(expandedLimb).sort()).toEqual([
      'test_artery_a_right',
      'test_bone_a_right',
      'test_muscle_a_right',
      'test_nerve_a_right',
      'test_nerve_b_right',
      'test_vein_a_right',
    ]);
    // Draft child region member (test_nerve_c_right) is excluded
    expect(expandedLimb.has('test_nerve_c_right')).toBe(false);

    // Overlapping membership: test_nerve_a_right is in upper, lower, and parent limb
    expect(index.regions.getRegionsForStructure('test_nerve_a_right')).toEqual([
      'test_region_limb_right',
      'test_region_lower_right',
      'test_region_upper_right',
    ]);
    expect(index.regions.getDirectRegionsForStructure('test_nerve_a_right')).toEqual([
      'test_region_lower_right',
      'test_region_upper_right',
    ]);
    expect(index.regions.getAncestors('test_region_upper_right')).toEqual([
      'test_region_limb_right',
    ]);
    expect(index.regions.getDescendants('test_region_limb_right')).toEqual([
      'test_region_lower_right',
      'test_region_upper_right',
    ]);
  });
});

describe('panel details projections (details.ts)', () => {
  it('projects nerve details with override resolution and muscle-scoped motor links', () => {
    const index = getIndex();

    const nerveA = getStructureDetails('test_nerve_a_right', index);
    expect(nerveA?.kind).toBe('nerve');
    if (nerveA?.kind === 'nerve') {
      // Field-by-field override replaces course while preserving summary and sensory from concept
      expect(nerveA.course?.[0]?.value).toBe('Right-sided synthetic course override.');
      expect(nerveA.sensory?.[0]?.value).toBe('Synthetic sensory zone alpha.');
      expect(nerveA.summary?.[0]?.value).toBe(
        'Synthetic parent trunk used for automated testing.',
      );
      expect(nerveA.branches).toEqual([
        {
          structureId: 'test_nerve_b_right',
          edgeId: 'rel_nerve_b_branches_a',
          relationType: 'branches_from',
          relationLabel: 'gives rise to',
        },
      ]);
      // Motor is scoped to muscles only (test_skin_a_right is excluded)
      expect(nerveA.motor).toEqual([
        {
          structureId: 'test_muscle_a_right',
          edgeId: 'rel_nerve_a_innervates_muscle_a',
          relationType: 'innervates',
          relationLabel: 'innervates',
        },
      ]);
      // No documented origin -> omitted, never empty array
      expect('origin' in nerveA).toBe(false);
    }

    // Nerve C has incoming continues_as -> origin labeled 'continues from'
    const nerveC = getStructureDetails('test_nerve_c_right', index);
    expect(nerveC?.kind).toBe('nerve');
    if (nerveC?.kind === 'nerve') {
      expect(nerveC.origin).toEqual([
        {
          structureId: 'test_nerve_b_right',
          edgeId: 'rel_nerve_b_continues_c',
          relationType: 'continues_as',
          relationLabel: 'continues from',
        },
      ]);
      expect('branches' in nerveC).toBe(false);
      expect('motor' in nerveC).toBe(false);
    }

    // Left nerve A uses concept course (no override) and has no edges -> omits link fields
    const nerveALeft = getStructureDetails('test_nerve_a_left', index);
    expect(nerveALeft?.kind).toBe('nerve');
    if (nerveALeft?.kind === 'nerve') {
      expect(nerveALeft.course?.[0]?.value).toBe(
        'Synthetic course from proximal to distal test zone.',
      );
      expect('motor' in nerveALeft).toBe(false);
      expect('branches' in nerveALeft).toBe(false);
    }
  });

  it('projects artery, vein, muscle, bone, and tendon details with edge IDs', () => {
    const index = getIndex();

    const arteryA = getStructureDetails('test_artery_a_right', index);
    expect(arteryA?.kind).toBe('artery');
    if (arteryA?.kind === 'artery') {
      expect(arteryA.branches?.map((l) => l.structureId)).toEqual(['test_artery_b_right']);
      expect(arteryA.supplies?.map((l) => l.structureId)).toEqual(['test_muscle_a_right']);
    }

    const veinA = getStructureDetails('test_vein_a_right', index);
    expect(veinA?.kind).toBe('vein');
    if (veinA?.kind === 'vein') {
      expect(veinA.drainsInto?.map((l) => l.structureId)).toEqual(['test_vein_b_right']);
      expect(veinA.drains?.map((l) => l.structureId)).toEqual(['test_muscle_a_right']);
      expect('tributaries' in veinA).toBe(false);
    }

    const veinB = getStructureDetails('test_vein_b_right', index);
    expect(veinB?.kind).toBe('vein');
    if (veinB?.kind === 'vein') {
      expect(veinB.tributaries?.map((l) => l.structureId)).toEqual(['test_vein_a_right']);
    }

    const muscleA = getStructureDetails('test_muscle_a_right', index);
    expect(muscleA?.kind).toBe('muscle');
    if (muscleA?.kind === 'muscle') {
      expect(muscleA.origin?.map((l) => l.structureId)).toEqual(['test_bone_a_right']);
      expect(muscleA.insertion?.map((l) => l.structureId)).toEqual(['test_bone_b_right']);
      expect(muscleA.innervation?.map((l) => l.structureId)).toEqual(['test_nerve_a_right']);
      expect(muscleA.arterialSupply?.map((l) => l.structureId)).toEqual(['test_artery_a_right']);
      expect(muscleA.venousDrainage?.map((l) => l.structureId)).toEqual(['test_vein_a_right']);
      expect(muscleA.action?.[0]?.value).toBe('Flexes synthetic joint alpha.');
    }

    const boneB = getStructureDetails('test_bone_b_right', index);
    expect(boneB?.kind).toBe('bone');
    if (boneB?.kind === 'bone') {
      expect(boneB.articulations?.map((l) => l.structureId)).toEqual(['test_bone_a_right']);
    }

    const tendonA = getStructureDetails('test_tendon_a_right', index);
    expect(tendonA?.kind).toBe('tendon');
    if (tendonA?.kind === 'tendon') {
      expect(tendonA.attachments?.map((l) => l.structureId)).toEqual(['test_bone_b_right']);
    }
  });
});

describe('pure dependency-free search (search.ts)', () => {
  it('normalizes case, diacritics, and hyphens', () => {
    expect(normalizeSearchText('Nervus Synthéticus-Alpha')).toBe('nervus syntheticus alpha');
  });

  it('indexes English name, aliases, Latin name, system labels (incl. cardiovascular), and regions', () => {
    const index = getIndex();

    // Alias with hyphen normalized
    const aliasHits = searchStructures(index.searchIndex, 'alpha cord');
    expect(aliasHits.map((r) => r.structureId)).toContain('test_nerve_a_right');
    expect(aliasHits[0]?.matchField).toBe('alias');

    // Latin name without diacritic
    const latinHits = searchStructures(index.searchIndex, 'nervus syntheticus');
    expect(latinHits.map((r) => r.structureId)).toContain('test_nerve_a_right');
    expect(latinHits[0]?.matchField).toBe('latinName');

    // Composite system label "Cardiovascular" matches arterial & venous structures
    const cardioHits = searchStructures(index.searchIndex, 'cardiovascular');
    const cardioIds = cardioHits.map((r) => r.structureId);
    expect(cardioIds).toContain('test_artery_a_right');
    expect(cardioIds).toContain('test_vein_a_right');
    expect(cardioIds).not.toContain('test_nerve_a_right');

    // Region label search
    const regionHits = searchStructures(index.searchIndex, 'lower zone');
    expect(regionHits.map((r) => r.structureId)).toContain('test_vein_a_right');
  });

  it('ranks exact > prefix > substring and returns match reasons', () => {
    const index = getIndex();

    const exact = searchStructures(index.searchIndex, 'Synthetic Nerve Alpha');
    expect(exact[0]?.matchKind).toBe('exact');
    expect(exact[0]?.reason).toContain('Exact name match');

    const prefix = searchStructures(index.searchIndex, 'synth nerve alp');
    expect(prefix[0]?.matchKind).toBe('prefix');
    expect(prefix[0]?.structureId).toBe('test_nerve_a_left'); // deterministic tie-break left < right

    // Substring fallback ("thetic" is inside "synthetic", not a prefix)
    const sub = searchStructures(index.searchIndex, 'thetic muscle');
    expect(sub.length).toBeGreaterThan(0);
    expect(sub[0]?.matchKind).toBe('substring');
    expect(sub[0]?.structureId).toBe('test_muscle_a_left');
  });

  it('performs side-aware ranking for left/right/L/R queries', () => {
    const index = getIndex();

    const rightAlpha = searchStructures(index.searchIndex, 'right nerve alpha');
    expect(rightAlpha[0]?.structureId).toBe('test_nerve_a_right');
    expect(rightAlpha.some((r) => r.structureId === 'test_nerve_a_left')).toBe(false);

    const shortLeft = searchStructures(index.searchIndex, 'L muscle alpha');
    expect(shortLeft[0]?.structureId).toBe('test_muscle_a_left');

    const shortRight = searchStructures(index.searchIndex, 'R alpha cord');
    expect(shortRight[0]?.structureId).toBe('test_nerve_a_right');
  });
});
