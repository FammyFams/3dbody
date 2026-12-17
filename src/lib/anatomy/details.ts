import type {
  AnatomicalStructure,
  Concept,
  Description,
  EdgeType,
  Id,
  Prose,
} from './schema';
import { getEdgeLabel } from './rules';
import type { AtlasIndex } from './index';

export interface DetailLink {
  readonly structureId: Id;
  readonly edgeId: Id;
  readonly relationType: EdgeType;
  readonly relationLabel: string;
}

export type Links = readonly DetailLink[];

export type Details =
  | {
      readonly kind: 'nerve';
      readonly summary?: Prose;
      readonly origin?: Links;
      readonly course?: Prose;
      readonly branches?: Links;
      readonly motor?: Links;
      readonly sensory?: Prose;
    }
  | {
      readonly kind: 'artery';
      readonly summary?: Prose;
      readonly branches?: Links;
      readonly supplies?: Links;
    }
  | {
      readonly kind: 'vein';
      readonly summary?: Prose;
      readonly drainsInto?: Links;
      readonly tributaries?: Links;
      readonly drains?: Links;
    }
  | {
      readonly kind: 'muscle';
      readonly summary?: Prose;
      readonly origin?: Links;
      readonly insertion?: Links;
      readonly innervation?: Links;
      readonly arterialSupply?: Links;
      readonly venousDrainage?: Links;
      readonly action?: Prose;
    }
  | {
      readonly kind: 'bone';
      readonly summary?: Prose;
      readonly articulations?: Links;
    }
  | {
      readonly kind: 'tendon' | 'ligament';
      readonly summary?: Prose;
      readonly attachments?: Links;
    }
  | {
      readonly kind: 'joint' | 'organ' | 'lymphatic' | 'skin' | 'other';
      readonly summary?: Prose;
    };

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortLinks(links: DetailLink[]): Links {
  return links.sort((a, b) => {
    const byTarget = compareAscii(a.structureId, b.structureId);
    if (byTarget !== 0) return byTarget;
    const byType = compareAscii(a.relationType, b.relationType);
    if (byType !== 0) return byType;
    return compareAscii(a.edgeId, b.edgeId);
  });
}

/**
 * Resolves a structure's description by merging concept prose with any
 * structure-level descriptionOverride field by field (replacing whole fields).
 */
export function resolveDescription(
  structure: AnatomicalStructure,
  concept: Concept,
): Description {
  const base = concept.description;
  const override = structure.descriptionOverride;
  if (!override || override.kind !== base.kind) {
    return base;
  }

  if (base.kind === 'nerve' && override.kind === 'nerve') {
    const summary = override.summary ?? base.summary;
    const course = override.course ?? base.course;
    const sensory = override.sensory ?? base.sensory;
    const result: { kind: 'nerve'; summary?: Prose; course?: Prose; sensory?: Prose } = {
      kind: 'nerve',
    };
    if (summary !== undefined) result.summary = summary;
    if (course !== undefined) result.course = course;
    if (sensory !== undefined) result.sensory = sensory;
    return result;
  }

  if (base.kind === 'muscle' && override.kind === 'muscle') {
    const summary = override.summary ?? base.summary;
    const action = override.action ?? base.action;
    const result: { kind: 'muscle'; summary?: Prose; action?: Prose } = {
      kind: 'muscle',
    };
    if (summary !== undefined) result.summary = summary;
    if (action !== undefined) result.action = action;
    return result;
  }

  const summary = override.summary ?? base.summary;
  if (summary !== undefined) {
    return { kind: base.kind, summary } as Description;
  }
  return { kind: base.kind } as Description;
}

function getKindOfStructure(structureId: Id, index: AtlasIndex): Description['kind'] | null {
  const structure = index.structuresById.get(structureId);
  if (!structure) return null;
  const concept = index.conceptsById.get(structure.conceptId);
  return concept?.description.kind ?? null;
}

/**
 * Projects panel details for a published structure solely from cited edges and
 * resolved prose. Empty lists are omitted — missing data means unknown, never negative.
 */
