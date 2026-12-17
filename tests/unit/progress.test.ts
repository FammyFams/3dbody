import { describe, expect, it } from 'vitest';
import {
  createProgressStore,
  emptyProgress,
  getFlashcardBox,
  isBookmarked,
  markStudied,
  parseProgress,
  PROGRESS_STORAGE_KEY,
  pruneProgress,
  QUIZ_HISTORY_LIMIT,
  RECENT_LIMIT,
  recordQuiz,
  toggleBookmark,
  updateFlashcardBox,
  type QuizRecord,
  type StudyProgress,
} from '@/lib/study/progress';

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & {
  readonly data: Map<string, string>;
} {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string): string | null {
      return data.has(key) ? (data.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
    removeItem(key: string): void {
      data.delete(key);
    },
  };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value);
    for (const prop of Object.values(value as Record<string, unknown>)) {
      deepFreeze(prop);
    }
  }
  return value;
}

describe('study progress (src/lib/study/progress.ts)', () => {
  it('emptyProgress returns fresh v1 progress objects each time', () => {
    const a = emptyProgress();
    const b = emptyProgress();

    expect(a).toEqual({
      version: 1,
      studied: {},
      bookmarks: [],
      recent: [],
      quizHistory: [],
      incorrect: {},
      flashcardBoxes: {},
    });
    expect(a).not.toBe(b);
    expect(a.studied).not.toBe(b.studied);
    expect(a.bookmarks).not.toBe(b.bookmarks);
    expect(a.recent).not.toBe(b.recent);
    expect(a.quizHistory).not.toBe(b.quizHistory);
    expect(a.incorrect).not.toBe(b.incorrect);
    expect(a.flashcardBoxes).not.toBe(b.flashcardBoxes);
  });

  describe('parseProgress', () => {
    it('returns emptyProgress for null, corrupt JSON, arrays, primitives, and wrong version', () => {
      const empty = emptyProgress();
      expect(parseProgress(null)).toEqual(empty);
      expect(parseProgress('')).toEqual(empty);
      expect(parseProgress('   ')).toEqual(empty);
      expect(parseProgress('{')).toEqual(empty);
      expect(parseProgress('[]')).toEqual(empty);
      expect(parseProgress('null')).toEqual(empty);
      expect(parseProgress('42')).toEqual(empty);
      expect(parseProgress('"hello"')).toEqual(empty);
      expect(parseProgress('{}')).toEqual(empty);
      expect(parseProgress(JSON.stringify({ version: 2, bookmarks: ['a'] }))).toEqual(empty);
      expect(parseProgress(JSON.stringify({ version: '1', bookmarks: ['a'] }))).toEqual(empty);
    });

    it('defaults fields with wrong top-level shapes without throwing', () => {
      const raw = JSON.stringify({
        version: 1,
        studied: ['not-a-record'],
        bookmarks: 'not-an-array',
        recent: { a: 1 },
        quizHistory: 123,
        incorrect: ['nope'],
        flashcardBoxes: null,
      });
      expect(parseProgress(raw)).toEqual(emptyProgress());
    });

    it('drops invalid entries individually while preserving valid ones and enforcing caps', () => {
      const validQuiz: QuizRecord = {
        date: '2026-12-17T08:00:00Z',
        seed: 42,
        score: 4,
        total: 5,
        scope: 'upper_limb_right',
      };
      const rawRecent = [
        'a',
        123,
        '',
        'a', // duplicate
        ...Array.from({ length: RECENT_LIMIT + 5 }, (_, i) => `item_${i}`),
      ];
      const rawQuizHistory = [
        { ...validQuiz, extraIgnored: true },
        { date: '', seed: 1, score: 1, total: 1, scope: 'all' }, // empty date
        { date: '2026-12-17', seed: 'bad', score: 1, total: 1, scope: 'all' }, // bad seed
        { date: '2026-12-17', seed: 1, score: 6, total: 5, scope: 'all' }, // score > total
        { date: '2026-12-17', seed: 1, score: -1, total: 5, scope: 'all' }, // negative score
        { date: '2026-12-17', seed: 1, score: 1.5, total: 5, scope: 'all' }, // non-integer
        { date: '2026-12-17', seed: 1, score: 1, total: 5, scope: 99 }, // bad scope
        null,
        ...Array.from({ length: QUIZ_HISTORY_LIMIT + 5 }, (_, i) => ({
          date: `2026-12-01T00:00:${String(i).padStart(2, '0')}Z`,
          seed: i,
          score: 1,
          total: 2,
          scope: 'all',
        })),
      ];

      const raw = JSON.stringify({
        version: 1,
        studied: {
          median_nerve_right: '2026-12-17T00:00:00Z',
          bad_num: 123,
          bad_empty: '',
          '': '2026-12-17T00:00:00Z',
        },
        bookmarks: ['b1', 42, null, '', 'b2', 'b1'],
        recent: rawRecent,
        quizHistory: rawQuizHistory,
        incorrect: {
          q_ok: 3,
          q_zero: 0,
          q_neg: -2,
          q_float: 1.5,
          q_str: '2',
        },
        flashcardBoxes: {
          c1: 1,
          c5: 5,
          c0: 0,
          c6: 6,
          c_float: 2.5,
          c_str: '3',
        },
      });

      const parsed = parseProgress(raw);
      expect(parsed.version).toBe(1);
      expect(parsed.studied).toEqual({
        median_nerve_right: '2026-12-17T00:00:00Z',
      });
      expect(parsed.bookmarks).toEqual(['b1', 'b2']);
      expect(parsed.recent).toHaveLength(RECENT_LIMIT);
      expect(parsed.recent[0]).toBe('a');
      expect(parsed.recent[1]).toBe('item_0');
      expect(new Set(parsed.recent).size).toBe(RECENT_LIMIT);

      expect(parsed.quizHistory).toHaveLength(QUIZ_HISTORY_LIMIT);
      expect(parsed.quizHistory[0]).toEqual(validQuiz);
      expect(Object.keys(parsed.quizHistory[0] ?? {})).not.toContain('extraIgnored');

      expect(parsed.incorrect).toEqual({ q_ok: 3 });
      expect(parsed.flashcardBoxes).toEqual({ c1: 1, c5: 5 });
    });

    it('ignores prototype-pollution keys in JSON payloads', () => {
      const raw =
        '{"version":1,"studied":{"__proto__":"2026-01-01","valid":"2026-01-01"},"incorrect":{"__proto__":2,"q1":1},"flashcardBoxes":{"constructor":3,"s1":2}}';
      const parsed = parseProgress(raw);
      expect(parsed.studied).toEqual({ valid: '2026-01-01' });
      expect(parsed.incorrect).toEqual({ q1: 1 });
      expect(parsed.flashcardBoxes).toEqual({ s1: 2 });
    });
  });

  describe('markStudied', () => {
    it('records studied timestamp, moves id to front of recent, deduplicates, and caps at RECENT_LIMIT', () => {
      let p = deepFreeze(emptyProgress());
      p = markStudied(p, 's1', '2026-12-17T01:00:00Z');
      p = markStudied(p, 's2', '2026-12-17T02:00:00Z');
      p = markStudied(p, 's1', '2026-12-17T03:00:00Z');

      expect(p.studied).toEqual({
        s1: '2026-12-17T03:00:00Z',
        s2: '2026-12-17T02:00:00Z',
      });
      expect(p.recent).toEqual(['s1', 's2']);

      for (let i = 0; i < RECENT_LIMIT + 10; i += 1) {
        p = markStudied(p, `struct_${i}`, `2026-12-17T04:00:${String(i).padStart(2, '0')}Z`);
      }

      expect(p.recent).toHaveLength(RECENT_LIMIT);
      expect(p.recent[0]).toBe(`struct_${RECENT_LIMIT + 9}`);
      expect(p.recent[RECENT_LIMIT - 1]).toBe('struct_10');
      expect(p.recent).not.toContain('s1');
      expect(p.studied.s1).toBe('2026-12-17T03:00:00Z');
    });

    it('is immutable and does not mutate input progress', () => {
      const initial = deepFreeze(markStudied(emptyProgress(), 's1', '2026-12-17T00:00:00Z'));
      const next = markStudied(initial, 's2', '2026-12-17T01:00:00Z');

      expect(next).not.toBe(initial);
      expect(initial.studied).toEqual({ s1: '2026-12-17T00:00:00Z' });
      expect(initial.recent).toEqual(['s1']);
      expect(next.recent).toEqual(['s2', 's1']);
    });
  });

  describe('toggleBookmark and isBookmarked', () => {
    it('adds in insertion order, checks membership, removes on second toggle, and is immutable', () => {
      const p0 = deepFreeze(emptyProgress());
      expect(isBookmarked(p0, 'a')).toBe(false);

      const p1 = deepFreeze(toggleBookmark(p0, 'a'));
      const p2 = deepFreeze(toggleBookmark(p1, 'b'));
      const p3 = deepFreeze(toggleBookmark(p2, 'c'));
      expect(p3.bookmarks).toEqual(['a', 'b', 'c']);
      expect(isBookmarked(p3, 'b')).toBe(true);

      const p4 = toggleBookmark(p3, 'b');
      expect(p4.bookmarks).toEqual(['a', 'c']);
      expect(isBookmarked(p4, 'b')).toBe(false);
      expect(p3.bookmarks).toEqual(['a', 'b', 'c']);
    });
  });

  describe('recordQuiz', () => {
    it('prepends newest quiz, caps history at QUIZ_HISTORY_LIMIT, and increments incorrect counts immutably', () => {
      let p = deepFreeze(emptyProgress());
      const first: QuizRecord = {
        date: '2026-12-17T01:00:00Z',
        seed: 100,
        score: 3,
        total: 5,
        scope: 'forearm_right',
      };
      p = deepFreeze(recordQuiz(p, first, ['q1', 'q2']));
      expect(p.quizHistory).toEqual([first]);
      expect(p.incorrect).toEqual({ q1: 1, q2: 1 });

      const second: QuizRecord = {
        date: '2026-12-17T02:00:00Z',
        seed: 200,
        score: 4,
        total: 5,
        scope: 'forearm_right',
      };
      const p2 = recordQuiz(p, second, ['q2', 'q3']);
      expect(p2.quizHistory).toEqual([second, first]);
      expect(p2.incorrect).toEqual({ q1: 1, q2: 2, q3: 1 });
      // Original untouched
      expect(p.quizHistory).toEqual([first]);
      expect(p.incorrect).toEqual({ q1: 1, q2: 1 });

      let capped: StudyProgress = p2;
      for (let i = 0; i < QUIZ_HISTORY_LIMIT + 5; i += 1) {
        capped = recordQuiz(
          capped,
          {
            date: `2026-12-17T03:00:${String(i).padStart(2, '0')}Z`,
            seed: i,
            score: 5,
            total: 5,
            scope: 'all',
          },
          [],
        );
      }
      expect(capped.quizHistory).toHaveLength(QUIZ_HISTORY_LIMIT);
      expect(capped.quizHistory[0]?.seed).toBe(QUIZ_HISTORY_LIMIT + 4);
      expect(capped.quizHistory[QUIZ_HISTORY_LIMIT - 1]?.seed).toBe(5);
    });
  });

  describe('Leitner flashcard boxes (getFlashcardBox, updateFlashcardBox)', () => {
    it('defaults to box 1, promotes up to 5 when known, resets to 1 on again, and is immutable', () => {
      const p0 = deepFreeze(emptyProgress());
      expect(getFlashcardBox(p0, 'median_nerve_right')).toBe(1);
      // Safe against Object.prototype keys
      expect(getFlashcardBox(p0, 'toString')).toBe(1);

      const p1 = deepFreeze(updateFlashcardBox(p0, 'median_nerve_right', true));
      expect(getFlashcardBox(p1, 'median_nerve_right')).toBe(2);
      expect(getFlashcardBox(p0, 'median_nerve_right')).toBe(1);

      const p2 = updateFlashcardBox(p1, 'median_nerve_right', true);
      const p3 = updateFlashcardBox(p2, 'median_nerve_right', true);
      const p4 = updateFlashcardBox(p3, 'median_nerve_right', true);
      const p5 = deepFreeze(updateFlashcardBox(p4, 'median_nerve_right', true));
      expect(getFlashcardBox(p2, 'median_nerve_right')).toBe(3);
      expect(getFlashcardBox(p3, 'median_nerve_right')).toBe(4);
      expect(getFlashcardBox(p4, 'median_nerve_right')).toBe(5);
      expect(getFlashcardBox(p5, 'median_nerve_right')).toBe(5);

      const reset = updateFlashcardBox(p5, 'median_nerve_right', false);
      expect(getFlashcardBox(reset, 'median_nerve_right')).toBe(1);
      expect(getFlashcardBox(p5, 'median_nerve_right')).toBe(5);
    });
  });

  describe('pruneProgress', () => {
    it('drops structure IDs not in validIds across studied, bookmarks, recent, and flashcardBoxes', () => {
      let p = emptyProgress();
      p = markStudied(p, 'keep_a', '2026-12-17T01:00:00Z');
      p = markStudied(p, 'drop_x', '2026-12-17T02:00:00Z');
      p = markStudied(p, 'keep_b', '2026-12-17T03:00:00Z');
      p = toggleBookmark(p, 'drop_x');
      p = toggleBookmark(p, 'keep_a');
      p = toggleBookmark(p, 'drop_y');
      p = toggleBookmark(p, 'keep_b');
      p = updateFlashcardBox(p, 'keep_a', true);
      p = updateFlashcardBox(p, 'drop_x', true);
      p = recordQuiz(
        p,
        { date: '2026-12-17T04:00:00Z', seed: 7, score: 2, total: 3, scope: 'all' },
        ['innervation:keep_a'],
      );
      deepFreeze(p);

      const pruned = pruneProgress(p, new Set(['keep_a', 'keep_b']));
      expect(pruned.studied).toEqual({
        keep_a: '2026-12-17T01:00:00Z',
        keep_b: '2026-12-17T03:00:00Z',
      });
      expect(pruned.bookmarks).toEqual(['keep_a', 'keep_b']);
      expect(pruned.recent).toEqual(['keep_b', 'keep_a']);
      expect(pruned.flashcardBoxes).toEqual({ keep_a: 2 });
      expect(pruned.quizHistory).toEqual(p.quizHistory);
      expect(pruned.incorrect).toEqual(p.incorrect);
      expect(pruned.quizHistory).not.toBe(p.quizHistory);
      expect(pruned.incorrect).not.toBe(p.incorrect);
    });
  });

  describe('createProgressStore', () => {
    it('loads, saves, and clears using provided storage and default/custom key', () => {
      const storage = createMemoryStorage();
      const store = createProgressStore(storage);

      expect(store.load()).toEqual(emptyProgress());

      let progress = markStudied(emptyProgress(), 'pronator_teres_right', '2026-12-17T05:00:00Z');
      progress = toggleBookmark(progress, 'pronator_teres_right');
      progress = updateFlashcardBox(progress, 'pronator_teres_right', true);

      expect(store.save(progress)).toBe(true);
      expect(storage.data.has(PROGRESS_STORAGE_KEY)).toBe(true);
      expect(store.load()).toEqual(progress);

      store.clear();
      expect(storage.data.has(PROGRESS_STORAGE_KEY)).toBe(false);
      expect(store.load()).toEqual(emptyProgress());

      const customStore = createProgressStore(storage, 'custom:key');
      expect(customStore.save(progress)).toBe(true);
      expect(storage.data.has('custom:key')).toBe(true);
      expect(customStore.load()).toEqual(progress);
    });

    it('handles undefined storage gracefully (SSR / privacy mode)', () => {
      const store = createProgressStore(undefined);
      expect(store.load()).toEqual(emptyProgress());
      expect(store.save(emptyProgress())).toBe(false);
      expect(() => store.clear()).not.toThrow();
    });

    it('returns false on quota/security errors in setItem and never throws on getItem/removeItem errors', () => {
      const throwingStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
        getItem() {
          throw new Error('SecurityError');
        },
        setItem() {
          throw new Error('QuotaExceededError');
        },
        removeItem() {
          throw new Error('SecurityError');
        },
      };

      const store = createProgressStore(throwingStorage);
      expect(store.load()).toEqual(emptyProgress());
      expect(store.save(emptyProgress())).toBe(false);
      expect(() => store.clear()).not.toThrow();
    });

    it('recovers cleanly when storage contains corrupt JSON', () => {
      const storage = createMemoryStorage();
      storage.setItem(PROGRESS_STORAGE_KEY, '{not-valid-json');
      const store = createProgressStore(storage);
      expect(store.load()).toEqual(emptyProgress());
    });
  });
});
