import {
  formatNodeLabel,
  getStructureDetails,
  type AtlasIndex,
  type Details,
  type Id,
  type Links,
  type SourceRef,
} from '@/lib/anatomy/index';
import type { LeitnerBox } from './progress';
import { createRng, shuffle } from './random';

export interface FlashcardItem {
  readonly text: string;
  readonly structureId: Id;
  readonly edgeId: Id;
  readonly note?: string;
  readonly sources: readonly SourceRef[];
}

export interface FlashcardSection {
  readonly heading: string;
  readonly items: readonly FlashcardItem[];
}

export interface Flashcard {
  readonly structureId: Id;
  readonly title: string;
  readonly latinName?: string;
  readonly summary?: { readonly text: string; readonly sources: readonly SourceRef[] };
  readonly sections: readonly FlashcardSection[];
}

interface RawLinkSection {
  readonly heading: string;
  readonly links: Links;
}

const LEITNER_BOXES: readonly LeitnerBox[] = [1, 2, 3, 4, 5];

function collectLinkSections(details: Details): readonly RawLinkSection[] {
  const sections: RawLinkSection[] = [];
  const pushIfPresent = (heading: string, links: Links | undefined): void => {
    if (links && links.length > 0) {
      sections.push({ heading, links });
    }
  };

  switch (details.kind) {
    case 'nerve':
      pushIfPresent('Origin', details.origin);
      pushIfPresent('Branches', details.branches);
      pushIfPresent('Innervates (motor)', details.motor);
      break;
    case 'artery':
      pushIfPresent('Branches', details.branches);
      pushIfPresent('Supplies', details.supplies);
      break;
    case 'vein':
      pushIfPresent('Drains into', details.drainsInto);
      pushIfPresent('Tributaries', details.tributaries);
      pushIfPresent('Drains', details.drains);
      break;
    case 'muscle':
      pushIfPresent('Origin', details.origin);
      pushIfPresent('Insertion', details.insertion);
      pushIfPresent('Innervated by', details.innervation);
      pushIfPresent('Supplied by', details.arterialSupply);
      pushIfPresent('Drained by', details.venousDrainage);
      break;
    case 'organ':
    case 'lymphatic':
      pushIfPresent('Supplied by', details.arterialSupply);
      pushIfPresent('Drained by', details.venousDrainage);
      pushIfPresent('Innervated by', details.innervation);
      break;
    case 'bone':
      pushIfPresent('Articulations', details.articulations);
      break;
    case 'tendon':
    case 'ligament':
      pushIfPresent('Attachments', details.attachments);
      break;
    default:
      break;
  }

  return sections;
}

/**
 * Cards for the given structures, skipping any with no summary and no sections.
 * Stable order = input order.
 */
export function buildFlashcards(index: AtlasIndex, structureIds: readonly Id[]): Flashcard[] {
  const cards: Flashcard[] = [];

  for (const structureId of structureIds) {
    const structure = index.structuresById.get(structureId);
    if (!structure) continue;
    const concept = index.conceptsById.get(structure.conceptId);
    if (!concept) continue;
    const details = getStructureDetails(structureId, index);
    if (!details) continue;

    const firstSummaryClaim = details.summary?.[0];
    const summary =
      firstSummaryClaim !== undefined
        ? { text: firstSummaryClaim.value, sources: firstSummaryClaim.sources }
        : undefined;

    const rawSections = collectLinkSections(details);
    const sections: FlashcardSection[] = [];

    for (const rawSection of rawSections) {
      const items: FlashcardItem[] = rawSection.links.map((link) => {
        const rel = index.relationshipsById.get(link.edgeId);
        const label = formatNodeLabel(link.structureId, index);
        const note = rel?.note;
        const hasNote = note !== undefined && note.length > 0;
        const item: {
          text: string;
          structureId: Id;
          edgeId: Id;
          note?: string;
          sources: readonly SourceRef[];
        } = {
          text: hasNote ? `${label} — ${note}` : label,
          structureId: link.structureId,
          edgeId: link.edgeId,
          sources: rel ? rel.sources : [],
        };
        if (hasNote) {
          item.note = note;
        }
        return item;
      });

      if (items.length > 0) {
        sections.push({ heading: rawSection.heading, items });
      }
    }

    if (summary === undefined && sections.length === 0) {
      continue;
    }

    const card: {
      structureId: Id;
      title: string;
      latinName?: string;
      summary?: { readonly text: string; readonly sources: readonly SourceRef[] };
      sections: readonly FlashcardSection[];
    } = {
      structureId,
      title: formatNodeLabel(structureId, index),
      sections,
    };

    if (concept.latinName !== undefined) {
      card.latinName = concept.latinName.value;
    }
    if (summary !== undefined) {
      card.summary = summary;
    }

    cards.push(card);
  }

  return cards;
}

/**
 * Leitner order: lower boxes first; within a box, seeded shuffle.
 */
export function orderDeck(
  cards: readonly Flashcard[],
  boxOf: (id: Id) => LeitnerBox,
  seed: number,
): Flashcard[] {
  const buckets: Record<LeitnerBox, Flashcard[]> = {
    1: [],
    2: [],
    3: [],
    4: [],
    5: [],
  };

  for (const card of cards) {
    const box = boxOf(card.structureId);
    const bucket = buckets[box] ?? buckets[1];
    bucket.push(card);
  }

  const rng = createRng(seed);
  const ordered: Flashcard[] = [];
  for (const box of LEITNER_BOXES) {
    const bucket = buckets[box];
    if (bucket.length > 0) {
      ordered.push(...shuffle(bucket, rng));
    }
  }

  return ordered;
}
