import {
  EDGE_TYPES,
  KINDS,
  SIDES,
  type AtlasData,
  type EdgeType,
  type GeometryInventory,
  type Id,
  type Kind,
  type Side,
  type SystemDef,
} from './schema';
import { EDGE_RULES } from './rules';

export interface ValidationIssue {
  readonly file: string;
  readonly recordId: string;
  readonly field: string;
  readonly reason: string;
}

export const SLUG_REGEX = /^[a-z0-9]+(_[a-z0-9]+)*$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const FMA_REGEX = /^FMA:[0-9]+$/;
const SHA256_REGEX = /^[a-f0-9]{64}$/i;
const PROXY_NODE_PREFIX = 'region__';
const CONTEXT_NODE_PREFIX = 'context__';

const SIDE_SET: ReadonlySet<string> = new Set(SIDES);
const KIND_SET: ReadonlySet<string> = new Set(KINDS);
const EDGE_TYPE_SET: ReadonlySet<string> = new Set(EDGE_TYPES);

const TOP_LEVEL_KEYS = new Set([
  'sources',
  'concepts',
  'structures',
  'relationships',
  'regions',
  'systems',
  'manifest',
  'bindings',
  'regionProxies',
]);

const SOURCE_KEYS = new Set([
  'id',
  'title',
  'author',
  'version',
  'url',
  'doi',
  'isbn',
  'accessedOn',
]);
const SOURCE_REF_KEYS = new Set(['sourceId', 'locator']);
const CLAIM_KEYS = new Set(['value', 'sources']);
const CONCEPT_KEYS = new Set([
  'id',
  'name',
  'latinName',
  'aliases',
  'description',
  'verification',
]);
const STRUCTURE_KEYS = new Set([
  'id',
  'conceptId',
  'side',
  'systems',
  'fma',
  'descriptionOverride',
  'geometry',
  'sources',
  'verification',
]);
const REGION_KEYS = new Set([
  'id',
  'label',
  'side',
  'parentId',
  'members',
  'sources',
  'verification',
]);
const SYSTEM_KEYS = new Set(['id', 'label', 'colorToken', 'order', 'enabled', 'includes']);
const RELATIONSHIP_KEYS = new Set([
  'id',
  'type',
  'from',
  'to',
  'crossesMidline',
  'note',
  'sources',
  'verification',
]);
const MANIFEST_KEYS = new Set(['assets']);
const ASSET_ENTRY_KEYS = new Set([
  'id',
  'path',
  'sha256',
  'bytes',
  'source',
  'author',
  'url',
  'version',
  'license',
  'attribution',
  'modifications',
  'structureIds',
  'verification',
]);
const ASSET_LICENSE_KEYS = new Set(['id', 'url', 'noticeUrl']);
const BINDING_KEYS = new Set([
  'structureId',
  'side',
  'assetId',
  'nodeName',
  'sourcePart',
  'sources',
  'verification',
]);
const CAPSULE_PROXY_KEYS = new Set(['regionId', 'side', 'kind', 'a', 'b', 'radius']);
const ELLIPSOID_PROXY_KEYS = new Set(['regionId', 'side', 'kind', 'center', 'radii']);

const VERIFICATION_KEYS_BY_STATUS: Readonly<Record<string, ReadonlySet<string>>> = {
  draft: new Set(['status']),
  ai_source_checked: new Set(['status', 'model', 'checkedOn']),
  professionally_reviewed: new Set(['status', 'reviewer', 'credentials', 'reviewedOn']),
};

function descriptionKeysForKind(kind: Kind): ReadonlySet<string> {
  if (kind === 'nerve') {
    return new Set(['kind', 'summary', 'course', 'sensory', 'clinical', 'variations']);
  }
  if (kind === 'artery' || kind === 'vein') {
    return new Set(['kind', 'summary', 'course', 'clinical', 'variations']);
  }
  if (kind === 'muscle') {
    return new Set(['kind', 'summary', 'action', 'clinical', 'variations']);
  }
  return new Set(['kind', 'summary', 'clinical', 'variations']);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_REGEX.test(value)) {
    return false;
  }
  const [yStr, mStr, dStr] = value.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function isFiniteVec3(value: unknown): value is readonly [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    typeof value[0] === 'number' &&
    Number.isFinite(value[0]) &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[1]) &&
    typeof value[2] === 'number' &&
    Number.isFinite(value[2])
  );
}

function isOppositePairedSide(a: Side, b: Side): boolean {
  return (a === 'left' && b === 'right') || (a === 'right' && b === 'left');
}

function extractTrailingSideSuffix(id: string): Side | null {
  for (const side of SIDES) {
    if (id.endsWith(`_${side}`)) {
      return side;
    }
  }
  return null;
}

function checkUnknownKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  file: string,
  recordId: string,
  prefix: string,
  issues: ValidationIssue[],
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      issues.push({
        file,
        recordId,
        field: prefix ? `${prefix}.${key}` : key,
        reason: `Unknown key "${key}" is not allowed`,
      });
    }
  }
}

function validateSourceRefs(
  value: unknown,
  file: string,
  recordId: string,
  field: string,
  sourceIds: ReadonlySet<Id>,
  issues: ValidationIssue[],
): void {
  if (!Array.isArray(value) || value.length === 0) {
    issues.push({
      file,
      recordId,
      field,
      reason: 'Must be a non-empty array of SourceRef entries (at least 1 source required)',
    });
    return;
  }
  for (let i = 0; i < value.length; i += 1) {
    const item = value[i];
    const itemField = `${field}[${i}]`;
    if (!isPlainObject(item)) {
      issues.push({
        file,
        recordId,
        field: itemField,
        reason: 'SourceRef must be an object',
      });
      continue;
    }
    checkUnknownKeys(item, SOURCE_REF_KEYS, file, recordId, itemField, issues);
    if (!isNonEmptyString(item['sourceId'])) {
      issues.push({
        file,
        recordId,
        field: `${itemField}.sourceId`,
        reason: 'sourceId must be a non-empty string',
      });
    } else if (!sourceIds.has(item['sourceId'])) {
      issues.push({
        file,
        recordId,
        field: `${itemField}.sourceId`,
        reason: `Dangling source reference "${item['sourceId']}"`,
      });
    }
    if (!isNonEmptyString(item['locator'])) {
      issues.push({
        file,
        recordId,
        field: `${itemField}.locator`,
        reason: 'locator must be a non-empty string',
      });
    }
  }
}

function validateVerification(
  value: unknown,
  file: string,
  recordId: string,
  field: string,
  issues: ValidationIssue[],
): string | null {
  if (!isPlainObject(value)) {
    issues.push({
      file,
      recordId,
      field,
      reason: 'verification must be an object',
    });
    return null;
  }
  const status = value['status'];
  if (
    status !== 'draft' &&
    status !== 'ai_source_checked' &&
    status !== 'professionally_reviewed'
  ) {
    issues.push({
      file,
      recordId,
      field: `${field}.status`,
      reason: 'status must be "draft", "ai_source_checked", or "professionally_reviewed"',
    });
    return null;
  }
  const allowed = VERIFICATION_KEYS_BY_STATUS[status];
  if (allowed) {
    checkUnknownKeys(value, allowed, file, recordId, field, issues);
  }
  if (status === 'ai_source_checked') {
    if (!isNonEmptyString(value['model'])) {
      issues.push({
        file,
        recordId,
        field: `${field}.model`,
        reason: 'ai_source_checked requires a non-empty model string',
      });
    }
    if (!isValidIsoDate(value['checkedOn'])) {
      issues.push({
        file,
        recordId,
        field: `${field}.checkedOn`,
        reason: 'ai_source_checked requires checkedOn as a valid YYYY-MM-DD date',
      });
    }
  } else if (status === 'professionally_reviewed') {
    if (!isNonEmptyString(value['reviewer'])) {
      issues.push({
        file,
        recordId,
        field: `${field}.reviewer`,
        reason: 'professionally_reviewed requires a non-empty reviewer string',
      });
    }
    if (!isNonEmptyString(value['credentials'])) {
      issues.push({
        file,
        recordId,
        field: `${field}.credentials`,
        reason: 'professionally_reviewed requires a non-empty credentials string',
      });
    }
    if (!isValidIsoDate(value['reviewedOn'])) {
      issues.push({
        file,
        recordId,
        field: `${field}.reviewedOn`,
        reason: 'professionally_reviewed requires reviewedOn as a valid YYYY-MM-DD date',
      });
    }
  }
  return status;
}

