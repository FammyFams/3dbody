import { describe, expect, it } from 'vitest';
import {
  buildAtlasIndex,
  buildGraph,
  describePath,
  EDGE_RULES,
  getEdgeLabel,
  type AtlasData,
  type Relationship,
} from '@/lib/anatomy/index';
import syntheticAtlasJson from '../fixtures/synthetic-atlas.json';

function makeIndex(mutator?: (data: AtlasData) => void) {
  const data = structuredClone(syntheticAtlasJson) as unknown as AtlasData;
  mutator?.(data);
  return buildAtlasIndex(data);
}

describe('graph engine (M07)', () => {
  it('passes Astra synthetic case: B branches_from A, B continues_as C + symmetric C-A', () => {
    const index = makeIndex();

    // Downstream from A -> B -> C at depths 0, 1, 2 (first step reversed)
    const down = index.graph.traverse({
      start: 'test_nerve_a_right',
      edgeTypes: ['branches_from', 'continues_as'],
      direction: 'downstream',
      maxDepth: 3,
      maxNodes: 50,
    });
    expect(down.truncated).toBe(false);
    expect(down.hits.map((h) => [h.id, h.depth])).toEqual([
      ['test_nerve_a_right', 0],
      ['test_nerve_b_right', 1],
      ['test_nerve_c_right', 2],
    ]);
    expect(down.hits[1]?.path).toEqual([
      {
        edgeId: 'rel_nerve_b_branches_a',
        from: 'test_nerve_a_right',
        to: 'test_nerve_b_right',
        reversed: true,
      },
    ]);
    expect(down.hits[2]?.path[1]).toEqual({
      edgeId: 'rel_nerve_b_continues_c',
      from: 'test_nerve_b_right',
      to: 'test_nerve_c_right',
      reversed: false,
    });

    // Upstream from C -> B -> A at depths 0, 1, 2
    const up = index.graph.traverse({
      start: 'test_nerve_c_right',
      edgeTypes: ['branches_from', 'continues_as'],
      direction: 'upstream',
      maxDepth: 3,
      maxNodes: 50,
    });
    expect(up.truncated).toBe(false);
    expect(up.hits.map((h) => [h.id, h.depth])).toEqual([
      ['test_nerve_c_right', 0],
      ['test_nerve_b_right', 1],
      ['test_nerve_a_right', 2],
    ]);

    // Adding a symmetric connection C–A in `both` mode on the 3-node graph terminates with 3 distinct hits
    const loopGraph = buildGraph(
      new Set(['test_nerve_a_right', 'test_nerve_b_right', 'test_nerve_c_right']),
      [
        {
          id: 'rel_b_branches_a',
          type: 'branches_from',
          from: 'test_nerve_b_right',
          to: 'test_nerve_a_right',
          sources: [{ sourceId: 'test_source_primary', locator: 'Loop 1' }],
          verification: {
            status: 'ai_source_checked',
            model: 'synthetic-verifier',
            checkedOn: '2026-12-17',
          },
        },
        {
          id: 'rel_b_continues_c',
          type: 'continues_as',
          from: 'test_nerve_b_right',
          to: 'test_nerve_c_right',
          sources: [{ sourceId: 'test_source_primary', locator: 'Loop 2' }],
          verification: {
            status: 'ai_source_checked',
            model: 'synthetic-verifier',
            checkedOn: '2026-12-17',
          },
        },
        {
          id: 'rel_nerve_a_adj_c',
          type: 'adjacent_to',
          from: 'test_nerve_a_right',
          to: 'test_nerve_c_right',
          sources: [{ sourceId: 'test_source_primary', locator: 'Loop 3' }],
          verification: {
            status: 'ai_source_checked',
            model: 'synthetic-verifier',
            checkedOn: '2026-12-17',
          },
        },
      ],
    );

    const both = loopGraph.traverse({
      start: 'test_nerve_a_right',
      edgeTypes: ['branches_from', 'continues_as', 'adjacent_to'],
      direction: 'both',
      maxDepth: 5,
      maxNodes: 50,
    });
    expect(both.truncated).toBe(false);
    expect(both.hits.map((h) => h.id)).toEqual([
      'test_nerve_a_right',
      'test_nerve_c_right',
      'test_nerve_b_right',
    ]);
    expect(new Set(both.hits.map((h) => h.id)).size).toBe(3);
  });

  it('enforces depth cap and node cap with accurate truncated flag', () => {
    const index = makeIndex();

    // Depth 0 with reachable neighbor -> truncated: true
    const d0 = index.graph.traverse({
      start: 'test_nerve_a_right',
      edgeTypes: ['branches_from', 'continues_as'],
      direction: 'downstream',
      maxDepth: 0,
      maxNodes: 10,
    });
    expect(d0.hits).toHaveLength(1);
    expect(d0.truncated).toBe(true);

    // Depth 1 reaches A, B; C is unseen at depth 2 -> truncated: true
    const d1 = index.graph.traverse({
      start: 'test_nerve_a_right',
      edgeTypes: ['branches_from', 'continues_as'],
      direction: 'downstream',
      maxDepth: 1,
      maxNodes: 10,
    });
    expect(d1.hits.map((h) => h.id)).toEqual(['test_nerve_a_right', 'test_nerve_b_right']);
    expect(d1.truncated).toBe(true);

    // Depth 2 reaches all 3 nodes with nothing left -> truncated: false
    const d2 = index.graph.traverse({
      start: 'test_nerve_a_right',
      edgeTypes: ['branches_from', 'continues_as'],
      direction: 'downstream',
      maxDepth: 2,
      maxNodes: 3,
    });
    expect(d2.hits).toHaveLength(3);
    expect(d2.truncated).toBe(false);

    // Node cap 2 omits C -> truncated: true
    const n2 = index.graph.traverse({
      start: 'test_nerve_a_right',
      edgeTypes: ['branches_from', 'continues_as'],
      direction: 'downstream',
      maxDepth: 4,
      maxNodes: 2,
    });
    expect(n2.hits.map((h) => h.id)).toEqual(['test_nerve_a_right', 'test_nerve_b_right']);
    expect(n2.truncated).toBe(true);

    // Node cap 1 on node with no matching neighbors -> truncated: false
    const n1Isolated = index.graph.traverse({
      start: 'test_nerve_c_right',
      edgeTypes: ['branches_from', 'continues_as'],
      direction: 'downstream',
      maxDepth: 0,
      maxNodes: 1,
    });
    expect(n1Isolated.hits).toHaveLength(1);
    expect(n1Isolated.truncated).toBe(false);

    // Hard cap validation
    expect(() =>
      index.graph.traverse({
        start: 'test_nerve_a_right',
        edgeTypes: ['branches_from'],
        direction: 'both',
        maxDepth: 9,
        maxNodes: 50,
      }),
    ).toThrow(RangeError);
    expect(() =>
      index.graph.traverse({
        start: 'test_nerve_a_right',
        edgeTypes: ['branches_from'],
        direction: 'both',
        maxDepth: 2,
        maxNodes: 251,
      }),
    ).toThrow(RangeError);
  });

  it('produces deterministic ordering independent of input edge order', () => {
    const nodes = new Set(['a', 'b', 'c', 'd']);
    const edges: Relationship[] = [
      {
        id: 'e_3',
        type: 'supplies',
        from: 'a',
        to: 'd',
        sources: [{ sourceId: 's', locator: '1' }],
        verification: { status: 'ai_source_checked', model: 'm', checkedOn: '2026-12-17' },
      },
      {
        id: 'e_2',
        type: 'branches_from',
        from: 'c',
        to: 'a',
        sources: [{ sourceId: 's', locator: '2' }],
        verification: { status: 'ai_source_checked', model: 'm', checkedOn: '2026-12-17' },
      },
      {
        id: 'e_1',
        type: 'branches_from',
        from: 'b',
        to: 'a',
        sources: [{ sourceId: 's', locator: '3' }],
        verification: { status: 'ai_source_checked', model: 'm', checkedOn: '2026-12-17' },
      },
    ];

    const g1 = buildGraph(nodes, edges);
    const g2 = buildGraph(nodes, edges.slice().reverse());

    const r1 = g1.traverse({
      start: 'a',
      edgeTypes: ['supplies', 'branches_from'],
      direction: 'both',
      maxDepth: 2,
      maxNodes: 10,
    });
    const r2 = g2.traverse({
      start: 'a',
      edgeTypes: ['branches_from', 'supplies'],
      direction: 'both',
      maxDepth: 2,
      maxNodes: 10,
    });

    expect(r1).toEqual(r2);
    expect(r1.hits.map((h) => h.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('exposes symmetric edges exactly once per endpoint in in, out, and both', () => {
    const index = makeIndex();
    for (const dir of ['in', 'out', 'both'] as const) {
      const fromA = index.graph.getNeighbors('test_bone_a_right', ['articulates_with'], dir);
      const fromB = index.graph.getNeighbors('test_bone_b_right', ['articulates_with'], dir);
      expect(fromA).toHaveLength(1);
      expect(fromA[0]?.to).toBe('test_bone_b_right');
      expect(fromB).toHaveLength(1);
      expect(fromB[0]?.to).toBe('test_bone_a_right');
    }
  });

  it('handles vascular anastomosis cycles cleanly and rejects symmetric/off directed traces', () => {
    const index = makeIndex();

    // Artery A -> B (branches_from), B <-> C (anastomoses_with), A <-> C (anastomoses_with)
    const loop = index.graph.traverse({
      start: 'test_artery_a_right',
      edgeTypes: ['branches_from', 'anastomoses_with'],
      direction: 'both',
      maxDepth: 6,
      maxNodes: 50,
    });
    expect(loop.truncated).toBe(false);
    expect(loop.hits.map((h) => h.id)).toEqual([
      'test_artery_a_right',
      'test_artery_c_right',
      'test_artery_b_right',
    ]);

    // Directed trace rejects anastomoses_with and non-traceable types
    expect(() =>
      index.graph.traverse({
        start: 'test_artery_a_right',
        edgeTypes: ['anastomoses_with'],
        direction: 'downstream',
        maxDepth: 2,
        maxNodes: 10,
      }),
    ).toThrow();
    expect(() =>
      index.graph.traverse({
        start: 'test_nerve_a_right',
        edgeTypes: ['innervates'],
        direction: 'upstream',
        maxDepth: 2,
        maxNodes: 10,
      }),
    ).toThrow();
  });

  it('follows venous direction semantics (downstream follows drains_into and continues_as)', () => {
    const index = makeIndex();

    const down = index.graph.traverse({
      start: 'test_vein_a_right',
      edgeTypes: ['drains_into', 'continues_as'],
      direction: 'downstream',
      maxDepth: 3,
      maxNodes: 50,
    });
    expect(down.truncated).toBe(false);
    expect(down.hits.map((h) => [h.id, h.depth])).toEqual([
      ['test_vein_a_right', 0],
      ['test_vein_b_right', 1],
      ['test_vein_c_right', 2],
    ]);

    const up = index.graph.traverse({
      start: 'test_vein_c_right',
      edgeTypes: ['drains_into', 'continues_as'],
      direction: 'upstream',
      maxDepth: 3,
      maxNodes: 50,
    });
    expect(up.hits.map((h) => [h.id, h.depth])).toEqual([
      ['test_vein_c_right', 0],
      ['test_vein_b_right', 1],
      ['test_vein_a_right', 2],
    ]);
  });

  it('renders inverse labels and explanation paths via describePath', () => {
    const index = makeIndex();

    expect(getEdgeLabel('branches_from', false)).toBe('branches from');
    expect(getEdgeLabel('branches_from', true)).toBe('gives rise to');
    expect(getEdgeLabel('passes_through', true)).toBe('traversed by');
    expect(getEdgeLabel('drains', true)).toBe('drained by');
    expect(getEdgeLabel('attaches_to', true)).toBe('attachment of');
    expect(EDGE_RULES.drains_into.reverseLabel).toBe('receives drainage from');

    const innerv = index.graph.traverse({
      start: 'test_nerve_a_right',
      edgeTypes: ['innervates'],
      direction: 'out',
      maxDepth: 1,
      maxNodes: 10,
    });
    const muscleHit = innerv.hits.find((h) => h.id === 'test_muscle_a_right')!;
    expect(describePath(muscleHit, index)).toBe(
      'Synthetic Nerve Alpha (right) → innervates → Synthetic Muscle Alpha (right)',
    );

    // Multi-hop downstream path with reversed first step
    const nerveChain = index.graph.traverse({
      start: 'test_nerve_a_right',
      edgeTypes: ['branches_from', 'continues_as'],
      direction: 'downstream',
      maxDepth: 3,
      maxNodes: 10,
    });
    expect(describePath(nerveChain.hits[2]!, index)).toBe(
      'Synthetic Nerve Alpha (right) → gives rise to → Synthetic Nerve Beta (right) → continues as → Synthetic Nerve Gamma (right)',
    );

    // Spatial passes_through to a region
    const spatial = index.graph.traverse({
      start: 'test_nerve_a_right',
      edgeTypes: ['passes_through'],
      direction: 'out',
      maxDepth: 1,
      maxNodes: 10,
    });
    expect(describePath(spatial.hits[1]!, index)).toBe(
      'Synthetic Nerve Alpha (right) → passes through → Synthetic Right Upper Zone',
    );
  });

  it('excludes draft records from buildAtlasIndex', () => {
    const index = makeIndex();
    expect(index.conceptsById.has('test_draft_nerve')).toBe(false);
    expect(index.structuresById.has('test_draft_nerve_right')).toBe(false);
    expect(index.relationshipsById.has('rel_draft_edge')).toBe(false);
    expect(index.regions.regionsById.has('test_region_draft_right')).toBe(false);
  });
});