export function getStructureDetails(structureId: Id, index: AtlasIndex): Details | null {
  const structure = index.structuresById.get(structureId);
  if (!structure) return null;
  const concept = index.conceptsById.get(structure.conceptId);
  if (!concept) return null;

  const description = resolveDescription(structure, concept);

  const collect = (
    edgeType: EdgeType,
    direction: 'in' | 'out' | 'both',
    targetKindFilter?: Description['kind'],
  ): Links => {
    const steps = index.graph.getNeighbors(structureId, [edgeType], direction);
    const links: DetailLink[] = [];
    for (const step of steps) {
      if (targetKindFilter !== undefined) {
        if (getKindOfStructure(step.to, index) !== targetKindFilter) {
          continue;
        }
      }
      links.push({
        structureId: step.to,
        edgeId: step.edgeId,
        relationType: edgeType,
        relationLabel: getEdgeLabel(edgeType, step.reversed),
      });
    }
    return sortLinks(links);
  };

  if (description.kind === 'nerve') {
    const origin: DetailLink[] = [
      ...collect('branches_from', 'out'),
      ...collect('continues_as', 'in'),
    ];
    sortLinks(origin);
    const branches = collect('branches_from', 'in');
    // Scoped to motor supply of muscle per architecture review §2
    const motor = collect('innervates', 'out', 'muscle');

    const result: {
      kind: 'nerve';
      summary?: Prose;
      origin?: Links;
      course?: Prose;
      branches?: Links;
      motor?: Links;
      sensory?: Prose;
    } = { kind: 'nerve' };

    if (description.summary !== undefined) result.summary = description.summary;
    if (origin.length > 0) result.origin = origin;
    if (description.course !== undefined) result.course = description.course;
    if (branches.length > 0) result.branches = branches;
    if (motor.length > 0) result.motor = motor;
    if (description.sensory !== undefined) result.sensory = description.sensory;
    return result;
  }

  if (description.kind === 'artery') {
    const branches = collect('branches_from', 'in');
    const supplies = collect('supplies', 'out');
    const result: {
      kind: 'artery';
      summary?: Prose;
      branches?: Links;
      supplies?: Links;
    } = { kind: 'artery' };

    if (description.summary !== undefined) result.summary = description.summary;
    if (branches.length > 0) result.branches = branches;
    if (supplies.length > 0) result.supplies = supplies;
    return result;
  }

  if (description.kind === 'vein') {
    const drainsInto = collect('drains_into', 'out');
    const tributaries = collect('drains_into', 'in');
    const drains = collect('drains', 'out');
    const result: {
      kind: 'vein';
      summary?: Prose;
      drainsInto?: Links;
      tributaries?: Links;
      drains?: Links;
    } = { kind: 'vein' };

    if (description.summary !== undefined) result.summary = description.summary;
    if (drainsInto.length > 0) result.drainsInto = drainsInto;
    if (tributaries.length > 0) result.tributaries = tributaries;
    if (drains.length > 0) result.drains = drains;
    return result;
  }

  if (description.kind === 'muscle') {
    const origin = collect('originates_on', 'out');
    const insertion = collect('inserts_on', 'out');
    const innervation = collect('innervates', 'in');
    const arterialSupply = collect('supplies', 'in');
    const venousDrainage = collect('drains', 'in');
    const result: {
      kind: 'muscle';
      summary?: Prose;
      origin?: Links;
      insertion?: Links;
      innervation?: Links;
      arterialSupply?: Links;
      venousDrainage?: Links;
      action?: Prose;
    } = { kind: 'muscle' };

    if (description.summary !== undefined) result.summary = description.summary;
    if (origin.length > 0) result.origin = origin;
    if (insertion.length > 0) result.insertion = insertion;
    if (innervation.length > 0) result.innervation = innervation;
    if (arterialSupply.length > 0) result.arterialSupply = arterialSupply;
    if (venousDrainage.length > 0) result.venousDrainage = venousDrainage;
    if (description.action !== undefined) result.action = description.action;
    return result;
  }

  if (description.kind === 'bone') {
    const articulations = collect('articulates_with', 'both');
    const result: {
      kind: 'bone';
      summary?: Prose;
      articulations?: Links;
    } = { kind: 'bone' };

    if (description.summary !== undefined) result.summary = description.summary;
    if (articulations.length > 0) result.articulations = articulations;
    return result;
  }

  if (description.kind === 'tendon' || description.kind === 'ligament') {
    const attachments = collect('attaches_to', 'out');
    const result: {
      kind: 'tendon' | 'ligament';
      summary?: Prose;
      attachments?: Links;
    } = { kind: description.kind };

    if (description.summary !== undefined) result.summary = description.summary;
    if (attachments.length > 0) result.attachments = attachments;
    return result;
  }

  const result: {
    kind: 'joint' | 'organ' | 'lymphatic' | 'skin' | 'other';
    summary?: Prose;
  } = { kind: description.kind };
  if (description.summary !== undefined) result.summary = description.summary;
  return result;
}