function validateStringClaim(
  value: unknown,
  file: string,
  recordId: string,
  field: string,
  sourceIds: ReadonlySet<Id>,
  issues: ValidationIssue[],
  pattern?: RegExp,
  patternDesc?: string,
): string | null {
  if (!isPlainObject(value)) {
    issues.push({
      file,
      recordId,
      field,
      reason: 'Claim must be an object with value and sources',
    });
    return null;
  }
  checkUnknownKeys(value, CLAIM_KEYS, file, recordId, field, issues);
  const claimVal = value['value'];
  let validVal: string | null = null;
  if (!isNonEmptyString(claimVal)) {
    issues.push({
      file,
      recordId,
      field: `${field}.value`,
      reason: 'Claim value must be a non-empty string',
    });
  } else if (pattern && !pattern.test(claimVal)) {
    issues.push({
      file,
      recordId,
      field: `${field}.value`,
      reason: `Claim value "${claimVal}" must match ${patternDesc ?? pattern.source}`,
    });
  } else {
    validVal = claimVal;
  }
  validateSourceRefs(value['sources'], file, recordId, `${field}.sources`, sourceIds, issues);
  return validVal;
}

function validateProse(
  value: unknown,
  file: string,
  recordId: string,
  field: string,
  sourceIds: ReadonlySet<Id>,
  issues: ValidationIssue[],
): void {
  if (!Array.isArray(value) || value.length === 0) {
    issues.push({
      file,
      recordId,
      field,
      reason: 'Prose field must be a non-empty array of cited claims',
    });
    return;
  }
  for (let i = 0; i < value.length; i += 1) {
    validateStringClaim(value[i], file, recordId, `${field}[${i}]`, sourceIds, issues);
  }
}

function validateDescription(
  value: unknown,
  file: string,
  recordId: string,
  field: string,
  sourceIds: ReadonlySet<Id>,
  issues: ValidationIssue[],
): Kind | null {
  if (!isPlainObject(value)) {
    issues.push({
      file,
      recordId,
      field,
      reason: 'description must be an object',
    });
    return null;
  }
  const kindRaw = value['kind'];
  if (typeof kindRaw !== 'string' || !KIND_SET.has(kindRaw)) {
    issues.push({
      file,
      recordId,
      field: `${field}.kind`,
      reason: `Invalid kind "${String(kindRaw)}"`,
    });
    return null;
  }
  const kind = kindRaw as Kind;
  const allowed = descriptionKeysForKind(kind);
  checkUnknownKeys(value, allowed, file, recordId, field, issues);

  if ('summary' in value) {
    validateProse(value['summary'], file, recordId, `${field}.summary`, sourceIds, issues);
  }
  if ('clinical' in value) {
    validateProse(value['clinical'], file, recordId, `${field}.clinical`, sourceIds, issues);
  }
  if ('variations' in value) {
    validateProse(value['variations'], file, recordId, `${field}.variations`, sourceIds, issues);
  }
  if (kind === 'nerve') {
    if ('course' in value) {
      validateProse(value['course'], file, recordId, `${field}.course`, sourceIds, issues);
    }
    if ('sensory' in value) {
      validateProse(value['sensory'], file, recordId, `${field}.sensory`, sourceIds, issues);
    }
  } else if (kind === 'artery' || kind === 'vein') {
    if ('course' in value) {
      validateProse(value['course'], file, recordId, `${field}.course`, sourceIds, issues);
    }
  } else if (kind === 'muscle') {
    if ('action' in value) {
      validateProse(value['action'], file, recordId, `${field}.action`, sourceIds, issues);
    }
  }
  return kind;
}

function validateSlug(
  value: unknown,
  file: string,
  recordId: string,
  field: string,
  issues: ValidationIssue[],
): string | null {
  if (typeof value !== 'string' || !SLUG_REGEX.test(value)) {
    issues.push({
      file,
      recordId,
      field,
      reason: `Invalid slug "${String(value)}": must match ${SLUG_REGEX.source}`,
    });
    return null;
  }
  return value;
}

function computeEnabledEffectiveSystems(systems: ReadonlyMap<Id, SystemDef>): ReadonlySet<Id> {
  const effective = new Set<Id>();
  const visit = (id: Id, stack: Set<Id>): void => {
    if (effective.has(id) || stack.has(id)) return;
    effective.add(id);
    const def = systems.get(id);
    if (!def?.includes) return;
    stack.add(id);
    for (const childId of def.includes) {
      visit(childId, stack);
    }
    stack.delete(id);
  };
  for (const def of systems.values()) {
    if (def.enabled) {
      visit(def.id, new Set());
    }
  }
  return effective;
}

function detectDirectedCycles(
  adjacency: ReadonlyMap<Id, readonly Id[]>,
): readonly Id[] {
  // 0 = unvisited, 1 = visiting, 2 = visited
  const state = new Map<Id, number>();
  const cyclicNodes = new Set<Id>();

  const dfs = (node: Id, trail: Id[]): void => {
    state.set(node, 1);
    trail.push(node);
    const neighbors = adjacency.get(node) ?? [];
    for (const next of neighbors) {
      const nextState = state.get(next) ?? 0;
      if (nextState === 1) {
        const idx = trail.indexOf(next);
        for (let i = idx; i < trail.length; i += 1) {
          const item = trail[i];
          if (item !== undefined) {
            cyclicNodes.add(item);
          }
        }
      } else if (nextState === 0) {
        dfs(next, trail);
      }
    }
    trail.pop();
    state.set(node, 2);
  };

  for (const node of adjacency.keys()) {
    if ((state.get(node) ?? 0) === 0) {
      dfs(node, []);
    }
  }

  return Array.from(cyclicNodes).sort();
}

