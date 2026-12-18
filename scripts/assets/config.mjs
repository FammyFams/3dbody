import fs from 'node:fs';
import path from 'node:path';

export const ALLOWED_SIDES = Object.freeze(['left', 'right', 'midline', 'unpaired']);
export const ALLOWED_PROXY_MODES = Object.freeze(['upper_limb', 'lower_limb', 'head_neck', 'thorax', 'abdomen', 'pelvis', 'back', 'none']);

const ALLOWED_SIDES_SET = new Set(ALLOWED_SIDES);
const ALLOWED_PROXY_MODES_SET = new Set(ALLOWED_PROXY_MODES);
const REGION_GROUP_REGEX = /^[a-z][a-z0-9_]*$/;
const FILE_PREFIX_REGEX = /^[a-z][a-z0-9-]*$/;

function compareAscii(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Discover all `*.config.json` files in `configDir`, returned in deterministic sorted order.
 * @param {string} configDir
 * @returns {string[]}
 */
export function discoverConfigPaths(configDir) {
  if (!fs.existsSync(configDir)) {
    throw new Error(`Asset config directory does not exist: ${configDir}`);
  }
  const names = fs
    .readdirSync(configDir)
    .filter((name) => name.endsWith('.config.json'))
    .sort(compareAscii);

  if (names.length === 0) {
    throw new Error(`No *.config.json files found in ${configDir}`);
  }
  return names.map((name) => path.join(configDir, name));
}

/**
 * Load valid system IDs from `src/data/systems.json`.
 * @param {string} systemsJsonPath
 * @returns {Set<string>}
 */
export function loadValidSystemIds(systemsJsonPath) {
  const raw = JSON.parse(fs.readFileSync(systemsJsonPath, 'utf8'));
  if (!raw || !Array.isArray(raw.systems) || raw.systems.length === 0) {
    throw new Error(`Invalid systems registry at ${systemsJsonPath}`);
  }
  const ids = new Set();
  for (const sys of raw.systems) {
    if (!sys || !isNonEmptyString(sys.id)) {
      throw new Error(`System entry missing valid id in ${systemsJsonPath}`);
    }
    ids.add(sys.id);
  }
  return ids;
}

/**
 * Validate one or more region asset configs and plan deterministic bundle builds.
 *
 * Checks:
 * - Required top-level region identity fields (`regionGroup`, `filePrefix`, `sides`, `sourceRelease`)
 * - Unique `regionGroup` and `filePrefix` across configs (never `overview`)
 * - `sides` and every structure's `side` are in `ALLOWED_SIDES` (`left`, `right`, `midline`, `unpaired`)
 * - Every structure's `side` is declared in its config's `sides`
 * - `proxies`, when set, is in `ALLOWED_PROXY_MODES` (for example `upper_limb` or `none`)
 * - Every system in `config.systems`, `structure.systems`, and `absent.systems` exists in `validSystemIds`
 * - Globally unique `structureId` across all configs
 * - Globally unique bundle `assetId` (`<regionGroup>_<side>_<system>`) and `filePrefix` (`<filePrefix>-<side>-<system>`)
 * - Every structure belongs to exact count === 1 bundle
 *
 * @param {Array<{ fileName: string, config: Record<string, any> }>} configEntries
 * @param {ReadonlySet<string>} validSystemIds
 */
export function validateAndPlanConfigs(configEntries, validSystemIds) {
  if (!Array.isArray(configEntries) || configEntries.length === 0) {
    throw new Error('At least one asset config is required');
  }
  if (!(validSystemIds instanceof Set) || validSystemIds.size === 0) {
    throw new Error('validSystemIds must be a non-empty Set');
  }

  const sortedEntries = [...configEntries].sort((a, b) => compareAscii(a.fileName, b.fileName));

  const seenRegionGroups = new Map();
  const seenFilePrefixes = new Map();
  const seenStructureIds = new Map();
  const seenBundleAssetIds = new Map();
  const seenBundleFilePrefixes = new Map();

  const configs = [];
  const allStructures = [];
  const allAbsent = [];
  const bundles = [];

  for (const { fileName, config } of sortedEntries) {
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      throw new Error(`Config "${fileName}" must be a JSON object`);
    }

    const { regionGroup, filePrefix, sides, proxies, systems, sourceRelease, structures, absent } =
      config;

    if (!isNonEmptyString(regionGroup) || !REGION_GROUP_REGEX.test(regionGroup)) {
      throw new Error(
        `Config "${fileName}": invalid regionGroup "${String(regionGroup)}" (expected lowercase snake_case)`,
      );
    }
    if (regionGroup === 'overview') {
      throw new Error(`Config "${fileName}": regionGroup "overview" is reserved`);
    }
    if (seenRegionGroups.has(regionGroup)) {
      throw new Error(
        `Duplicate regionGroup "${regionGroup}" in "${fileName}" (already declared in "${seenRegionGroups.get(regionGroup)}")`,
      );
    }
    seenRegionGroups.set(regionGroup, fileName);

    if (!isNonEmptyString(filePrefix) || !FILE_PREFIX_REGEX.test(filePrefix)) {
      throw new Error(
        `Config "${fileName}": invalid filePrefix "${String(filePrefix)}" (expected lowercase kebab-case)`,
      );
    }
    if (filePrefix === 'overview') {
      throw new Error(`Config "${fileName}": filePrefix "overview" is reserved`);
    }
    if (seenFilePrefixes.has(filePrefix)) {
      throw new Error(
        `Duplicate filePrefix "${filePrefix}" in "${fileName}" (already declared in "${seenFilePrefixes.get(filePrefix)}")`,
      );
    }
    seenFilePrefixes.set(filePrefix, fileName);

    if (!Array.isArray(sides) || sides.length === 0) {
      throw new Error(`Config "${fileName}": sides must be a non-empty array`);
    }
    const configSidesSet = new Set();
    for (const side of sides) {
      if (typeof side !== 'string' || !ALLOWED_SIDES_SET.has(side)) {
        throw new Error(
          `Config "${fileName}": invalid side "${String(side)}" (allowed: ${ALLOWED_SIDES.join(', ')})`,
        );
      }
      if (configSidesSet.has(side)) {
        throw new Error(`Config "${fileName}": duplicate side "${side}" in sides`);
      }
      configSidesSet.add(side);
    }

    const normalizedProxies = proxies === undefined || proxies === null ? 'none' : proxies;
    if (typeof normalizedProxies !== 'string' || !ALLOWED_PROXY_MODES_SET.has(normalizedProxies)) {
      throw new Error(
        `Config "${fileName}": invalid proxies "${String(proxies)}" (allowed: ${ALLOWED_PROXY_MODES.join(', ')})`,
      );
    }

    let declaredSystemsSet = null;
    if (systems !== undefined) {
      if (!Array.isArray(systems) || systems.length === 0) {
        throw new Error(`Config "${fileName}": systems must be a non-empty array when provided`);
      }
      declaredSystemsSet = new Set();
      for (const sys of systems) {
        if (typeof sys !== 'string' || !validSystemIds.has(sys)) {
          throw new Error(
            `Config "${fileName}": unknown system "${String(sys)}" (not found in src/data/systems.json)`,
          );
        }
        if (declaredSystemsSet.has(sys)) {
          throw new Error(`Config "${fileName}": duplicate system "${sys}" in systems`);
        }
        declaredSystemsSet.add(sys);
      }
    }

    if (
      !sourceRelease ||
      typeof sourceRelease !== 'object' ||
      !isNonEmptyString(sourceRelease.repo) ||
      !isNonEmptyString(sourceRelease.commit) ||
      !isNonEmptyString(sourceRelease.sourceId)
    ) {
      throw new Error(
        `Config "${fileName}": sourceRelease must include non-empty repo, commit, and sourceId`,
      );
    }

    if (!Array.isArray(structures)) {
      throw new Error(`Config "${fileName}": structures must be an array`);
    }

    const usedPrimarySystems = new Set();

    for (const entry of structures) {
      if (!entry || typeof entry !== 'object') {
        throw new Error(`Config "${fileName}": structure entry must be an object`);
      }
      if (!isNonEmptyString(entry.structureId)) {
        throw new Error(`Config "${fileName}": structure missing valid structureId`);
      }
      if (seenStructureIds.has(entry.structureId)) {
        throw new Error(
          `Duplicate structureId "${entry.structureId}" in "${fileName}" (already declared in "${seenStructureIds.get(entry.structureId)}")`,
        );
      }
      seenStructureIds.set(entry.structureId, fileName);

      if (!isNonEmptyString(entry.conceptId)) {
        throw new Error(
          `Config "${fileName}": structure "${entry.structureId}" missing valid conceptId`,
        );
      }
      if (typeof entry.side !== 'string' || !ALLOWED_SIDES_SET.has(entry.side)) {
        throw new Error(
          `Config "${fileName}": structure "${entry.structureId}" has invalid side "${String(entry.side)}" (allowed: ${ALLOWED_SIDES.join(', ')})`,
        );
      }
      if (!configSidesSet.has(entry.side)) {
        throw new Error(
          `Config "${fileName}": structure "${entry.structureId}" has side "${entry.side}" which is not in config.sides [${sides.join(', ')}]`,
        );
      }
      if (!isNonEmptyString(entry.kind)) {
        throw new Error(`Config "${fileName}": structure "${entry.structureId}" missing valid kind`);
      }
      if (!Array.isArray(entry.systems) || entry.systems.length === 0) {
        throw new Error(
          `Config "${fileName}": structure "${entry.structureId}" must have a non-empty systems array`,
        );
      }
      const entrySysSet = new Set();
      for (const sys of entry.systems) {
        if (typeof sys !== 'string' || !validSystemIds.has(sys)) {
          throw new Error(
            `Config "${fileName}": structure "${entry.structureId}" references unknown system "${String(sys)}" (not found in src/data/systems.json)`,
          );
        }
        if (entrySysSet.has(sys)) {
          throw new Error(
            `Config "${fileName}": structure "${entry.structureId}" has duplicate system "${sys}"`,
          );
        }
        entrySysSet.add(sys);
      }

      const primarySystem = entry.systems[0];
      if (declaredSystemsSet && !declaredSystemsSet.has(primarySystem)) {
        throw new Error(
          `Config "${fileName}": structure "${entry.structureId}" has primary system "${primarySystem}" not listed in config.systems`,
        );
      }
      usedPrimarySystems.add(primarySystem);

      if (
        !entry.source ||
        typeof entry.source !== 'object' ||
        !isNonEmptyString(entry.source.file) ||
        !Array.isArray(entry.source.nodes) ||
        entry.source.nodes.length === 0 ||
        entry.source.nodes.some((n) => !isNonEmptyString(n))
      ) {
        throw new Error(
          `Config "${fileName}": structure "${entry.structureId}" must specify source.file and non-empty source.nodes`,
        );
      }

      allStructures.push({
        ...entry,
        _configFileName: fileName,
        _regionGroup: regionGroup,
        _sourceRelease: sourceRelease,
      });
    }

    const absentList = absent === undefined ? [] : absent;
    if (!Array.isArray(absentList)) {
      throw new Error(`Config "${fileName}": absent must be an array when provided`);
    }
    for (const item of absentList) {
      if (!item || typeof item !== 'object' || !isNonEmptyString(item.conceptId)) {
        throw new Error(`Config "${fileName}": absent entry missing valid conceptId`);
      }
      if (!Array.isArray(item.sides) || item.sides.length === 0) {
        throw new Error(
          `Config "${fileName}": absent "${item.conceptId}" must have a non-empty sides array`,
        );
      }
      for (const side of item.sides) {
        if (typeof side !== 'string' || !ALLOWED_SIDES_SET.has(side)) {
          throw new Error(
            `Config "${fileName}": absent "${item.conceptId}" has invalid side "${String(side)}"`,
          );
        }
      }
      if (!Array.isArray(item.systems) || item.systems.length === 0) {
        throw new Error(
          `Config "${fileName}": absent "${item.conceptId}" must have a non-empty systems array`,
        );
      }
      for (const sys of item.systems) {
        if (typeof sys !== 'string' || !validSystemIds.has(sys)) {
          throw new Error(
            `Config "${fileName}": absent "${item.conceptId}" references unknown system "${String(sys)}"`,
          );
        }
      }
      allAbsent.push(item);
    }

    const bundleSystems = declaredSystemsSet
      ? Array.from(declaredSystemsSet).sort(compareAscii)
      : Array.from(usedPrimarySystems).sort(compareAscii);

    const sortedSides = [...sides].sort(compareAscii);
    for (const side of sortedSides) {
      for (const system of bundleSystems) {
        const entries = structures
          .filter((s) => s.side === side && s.systems[0] === system)
          .sort((a, b) => a.structureId.localeCompare(b.structureId));

        if (entries.length === 0) continue;

        const assetId = `${regionGroup}_${side}_${system}`;
        const bundleFilePrefix = `${filePrefix}-${side}-${system}`;

        if (assetId === 'overview' || bundleFilePrefix === 'overview') {
          throw new Error(`Config "${fileName}": bundle "${assetId}" collides with reserved overview`);
        }
        if (seenBundleAssetIds.has(assetId)) {
          throw new Error(
            `Duplicate bundle assetId "${assetId}" in "${fileName}" (already declared in "${seenBundleAssetIds.get(assetId)}")`,
          );
        }
        seenBundleAssetIds.set(assetId, fileName);

        if (seenBundleFilePrefixes.has(bundleFilePrefix)) {
          throw new Error(
            `Duplicate bundle filePrefix "${bundleFilePrefix}" in "${fileName}" (already declared in "${seenBundleFilePrefixes.get(bundleFilePrefix)}")`,
          );
        }
        seenBundleFilePrefixes.set(bundleFilePrefix, fileName);

        bundles.push({
          configFileName: fileName,
          regionGroup,
          assetId,
          filePrefix: bundleFilePrefix,
          side,
          system,
          sourceRelease,
          entries,
        });
      }
    }

    configs.push({
      fileName,
      regionGroup,
      filePrefix,
      sides: [...sides],
      proxies: normalizedProxies,
      sourceRelease,
      structures,
      absent: absentList,
    });
  }

  // Assert every configured structure belongs to exact count === 1 bundle
  const bundleMembershipCounts = new Map();
  for (const s of allStructures) {
    bundleMembershipCounts.set(s.structureId, 0);
  }
  for (const bundle of bundles) {
    for (const entry of bundle.entries) {
      bundleMembershipCounts.set(
        entry.structureId,
        (bundleMembershipCounts.get(entry.structureId) ?? 0) + 1,
      );
    }
  }
  for (const [structureId, count] of bundleMembershipCounts.entries()) {
    if (count !== 1) {
      throw new Error(
        `Structure "${structureId}" belongs to ${count} bundles (expected exactly 1)`,
      );
    }
  }

  bundles.sort((a, b) => a.assetId.localeCompare(b.assetId));

  return {
    configs,
    bundles,
    allStructures,
    allAbsent,
    primarySourceRelease: configs[0].sourceRelease,
  };
}

/**
 * Discover, load, and validate all `*.config.json` files in `configDir` against `systemsJsonPath`.
 * @param {string} configDir
 * @param {string} systemsJsonPath
 */
export function loadAndValidateAssetConfigs(configDir, systemsJsonPath) {
  const validSystemIds = loadValidSystemIds(systemsJsonPath);
  const paths = discoverConfigPaths(configDir);
  const configEntries = paths.map((p) => ({
    fileName: path.basename(p),
    config: JSON.parse(fs.readFileSync(p, 'utf8')),
  }));
  return validateAndPlanConfigs(configEntries, validSystemIds);
}
