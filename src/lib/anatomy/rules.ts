import type { EdgeType, Kind } from './schema';

export type EdgeCategory =
  | 'hierarchy'
  | 'continuity'
  | 'spatial'
  | 'functional'
  | 'neurovascular'
  | 'attachment';

export type TraceStepDirection = 'in' | 'out' | 'both_opt_in' | 'off';

export interface EdgeRule {
  readonly type: EdgeType;
  readonly category: EdgeCategory;
  readonly forwardLabel: string;
  readonly reverseLabel: string;
  readonly symmetric: boolean;
  readonly upstream: TraceStepDirection;
  readonly downstream: TraceStepDirection;
  readonly allowsRegionTarget: boolean;
  readonly isAllowedKinds: (fromKind: Kind, toKind: Kind) => boolean;
}

const BRANCH_KINDS: ReadonlySet<Kind> = new Set(['nerve', 'artery', 'vein']);
const CONTINUE_KINDS: ReadonlySet<Kind> = new Set(['nerve', 'artery', 'vein', 'lymphatic']);
const ANASTOMOSIS_KINDS: ReadonlySet<Kind> = new Set(['artery', 'vein']);
const INNERVATE_TARGETS: ReadonlySet<Kind> = new Set(['muscle', 'skin', 'joint', 'organ', 'other']);
const MUSCLE_ATTACH_TARGETS: ReadonlySet<Kind> = new Set(['bone', 'tendon', 'ligament', 'other']);
const TENDON_LIGAMENT_SOURCES: ReadonlySet<Kind> = new Set(['tendon', 'ligament']);
const TENDON_LIGAMENT_TARGETS: ReadonlySet<Kind> = new Set(['bone', 'muscle']);

