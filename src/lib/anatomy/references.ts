import type { Id, Source, SourceRef } from './schema';

export interface GroupedReference {
  readonly number: number;
  readonly sourceId: Id;
  readonly source: Source | undefined;
  readonly locators: readonly string[];
}

interface MutableGroupedReference {
  readonly number: number;
  readonly sourceId: Id;
  readonly source: Source | undefined;
  readonly locators: string[];
  readonly locatorSet: Set<string>;
}

/**
 * Collects citation references grouped by `sourceId`, assigning one sequential
 * bibliography number per distinct source and collecting its distinct locators
 * in first-seen order.
 */
export class ReferenceCollector {
  private readonly bySourceId = new Map<Id, MutableGroupedReference>();
  private readonly items: MutableGroupedReference[] = [];
  private readonly sourcesById: ReadonlyMap<Id, Source>;

  constructor(sourcesById: ReadonlyMap<Id, Source>) {
    this.sourcesById = sourcesById;
  }

  addRefs(refs: readonly SourceRef[]): readonly number[] {
    const nums: number[] = [];
    for (const ref of refs) {
      let entry = this.bySourceId.get(ref.sourceId);
      if (!entry) {
        entry = {
          number: this.items.length + 1,
          sourceId: ref.sourceId,
          source: this.sourcesById.get(ref.sourceId),
          locators: [],
          locatorSet: new Set<string>(),
        };
        this.bySourceId.set(ref.sourceId, entry);
        this.items.push(entry);
      }

      const locator = ref.locator.trim();
      if (locator.length > 0 && !entry.locatorSet.has(locator)) {
        entry.locatorSet.add(locator);
        entry.locators.push(locator);
      }

      if (!nums.includes(entry.number)) {
        nums.push(entry.number);
      }
    }
    return nums;
  }

  getAll(): readonly GroupedReference[] {
    return this.items.map(({ number, sourceId, source, locators }) => ({
      number,
      sourceId,
      source,
      locators: locators.slice(),
    }));
  }
}
