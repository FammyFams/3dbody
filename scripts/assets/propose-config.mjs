#!/usr/bin/env node
/**
 * CLI entrypoint for M20b whole-body region config proposal generator.
 *
 * Reads `<BODY_CACHE>/phase0/z-anatomy-node-names.txt` and `scripts/assets/upper-limb.config.json`,
 * writes deterministic `<region>.proposed.json`, `deferred.json`, and `review.md` to
 * `<BODY_CACHE>/proposals/` (NOT into the repository), validates all proposals together with
 * `upper-limb.config.json` via `validateAndPlanConfigs`, and verifies exact mesh-node accounting
 * (`proposed + deferred + skipped + review = total`, exiting 1 if unbalanced).
 *
 * Usage:
 *   node scripts/assets/propose-config.mjs
 *   BODY_CACHE=/path/to/3dbody-cache node scripts/assets/propose-config.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadValidSystemIds, validateAndPlanConfigs } from './config.mjs';
import { generateProposals, renderReviewMarkdown } from './propose.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

const CACHE_DIR = process.env.BODY_CACHE
  ? path.resolve(process.env.BODY_CACHE)
  : path.resolve(REPO_ROOT, '../3dbody-cache');

const INVENTORY_PATH = path.join(CACHE_DIR, 'phase0', 'z-anatomy-node-names.txt');
const PROPOSALS_OUT_DIR = path.join(CACHE_DIR, 'proposals');
const UPPER_LIMB_CONFIG_PATH = path.join(__dirname, 'upper-limb.config.json');
const SIZE_REPORT_PATH = path.join(__dirname, 'size-report.json');
const SYSTEMS_PATH = path.join(REPO_ROOT, 'src/data/systems.json');

function stableJson(value) {
  return JSON.stringify(value, null, 2) + '\n';
}

function main() {
  if (!fs.existsSync(INVENTORY_PATH)) {
    console.error(`[propose-config] Missing inventory file: ${INVENTORY_PATH}`);
    process.exit(1);
  }

  const inventoryText = fs.readFileSync(INVENTORY_PATH, 'utf8');
  const existingConfig = JSON.parse(fs.readFileSync(UPPER_LIMB_CONFIG_PATH, 'utf8'));
  const sizeReport = fs.existsSync(SIZE_REPORT_PATH)
    ? JSON.parse(fs.readFileSync(SIZE_REPORT_PATH, 'utf8'))
    : null;

  const result = generateProposals({
    inventoryText,
    existingConfig,
    sizeReport,
  });

  const { accounting, regionConfigs, deferredOutput, bundleEstimates, unpaired } = result;

  // Accounting verification (must balance exactly)
  console.log(
    `[accounting] proposed (${accounting.proposedCount}) + deferred (${accounting.deferredCount}) + skipped (${accounting.skippedCount}) + review (${accounting.reviewCount}) = ${accounting.sum} / total (${accounting.totalMeshNodes}) -> ${accounting.balanced ? 'BALANCED' : 'UNBALANCED'}`,
  );
  if (!accounting.balanced) {
    console.error('[propose-config] FAILED: mesh node accounting does not balance!');
    process.exit(1);
  }

  // Validate all proposed configs together with the real upper-limb.config.json
  const validSystemIds = loadValidSystemIds(SYSTEMS_PATH);
  const entriesToValidate = [
    { fileName: 'upper-limb.config.json', config: existingConfig },
    ...regionConfigs.map((rc) => ({ fileName: rc.fileName, config: rc.config })),
  ];
  const plan = validateAndPlanConfigs(entriesToValidate, validSystemIds);

  // Safety guard: never write files ending in .config.json
  for (const rc of regionConfigs) {
    if (rc.fileName.endsWith('.config.json')) {
      throw new Error(`Proposal filename must not end in .config.json: ${rc.fileName}`);
    }
  }

  fs.mkdirSync(PROPOSALS_OUT_DIR, { recursive: true });

  for (const rc of regionConfigs) {
    const outPath = path.join(PROPOSALS_OUT_DIR, rc.fileName);
    fs.writeFileSync(outPath, stableJson(rc.config), 'utf8');
    console.log(
      `[write] ${outPath} (${rc.config.structures.length} structures, sides=[${rc.config.sides.join(', ')}])`,
    );
  }

  const deferredPath = path.join(PROPOSALS_OUT_DIR, 'deferred.json');
  fs.writeFileSync(deferredPath, stableJson(deferredOutput), 'utf8');
  console.log(
    `[write] ${deferredPath} (${deferredOutput.total} deferred: ${JSON.stringify(deferredOutput.countsByReason)})`,
  );

  const reviewPath = path.join(PROPOSALS_OUT_DIR, 'review.md');
  fs.writeFileSync(reviewPath, renderReviewMarkdown(result), 'utf8');
  console.log(`[write] ${reviewPath}`);

  const flaggedBundles = bundleEstimates.filter((b) => b.likelyExceeds5MB || b.conservativeExceeds5MB);
  console.log(
    `[validate] validateAndPlanConfigs passed: ${plan.configs.length} configs, ${plan.allStructures.length} total structures, ${plan.bundles.length} planned bundles`,
  );
  console.log(
    `[summary] regionBy=${JSON.stringify(accounting.proposedByMethod)} | sideBy=${JSON.stringify(accounting.proposedBySideMethod)} | unpaired=${unpaired.length} | flagged>5MB=${flaggedBundles.map((b) => `${b.assetId}(est ${b.estimatedMB}MB/cons ${b.conservativeMB}MB)`).join(', ') || 'none'}`,
  );
}

main();
