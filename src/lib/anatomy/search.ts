import type { AnatomicalStructure, Concept, Id, Side, SystemDef } from './schema';
import type { RegionIndex } from './regions';

export type MatchKind = 'exact' | 'prefix' | 'substring';
export type MatchField = 'name' | 'alias' | 'latinName' | 'region' | 'system' | 'side';

export interface SearchResult {
  readonly structureId: Id;
  readonly matchKind: MatchKind;
  readonly matchField: MatchField;
  readonly matchedText: string;
  readonly reason: string;
  readonly score: number;
}

export interface SearchOptions {
  readonly limit?: number;
}

interface IndexedField {
  readonly field: MatchField;
  readonly original: string;
  readonly normalized: string;
  readonly tokens: readonly string[];
}

interface SearchEntry {
  readonly structureId: Id;
  readonly side: Side;
  readonly fields: readonly IndexedField[];
  readonly contentFields: readonly IndexedField[];
  readonly allTokens: readonly string[];
  readonly allNormalized: string;
}

export interface SearchIndex {
  readonly entries: readonly SearchEntry[];
}

const FIELD_WEIGHT: Readonly<Record<MatchField, number>> = {
  name: 600,
  alias: 500,
  latinName: 450,
  region: 300,
  system: 200,
  side: 100,
};

const MATCH_KIND_WEIGHT: Readonly<Record<MatchKind, number>> = {
  exact: 3000,
  prefix: 2000,
  substring: 1000,
};

const SIDE_WORDS: Readonly<Record<Side, readonly string[]>> = {
  left: ['left', 'L'],
  right: ['right', 'R'],
  midline: ['midline'],
  unpaired: ['unpaired'],
};

const SIDE_TOKEN_MAP: Readonly<Record<string, Side>> = {
  left: 'left',
  l: 'left',
  right: 'right',
  r: 'right',
  midline: 'midline',
  unpaired: 'unpaired',
};

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Normalizes case, Unicode diacritics, hyphens, underscores, and punctuation
 * into lowercase space-separated tokens.
 */
export function normalizeSearchText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[-_/.,():;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeSearchText(input: string): readonly string[] {
  const normalized = normalizeSearchText(input);
  return normalized.length === 0 ? [] : normalized.split(' ');
}

function makeIndexedField(field: MatchField, original: string): IndexedField | null {
  const normalized = normalizeSearchText(original);
  if (normalized.length === 0) return null;
  return {
    field,
    original,
    normalized,
    tokens: normalized.split(' '),
  };
}

function systemLabelsForStructure(
  structure: AnatomicalStructure,
  enabledSystems: readonly SystemDef[],
): readonly string[] {
  const assigned = new Set<Id>(structure.systems);
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const sys of enabledSystems) {
    let matches = assigned.has(sys.id);
    if (!matches && sys.includes) {
      for (const childId of sys.includes) {
        if (assigned.has(childId)) {
          matches = true;
          break;
        }
      }
    }
    if (matches && !seen.has(sys.label)) {
      seen.add(sys.label);
      labels.push(sys.label);
    }
  }
  return labels;
}

export function buildSearchIndex(
  structures: readonly AnatomicalStructure[],
  conceptsById: ReadonlyMap<Id, Concept>,
  enabledSystems: readonly SystemDef[],
  regions: RegionIndex,
): SearchIndex {
  const entries: SearchEntry[] = [];

  for (const structure of structures) {
    const concept = conceptsById.get(structure.conceptId);
    if (!concept) continue;

    const contentFields: IndexedField[] = [];
    const nameField = makeIndexedField('name', concept.name.value);
    if (nameField) contentFields.push(nameField);

    if (concept.aliases) {
      for (const alias of concept.aliases) {
        const f = makeIndexedField('alias', alias.value);
        if (f) contentFields.push(f);
      }
    }

    if (concept.latinName) {
      const f = makeIndexedField('latinName', concept.latinName.value);
      if (f) contentFields.push(f);
    }

    for (const regionId of regions.getRegionsForStructure(structure.id)) {
      const region = regions.regionsById.get(regionId);
      if (region) {
        const f = makeIndexedField('region', region.label);
        if (f) contentFields.push(f);
      }
    }

    for (const sysLabel of systemLabelsForStructure(structure, enabledSystems)) {
      const f = makeIndexedField('system', sysLabel);
      if (f) contentFields.push(f);
    }

    const sideFields: IndexedField[] = [];
    for (const word of SIDE_WORDS[structure.side]) {
      const f = makeIndexedField('side', word);
      if (f) sideFields.push(f);
    }

    const fields = [...contentFields, ...sideFields];
    const allTokens: string[] = [];
    for (const f of fields) {
      for (const tok of f.tokens) {
        allTokens.push(tok);
      }
    }
    const allNormalized = fields.map((f) => f.normalized).join(' ');

    entries.push({
      structureId: structure.id,
      side: structure.side,
      fields,
      contentFields,
      allTokens,
      allNormalized,
    });
  }

  entries.sort((a, b) => compareAscii(a.structureId, b.structureId));
  return { entries };
}

