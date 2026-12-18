import type {
  AnatomicalStructure,
  Concept,
  EdgeType,
  Id,
  Many,
  ViewerRegion,
  Relationship,
} from './schema';
import { EDGE_RULES, getEdgeLabel } from './rules';

export type Direction = 'in' | 'out' | 'both' | 'upstream' | 'downstream';

export interface Step {
  readonly edgeId: Id;
  readonly from: Id;
  readonly to: Id;
  readonly reversed: boolean;
}

export interface Hit {
  readonly id: Id;
  readonly depth: number;
  readonly path: readonly Step[];
}

export interface Query {
  readonly start: Id;
  readonly edgeTypes: Many<EdgeType>;
  readonly direction: Direction;
  readonly maxDepth: number;
  readonly maxNodes: number;
}

export interface TraverseResult {
  readonly hits: readonly Hit[];
  readonly truncated: boolean;
}

export interface Graph {
  hasNode(id: Id): boolean;
  getNeighbors(id: Id, edgeTypes: Many<EdgeType>, direction: Direction): readonly Step[];
  traverse(query: Query): TraverseResult;
}

export const DEFAULT_MAX_DEPTH = 3;
export const DEFAULT_MAX_NODES = 50;
export const HARD_MAX_DEPTH = 8;
export const HARD_MAX_NODES = 250;

