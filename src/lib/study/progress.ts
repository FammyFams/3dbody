import type { Id } from '@/lib/anatomy/schema';

export const PROGRESS_STORAGE_KEY = '3dbody:v1:progress';
export const RECENT_LIMIT = 20;
export const QUIZ_HISTORY_LIMIT = 50;

export type LeitnerBox = 1 | 2 | 3 | 4 | 5;

export interface QuizRecord {
  readonly date: string;
  readonly seed: number;
  readonly score: number;
  readonly total: number;
  readonly scope: string;
}

export interface StudyProgress {
  readonly version: 1;
  readonly studied: Readonly<Record<Id, string>>;
  readonly bookmarks: readonly Id[];
  readonly recent: readonly Id[];
  readonly quizHistory: readonly QuizRecord[];
  readonly incorrect: Readonly<Record<string, number>>;
  readonly flashcardBoxes: Readonly<Record<Id, LeitnerBox>>;
}

export interface ProgressStore {
  load(): StudyProgress;
  save(p: StudyProgress): boolean;
  clear(): void;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeNonEmptyKey(key: string): boolean {
  return key.length > 0 && key !== '__proto__' && key !== 'constructor' && key !== 'prototype';
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isLeitnerBox(value: unknown): value is LeitnerBox {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5;
}

function parseQuizRecord(value: unknown): QuizRecord | null {
  if (!isPlainObject(value)) return null;
  const { date, seed, score, total, scope } = value;
  if (!isNonEmptyString(date)) return null;
  if (typeof seed !== 'number' || !Number.isFinite(seed)) return null;
  if (typeof score !== 'number' || !Number.isInteger(score) || score < 0) return null;
  if (typeof total !== 'number' || !Number.isInteger(total) || total < 0) return null;
  if (score > total) return null;
  if (typeof scope !== 'string') return null;
  return { date, seed, score, total, scope };
}

export function emptyProgress(): StudyProgress {
  return {
    version: 1,
    studied: {},
    bookmarks: [],
    recent: [],
    quizHistory: [],
    incorrect: {},
    flashcardBoxes: {},
  };
}

/**
 * Never throws: null/corrupt JSON/wrong version/wrong shapes -> emptyProgress();
 * drops invalid entries individually.
 */
export function parseProgress(raw: string | null): StudyProgress {
  if (raw === null || typeof raw !== 'string' || raw.trim().length === 0) {
    return emptyProgress();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyProgress();
  }

  if (!isPlainObject(parsed) || parsed.version !== 1) {
    return emptyProgress();
  }

  const studied: Record<Id, string> = {};
  if (isPlainObject(parsed.studied)) {
    for (const [key, value] of Object.entries(parsed.studied)) {
      if (isSafeNonEmptyKey(key) && isNonEmptyString(value)) {
        studied[key] = value;
      }
    }
  }

  const bookmarks: Id[] = [];
  if (Array.isArray(parsed.bookmarks)) {
    const seen = new Set<Id>();
    for (const item of parsed.bookmarks) {
      if (isNonEmptyString(item) && !seen.has(item)) {
        seen.add(item);
        bookmarks.push(item);
      }
    }
  }

  const recent: Id[] = [];
  if (Array.isArray(parsed.recent)) {
    const seen = new Set<Id>();
    for (const item of parsed.recent) {
      if (recent.length >= RECENT_LIMIT) break;
      if (isNonEmptyString(item) && !seen.has(item)) {
        seen.add(item);
        recent.push(item);
      }
    }
  }

  const quizHistory: QuizRecord[] = [];
  if (Array.isArray(parsed.quizHistory)) {
    for (const item of parsed.quizHistory) {
      if (quizHistory.length >= QUIZ_HISTORY_LIMIT) break;
      const record = parseQuizRecord(item);
      if (record !== null) {
        quizHistory.push(record);
      }
    }
  }

  const incorrect: Record<string, number> = {};
  if (isPlainObject(parsed.incorrect)) {
    for (const [key, value] of Object.entries(parsed.incorrect)) {
      if (
        isSafeNonEmptyKey(key) &&
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value > 0
      ) {
        incorrect[key] = value;
      }
    }
  }

  const flashcardBoxes: Record<Id, LeitnerBox> = {};
  if (isPlainObject(parsed.flashcardBoxes)) {
    for (const [key, value] of Object.entries(parsed.flashcardBoxes)) {
      if (isSafeNonEmptyKey(key) && isLeitnerBox(value)) {
        flashcardBoxes[key] = value;
      }
    }
  }

  return {
    version: 1,
    studied,
    bookmarks,
    recent,
    quizHistory,
    incorrect,
    flashcardBoxes,
  };
}

export function markStudied(p: StudyProgress, structureId: Id, nowIso: string): StudyProgress {
  const studied: Record<Id, string> = { ...p.studied, [structureId]: nowIso };
  const recent: Id[] = [structureId, ...p.recent.filter((id) => id !== structureId)].slice(
    0,
    RECENT_LIMIT,
  );
  return {
    ...p,
    studied,
    recent,
  };
}

export function toggleBookmark(p: StudyProgress, structureId: Id): StudyProgress {
  const exists = p.bookmarks.includes(structureId);
  const bookmarks: Id[] = exists
    ? p.bookmarks.filter((id) => id !== structureId)
    : [...p.bookmarks, structureId];
  return {
    ...p,
    bookmarks,
  };
}

export function isBookmarked(p: StudyProgress, structureId: Id): boolean {
  return p.bookmarks.includes(structureId);
}

export function recordQuiz(
  p: StudyProgress,
  record: QuizRecord,
  incorrectKeys: readonly string[],
): StudyProgress {
  const nextRecord: QuizRecord = {
    date: record.date,
    seed: record.seed,
    score: record.score,
    total: record.total,
    scope: record.scope,
  };
  const quizHistory: QuizRecord[] = [nextRecord, ...p.quizHistory].slice(0, QUIZ_HISTORY_LIMIT);

  const incorrect: Record<string, number> = { ...p.incorrect };
  for (const key of incorrectKeys) {
    if (!isSafeNonEmptyKey(key)) continue;
    const prev = Object.prototype.hasOwnProperty.call(incorrect, key) ? (incorrect[key] ?? 0) : 0;
    incorrect[key] = prev + 1;
  }

  return {
    ...p,
    quizHistory,
    incorrect,
  };
}

export function getFlashcardBox(p: StudyProgress, structureId: Id): LeitnerBox {
  if (Object.prototype.hasOwnProperty.call(p.flashcardBoxes, structureId)) {
    const box = p.flashcardBoxes[structureId];
    if (box !== undefined) {
      return box;
    }
  }
  return 1;
}

export function updateFlashcardBox(
  p: StudyProgress,
  structureId: Id,
  known: boolean,
): StudyProgress {
  const currentBox = getFlashcardBox(p, structureId);
  const nextBox: LeitnerBox = known
    ? (Math.min(currentBox + 1, 5) as LeitnerBox)
    : 1;
  const flashcardBoxes: Record<Id, LeitnerBox> = {
    ...p.flashcardBoxes,
    [structureId]: nextBox,
  };
  return {
    ...p,
    flashcardBoxes,
  };
}

/**
 * Drops IDs not in validIds (structures removed in a data update).
 */
export function pruneProgress(p: StudyProgress, validIds: ReadonlySet<Id>): StudyProgress {
  const studied: Record<Id, string> = {};
  for (const [id, date] of Object.entries(p.studied)) {
    if (validIds.has(id)) {
      studied[id] = date;
    }
  }

  const bookmarks = p.bookmarks.filter((id) => validIds.has(id));
  const recent = p.recent.filter((id) => validIds.has(id));

  const flashcardBoxes: Record<Id, LeitnerBox> = {};
  for (const [id, box] of Object.entries(p.flashcardBoxes)) {
    if (validIds.has(id)) {
      flashcardBoxes[id] = box;
    }
  }

  return {
    version: 1,
    studied,
    bookmarks,
    recent,
    quizHistory: p.quizHistory.slice(),
    incorrect: { ...p.incorrect },
    flashcardBoxes,
  };
}

/**
 * `storage` may be undefined (SSR, privacy mode); save returns false on
 * quota/security errors instead of throwing.
 */
export function createProgressStore(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined,
  key: string = PROGRESS_STORAGE_KEY,
): ProgressStore {
  return {
    load(): StudyProgress {
      if (!storage) return emptyProgress();
      try {
        return parseProgress(storage.getItem(key));
      } catch {
        return emptyProgress();
      }
    },
    save(p: StudyProgress): boolean {
      if (!storage) return false;
      try {
        storage.setItem(key, JSON.stringify(p));
        return true;
      } catch {
        return false;
      }
    },
    clear(): void {
      if (!storage) return;
      try {
        storage.removeItem(key);
      } catch {
        // Ignore storage errors (e.g. security restrictions in privacy mode)
      }
    },
  };
}
