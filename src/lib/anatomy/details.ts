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

interface CommonDetailsProse {
  readonly summary?: Prose;
  readonly clinical?: Prose;
  readonly variations?: Prose;
}

export type Details =
  | (CommonDetailsProse & {
      readonly kind: 'nerve';
      readonly origin?: Links;
      readonly course?: Prose;
      readonly branches?: Links;
      readonly motor?: Links;
      readonly sensory?: Prose;
    })
  | (CommonDetailsProse & {
      readonly kind: 'artery';
      readonly course?: Prose;
      readonly branches?: Links;
      readonly supplies?: Links;
    })
  | (CommonDetailsProse & {
      readonly kind: 'vein';
      readonly course?: Prose;
      readonly drainsInto?: Links;
      readonly tributaries?: Links;
      readonly drains?: Links;
    })
  | (CommonDetailsProse & {
      readonly kind: 'muscle';
      readonly origin?: Links;
      readonly insertion?: Links;
      readonly innervation?: Links;
      readonly arterialSupply?: Links;
      readonly venousDrainage?: Links;
      readonly action?: Prose;
    })
  | (CommonDetailsProse & {
      readonly kind: 'bone';
      readonly articulations?: Links;
    })
  | (CommonDetailsProse & {
      readonly kind: 'tendon' | 'ligament';
      readonly attachments?: Links;
    })
  | (CommonDetailsProse & {
      readonly kind: 'organ' | 'lymphatic';
      readonly innervation?: Links;
      readonly arterialSupply?: Links;
      readonly venousDrainage?: Links;
    })
  | (CommonDetailsProse & {
      readonly kind: 'joint' | 'skin' | 'other';
    });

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

function assignCommonProse(
  target: { summary?: Prose; clinical?: Prose; variations?: Prose },
  source: CommonDetailsProse,
): void {
  if (source.summary !== undefined) target.summary = source.summary;
  if (source.clinical !== undefined) target.clinical = source.clinical;
  if (source.variations !== undefined) target.variations = source.variations;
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

  const common: { summary?: Prose; clinical?: Prose; variations?: Prose } = {};
  const summary = override.summary ?? base.summary;
  const clinical = override.clinical ?? base.clinical;
  const variations = override.variations ?? base.variations;
  if (summary !== undefined) common.summary = summary;
  if (clinical !== undefined) common.clinical = clinical;
  if (variations !== undefined) common.variations = variations;

  if (base.kind === 'nerve' && override.kind === 'nerve') {
    const course = override.course ?? base.course;
    const sensory = override.sensory ?? base.sensory;
    const result: {
      kind: 'nerve';
      summary?: Prose;
      clinical?: Prose;
      variations?: Prose;
      course?: Prose;
      sensory?: Prose;
    } = { kind: 'nerve', ...common };
    if (course !== undefined) result.course = course;
    if (sensory !== undefined) result.sensory = sensory;
    return result;
  }

  if (base.kind === 'artery' && override.kind === 'artery') {
    const course = override.course ?? base.course;
    const result: {
      kind: 'artery';
      summary?: Prose;
      clinical?: Prose;
      variations?: Prose;
      course?: Prose;
    } = { kind: 'artery', ...common };
    if (course !== undefined) result.course = course;
    return result;
  }

  if (base.kind === 'vein' && override.kind === 'vein') {
    const course = override.course ?? base.course;
    const result: {
      kind: 'vein';
      summary?: Prose;
      clinical?: Prose;
      variations?: Prose;
      course?: Prose;
    } = { kind: 'vein', ...common };
    if (course !== undefined) result.course = course;
    return result;
  }

  if (base.kind === 'muscle' && override.kind === 'muscle') {
    const action = override.action ?? base.action;
    const result: {
      kind: 'muscle';
      summary?: Prose;
      clinical?: Prose;
      variations?: Prose;
      action?: Prose;
    } = { kind: 'muscle', ...common };
    if (action !== undefined) result.action = action;
    return result;
  }

  return { kind: base.kind, ...common } as Description;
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
      clinical?: Prose;
      variations?: Prose;
      origin?: Links;
      course?: Prose;
      branches?: Links;
      motor?: Links;
      sensory?: Prose;
    } = { kind: 'nerve' };
    assignCommonProse(result, description);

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
      clinical?: Prose;
      variations?: Prose;
      course?: Prose;
      branches?: Links;
      supplies?: Links;
    } = { kind: 'artery' };
    assignCommonProse(result, description);

    if (description.course !== undefined) result.course = description.course;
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
      clinical?: Prose;
      variations?: Prose;
      course?: Prose;
      drainsInto?: Links;
      tributaries?: Links;
      drains?: Links;
    } = { kind: 'vein' };
    assignCommonProse(result, description);

    if (description.course !== undefined) result.course = description.course;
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
      clinical?: Prose;
      variations?: Prose;
      origin?: Links;
      insertion?: Links;
      innervation?: Links;
      arterialSupply?: Links;
      venousDrainage?: Links;
      action?: Prose;
    } = { kind: 'muscle' };
    assignCommonProse(result, description);

    if (origin.length > 0) result.origin = origin;
    if (insertion.length > 0) result.insertion = insertion;
    if (innervation.length > 0) result.innervation = innervation;
    if (arterialSupply.length > 0) result.arterialSupply = arterialSupply;
    if (venousDrainage.length > 0) result.venousDrainage = venousDrainage;
    if (description.action !== undefined) result.action = description.action;
    return result;
  }

  if (description.kind === 'organ' || description.kind === 'lymphatic') {
    const innervation = collect('innervates', 'in');
    const arterialSupply = collect('supplies', 'in');
    const venousDrainage = collect('drains', 'in');
    const result: {
      kind: 'organ' | 'lymphatic';
      summary?: Prose;
      clinical?: Prose;
      variations?: Prose;
      innervation?: Links;
      arterialSupply?: Links;
      venousDrainage?: Links;
    } = { kind: description.kind };
    assignCommonProse(result, description);

    if (innervation.length > 0) result.innervation = innervation;
    if (arterialSupply.length > 0) result.arterialSupply = arterialSupply;
    if (venousDrainage.length > 0) result.venousDrainage = venousDrainage;
    return result;
  }

  if (description.kind === 'bone') {
    const articulations = collect('articulates_with', 'both');
    const result: {
      kind: 'bone';
      summary?: Prose;
      clinical?: Prose;
      variations?: Prose;
      articulations?: Links;
    } = { kind: 'bone' };
    assignCommonProse(result, description);

    if (articulations.length > 0) result.articulations = articulations;
    return result;
  }

  if (description.kind === 'tendon' || description.kind === 'ligament') {
    const attachments = collect('attaches_to', 'out');
    const result: {
      kind: 'tendon' | 'ligament';
      summary?: Prose;
      clinical?: Prose;
      variations?: Prose;
      attachments?: Links;
    } = { kind: description.kind };
    assignCommonProse(result, description);

    if (attachments.length > 0) result.attachments = attachments;
    return result;
  }

  const result: {
    kind: 'joint' | 'organ' | 'lymphatic' | 'skin' | 'other';
    summary?: Prose;
    clinical?: Prose;
    variations?: Prose;
  } = { kind: description.kind };
  assignCommonProse(result, description);
  return result;
}
