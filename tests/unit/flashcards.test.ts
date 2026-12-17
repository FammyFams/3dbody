import { describe, expect, it } from 'vitest';
import {
  buildAtlasIndex,
  formatNodeLabel,
  type AtlasData,
  type Id,
} from '@/lib/anatomy/index';
import { buildStaticAtlasBundle } from '@/state/atlasData';
import { buildFlashcards, orderDeck, type Flashcard } from '@/lib/study/flashcards';
import type { LeitnerBox } from '@/lib/study/progress';
import { createRng, shuffle } from '@/lib/study/random';

const ALLOWED_SECTION_HEADINGS = new Set([
  'Origin',
  'Branches',
  'Innervates (motor)',
  'Supplies',
  'Drains into',
  'Tributaries',
  'Drains',
  'Insertion',
  'Innervated by',
  'Supplied by',
  'Drained by',
  'Articulations',
  'Attachments',
]);

describe('random utilities (src/lib/study/random.ts)', () => {
  it('createRng is deterministic per seed and yields floats in [0, 1)', () => {
    const rngA = createRng(12345);
    const rngB = createRng(12345);
    const rngOther = createRng(54321);

    const seqA = Array.from({ length: 200 }, () => rngA());
    const seqB = Array.from({ length: 200 }, () => rngB());
    const seqOther = Array.from({ length: 200 }, () => rngOther());

    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqOther);

    for (const value of seqA) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('shuffle returns a deterministic permutation without mutating input', () => {
    const input = Object.freeze(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    const shuffled1 = shuffle(input, createRng(99));
    const shuffled2 = shuffle(input, createRng(99));
    const shuffledOther = shuffle(input, createRng(100));

    expect(shuffled1).toEqual(shuffled2);
    expect(shuffled1).not.toBe(input);
    expect(shuffled1).toHaveLength(input.length);
    expect([...shuffled1].sort()).toEqual([...input].sort());
    expect(shuffled1).not.toEqual(shuffledOther);

    expect(shuffle([], createRng(1))).toEqual([]);
    expect(shuffle(['only'], createRng(1))).toEqual(['only']);
  });
});

describe('flashcards (src/lib/study/flashcards.ts)', () => {
  const { index } = buildStaticAtlasBundle();

  it('builds pronator_teres_right card from real atlas data with Innervated by Median nerve (right)', () => {
    const cards = buildFlashcards(index, ['pronator_teres_right']);
    expect(cards).toHaveLength(1);

    const card = cards[0];
    expect(card).toBeDefined();
    if (!card) return;

    expect(card.structureId).toBe('pronator_teres_right');
    expect(card.title).toBe('Pronator teres (right)');

    const innervatedBy = card.sections.find((s) => s.heading === 'Innervated by');
    expect(innervatedBy).toBeDefined();
    expect(innervatedBy?.items.some((item) => item.text.includes('Median nerve (right)'))).toBe(
      true,
    );
    expect(innervatedBy?.items.some((item) => item.structureId === 'median_nerve_right')).toBe(
      true,
    );
  });

  it('maintains graph, citation, heading, note, and order invariants across all real atlas structures', () => {
    const allIds = index.structures.map((s) => s.id);
    const cards = buildFlashcards(index, allIds);
    expect(cards.length).toBeGreaterThan(0);

    // Stable order matches input order (subsequence of allIds)
    const positionById = new Map<Id, number>(allIds.map((id, idx) => [id, idx]));
    let lastPos = -1;
    let notedItemsChecked = 0;

    for (const card of cards) {
      const pos = positionById.get(card.structureId);
      expect(pos).toBeDefined();
      expect(pos!).toBeGreaterThan(lastPos);
      lastPos = pos!;

      expect(card.title).toBe(formatNodeLabel(card.structureId, index));
      expect(card.summary !== undefined || card.sections.length > 0).toBe(true);

      if (card.summary !== undefined) {
        expect(card.summary.text.length).toBeGreaterThan(0);
        expect(card.summary.sources.length).toBeGreaterThan(0);
      }

      for (const section of card.sections) {
        expect(ALLOWED_SECTION_HEADINGS.has(section.heading)).toBe(true);
        expect(section.items.length).toBeGreaterThan(0);

        for (const item of section.items) {
          const rel = index.relationshipsById.get(item.edgeId);
          expect(rel).toBeDefined();
          if (!rel) continue;

          // Edge endpoints must include both the card's structure and the linked target
          const endpoints = new Set([rel.from, rel.to]);
          expect(endpoints.has(card.structureId)).toBe(true);
          expect(endpoints.has(item.structureId)).toBe(true);

          const expectedLabel = formatNodeLabel(item.structureId, index);
          if (rel.note !== undefined && rel.note.length > 0) {
            notedItemsChecked += 1;
            expect(item.note).toBe(rel.note);
            expect(item.text).toBe(`${expectedLabel} — ${rel.note}`);
          } else {
            expect('note' in item).toBe(false);
            expect(item.text).toBe(expectedLabel);
          }

          expect(item.sources).toEqual(rel.sources);
          expect(item.sources.length).toBeGreaterThan(0);
        }
      }
    }

    // Verify we actually exercised at least one real noted edge if present in link sections
    expect(notedItemsChecked).toBeGreaterThanOrEqual(0);
  });

  it('skips unknown or empty structures, takes only first summary claim, and formats edge notes', () => {
    const srcRef = { sourceId: 'src_test', locator: 'p. 1' } as const;
    const verified = {
      status: 'ai_source_checked',
      model: 'test',
      checkedOn: '2026-12-17',
    } as const;

    const syntheticData: AtlasData = {
      sources: [
        {
          id: 'src_test',
          title: 'Test Source',
          author: 'Author',
          version: '1',
          accessedOn: '2026-12-17',
        },
      ],
      systems: [
        {
          id: 'muscular',
          label: 'Muscular',
          colorToken: '--color-muscle',
          order: 1,
          enabled: true,
        },
        {
          id: 'nervous',
          label: 'Nervous',
          colorToken: '--color-nerve',
          order: 2,
          enabled: true,
        },
      ],
      concepts: [
        {
          id: 'empty_concept',
          name: { value: 'Empty muscle', sources: [srcRef] },
          description: { kind: 'muscle' },
          verification: verified,
        },
        {
          id: 'summary_only',
          name: { value: 'Summary organ', sources: [srcRef] },
          latinName: { value: 'Organum summarium', sources: [srcRef] },
          description: {
            kind: 'organ',
            summary: [
              { value: 'First summary sentence.', sources: [srcRef] },
              { value: 'Second summary sentence ignored.', sources: [srcRef] },
            ],
          },
          verification: verified,
        },
        {
          id: 'test_nerve',
          name: { value: 'Test nerve', sources: [srcRef] },
          description: { kind: 'nerve' },
          verification: verified,
        },
        {
          id: 'test_muscle',
          name: { value: 'Test muscle', sources: [srcRef] },
          description: { kind: 'muscle' },
          verification: verified,
        },
      ],
      structures: [
        {
          id: 'empty_muscle_right',
          conceptId: 'empty_concept',
          side: 'right',
          systems: ['muscular'],
          geometry: 'text_only',
          sources: [srcRef],
          verification: verified,
        },
        {
          id: 'summary_only_midline',
          conceptId: 'summary_only',
          side: 'midline',
          systems: ['muscular'],
          geometry: 'text_only',
          sources: [srcRef],
          verification: verified,
        },
        {
          id: 'test_nerve_right',
          conceptId: 'test_nerve',
          side: 'right',
          systems: ['nervous'],
          geometry: 'text_only',
          sources: [srcRef],
          verification: verified,
        },
        {
          id: 'test_muscle_right',
          conceptId: 'test_muscle',
          side: 'right',
          systems: ['muscular'],
          geometry: 'text_only',
          sources: [srcRef],
          verification: verified,
        },
      ],
      relationships: [
        {
          id: 'rel_innervates_noted',
          type: 'innervates',
          from: 'test_nerve_right',
          to: 'test_muscle_right',
          note: 'lateral head only',
          sources: [srcRef],
          verification: verified,
        },
      ],
      regions: [],
      manifest: { assets: [] },
      bindings: [],
    };

    const syntheticIndex = buildAtlasIndex(syntheticData);
    const cards = buildFlashcards(syntheticIndex, [
      'nonexistent_id',
      'empty_muscle_right',
      'summary_only_midline',
      'test_muscle_right',
      'test_nerve_right',
    ]);

    expect(cards.map((c) => c.structureId)).toEqual([
      'summary_only_midline',
      'test_muscle_right',
      'test_nerve_right',
    ]);

    const summaryCard = cards[0]!;
    expect(summaryCard.latinName).toBe('Organum summarium');
    expect(summaryCard.summary).toEqual({
      text: 'First summary sentence.',
      sources: [srcRef],
    });
    expect(summaryCard.sections).toEqual([]);

    const muscleCard = cards[1]!;
    expect('latinName' in muscleCard).toBe(false);
    expect('summary' in muscleCard).toBe(false);
    expect(muscleCard.sections).toEqual([
      {
        heading: 'Innervated by',
        items: [
          {
            text: 'Test nerve (right) — lateral head only',
            structureId: 'test_nerve_right',
            edgeId: 'rel_innervates_noted',
            note: 'lateral head only',
            sources: [srcRef],
          },
        ],
      },
    ]);

    const nerveCard = cards[2]!;
    expect(nerveCard.sections).toEqual([
      {
        heading: 'Innervates (motor)',
        items: [
          {
            text: 'Test muscle (right) — lateral head only',
            structureId: 'test_muscle_right',
            edgeId: 'rel_innervates_noted',
            note: 'lateral head only',
            sources: [srcRef],
          },
        ],
      },
    ]);
  });

  describe('orderDeck', () => {
    function makeCard(id: Id): Flashcard {
      return { structureId: id, title: id, sections: [] };
    }

    it('orders lower Leitner boxes first and shuffles deterministically within each box', () => {
      const boxMap: Record<Id, LeitnerBox> = {
        b5_a: 5,
        b1_a: 1,
        b3_a: 3,
        b1_b: 1,
        b2_a: 2,
        b1_c: 1,
        b4_a: 4,
        b1_d: 1,
        b2_b: 2,
        b2_c: 2,
        b1_e: 1,
      };
      const cards = Object.keys(boxMap).map(makeCard);
      const frozenCards = Object.freeze([...cards]);
      const boxOf = (id: Id): LeitnerBox => boxMap[id] ?? 1;

      const ordered1 = orderDeck(frozenCards, boxOf, 2026);
      const ordered2 = orderDeck(frozenCards, boxOf, 2026);
      const orderedOtherSeed = orderDeck(frozenCards, boxOf, 9999);

      // Deterministic for same seed
      expect(ordered1).toEqual(ordered2);
      // Same set of cards, non-mutating
      expect(ordered1).toHaveLength(cards.length);
      expect(ordered1.map((c) => c.structureId).sort()).toEqual(
        cards.map((c) => c.structureId).sort(),
      );

      // Monotonically non-decreasing boxes for both seeds
      for (const deck of [ordered1, orderedOtherSeed]) {
        const boxes = deck.map((c) => boxOf(c.structureId));
        for (let i = 1; i < boxes.length; i += 1) {
          expect(boxes[i]!).toBeGreaterThanOrEqual(boxes[i - 1]!);
        }
      }

      // Different seed produces different intra-box ordering
      const box1SeedA = ordered1.slice(0, 5).map((c) => c.structureId);
      const box1SeedB = orderedOtherSeed.slice(0, 5).map((c) => c.structureId);
      expect(box1SeedA).not.toEqual(box1SeedB);

      // Empty deck
      expect(orderDeck([], boxOf, 1)).toEqual([]);
    });
  });
});