interface IndexedStep {
  readonly type: EdgeType;
  readonly step: Step;
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareIndexedSteps(a: IndexedStep, b: IndexedStep): number {
  const byType = compareAscii(a.type, b.type);
  if (byType !== 0) return byType;
  const byTo = compareAscii(a.step.to, b.step.to);
  if (byTo !== 0) return byTo;
  return compareAscii(a.step.edgeId, b.step.edgeId);
}

function validateEdgeTypesForDirection(
  edgeTypes: Many<EdgeType>,
  direction: Direction,
): void {
  if (!Array.isArray(edgeTypes) || edgeTypes.length === 0) {
    throw new Error('edgeTypes must be a non-empty list of EdgeType values');
  }
  const typedEdgeTypes: readonly EdgeType[] = edgeTypes;
  for (const edgeType of typedEdgeTypes) {
    const rule = EDGE_RULES[edgeType];
    if (!rule) {
      throw new Error(`Unsupported edge type "${String(edgeType)}"`);
    }
    if (direction === 'upstream' || direction === 'downstream') {
      const traceDir = direction === 'upstream' ? rule.upstream : rule.downstream;
      if (rule.symmetric || traceDir === 'off' || traceDir === 'both_opt_in') {
        throw new Error(
          `Edge type "${edgeType}" cannot be used in directed "${direction}" trace`,
        );
      }
    }
  }
}

export function buildGraph(
  nodeIds: ReadonlySet<Id>,
  relationships: readonly Relationship[],
): Graph {
  // Per-node, per-edgeType lists for outgoing (stored from -> to) and incoming (stored to -> from).
  // For symmetric edges, we index the single oriented view from each endpoint under a dedicated
  // symmetric bucket so raw `in`, `out`, and `both` each expose it exactly once per endpoint.
  const outByNode = new Map<Id, Map<EdgeType, IndexedStep[]>>();
  const inByNode = new Map<Id, Map<EdgeType, IndexedStep[]>>();
  const symByNode = new Map<Id, Map<EdgeType, IndexedStep[]>>();

  const addEntry = (
    table: Map<Id, Map<EdgeType, IndexedStep[]>>,
    nodeId: Id,
    type: EdgeType,
    step: Step,
  ): void => {
    let byType = table.get(nodeId);
    if (!byType) {
      byType = new Map<EdgeType, IndexedStep[]>();
      table.set(nodeId, byType);
    }
    let list = byType.get(type);
    if (!list) {
      list = [];
      byType.set(type, list);
    }
    list.push({ type, step });
  };

  for (const rel of relationships) {
    const rule = EDGE_RULES[rel.type];
    if (rule.symmetric) {
      addEntry(symByNode, rel.from, rel.type, {
        edgeId: rel.id,
        from: rel.from,
        to: rel.to,
        reversed: false,
      });
      addEntry(symByNode, rel.to, rel.type, {
        edgeId: rel.id,
        from: rel.to,
        to: rel.from,
        reversed: true,
      });
    } else {
      addEntry(outByNode, rel.from, rel.type, {
        edgeId: rel.id,
        from: rel.from,
        to: rel.to,
        reversed: false,
      });
      addEntry(inByNode, rel.to, rel.type, {
        edgeId: rel.id,
        from: rel.to,
        to: rel.from,
        reversed: true,
      });
    }
  }

  const getNeighborsInternal = (
    id: Id,
    uniqueTypes: readonly EdgeType[],
    direction: Direction,
  ): readonly Step[] => {
    const collected: IndexedStep[] = [];
    const outMap = outByNode.get(id);
    const inMap = inByNode.get(id);
    const symMap = symByNode.get(id);

    for (const type of uniqueTypes) {
      const rule = EDGE_RULES[type];
      if (rule.symmetric) {
        // Symmetric links are exposed once in raw `in`, `out`, and `both`.
        const entries = symMap?.get(type);
        if (entries) {
          for (const entry of entries) collected.push(entry);
        }
        continue;
      }

      if (direction === 'out') {
        const entries = outMap?.get(type);
        if (entries) {
          for (const entry of entries) collected.push(entry);
        }
      } else if (direction === 'in') {
        const entries = inMap?.get(type);
        if (entries) {
          for (const entry of entries) collected.push(entry);
        }
      } else if (direction === 'both') {
        const outEntries = outMap?.get(type);
        if (outEntries) {
          for (const entry of outEntries) collected.push(entry);
        }
        const inEntries = inMap?.get(type);
        if (inEntries) {
          for (const entry of inEntries) collected.push(entry);
        }
      } else if (direction === 'upstream' || direction === 'downstream') {
        const traceDir = direction === 'upstream' ? rule.upstream : rule.downstream;
        const entries = traceDir === 'out' ? outMap?.get(type) : inMap?.get(type);
        if (entries) {
          for (const entry of entries) collected.push(entry);
        }
      }
    }

    collected.sort(compareIndexedSteps);
    return collected.map((item) => item.step);
  };

  return {
    hasNode(id: Id): boolean {
      return nodeIds.has(id);
    },

    getNeighbors(id: Id, edgeTypes: Many<EdgeType>, direction: Direction): readonly Step[] {
      validateEdgeTypesForDirection(edgeTypes, direction);
      const uniqueTypes = Array.from(new Set(edgeTypes));
      return getNeighborsInternal(id, uniqueTypes, direction);
    },

    traverse(query: Query): TraverseResult {
      if (!nodeIds.has(query.start)) {
        throw new Error(`Unknown start node "${query.start}"`);
      }
      validateEdgeTypesForDirection(query.edgeTypes, query.direction);

      if (
        !Number.isInteger(query.maxDepth) ||
        query.maxDepth < 0 ||
        query.maxDepth > HARD_MAX_DEPTH
      ) {
        throw new RangeError(
          `maxDepth must be an integer in [0, ${HARD_MAX_DEPTH}] (got ${String(query.maxDepth)})`,
        );
      }
      if (
        !Number.isInteger(query.maxNodes) ||
        query.maxNodes < 1 ||
        query.maxNodes > HARD_MAX_NODES
      ) {
        throw new RangeError(
          `maxNodes must be an integer in [1, ${HARD_MAX_NODES}] (got ${String(query.maxNodes)})`,
        );
      }

      const uniqueTypes = Array.from(new Set(query.edgeTypes));
      const rootHit: Hit = { id: query.start, depth: 0, path: [] };
      const hits: Hit[] = [rootHit];
      const visited = new Set<Id>([query.start]);
      const queue: Hit[] = [rootHit];
      let queueHead = 0;
      let truncated = false;

      while (queueHead < queue.length) {
        const current = queue[queueHead];
        queueHead += 1;
        if (!current) continue;

        const steps = getNeighborsInternal(current.id, uniqueTypes, query.direction);
        for (const step of steps) {
          if (visited.has(step.to)) {
            continue;
          }
          if (current.depth >= query.maxDepth) {
            truncated = true;
            continue;
          }
          if (hits.length >= query.maxNodes) {
            truncated = true;
            return { hits, truncated };
          }
          visited.add(step.to);
          const nextHit: Hit = {
            id: step.to,
            depth: current.depth + 1,
            path: [...current.path, step],
          };
          hits.push(nextHit);
          queue.push(nextHit);
        }
      }

      return { hits, truncated };
    },
  };
}

export interface PathDescribeIndex {
  readonly structuresById: ReadonlyMap<Id, AnatomicalStructure>;
  readonly conceptsById: ReadonlyMap<Id, Concept>;
  readonly relationshipsById: ReadonlyMap<Id, Relationship>;
  readonly regions: { readonly regionsById: ReadonlyMap<Id, ViewerRegion> };
}

export function formatNodeLabel(id: Id, index: PathDescribeIndex): string {
  const structure = index.structuresById.get(id);
  if (structure) {
    const concept = index.conceptsById.get(structure.conceptId);
    const baseName = concept?.name.value ?? structure.id;
    if (structure.side === 'left' || structure.side === 'right') {
      return `${baseName} (${structure.side})`;
    }
    return baseName;
  }
  const region = index.regions.regionsById.get(id);
  if (region) {
    return region.label;
  }
  return id;
}

export function describePath(hit: Hit, index: PathDescribeIndex): string {
  if (hit.path.length === 0) {
    return formatNodeLabel(hit.id, index);
  }
  const firstStep = hit.path[0];
  if (!firstStep) {
    return formatNodeLabel(hit.id, index);
  }
  const parts: string[] = [formatNodeLabel(firstStep.from, index)];
  for (const step of hit.path) {
    const rel = index.relationshipsById.get(step.edgeId);
    const label = rel ? getEdgeLabel(rel.type, step.reversed) : 'related to';
    parts.push(label, formatNodeLabel(step.to, index));
  }
  return parts.join(' → ');
}