export const EDGE_RULES: Readonly<Record<EdgeType, EdgeRule>> = {
  part_of: {
    type: 'part_of',
    category: 'hierarchy',
    forwardLabel: 'part of',
    reverseLabel: 'has part',
    symmetric: false,
    upstream: 'off',
    downstream: 'off',
    allowsRegionTarget: false,
    isAllowedKinds: (fromKind, toKind) => fromKind === toKind || toKind === 'other',
  },
  branches_from: {
    type: 'branches_from',
    category: 'continuity',
    forwardLabel: 'branches from',
    reverseLabel: 'gives rise to',
    symmetric: false,
    upstream: 'out',
    downstream: 'in',
    allowsRegionTarget: false,
    isAllowedKinds: (fromKind, toKind) => fromKind === toKind && BRANCH_KINDS.has(fromKind),
  },
  continues_as: {
    type: 'continues_as',
    category: 'continuity',
    forwardLabel: 'continues as',
    reverseLabel: 'continues from',
    symmetric: false,
    upstream: 'in',
    downstream: 'out',
    allowsRegionTarget: false,
    isAllowedKinds: (fromKind, toKind) => fromKind === toKind && CONTINUE_KINDS.has(fromKind),
  },
  drains_into: {
    type: 'drains_into',
    category: 'continuity',
    forwardLabel: 'drains into',
    reverseLabel: 'receives drainage from',
    symmetric: false,
    upstream: 'in',
    downstream: 'out',
    allowsRegionTarget: false,
    isAllowedKinds: (fromKind, toKind) =>
      (fromKind === 'vein' && toKind === 'vein') ||
      (fromKind === 'lymphatic' && (toKind === 'lymphatic' || toKind === 'vein')),
  },
  anastomoses_with: {
    type: 'anastomoses_with',
    category: 'continuity',
    forwardLabel: 'anastomoses with',
    reverseLabel: 'anastomoses with',
    symmetric: true,
    upstream: 'both_opt_in',
    downstream: 'both_opt_in',
    allowsRegionTarget: false,
    isAllowedKinds: (fromKind, toKind) => fromKind === toKind && ANASTOMOSIS_KINDS.has(fromKind),
  },
  adjacent_to: {
    type: 'adjacent_to',
    category: 'spatial',
    forwardLabel: 'adjacent to',
    reverseLabel: 'adjacent to',
    symmetric: true,
    upstream: 'off',
    downstream: 'off',
    allowsRegionTarget: false,
    isAllowedKinds: () => true,
  },
  passes_through: {
    type: 'passes_through',
    category: 'spatial',
    forwardLabel: 'passes through',
    reverseLabel: 'traversed by',
    symmetric: false,
    upstream: 'off',
    downstream: 'off',
    allowsRegionTarget: true,
    isAllowedKinds: () => true,
  },
  articulates_with: {
    type: 'articulates_with',
    category: 'functional',
    forwardLabel: 'articulates with',
    reverseLabel: 'articulates with',
    symmetric: true,
    upstream: 'off',
    downstream: 'off',
    allowsRegionTarget: false,
    isAllowedKinds: (fromKind, toKind) => fromKind === 'bone' && toKind === 'bone',
  },
  innervates: {
    type: 'innervates',
    category: 'neurovascular',
    forwardLabel: 'innervates',
    reverseLabel: 'innervated by',
    symmetric: false,
    upstream: 'off',
    downstream: 'off',
    allowsRegionTarget: false,
    isAllowedKinds: (fromKind, toKind) => fromKind === 'nerve' && INNERVATE_TARGETS.has(toKind),
  },
  supplies: {
    type: 'supplies',
    category: 'neurovascular',
    forwardLabel: 'supplies',
    reverseLabel: 'supplied by',
    symmetric: false,
    upstream: 'off',
    downstream: 'off',
    allowsRegionTarget: false,
    isAllowedKinds: (fromKind) => fromKind === 'artery',
  },
  drains: {
    type: 'drains',
    category: 'neurovascular',
    forwardLabel: 'drains',
    reverseLabel: 'drained by',
    symmetric: false,
    upstream: 'off',
    downstream: 'off',
    allowsRegionTarget: false,
    isAllowedKinds: (fromKind, toKind) => fromKind === 'vein' && toKind !== 'vein',
  },
  originates_on: {
    type: 'originates_on',
    category: 'attachment',
    forwardLabel: 'originates on',
    reverseLabel: 'origin of',
    symmetric: false,
    upstream: 'off',
    downstream: 'off',
    allowsRegionTarget: false,
    isAllowedKinds: (fromKind, toKind) =>
      fromKind === 'muscle' && MUSCLE_ATTACH_TARGETS.has(toKind),
  },
  inserts_on: {
    type: 'inserts_on',
    category: 'attachment',
    forwardLabel: 'inserts on',
    reverseLabel: 'insertion of',
    symmetric: false,
    upstream: 'off',
    downstream: 'off',
    allowsRegionTarget: false,
    isAllowedKinds: (fromKind, toKind) =>
      fromKind === 'muscle' && MUSCLE_ATTACH_TARGETS.has(toKind),
  },
  attaches_to: {
    type: 'attaches_to',
    category: 'attachment',
    forwardLabel: 'attaches to',
    reverseLabel: 'attachment of',
    symmetric: false,
    upstream: 'off',
    downstream: 'off',
    allowsRegionTarget: false,
    isAllowedKinds: (fromKind, toKind) =>
      TENDON_LIGAMENT_SOURCES.has(fromKind) && TENDON_LIGAMENT_TARGETS.has(toKind),
  },
};

export const CONTINUITY_EDGE_TYPES: readonly EdgeType[] = [
  'branches_from',
  'continues_as',
  'drains_into',
];

export const CONTINUITY_WITH_ANASTOMOSES_EDGE_TYPES: readonly EdgeType[] = [
  'branches_from',
  'continues_as',
  'drains_into',
  'anastomoses_with',
];

export function isAllowedKindPair(type: EdgeType, fromKind: Kind, toKind: Kind): boolean {
  return EDGE_RULES[type].isAllowedKinds(fromKind, toKind);
}

export function getEdgeLabel(type: EdgeType, reversed: boolean): string {
  const rule = EDGE_RULES[type];
  return reversed ? rule.reverseLabel : rule.forwardLabel;
}