export function validateAtlas(data: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (!isPlainObject(data)) {
    issues.push({
      file: 'atlas',
      recordId: '<root>',
      field: '',
      reason: 'Atlas data must be a plain object',
    });
    return issues;
  }

  checkUnknownKeys(data, TOP_LEVEL_KEYS, 'atlas', '<root>', '', issues);

  const sourcesRaw = data['sources'];
  const conceptsRaw = data['concepts'];
  const structuresRaw = data['structures'];
  const relationshipsRaw = data['relationships'];
  const regionsRaw = data['regions'];
  const systemsRaw = data['systems'];
  const manifestRaw = data['manifest'];
  const bindingsRaw = data['bindings'];
  const regionProxiesRaw = data['regionProxies'];

  if (!Array.isArray(sourcesRaw)) {
    issues.push({
      file: 'sources.json',
      recordId: '<root>',
      field: 'sources',
      reason: 'sources must be an array',
    });
  }
  if (!Array.isArray(conceptsRaw)) {
    issues.push({
      file: 'concepts.json',
      recordId: '<root>',
      field: 'concepts',
      reason: 'concepts must be an array',
    });
  }
  if (!Array.isArray(structuresRaw)) {
    issues.push({
      file: 'structures.json',
      recordId: '<root>',
      field: 'structures',
      reason: 'structures must be an array',
    });
  }
  if (!Array.isArray(relationshipsRaw)) {
    issues.push({
      file: 'relationships.json',
      recordId: '<root>',
      field: 'relationships',
      reason: 'relationships must be an array',
    });
  }
  if (!Array.isArray(regionsRaw)) {
    issues.push({
      file: 'regions.json',
      recordId: '<root>',
      field: 'regions',
      reason: 'regions must be an array',
    });
  }
  if (!Array.isArray(systemsRaw)) {
    issues.push({
      file: 'systems.json',
      recordId: '<root>',
      field: 'systems',
      reason: 'systems must be an array',
    });
  }
  if (!isPlainObject(manifestRaw)) {
    issues.push({
      file: 'assets-manifest.json',
      recordId: '<root>',
      field: 'manifest',
      reason: 'manifest must be an object with an assets array',
    });
  } else {
    checkUnknownKeys(manifestRaw, MANIFEST_KEYS, 'assets-manifest.json', '<root>', '', issues);
    if (!Array.isArray(manifestRaw['assets'])) {
      issues.push({
        file: 'assets-manifest.json',
        recordId: '<root>',
        field: 'assets',
        reason: 'manifest.assets must be an array',
      });
    }
  }
  if (!Array.isArray(bindingsRaw)) {
    issues.push({
      file: 'mesh-bindings.json',
      recordId: '<root>',
      field: 'bindings',
      reason: 'bindings must be an array',
    });
  }
  if (regionProxiesRaw !== undefined && !Array.isArray(regionProxiesRaw)) {
    issues.push({
      file: 'region-proxies.json',
      recordId: '<root>',
      field: 'regionProxies',
      reason: 'regionProxies must be an array when provided',
    });
  }

  // 1. Validate Sources
  const sourceIds = new Set<Id>();
  if (Array.isArray(sourcesRaw)) {
    for (let i = 0; i < sourcesRaw.length; i += 1) {
      const rec = sourcesRaw[i];
      const fallbackId = `[${i}]`;
      if (!isPlainObject(rec)) {
        issues.push({
          file: 'sources.json',
          recordId: fallbackId,
          field: '',
          reason: 'Source record must be an object',
        });
        continue;
      }
      const recordId = typeof rec['id'] === 'string' && rec['id'] ? rec['id'] : fallbackId;
      checkUnknownKeys(rec, SOURCE_KEYS, 'sources.json', recordId, '', issues);
      const id = validateSlug(rec['id'], 'sources.json', recordId, 'id', issues);
      if (id !== null) {
        if (sourceIds.has(id)) {
          issues.push({
            file: 'sources.json',
            recordId: id,
            field: 'id',
            reason: `Duplicate source ID "${id}"`,
          });
        } else {
          sourceIds.add(id);
        }
      }
      if (!isNonEmptyString(rec['title'])) {
        issues.push({
          file: 'sources.json',
          recordId,
          field: 'title',
          reason: 'Source title must be a non-empty string',
        });
      }
      if (!isNonEmptyString(rec['author'])) {
        issues.push({
          file: 'sources.json',
          recordId,
          field: 'author',
          reason: 'Source author must be a non-empty string',
        });
      }
      if (!isNonEmptyString(rec['version'])) {
        issues.push({
          file: 'sources.json',
          recordId,
          field: 'version',
          reason: 'Source version must be a non-empty string',
        });
      }
      if (!isValidIsoDate(rec['accessedOn'])) {
        issues.push({
          file: 'sources.json',
          recordId,
          field: 'accessedOn',
          reason: 'Source accessedOn must be a valid YYYY-MM-DD date',
        });
      }
      let hasLocatorField = false;
      for (const locKey of ['url', 'doi', 'isbn'] as const) {
        if (locKey in rec) {
          if (!isNonEmptyString(rec[locKey])) {
            issues.push({
              file: 'sources.json',
              recordId,
              field: locKey,
              reason: `Source ${locKey} must be a non-empty string when present`,
            });
          } else {
            hasLocatorField = true;
          }
        }
      }
      if (!hasLocatorField) {
        issues.push({
          file: 'sources.json',
          recordId,
          field: 'url|doi|isbn',
          reason: 'Source must specify at least one of url, doi, or isbn',
        });
      }
    }
  }

  // 2. Validate Systems
  const systemsById = new Map<Id, SystemDef>();
  const systemIncludesAdj = new Map<Id, Id[]>();
  if (Array.isArray(systemsRaw)) {
    for (let i = 0; i < systemsRaw.length; i += 1) {
      const rec = systemsRaw[i];
      const fallbackId = `[${i}]`;
      if (!isPlainObject(rec)) {
        issues.push({
          file: 'systems.json',
          recordId: fallbackId,
          field: '',
          reason: 'SystemDef record must be an object',
        });
        continue;
      }
      const recordId = typeof rec['id'] === 'string' && rec['id'] ? rec['id'] : fallbackId;
      checkUnknownKeys(rec, SYSTEM_KEYS, 'systems.json', recordId, '', issues);
      const id = validateSlug(rec['id'], 'systems.json', recordId, 'id', issues);
      if (id !== null && systemsById.has(id)) {
        issues.push({
          file: 'systems.json',
          recordId: id,
          field: 'id',
          reason: `Duplicate system ID "${id}"`,
        });
      }
      if (!isNonEmptyString(rec['label'])) {
        issues.push({
          file: 'systems.json',
          recordId,
          field: 'label',
          reason: 'System label must be a non-empty string',
        });
      }
      if (!isNonEmptyString(rec['colorToken'])) {
        issues.push({
          file: 'systems.json',
          recordId,
          field: 'colorToken',
          reason: 'System colorToken must be a non-empty string',
        });
      }
      if (typeof rec['order'] !== 'number' || !Number.isFinite(rec['order'])) {
        issues.push({
          file: 'systems.json',
          recordId,
          field: 'order',
          reason: 'System order must be a finite number',
        });
      }
      if (typeof rec['enabled'] !== 'boolean') {
        issues.push({
          file: 'systems.json',
          recordId,
          field: 'enabled',
          reason: 'System enabled must be a boolean',
        });
      }
      let includesList: Id[] | undefined;
      if ('includes' in rec) {
        const inc = rec['includes'];
        if (!Array.isArray(inc) || inc.length === 0) {
          issues.push({
            file: 'systems.json',
            recordId,
            field: 'includes',
            reason: 'System includes must be a non-empty array of system IDs when present',
          });
        } else {
          const seen = new Set<Id>();
          includesList = [];
          for (let j = 0; j < inc.length; j += 1) {
            const target = inc[j];
            if (!isNonEmptyString(target)) {
              issues.push({
                file: 'systems.json',
                recordId,
                field: `includes[${j}]`,
                reason: 'System includes entry must be a non-empty string',
              });
            } else {
              if (target === id) {
                issues.push({
                  file: 'systems.json',
                  recordId,
                  field: `includes[${j}]`,
                  reason: `System "${recordId}" cannot include itself`,
                });
              }
              if (seen.has(target)) {
                issues.push({
                  file: 'systems.json',
                  recordId,
                  field: `includes[${j}]`,
                  reason: `Duplicate system "${target}" in includes`,
                });
              }
              seen.add(target);
              includesList.push(target);
            }
          }
        }
      }
      if (id !== null && !systemsById.has(id)) {
        const def: SystemDef =
          includesList !== undefined
            ? {
                id,
                label: typeof rec['label'] === 'string' ? rec['label'] : '',
                colorToken: typeof rec['colorToken'] === 'string' ? rec['colorToken'] : '',
                order: typeof rec['order'] === 'number' ? rec['order'] : 0,
                enabled: typeof rec['enabled'] === 'boolean' ? rec['enabled'] : false,
                includes: includesList,
              }
            : {
                id,
                label: typeof rec['label'] === 'string' ? rec['label'] : '',
                colorToken: typeof rec['colorToken'] === 'string' ? rec['colorToken'] : '',
                order: typeof rec['order'] === 'number' ? rec['order'] : 0,
                enabled: typeof rec['enabled'] === 'boolean' ? rec['enabled'] : false,
              };
        systemsById.set(id, def);
        if (includesList !== undefined) {
          systemIncludesAdj.set(id, includesList);
        }
      }
    }

    // Check dangling system includes references and cycles
    for (const [sysId, targets] of systemIncludesAdj.entries()) {
      for (let j = 0; j < targets.length; j += 1) {
        const target = targets[j];
        if (target !== undefined && !systemsById.has(target)) {
          issues.push({
            file: 'systems.json',
            recordId: sysId,
            field: `includes[${j}]`,
            reason: `Dangling system reference "${target}" in includes`,
          });
        }
      }
    }
    for (const cyclicSys of detectDirectedCycles(systemIncludesAdj)) {
      issues.push({
        file: 'systems.json',
        recordId: cyclicSys,
        field: 'includes',
        reason: `Cycle detected in system includes involving "${cyclicSys}"`,
      });
    }
  }

  const enabledEffectiveSystems = computeEnabledEffectiveSystems(systemsById);
  let hasAnyEnabledSystem = false;
  for (const sys of systemsById.values()) {
    if (sys.enabled) {
      hasAnyEnabledSystem = true;
      break;
    }
  }

  // 3. Validate Concepts
  interface ConceptMeta {
    kind: Kind | null;
    verificationStatus: string | null;
  }
  const conceptsMeta = new Map<Id, ConceptMeta>();
  if (Array.isArray(conceptsRaw)) {
    for (let i = 0; i < conceptsRaw.length; i += 1) {
      const rec = conceptsRaw[i];
      const fallbackId = `[${i}]`;
      if (!isPlainObject(rec)) {
        issues.push({
          file: 'concepts.json',
          recordId: fallbackId,
          field: '',
          reason: 'Concept record must be an object',
        });
        continue;
      }
      const recordId = typeof rec['id'] === 'string' && rec['id'] ? rec['id'] : fallbackId;
      checkUnknownKeys(rec, CONCEPT_KEYS, 'concepts.json', recordId, '', issues);
      const id = validateSlug(rec['id'], 'concepts.json', recordId, 'id', issues);
      if (id !== null && conceptsMeta.has(id)) {
        issues.push({
          file: 'concepts.json',
          recordId: id,
          field: 'id',
          reason: `Duplicate concept ID "${id}"`,
        });
      }
      validateStringClaim(rec['name'], 'concepts.json', recordId, 'name', sourceIds, issues);
      if ('latinName' in rec) {
        validateStringClaim(
          rec['latinName'],
          'concepts.json',
          recordId,
          'latinName',
          sourceIds,
          issues,
        );
      }
      if ('aliases' in rec) {
        const aliases = rec['aliases'];
        if (!Array.isArray(aliases)) {
          issues.push({
            file: 'concepts.json',
            recordId,
            field: 'aliases',
            reason: 'aliases must be an array of cited claims when present',
          });
        } else {
          for (let j = 0; j < aliases.length; j += 1) {
            validateStringClaim(
              aliases[j],
              'concepts.json',
              recordId,
              `aliases[${j}]`,
              sourceIds,
              issues,
            );
          }
        }
      }
      const kind = validateDescription(
        rec['description'],
        'concepts.json',
        recordId,
        'description',
        sourceIds,
        issues,
      );
      const verificationStatus = validateVerification(
        rec['verification'],
        'concepts.json',
        recordId,
        'verification',
        issues,
      );
      if (id !== null && !conceptsMeta.has(id)) {
        conceptsMeta.set(id, { kind, verificationStatus });
      }
    }
  }

  // 4. Validate Structures
  interface StructureMeta {
    conceptId: Id;
    side: Side | null;
    kind: Kind | null;
    geometry: 'bound' | 'text_only' | null;
    verificationStatus: string | null;
  }
  const structuresMeta = new Map<Id, StructureMeta>();
  const conceptSidePairs = new Set<string>();
  let publishedStructureCount = 0;

  if (Array.isArray(structuresRaw)) {
    for (let i = 0; i < structuresRaw.length; i += 1) {
      const rec = structuresRaw[i];
      const fallbackId = `[${i}]`;
      if (!isPlainObject(rec)) {
        issues.push({
          file: 'structures.json',
          recordId: fallbackId,
          field: '',
          reason: 'AnatomicalStructure record must be an object',
        });
        continue;
      }
      const recordId = typeof rec['id'] === 'string' && rec['id'] ? rec['id'] : fallbackId;
      checkUnknownKeys(rec, STRUCTURE_KEYS, 'structures.json', recordId, '', issues);
      const id = validateSlug(rec['id'], 'structures.json', recordId, 'id', issues);
      if (id !== null && structuresMeta.has(id)) {
        issues.push({
          file: 'structures.json',
          recordId: id,
          field: 'id',
          reason: `Duplicate structure ID "${id}"`,
        });
      }

      const conceptIdRaw = rec['conceptId'];
      let conceptMeta: ConceptMeta | undefined;
      if (!isNonEmptyString(conceptIdRaw)) {
        issues.push({
          file: 'structures.json',
          recordId,
          field: 'conceptId',
          reason: 'conceptId must be a non-empty string',
        });
      } else {
        conceptMeta = conceptsMeta.get(conceptIdRaw);
        if (!conceptMeta) {
          issues.push({
            file: 'structures.json',
            recordId,
            field: 'conceptId',
            reason: `Dangling concept reference "${conceptIdRaw}"`,
          });
        }
      }

      const sideRaw = rec['side'];
      let side: Side | null = null;
      if (typeof sideRaw !== 'string' || !SIDE_SET.has(sideRaw)) {
        issues.push({
          file: 'structures.json',
          recordId,
          field: 'side',
          reason: `Invalid side "${String(sideRaw)}": must be one of ${SIDES.join(', ')}`,
        });
      } else {
        side = sideRaw as Side;
      }

      if (id !== null && side !== null) {
        if (isNonEmptyString(conceptIdRaw)) {
          const expectedId = `${conceptIdRaw}_${side}`;
          if (id !== expectedId) {
            issues.push({
              file: 'structures.json',
              recordId,
              field: 'id',
              reason: `Structure ID "${id}" must equal "<conceptId>_<side>" ("${expectedId}")`,
            });
          }
          const pairKey = `${conceptIdRaw}|${side}`;
          if (conceptSidePairs.has(pairKey)) {
            issues.push({
              file: 'structures.json',
              recordId,
              field: 'side',
              reason: `Duplicate structure for concept "${conceptIdRaw}" and side "${side}"`,
            });
          } else {
            conceptSidePairs.add(pairKey);
          }
        } else if (!id.endsWith(`_${side}`)) {
          issues.push({
            file: 'structures.json',
            recordId,
            field: 'id',
            reason: `Structure ID "${id}" suffix must match side "${side}"`,
          });
        }
      }

      const systemsArr = rec['systems'];
      let hasEnabledSystem = false;
      if (!Array.isArray(systemsArr) || systemsArr.length === 0) {
        issues.push({
          file: 'structures.json',
          recordId,
          field: 'systems',
          reason: 'Structure systems must be a non-empty array of system IDs',
        });
      } else {
        const seenSys = new Set<Id>();
        for (let j = 0; j < systemsArr.length; j += 1) {
          const sysId = systemsArr[j];
          if (!isNonEmptyString(sysId)) {
            issues.push({
              file: 'structures.json',
              recordId,
              field: `systems[${j}]`,
              reason: 'System ID must be a non-empty string',
            });
            continue;
          }
          if (seenSys.has(sysId)) {
            issues.push({
              file: 'structures.json',
              recordId,
              field: `systems[${j}]`,
              reason: `Duplicate system "${sysId}" on structure`,
            });
            continue;
          }
          seenSys.add(sysId);
          if (!systemsById.has(sysId)) {
            issues.push({
              file: 'structures.json',
              recordId,
              field: `systems[${j}]`,
              reason: `Dangling system reference "${sysId}"`,
            });
          } else if (enabledEffectiveSystems.has(sysId)) {
            hasEnabledSystem = true;
          }
        }
      }

      if ('fma' in rec) {
        validateStringClaim(
          rec['fma'],
          'structures.json',
          recordId,
          'fma',
          sourceIds,
          issues,
          FMA_REGEX,
          'FMA:<digits>',
        );
      }

      if ('descriptionOverride' in rec) {
        const overrideKind = validateDescription(
          rec['descriptionOverride'],
          'structures.json',
          recordId,
          'descriptionOverride',
          sourceIds,
          issues,
        );
        if (overrideKind !== null && conceptMeta?.kind && overrideKind !== conceptMeta.kind) {
          issues.push({
            file: 'structures.json',
            recordId,
            field: 'descriptionOverride.kind',
            reason: `descriptionOverride kind "${overrideKind}" must match concept kind "${conceptMeta.kind}"`,
          });
        }
      }

      const geomRaw = rec['geometry'];
      let geometry: 'bound' | 'text_only' | null = null;
      if (geomRaw !== 'bound' && geomRaw !== 'text_only') {
        issues.push({
          file: 'structures.json',
          recordId,
          field: 'geometry',
          reason: 'geometry must be "bound" or "text_only"',
        });
      } else {
        geometry = geomRaw;
      }

      validateSourceRefs(rec['sources'], 'structures.json', recordId, 'sources', sourceIds, issues);
      const verificationStatus = validateVerification(
        rec['verification'],
        'structures.json',
        recordId,
        'verification',
        issues,
      );

      const isStructurePublished =
        verificationStatus !== null &&
        verificationStatus !== 'draft' &&
        conceptMeta !== undefined &&
        conceptMeta.verificationStatus !== null &&
        conceptMeta.verificationStatus !== 'draft';

      if (isStructurePublished) {
        publishedStructureCount += 1;
        if (!hasEnabledSystem) {
          issues.push({
            file: 'structures.json',
            recordId,
            field: 'systems',
            reason: 'Published structure must reference at least one enabled system',
          });
        }
      }

      if (id !== null && !structuresMeta.has(id)) {
        structuresMeta.set(id, {
          conceptId: isNonEmptyString(conceptIdRaw) ? conceptIdRaw : '',
          side,
          kind: conceptMeta?.kind ?? null,
          geometry,
          verificationStatus,
        });
      }
    }
  }

  if (publishedStructureCount > 0 && !hasAnyEnabledSystem) {
    issues.push({
      file: 'systems.json',
      recordId: '<root>',
      field: 'systems',
      reason: 'Populated release with published structures must have at least one enabled system',
    });
  }

  // 5. Validate Regions
  interface RegionMeta {
    side: Side | null;
    parentId?: Id;
    verificationStatus: string | null;
  }
  const regionsMeta = new Map<Id, RegionMeta>();
  const regionParentAdj = new Map<Id, Id[]>();

  if (Array.isArray(regionsRaw)) {
    for (let i = 0; i < regionsRaw.length; i += 1) {
      const rec = regionsRaw[i];
      const fallbackId = `[${i}]`;
      if (!isPlainObject(rec)) {
        issues.push({
          file: 'regions.json',
          recordId: fallbackId,
          field: '',
          reason: 'Region record must be an object',
        });
        continue;
      }
      const recordId = typeof rec['id'] === 'string' && rec['id'] ? rec['id'] : fallbackId;
      checkUnknownKeys(rec, REGION_KEYS, 'regions.json', recordId, '', issues);
      const id = validateSlug(rec['id'], 'regions.json', recordId, 'id', issues);
      if (id !== null) {
        if (regionsMeta.has(id)) {
          issues.push({
            file: 'regions.json',
            recordId: id,
            field: 'id',
            reason: `Duplicate region ID "${id}"`,
          });
        }
        if (structuresMeta.has(id)) {
          issues.push({
            file: 'regions.json',
            recordId: id,
            field: 'id',
            reason: `Region ID "${id}" collides with an existing structure ID`,
          });
        }
      }

      if (!isNonEmptyString(rec['label'])) {
        issues.push({
          file: 'regions.json',
          recordId,
          field: 'label',
          reason: 'Region label must be a non-empty string',
        });
      }

      const sideRaw = rec['side'];
      let side: Side | null = null;
      if (typeof sideRaw !== 'string' || !SIDE_SET.has(sideRaw)) {
        issues.push({
          file: 'regions.json',
          recordId,
          field: 'side',
          reason: `Invalid side "${String(sideRaw)}": must be one of ${SIDES.join(', ')}`,
        });
      } else {
        side = sideRaw as Side;
      }

      if (id !== null && side !== null) {
        const trailingSide = extractTrailingSideSuffix(id);
        if (trailingSide !== null && trailingSide !== side) {
          issues.push({
            file: 'regions.json',
            recordId,
            field: 'id',
            reason: `Region ID "${id}" side suffix "_${trailingSide}" contradicts side "${side}"`,
          });
        } else if ((side === 'left' || side === 'right') && !id.endsWith(`_${side}`)) {
          issues.push({
            file: 'regions.json',
            recordId,
            field: 'id',
            reason: `Paired region ID "${id}" must end with "_${side}"`,
          });
        }
      }

      let parentId: Id | undefined;
      if ('parentId' in rec) {
        const p = rec['parentId'];
        if (!isNonEmptyString(p)) {
          issues.push({
            file: 'regions.json',
            recordId,
            field: 'parentId',
            reason: 'parentId must be a non-empty string when present',
          });
        } else {
          parentId = p;
          if (id !== null && p === id) {
            issues.push({
              file: 'regions.json',
              recordId,
              field: 'parentId',
              reason: `Region "${id}" cannot be its own parent`,
            });
          }
        }
      }

      const membersRaw = rec['members'];
      if (!Array.isArray(membersRaw)) {
        issues.push({
          file: 'regions.json',
          recordId,
          field: 'members',
          reason: 'Region members must be an array of cited structure ID claims',
        });
      } else {
        const seenMembers = new Set<Id>();
        for (let j = 0; j < membersRaw.length; j += 1) {
          const memberId = validateStringClaim(
            membersRaw[j],
            'regions.json',
            recordId,
            `members[${j}]`,
            sourceIds,
            issues,
          );
          if (memberId !== null) {
            if (seenMembers.has(memberId)) {
              issues.push({
                file: 'regions.json',
                recordId,
                field: `members[${j}].value`,
                reason: `Duplicate member structure "${memberId}" in region "${recordId}"`,
              });
              continue;
            }
            seenMembers.add(memberId);
            const sMeta = structuresMeta.get(memberId);
            if (!sMeta) {
              issues.push({
                file: 'regions.json',
                recordId,
                field: `members[${j}].value`,
                reason: `Dangling structure reference "${memberId}" in region members`,
              });
            } else if (side !== null && sMeta.side !== null && isOppositePairedSide(side, sMeta.side)) {
              issues.push({
                file: 'regions.json',
                recordId,
                field: `members[${j}].value`,
                reason: `Member "${memberId}" (${sMeta.side}) has opposite side to region "${recordId}" (${side})`,
              });
            }
          }
        }
      }

      validateSourceRefs(rec['sources'], 'regions.json', recordId, 'sources', sourceIds, issues);
      const verificationStatus = validateVerification(
        rec['verification'],
        'regions.json',
        recordId,
        'verification',
        issues,
      );

      if (id !== null && !regionsMeta.has(id)) {
        const meta: RegionMeta =
          parentId !== undefined
            ? { side, parentId, verificationStatus }
            : { side, verificationStatus };
        regionsMeta.set(id, meta);
        if (parentId !== undefined) {
          regionParentAdj.set(id, [parentId]);
        }
      }
    }

    // Dangling parent references, side mismatch with parent, and parent cycles
    for (const [regionId, meta] of regionsMeta.entries()) {
      if (meta.parentId !== undefined) {
        const parentMeta = regionsMeta.get(meta.parentId);
        if (!parentMeta) {
          issues.push({
            file: 'regions.json',
            recordId: regionId,
            field: 'parentId',
            reason: `Dangling parent region reference "${meta.parentId}"`,
          });
        } else if (
          meta.side !== null &&
          parentMeta.side !== null &&
          isOppositePairedSide(meta.side, parentMeta.side)
        ) {
          issues.push({
            file: 'regions.json',
            recordId: regionId,
            field: 'side',
            reason: `Region "${regionId}" (${meta.side}) has opposite side to parent "${meta.parentId}" (${parentMeta.side})`,
          });
        }
      }
    }

    for (const cyclicRegion of detectDirectedCycles(regionParentAdj)) {
      issues.push({
        file: 'regions.json',
        recordId: cyclicRegion,
        field: 'parentId',
        reason: `Region parent cycle detected involving "${cyclicRegion}"`,
      });
    }
  }

  // 6. Validate Relationships
  const relationshipIds = new Set<Id>();
  const seenTriples = new Set<string>();
  const seenSymmetricPairs = new Set<string>();
  const partOfAdj = new Map<Id, Id[]>();

  if (Array.isArray(relationshipsRaw)) {
    for (let i = 0; i < relationshipsRaw.length; i += 1) {
      const rec = relationshipsRaw[i];
      const fallbackId = `[${i}]`;
      if (!isPlainObject(rec)) {
        issues.push({
          file: 'relationships.json',
          recordId: fallbackId,
          field: '',
          reason: 'Relationship record must be an object',
        });
        continue;
      }
      const recordId = typeof rec['id'] === 'string' && rec['id'] ? rec['id'] : fallbackId;
      checkUnknownKeys(rec, RELATIONSHIP_KEYS, 'relationships.json', recordId, '', issues);
      const id = validateSlug(rec['id'], 'relationships.json', recordId, 'id', issues);
      if (id !== null) {
        if (relationshipIds.has(id)) {
          issues.push({
            file: 'relationships.json',
            recordId: id,
            field: 'id',
            reason: `Duplicate relationship ID "${id}"`,
          });
        } else {
          relationshipIds.add(id);
        }
      }

      const typeRaw = rec['type'];
      let edgeType: EdgeType | null = null;
      if (typeof typeRaw !== 'string' || !EDGE_TYPE_SET.has(typeRaw)) {
        issues.push({
          file: 'relationships.json',
          recordId,
          field: 'type',
          reason: `Unsupported relationship type "${String(typeRaw)}"`,
        });
      } else {
        edgeType = typeRaw as EdgeType;
      }

      const fromRaw = rec['from'];
      const toRaw = rec['to'];
      let fromMeta: StructureMeta | undefined;
      if (!isNonEmptyString(fromRaw)) {
        issues.push({
          file: 'relationships.json',
          recordId,
          field: 'from',
          reason: 'from must be a non-empty structure ID',
        });
      } else {
        fromMeta = structuresMeta.get(fromRaw);
        if (!fromMeta) {
          issues.push({
            file: 'relationships.json',
            recordId,
            field: 'from',
            reason: `Dangling structure reference "${fromRaw}" in from`,
          });
        }
      }

      let toStructureMeta: StructureMeta | undefined;
      let toRegionMeta: RegionMeta | undefined;
      if (!isNonEmptyString(toRaw)) {
        issues.push({
          file: 'relationships.json',
          recordId,
          field: 'to',
          reason: 'to must be a non-empty ID',
        });
      } else {
        toStructureMeta = structuresMeta.get(toRaw);
        if (!toStructureMeta) {
          if (edgeType !== null && EDGE_RULES[edgeType].allowsRegionTarget) {
            toRegionMeta = regionsMeta.get(toRaw);
            if (!toRegionMeta) {
              issues.push({
                file: 'relationships.json',
                recordId,
                field: 'to',
                reason: `Dangling structure or region reference "${toRaw}" in to`,
              });
            }
          } else {
            issues.push({
              file: 'relationships.json',
              recordId,
              field: 'to',
              reason: `Dangling structure reference "${toRaw}" in to`,
            });
          }
        }
      }

      if ('note' in rec && (typeof rec['note'] !== 'string' || rec['note'].trim() === '' || rec['note'].length > 200)) {
        issues.push({
          file: 'relationships.json',
          recordId,
          field: 'note',
          reason: 'note must be a non-empty string of at most 200 characters when present',
        });
      }

      let crossesMidline = false;
      if ('crossesMidline' in rec) {
        if (typeof rec['crossesMidline'] !== 'boolean') {
          issues.push({
            file: 'relationships.json',
            recordId,
            field: 'crossesMidline',
            reason: 'crossesMidline must be a boolean when present',
          });
        } else {
          crossesMidline = rec['crossesMidline'];
        }
      }

      validateSourceRefs(
        rec['sources'],
        'relationships.json',
        recordId,
        'sources',
        sourceIds,
        issues,
      );
      validateVerification(
        rec['verification'],
        'relationships.json',
        recordId,
        'verification',
        issues,
      );

      if (isNonEmptyString(fromRaw) && isNonEmptyString(toRaw)) {
        if (fromRaw === toRaw) {
          issues.push({
            file: 'relationships.json',
            recordId,
            field: 'to',
            reason: `Self edge is not allowed ("${fromRaw}" -> "${toRaw}")`,
          });
        }

        if (edgeType !== null) {
          const rule = EDGE_RULES[edgeType];
          const tripleKey = `${edgeType}|${fromRaw}|${toRaw}`;
          if (seenTriples.has(tripleKey)) {
            issues.push({
              file: 'relationships.json',
              recordId,
              field: 'type',
              reason: `Duplicate relationship triple (${edgeType}, ${fromRaw}, ${toRaw})`,
            });
          } else {
            seenTriples.add(tripleKey);
          }

          if (rule.symmetric) {
            const pairKey =
              fromRaw < toRaw
                ? `${edgeType}|${fromRaw}|${toRaw}`
                : `${edgeType}|${toRaw}|${fromRaw}`;
            if (seenSymmetricPairs.has(pairKey)) {
              issues.push({
                file: 'relationships.json',
                recordId,
                field: 'type',
                reason: `Duplicate symmetric relationship (${edgeType}, ${fromRaw} <-> ${toRaw})`,
              });
            } else {
              seenSymmetricPairs.add(pairKey);
            }
          }

          if (fromMeta?.kind && toStructureMeta?.kind) {
            if (!rule.isAllowedKinds(fromMeta.kind, toStructureMeta.kind)) {
              issues.push({
                file: 'relationships.json',
                recordId,
                field: 'type',
                reason: `Disallowed kind pair for "${edgeType}": ${fromMeta.kind} -> ${toStructureMeta.kind}`,
              });
            }
          }

          const fromSide = fromMeta?.side ?? null;
          const toSide = toStructureMeta?.side ?? toRegionMeta?.side ?? null;
          if (fromSide !== null && toSide !== null && isOppositePairedSide(fromSide, toSide)) {
            if (!crossesMidline) {
              issues.push({
                file: 'relationships.json',
                recordId,
                field: 'crossesMidline',
                reason: `Opposite-side paired edge (${fromSide} -> ${toSide}) requires crossesMidline: true with sources`,
              });
            }
          }

          if (edgeType === 'part_of' && fromRaw !== toRaw) {
            const list = partOfAdj.get(fromRaw);
            if (list) {
              list.push(toRaw);
            } else {
              partOfAdj.set(fromRaw, [toRaw]);
            }
          }
        }
      }
    }

    for (const cyclicNode of detectDirectedCycles(partOfAdj)) {
      issues.push({
        file: 'relationships.json',
        recordId: cyclicNode,
        field: 'part_of',
        reason: `part_of cycle detected involving "${cyclicNode}"`,
      });
    }
  }

  // 7. Validate Manifest
  const assetIds = new Set<Id>();
  if (isPlainObject(manifestRaw) && Array.isArray(manifestRaw['assets'])) {
    const assets = manifestRaw['assets'];
    for (let i = 0; i < assets.length; i += 1) {
      const rec = assets[i];
      const fallbackId = `[${i}]`;
      if (!isPlainObject(rec)) {
        issues.push({
          file: 'assets-manifest.json',
          recordId: fallbackId,
          field: '',
          reason: 'AssetManifestEntry must be an object',
        });
        continue;
      }
      const recordId = typeof rec['id'] === 'string' && rec['id'] ? rec['id'] : fallbackId;
      checkUnknownKeys(rec, ASSET_ENTRY_KEYS, 'assets-manifest.json', recordId, '', issues);
      const id = validateSlug(rec['id'], 'assets-manifest.json', recordId, 'id', issues);
      if (id !== null) {
        if (assetIds.has(id)) {
          issues.push({
            file: 'assets-manifest.json',
            recordId: id,
            field: 'id',
            reason: `Duplicate asset ID "${id}"`,
          });
        } else {
          assetIds.add(id);
        }
      }

      const pathVal = rec['path'];
      if (!isNonEmptyString(pathVal)) {
        issues.push({
          file: 'assets-manifest.json',
          recordId,
          field: 'path',
          reason: 'Asset path must be a non-empty relative path',
        });
      } else if (
        pathVal.startsWith('/') ||
        pathVal.startsWith('public/') ||
        pathVal.includes('..')
      ) {
        issues.push({
          file: 'assets-manifest.json',
          recordId,
          field: 'path',
          reason: `Asset path "${pathVal}" must be relative without leading "/", "public/", or ".."`,
        });
      }

      if (typeof rec['sha256'] !== 'string' || !SHA256_REGEX.test(rec['sha256'])) {
        issues.push({
          file: 'assets-manifest.json',
          recordId,
          field: 'sha256',
          reason: 'Asset sha256 must be a 64-character hex digest',
        });
      }
      if (!Number.isInteger(rec['bytes']) || (rec['bytes'] as number) <= 0) {
        issues.push({
          file: 'assets-manifest.json',
          recordId,
          field: 'bytes',
          reason: 'Asset bytes must be a positive integer',
        });
      }
      for (const reqField of ['source', 'author', 'url', 'version', 'attribution'] as const) {
        if (!isNonEmptyString(rec[reqField])) {
          issues.push({
            file: 'assets-manifest.json',
            recordId,
            field: reqField,
            reason: `Asset ${reqField} must be a non-empty string`,
          });
        }
      }

      const license = rec['license'];
      if (!isPlainObject(license)) {
        issues.push({
          file: 'assets-manifest.json',
          recordId,
          field: 'license',
          reason: 'Asset license must be an object',
        });
      } else {
        checkUnknownKeys(
          license,
          ASSET_LICENSE_KEYS,
          'assets-manifest.json',
          recordId,
          'license',
          issues,
        );
        for (const lf of ['id', 'url', 'noticeUrl'] as const) {
          if (!isNonEmptyString(license[lf])) {
            issues.push({
              file: 'assets-manifest.json',
              recordId,
              field: `license.${lf}`,
              reason: `Asset license.${lf} must be a non-empty string`,
            });
          }
        }
      }

      const mods = rec['modifications'];
      if (!Array.isArray(mods) || mods.length === 0) {
        issues.push({
          file: 'assets-manifest.json',
          recordId,
          field: 'modifications',
          reason: 'Asset modifications must be a non-empty array of strings',
        });
      } else {
        for (let j = 0; j < mods.length; j += 1) {
          if (!isNonEmptyString(mods[j])) {
            issues.push({
              file: 'assets-manifest.json',
              recordId,
              field: `modifications[${j}]`,
              reason: 'Modification description must be a non-empty string',
            });
          }
        }
      }

      const sIds = rec['structureIds'];
      if (!Array.isArray(sIds)) {
        issues.push({
          file: 'assets-manifest.json',
          recordId,
          field: 'structureIds',
          reason: 'Asset structureIds must be an array of structure IDs',
        });
      } else {
        const seenSIds = new Set<Id>();
        for (let j = 0; j < sIds.length; j += 1) {
          const sId = sIds[j];
          if (!isNonEmptyString(sId)) {
            issues.push({
              file: 'assets-manifest.json',
              recordId,
              field: `structureIds[${j}]`,
              reason: 'structureId must be a non-empty string',
            });
            continue;
          }
          if (seenSIds.has(sId)) {
            issues.push({
              file: 'assets-manifest.json',
              recordId,
              field: `structureIds[${j}]`,
              reason: `Duplicate structureId "${sId}" in manifest asset`,
            });
            continue;
          }
          seenSIds.add(sId);
          if (!structuresMeta.has(sId)) {
            issues.push({
              file: 'assets-manifest.json',
              recordId,
              field: `structureIds[${j}]`,
              reason: `Dangling structure reference "${sId}" in manifest asset`,
            });
          }
        }
      }

      validateVerification(
        rec['verification'],
        'assets-manifest.json',
        recordId,
        'verification',
        issues,
      );
    }
  }

  // 8. Validate MeshBindings
  const seenBindingNodes = new Set<string>();
  if (Array.isArray(bindingsRaw)) {
    for (let i = 0; i < bindingsRaw.length; i += 1) {
      const rec = bindingsRaw[i];
      const fallbackId = `[${i}]`;
      if (!isPlainObject(rec)) {
        issues.push({
          file: 'mesh-bindings.json',
          recordId: fallbackId,
          field: '',
          reason: 'MeshBinding record must be an object',
        });
        continue;
      }
      const recordId =
        typeof rec['nodeName'] === 'string' && rec['nodeName'] ? rec['nodeName'] : fallbackId;
      checkUnknownKeys(rec, BINDING_KEYS, 'mesh-bindings.json', recordId, '', issues);

      const sId = rec['structureId'];
      let sMeta: StructureMeta | undefined;
      if (!isNonEmptyString(sId)) {
        issues.push({
          file: 'mesh-bindings.json',
          recordId,
          field: 'structureId',
          reason: 'structureId must be a non-empty string',
        });
      } else {
        sMeta = structuresMeta.get(sId);
        if (!sMeta) {
          issues.push({
            file: 'mesh-bindings.json',
            recordId,
            field: 'structureId',
            reason: `Dangling structure reference "${sId}"`,
          });
        } else if (sMeta.geometry === 'text_only') {
          issues.push({
            file: 'mesh-bindings.json',
            recordId,
            field: 'structureId',
            reason: `Structure "${sId}" is text_only and cannot have mesh bindings`,
          });
        }
      }

      const sideRaw = rec['side'];
      if (typeof sideRaw !== 'string' || !SIDE_SET.has(sideRaw)) {
        issues.push({
          file: 'mesh-bindings.json',
          recordId,
          field: 'side',
          reason: `Invalid side "${String(sideRaw)}"`,
        });
      } else if (sMeta?.side && sMeta.side !== sideRaw) {
        issues.push({
          file: 'mesh-bindings.json',
          recordId,
          field: 'side',
          reason: `Binding side "${sideRaw}" does not match structure side "${sMeta.side}"`,
        });
      }

      const assetId = rec['assetId'];
      if (!isNonEmptyString(assetId)) {
        issues.push({
          file: 'mesh-bindings.json',
          recordId,
          field: 'assetId',
          reason: 'assetId must be a non-empty string',
        });
      } else if (!assetIds.has(assetId)) {
        issues.push({
          file: 'mesh-bindings.json',
          recordId,
          field: 'assetId',
          reason: `Dangling asset reference "${assetId}"`,
        });
      }

      const nodeName = rec['nodeName'];
      if (!isNonEmptyString(nodeName)) {
        issues.push({
          file: 'mesh-bindings.json',
          recordId,
          field: 'nodeName',
          reason: 'nodeName must be a non-empty string',
        });
      } else if (isNonEmptyString(assetId)) {
        const key = `${assetId}|${nodeName}`;
        if (seenBindingNodes.has(key)) {
          issues.push({
            file: 'mesh-bindings.json',
            recordId,
            field: 'nodeName',
            reason: `Duplicate mesh binding for (${assetId}, ${nodeName})`,
          });
        } else {
          seenBindingNodes.add(key);
        }
      }

      if (!isNonEmptyString(rec['sourcePart'])) {
        issues.push({
          file: 'mesh-bindings.json',
          recordId,
          field: 'sourcePart',
          reason: 'sourcePart must be a non-empty string',
        });
      }

      validateSourceRefs(
        rec['sources'],
        'mesh-bindings.json',
        recordId,
        'sources',
        sourceIds,
        issues,
      );
      validateVerification(
        rec['verification'],
        'mesh-bindings.json',
        recordId,
        'verification',
        issues,
      );
    }
  }

  // 9. Validate optional RegionProxies
  if (Array.isArray(regionProxiesRaw)) {
    for (let i = 0; i < regionProxiesRaw.length; i += 1) {
      const rec = regionProxiesRaw[i];
      const fallbackId = `[${i}]`;
      if (!isPlainObject(rec)) {
        issues.push({
          file: 'region-proxies.json',
          recordId: fallbackId,
          field: '',
          reason: 'RegionProxy must be an object',
        });
        continue;
      }
      const recordId =
        typeof rec['regionId'] === 'string' && rec['regionId'] ? rec['regionId'] : fallbackId;
      const isEllipsoid = rec['kind'] === 'ellipsoid';
      checkUnknownKeys(rec, isEllipsoid ? ELLIPSOID_PROXY_KEYS : CAPSULE_PROXY_KEYS, 'region-proxies.json', recordId, '', issues);

      const regionId = rec['regionId'];
      let rMeta: RegionMeta | undefined;
      if (!isNonEmptyString(regionId)) {
        issues.push({
          file: 'region-proxies.json',
          recordId,
          field: 'regionId',
          reason: 'regionId must be a non-empty string',
        });
      } else {
        rMeta = regionsMeta.get(regionId);
        if (!rMeta) {
          issues.push({
            file: 'region-proxies.json',
            recordId,
            field: 'regionId',
            reason: `Dangling region reference "${regionId}"`,
          });
        }
      }

      const sideRaw = rec['side'];
      if (typeof sideRaw !== 'string' || !SIDE_SET.has(sideRaw)) {
        issues.push({
          file: 'region-proxies.json',
          recordId,
          field: 'side',
          reason: `Invalid side "${String(sideRaw)}"`,
        });
      } else if (rMeta?.side && rMeta.side !== sideRaw) {
        issues.push({
          file: 'region-proxies.json',
          recordId,
          field: 'side',
          reason: `RegionProxy side "${sideRaw}" does not match region side "${rMeta.side}"`,
        });
      }

      if (isEllipsoid) {
        if (!isFiniteVec3(rec['center'])) {
          issues.push({
            file: 'region-proxies.json',
            recordId,
            field: 'center',
            reason: 'RegionProxy center must be a [x, y, z] tuple of finite numbers',
          });
        }
        const radii = rec['radii'];
        if (!isFiniteVec3(radii) || (radii as readonly number[]).some((r) => r <= 0)) {
          issues.push({
            file: 'region-proxies.json',
            recordId,
            field: 'radii',
            reason: 'RegionProxy radii must be a [x, y, z] tuple of positive finite numbers',
          });
        }
        continue;
      }
      if (rec['kind'] !== 'capsule') {
        issues.push({
          file: 'region-proxies.json',
          recordId,
          field: 'kind',
          reason: 'RegionProxy kind must be "capsule" or "ellipsoid"',
        });
      }
      if (!isFiniteVec3(rec['a'])) {
        issues.push({
          file: 'region-proxies.json',
          recordId,
          field: 'a',
          reason: 'RegionProxy endpoint a must be a [x, y, z] tuple of finite numbers',
        });
      }
      if (!isFiniteVec3(rec['b'])) {
        issues.push({
          file: 'region-proxies.json',
          recordId,
          field: 'b',
          reason: 'RegionProxy endpoint b must be a [x, y, z] tuple of finite numbers',
        });
      }
      const radius = rec['radius'];
      if (typeof radius !== 'number' || !Number.isFinite(radius) || radius <= 0) {
        issues.push({
          file: 'region-proxies.json',
          recordId,
          field: 'radius',
          reason: 'RegionProxy radius must be a positive finite number',
        });
      }
    }
  }

  return issues;
}