interface FieldMatch {
  readonly kind: MatchKind;
  readonly field: IndexedField;
  readonly sameFieldAllTokens: boolean;
}

function evaluateFieldAgainstQuery(
  field: IndexedField,
  queryNormalized: string,
  queryTokens: readonly string[],
): FieldMatch | null {
  if (field.normalized === queryNormalized) {
    return { kind: 'exact', field, sameFieldAllTokens: true };
  }

  // All tokens prefix-match tokens inside this single field
  const allPrefixInField = queryTokens.every((qt) =>
    field.tokens.some((ft) => ft.startsWith(qt)),
  );
  if (allPrefixInField) {
    // Check if every query token is an exact token match inside the field (e.g. single token exact)
    const exactSingleToken =
      queryTokens.length === 1 &&
      field.tokens.length === 1 &&
      field.tokens[0] === queryTokens[0];
    return {
      kind: exactSingleToken ? 'exact' : 'prefix',
      field,
      sameFieldAllTokens: true,
    };
  }

  // All tokens substring-match inside this single field
  const allSubInField = queryTokens.every((qt) => field.normalized.includes(qt));
  if (allSubInField) {
    return { kind: 'substring', field, sameFieldAllTokens: true };
  }

  return null;
}

function matchEntryTokens(
  tokens: readonly string[],
  fields: readonly IndexedField[],
): FieldMatch | null {
  if (tokens.length === 0) return null;
  const joined = tokens.join(' ');

  let best: FieldMatch | null = null;
  let bestRank = -1;

  for (const field of fields) {
    const fm = evaluateFieldAgainstQuery(field, joined, tokens);
    if (!fm) continue;
    const rank = MATCH_KIND_WEIGHT[fm.kind] + FIELD_WEIGHT[fm.field.field] + 250;
    if (rank > bestRank) {
      bestRank = rank;
      best = fm;
    }
  }
  if (best) return best;

  // Cross-field match: every token matches some field (prefix or substring)
  let allPrefix = true;
  let allSubstring = true;
  let bestFieldForCross: IndexedField | null = null;
  let bestFieldWeight = -1;

  for (const qt of tokens) {
    let tokenPrefix = false;
    let tokenSub = false;
    for (const field of fields) {
      if (field.tokens.some((ft) => ft.startsWith(qt))) {
        tokenPrefix = true;
        tokenSub = true;
        if (FIELD_WEIGHT[field.field] > bestFieldWeight) {
          bestFieldWeight = FIELD_WEIGHT[field.field];
          bestFieldForCross = field;
        }
      } else if (field.normalized.includes(qt)) {
        tokenSub = true;
        if (FIELD_WEIGHT[field.field] > bestFieldWeight) {
          bestFieldWeight = FIELD_WEIGHT[field.field];
          bestFieldForCross = field;
        }
      }
    }
    if (!tokenPrefix) allPrefix = false;
    if (!tokenSub) {
      allSubstring = false;
      break;
    }
  }

  if (!allSubstring || !bestFieldForCross) return null;
  return {
    kind: allPrefix ? 'prefix' : 'substring',
    field: bestFieldForCross,
    sameFieldAllTokens: false,
  };
}