function isValidBounds(bounds: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] }): boolean {
  if (!isFiniteVec3(bounds.min) || !isFiniteVec3(bounds.max)) {
    return false;
  }
  const dx = bounds.max[0] - bounds.min[0];
  const dy = bounds.max[1] - bounds.min[1];
  const dz = bounds.max[2] - bounds.min[2];
  if (dx < 0 || dy < 0 || dz < 0) {
    return false;
  }
  return dx > 0 || dy > 0 || dz > 0;
}

/**
 * Validates decoded GLB node inventory against manifest entries, mesh bindings,
 * structures, and regions (used by the asset pipeline and unit tests).
 */
export function validateBindings(
  data: AtlasData,
  inventory: GeometryInventory,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  const inventoryByAssetId = new Map<Id, GeometryInventory[number]>();
  for (const inv of inventory) {
    if (inventoryByAssetId.has(inv.assetId)) {
      issues.push({
        file: 'assets-manifest.json',
        recordId: inv.assetId,
        field: 'inventory',
        reason: `Duplicate inventory entry for asset "${inv.assetId}"`,
      });
    } else {
      inventoryByAssetId.set(inv.assetId, inv);
    }
  }

  const regionIds = new Set<Id>(data.regions.map((r) => r.id));
  const structureById = new Map(data.structures.map((s) => [s.id, s]));

  // Map bindings by assetId and structureId
  const bindingsByAsset = new Map<Id, Map<string, (typeof data.bindings)[number]>>();
  const bindingCountByStructure = new Map<Id, number>();

  for (const binding of data.bindings) {
    bindingCountByStructure.set(
      binding.structureId,
      (bindingCountByStructure.get(binding.structureId) ?? 0) + 1,
    );
    let assetBindings = bindingsByAsset.get(binding.assetId);
    if (!assetBindings) {
      assetBindings = new Map();
      bindingsByAsset.set(binding.assetId, assetBindings);
    }
    assetBindings.set(binding.nodeName, binding);
  }

  // Check each manifest asset against inventory
  const manifestAssetIds = new Set<Id>();
  for (const asset of data.manifest.assets) {
    manifestAssetIds.add(asset.id);
    const inv = inventoryByAssetId.get(asset.id);
    if (!inv) {
      issues.push({
        file: 'assets-manifest.json',
        recordId: asset.id,
        field: 'path',
        reason: `Missing decoded geometry inventory for asset "${asset.id}" (${asset.path})`,
      });
      continue;
    }

    if (inv.sha256.toLowerCase() !== asset.sha256.toLowerCase()) {
      issues.push({
        file: 'assets-manifest.json',
        recordId: asset.id,
        field: 'sha256',
        reason: `SHA-256 mismatch for asset "${asset.id}": expected ${asset.sha256}, got ${inv.sha256}`,
      });
    }

    // Check decoded nodes for duplicates, bounds, unexpected meshes, and extras
    const decodedNodeNames = new Set<string>();
    const assetBindings = bindingsByAsset.get(asset.id) ?? new Map();

    for (const node of inv.nodes) {
      if (decodedNodeNames.has(node.nodeName)) {
        issues.push({
          file: 'mesh-bindings.json',
          recordId: node.nodeName,
          field: 'nodeName',
          reason: `Duplicate decoded mesh node "${node.nodeName}" in asset "${asset.id}"`,
        });
        continue;
      }
      decodedNodeNames.add(node.nodeName);

      if (!isValidBounds(node.bounds)) {
        issues.push({
          file: 'mesh-bindings.json',
          recordId: node.nodeName,
          field: 'bounds',
          reason: `Invalid or empty world bounds on node "${node.nodeName}" in asset "${asset.id}"`,
        });
      }

      const binding = assetBindings.get(node.nodeName);
      if (!binding) {
        issues.push({
          file: 'mesh-bindings.json',
          recordId: node.nodeName,
          field: 'nodeName',
          reason: `Unexpected unbound mesh node "${node.nodeName}" in asset "${asset.id}"`,
        });
        continue;
      }

      if (node.extras?.structureId !== binding.structureId) {
        issues.push({
          file: 'mesh-bindings.json',
          recordId: node.nodeName,
          field: 'extras.structureId',
          reason: `Mismatched node extras.structureId "${String(node.extras?.structureId)}" (expected "${binding.structureId}")`,
        });
      }
    }

    // Check every binding for this asset resolves to a decoded node
    const boundStructureIds = new Set<Id>();
    for (const [nodeName, binding] of assetBindings.entries()) {
      boundStructureIds.add(binding.structureId);
      if (!decodedNodeNames.has(nodeName)) {
        issues.push({
          file: 'mesh-bindings.json',
          recordId: nodeName,
          field: 'nodeName',
          reason: `Missing reachable decoded node "${nodeName}" in asset "${asset.id}"`,
        });
      }
    }

    // Require equality of distinct bound structure IDs and manifest structureIds
    const manifestStructureIds = new Set<Id>(asset.structureIds);
    for (const sId of manifestStructureIds) {
      if (!boundStructureIds.has(sId)) {
        issues.push({
          file: 'assets-manifest.json',
          recordId: asset.id,
          field: 'structureIds',
          reason: `Manifest lists structureId "${sId}" with no corresponding mesh binding in asset "${asset.id}"`,
        });
      }
    }
    for (const sId of boundStructureIds) {
      if (!manifestStructureIds.has(sId)) {
        issues.push({
          file: 'assets-manifest.json',
          recordId: asset.id,
          field: 'structureIds',
          reason: `Bound structureId "${sId}" in asset "${asset.id}" is missing from manifest structureIds`,
        });
      }
    }

    // Verify optional non-pickable overview/context mesh nodes separately
    if (inv.contextNodes) {
      const seenContext = new Set<string>();
      for (const ctxNode of inv.contextNodes) {
        if (seenContext.has(ctxNode.nodeName)) {
          issues.push({
            file: 'assets-manifest.json',
            recordId: ctxNode.nodeName,
            field: 'contextNodes',
            reason: `Duplicate context node "${ctxNode.nodeName}" in asset "${asset.id}"`,
          });
          continue;
        }
        seenContext.add(ctxNode.nodeName);
        if (!ctxNode.nodeName.startsWith(CONTEXT_NODE_PREFIX)) {
          issues.push({
            file: 'assets-manifest.json',
            recordId: ctxNode.nodeName,
            field: 'contextNodes',
            reason: `Context node "${ctxNode.nodeName}" must start with "${CONTEXT_NODE_PREFIX}"`,
          });
        }
        if (!isValidBounds(ctxNode.bounds)) {
          issues.push({
            file: 'assets-manifest.json',
            recordId: ctxNode.nodeName,
            field: 'bounds',
            reason: `Invalid or empty world bounds on context node "${ctxNode.nodeName}" in asset "${asset.id}"`,
          });
        }
      }
    }

    // Verify proxy names against regions separately
    if (inv.proxyNodeNames) {
      const seenProxies = new Set<string>();
      for (const proxyName of inv.proxyNodeNames) {
        if (seenProxies.has(proxyName)) {
          issues.push({
            file: 'regions.json',
            recordId: proxyName,
            field: 'proxyNodeNames',
            reason: `Duplicate proxy node "${proxyName}" in asset "${asset.id}"`,
          });
          continue;
        }
        seenProxies.add(proxyName);
        if (!proxyName.startsWith(PROXY_NODE_PREFIX)) {
          issues.push({
            file: 'regions.json',
            recordId: proxyName,
            field: 'proxyNodeNames',
            reason: `Proxy node "${proxyName}" must start with "${PROXY_NODE_PREFIX}"`,
          });
          continue;
        }
        const regionId = proxyName.slice(PROXY_NODE_PREFIX.length);
        if (!regionIds.has(regionId)) {
          issues.push({
            file: 'regions.json',
            recordId: proxyName,
            field: 'proxyNodeNames',
            reason: `Proxy node "${proxyName}" references unknown region "${regionId}"`,
          });
        }
      }
    }
  }

  // Inventory entries with no manifest entry
  for (const inv of inventory) {
    if (!manifestAssetIds.has(inv.assetId)) {
      issues.push({
        file: 'assets-manifest.json',
        recordId: inv.assetId,
        field: 'assets',
        reason: `Inventory contains asset "${inv.assetId}" not declared in manifest`,
      });
    }
  }

  // Structure geometry mode checks: >=1 node per bound structure, 0 for text_only
  for (const structure of data.structures) {
    const count = bindingCountByStructure.get(structure.id) ?? 0;
    if (structure.geometry === 'bound' && count === 0) {
      issues.push({
        file: 'structures.json',
        recordId: structure.id,
        field: 'geometry',
        reason: `Bound structure "${structure.id}" has zero mesh bindings`,
      });
    } else if (structure.geometry === 'text_only' && count > 0) {
      issues.push({
        file: 'structures.json',
        recordId: structure.id,
        field: 'geometry',
        reason: `text_only structure "${structure.id}" must have zero mesh bindings (found ${count})`,
      });
    }
  }

  // Bindings pointing to unknown structures or assets
  for (const binding of data.bindings) {
    if (!structureById.has(binding.structureId)) {
      issues.push({
        file: 'mesh-bindings.json',
        recordId: binding.nodeName,
        field: 'structureId',
        reason: `Binding references unknown structure "${binding.structureId}"`,
      });
    }
    if (!manifestAssetIds.has(binding.assetId)) {
      issues.push({
        file: 'mesh-bindings.json',
        recordId: binding.nodeName,
        field: 'assetId',
        reason: `Binding references unknown manifest asset "${binding.assetId}"`,
      });
    }
  }

  return issues;
}