function buildReason(matchKind: MatchKind, field: IndexedField, sideMatched: boolean): string {
  const kindLabel =
    matchKind === 'exact' ? 'Exact' : matchKind === 'prefix' ? 'Prefix' : 'Substring';
  const fieldLabel =
    field.field === 'latinName' ? 'Latin name' : field.field;
  const suffix = sideMatched && field.field !== 'side' ? ' (side match)' : '';
  return `${kindLabel} ${fieldLabel} match: "${field.original}"${suffix}`;
}

/**
 * Pure, dependency-free search over published structures.
 * Ranks exact > prefix > substring, weights name > alias > latinName > region > system > side,
 * and respects side tokens ("left"/"right"/"L"/"R"/"midline"/"unpaired").
 */
export function searchStructures(
  searchIndex: SearchIndex,
  query: string,
  options?: SearchOptions,
): readonly SearchResult[] {
  const tokens = tokenizeSearchText(query);
  if (tokens.length === 0) return [];

  // Detect explicit side hints in the query
  const sideHints: Side[] = [];
  const contentTokens: string[] = [];
  for (const tok of tokens) {
    const mappedSide = SIDE_TOKEN_MAP[tok];
    if (mappedSide !== undefined) {
      sideHints.push(mappedSide);
    } else {
      contentTokens.push(tok);
    }
  }

  // If multiple conflicting side hints are typed (e.g. "left right"), treat all as normal tokens
  const uniqueSideHints = Array.from(new Set(sideHints));
  const activeSideHint: Side | null = uniqueSideHints.length === 1 ? (uniqueSideHints[0] ?? null) : null;

  const results: SearchResult[] = [];

  for (const entry of searchIndex.entries) {
    let bestMatch: FieldMatch | null = null;
    let sideMatched = false;

    if (activeSideHint !== null && contentTokens.length > 0) {
      // Side-qualified query (e.g. "right median" or "L biceps"):
      // Must match requested side when matching contentTokens cleanly.
      if (entry.side === activeSideHint) {
        const contentMatch = matchEntryTokens(contentTokens, entry.contentFields);
        if (contentMatch) {
          bestMatch = contentMatch;
          sideMatched = true;
        }
      }
      // Also allow full raw token match against non-side fields (in case a single-letter token
      // like "r" is genuinely part of a content field), though side-matching structures score higher.
      if (!bestMatch) {
        const rawContentMatch = matchEntryTokens(tokens, entry.contentFields);
        if (rawContentMatch) {
          bestMatch = rawContentMatch;
          sideMatched = entry.side === activeSideHint;
        }
      }
    } else if (activeSideHint !== null && contentTokens.length === 0) {
      // Pure side query (e.g. "right", "left", "L", "R")
      if (entry.side === activeSideHint) {
        const sideField = entry.fields.find((f) => f.field === 'side');
        if (sideField) {
          bestMatch = { kind: 'exact', field: sideField, sameFieldAllTokens: true };
          sideMatched = true;
        }
      } else {
        // For single-letter "l"/"r", also allow prefix match on content fields below exact side matches
        const contentMatch = matchEntryTokens(tokens, entry.contentFields);
        if (contentMatch && contentMatch.kind !== 'substring') {
          bestMatch = contentMatch;
        }
      }
    } else {
      // General query without side hint
      bestMatch = matchEntryTokens(tokens, entry.fields);
    }

    if (!bestMatch) continue;

    const score =
      MATCH_KIND_WEIGHT[bestMatch.kind] +
      FIELD_WEIGHT[bestMatch.field.field] +
      (bestMatch.sameFieldAllTokens ? 250 : 0) +
      (sideMatched ? 500 : 0);

    results.push({
      structureId: entry.structureId,
      matchKind: bestMatch.kind,
      matchField: bestMatch.field.field,
      matchedText: bestMatch.field.original,
      reason: buildReason(bestMatch.kind, bestMatch.field, sideMatched),
      score,
    });
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return compareAscii(a.structureId, b.structureId);
  });

  if (options?.limit !== undefined && options.limit >= 0) {
    return results.slice(0, options.limit);
  }
  return results;
}
