/**
 * Pure proposal generator logic for M20b (whole-body region configs from Z-Anatomy inventory).
 *
 * Parses `z-anatomy-node-names.txt`, filters the four target FBX files, classifies
 * excluded suffixes, existing upper-limb nodes, sides (checked against bounding box),
 * systems/kinds (restricted to `schema.ts` KINDS), and body regions (group ancestry ->
 * explicit name rules -> bounding box fallback), and emits deterministic per-region
 * proposal configs plus a structured `review.md` report.
 */

export const TARGET_FBX_FILES = Object.freeze([
  'SkeletalSystem100.fbx',
  'MuscularSystem100.fbx',
  'NervousSystem100.fbx',
  'CardioVascular41.fbx',
]);

const TARGET_FBX_SET = new Set(TARGET_FBX_FILES);

/** Allowed `kind` values copied verbatim from `src/lib/anatomy/schema.ts`. */
export const ALLOWED_KINDS = Object.freeze([
  'nerve',
  'artery',
  'vein',
  'muscle',
  'bone',
  'tendon',
  'ligament',
  'joint',
  'organ',
  'lymphatic',
  'skin',
  'other',
]);

export const ALLOWED_KINDS_SET = new Set(ALLOWED_KINDS);

export const TARGET_REGIONS = Object.freeze([
  { regionGroup: 'lower_limb', filePrefix: 'lower-limb' },
  { regionGroup: 'thorax', filePrefix: 'thorax' },
  { regionGroup: 'abdomen', filePrefix: 'abdomen' },
  { regionGroup: 'pelvis', filePrefix: 'pelvis' },
  { regionGroup: 'back', filePrefix: 'back' },
  { regionGroup: 'head_neck', filePrefix: 'head-neck' },
]);

export const REGION_PREFIX_BY_GROUP = Object.freeze(
  Object.fromEntries(TARGET_REGIONS.map((r) => [r.regionGroup, r.filePrefix])),
);

export const SIDE_CROSS_TOLERANCE_M = 0.015;
export const BUNDLE_WARN_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Fallback empirical bytes per raw input triangle by primary system, measured from
 * `scripts/assets/size-report.json` (14-bit pos / 10-bit normal quantization + meshopt medium,
 * including `build.mjs` simplification on dense bone/muscle meshes > 3000 tris).
 */
export const DEFAULT_BYTES_PER_RAW_TRI = Object.freeze({
  skeletal: 5.61,
  muscular: 5.55,
  nervous: 6.76,
  arterial: 9.3,
  venous: 7.88,
  default: 7.5,
});

export const CONSERVATIVE_BYTES_PER_RAW_TRI = 9.3;

export function compareAscii(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------
// 1. Inventory Parser
// ---------------------------------------------------------------------------

/**
 * Parse `z-anatomy-node-names.txt` into structured per-file node records.
 * Tracks the most recent `[GROUP] *.g` line encountered before each mesh node.
 *
 * @param {string} inventoryText
 * @returns {Array<{ file: string, declaredNodes: number, declaredMeshNodes: number, meshNodes: Array<{ file: string, name: string, group: string | null, tris: number, verts: number, min: [number, number, number], max: [number, number, number], line: number }> }>}
 */
export function parseNodeInventory(inventoryText) {
  const lines = inventoryText.split(/\r?\n/);
  const sections = [];
  let current = null;
  let currentGroup = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const headerMatch = line.match(/^FILE:\s+(.+?)\s+\(nodes=(\d+),\s*meshNodes=(\d+)\)/);
    if (headerMatch) {
      current = {
        file: headerMatch[1],
        declaredNodes: Number(headerMatch[2]),
        declaredMeshNodes: Number(headerMatch[3]),
        meshNodes: [],
      };
      sections.push(current);
      currentGroup = null;
      continue;
    }
    if (!current || !line.trim() || /^=+$/.test(line)) {
      continue;
    }
    if (line.startsWith('[GROUP] ')) {
      const groupName = line.slice(8).split('\t')[0];
      if (groupName === 'RootNode') {
        currentGroup = null;
      } else if (groupName.endsWith('.g')) {
        currentGroup = groupName;
      }
      continue;
    }

    const parts = line.split('\t');
    if (parts.length >= 5 && parts[1].startsWith('tris=')) {
      const name = parts[0];
      const tris = Number(parts[1].slice(5));
      const verts = Number(parts[2].slice(6));
      const minMatch = parts[3].match(/^min=\[([^\]]+)\]$/);
      const maxMatch = parts[4].match(/^max=\[([^\]]+)\]$/);
      if (!minMatch || !maxMatch || Number.isNaN(tris) || Number.isNaN(verts)) {
        throw new Error(`Malformed mesh line ${i + 1} in ${current.file}: ${line}`);
      }
      const min = minMatch[1].split(',').map(Number);
      const max = maxMatch[1].split(',').map(Number);
      if (min.length !== 3 || max.length !== 3 || min.some(Number.isNaN) || max.some(Number.isNaN)) {
        throw new Error(`Malformed bounds on line ${i + 1} in ${current.file}: ${line}`);
      }
      current.meshNodes.push({
        file: current.file,
        name,
        group: currentGroup,
        tris,
        verts,
        min,
        max,
        line: i + 1,
      });
    }
  }

  return sections;
}

// ---------------------------------------------------------------------------
// 2. Excluded Non-Anatomy Suffixes (matching `scripts/assets/build.mjs`)
// ---------------------------------------------------------------------------

/**
 * Returns a skip reason if `nodeName` carries a non-anatomy Z-Anatomy suffix,
 * or `null` if it is an anatomy mesh node.
 *
 * Real suffixes observed in `z-anatomy-node-names.txt`:
 * - `.j` (callout leader lines), `.i` (landmark/insertion labels), `.t` (text tags)
 * - `.ol`, `.or`, `.el`, `.er`, `.o1l`..`.o5r`, `.e1l`..`.e26r` (muscle origin/insertion paint patches on bones)
 *
 * @param {string} nodeName
 * @returns {string | null}
 */
export function getExcludedSuffixReason(nodeName) {
  if (/\.(j|i|t)$/.test(nodeName)) {
    return 'excluded_callout_suffix';
  }
  if (/\.(o\d*[rl]|e\d*[rl])$/.test(nodeName)) {
    return 'excluded_attachment_suffix';
  }
  return null;
}

// ---------------------------------------------------------------------------
// 3. Naming / Slugification
// ---------------------------------------------------------------------------

/**
 * Convert a Z-Anatomy node name (with `.r`/`.l` already stripped or still attached)
 * into a deterministic lowercase snake_case `conceptId`.
 *
 * @param {string} nodeName
 * @returns {string}
 */
export function toConceptId(nodeName) {
  const withoutSide = nodeName.replace(/\.[rl]$/, '');
  return withoutSide
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Detect obviously malformed or placeholder node names present in Z-Anatomy
 * (e.g., `????????`, `?x.r`, `?x.l`, or names containing `//`).
 *
 * @param {string} nodeName
 * @returns {string | null}
 */
export function getMalformedNameReason(nodeName) {
  if (/\?/.test(nodeName) || /\/\//.test(nodeName)) {
    return 'malformed_node_name';
  }
  if (toConceptId(nodeName).length === 0) {
    return 'malformed_node_name';
  }
  return null;
}

// ---------------------------------------------------------------------------
// 4. Side & Geometry Consistency
// ---------------------------------------------------------------------------

/**
 * Determine side from suffix (`.r` -> right, `.l` -> left, unsuffixed -> midline)
 * and verify against the world-space X bounding box (right = -X, left = +X).
 *
 * @param {string} nodeName
 * @param {[number, number, number]} min
 * @param {[number, number, number]} max
 * @returns {{ side: 'left' | 'right' | 'midline' | null, suffixSide: 'left' | 'right' | 'midline', reviewReason: string | null, detail: string | null }}
 */
export function classifySide(nodeName, min, max) {
  const minX = min[0];
  const maxX = max[0];
  const centerX = (minX + maxX) / 2;

  if (nodeName.endsWith('.r')) {
    if (centerX >= 0 || maxX > SIDE_CROSS_TOLERANCE_M) {
      return {
        side: null,
        suffixSide: 'right',
        reviewReason: 'side_geometry_mismatch',
        detail: `suffix .r expects -X, but X=[${minX.toFixed(4)}, ${maxX.toFixed(4)}] (centerX=${centerX.toFixed(4)})`,
      };
    }
    return { side: 'right', suffixSide: 'right', reviewReason: null, detail: null };
  }

  if (nodeName.endsWith('.l')) {
    if (centerX <= 0 || minX < -SIDE_CROSS_TOLERANCE_M) {
      return {
        side: null,
        suffixSide: 'left',
        reviewReason: 'side_geometry_mismatch',
        detail: `suffix .l expects +X, but X=[${minX.toFixed(4)}, ${maxX.toFixed(4)}] (centerX=${centerX.toFixed(4)})`,
      };
    }
    return { side: 'left', suffixSide: 'left', reviewReason: null, detail: null };
  }

  // Unsuffixed -> midline candidate
  if (maxX < 0 || minX > 0) {
    const actualSide = maxX < 0 ? 'right (-X)' : 'left (+X)';
    return {
      side: null,
      suffixSide: 'midline',
      reviewReason: 'unsuffixed_one_sided',
      detail: `unsuffixed node sits entirely on ${actualSide}: X=[${minX.toFixed(4)}, ${maxX.toFixed(4)}]`,
    };
  }

  // Unsuffixed node whose bounding box straddles X=0, yet whose name explicitly claims Right or Left
  if (/\b(right|left)\b/i.test(nodeName)) {
    return {
      side: null,
      suffixSide: 'midline',
      reviewReason: 'unsuffixed_named_lateral',
      detail: `unsuffixed node name explicitly mentions left/right despite X=[${minX.toFixed(4)}, ${maxX.toFixed(4)}]`,
    };
  }

  return { side: 'midline', suffixSide: 'midline', reviewReason: null, detail: null };
}

// ---------------------------------------------------------------------------
// 5. System and Kind Classification (restricted to `schema.ts` KINDS)
// ---------------------------------------------------------------------------

const HEART_GROUPS = new Set([
  'Heart.g',
  'Valvular complex of heart.g',
  'Root of aorta.g',
  'Aortic valve.g',
  'Root of pulmonary trunk.g',
  'Pulmonary valve.g',
  'Right atrioventricular valve.g',
  'Left atrioventricular valve.g',
]);

const INNER_EAR_GROUPS = new Set(['Internal ear.g']);

const CNS_ORGAN_GROUPS = new Set([
  'Telencephalon.g',
  'Commissural fibres of telencephalon.g',
  'Projection fibres of telencephalon.g',
  'Basal forebrain.g',
  'Interlobar sulci.g',
  'Frontal lobe.g',
  'Parietal lobe.g',
  'Occipital lobe.g',
  'Temporal lobe.g',
  'Insula.g',
  'Limbic lobe.g',
  'Corpus striatum.g',
  'Dorsal striatum.g',
  'Diencephalon.g',
  'White matter of diencephalon.g',
  'Cerebellum.g',
  'Brainstem.g',
  'Grey matter of pontine tegmentum.g',
  'Midbrain.g',
  'Cerebral peduncle.g',
  'Grey matter of tegmentum of midbrain.g',
  'Oculomotor complex.g',
  'Tectum of midbrain.g',
  'White matter of spinal cord.g',
  'Posterior funiculus.g',
  'Lateral funiculus.g',
  'Anterolateral fasciculus.g',
  'Anterior funiculus.g',
  'Posterior horn of spinal cord.g',
  'Intermediate zone of spinal cord.g',
  'Anterior horn of spinal cord.g',
  'Eyeball.g',
  'Lacrimal apparatus.g',
  'Middle ear.g',
  'External ear.g',
]);

const CNS_OTHER_GROUPS = new Set([
  'Dura.g',
  'Cranial dura.g',
  'Cranial pia.g',
  'Walls of lateral ventricle.g',
  'Central mesencephalic structures.g',
  'Central structures of spinal cord.g',
]);

const EXPLICIT_ARTERY_PATTERNS = [
  /\barter(y|ies|ial)\b/i,
  /\baort(a|ic)\b/i,
  /\b(brachiocephalic|coeliac|celiac|thyrocervical|costocervical|pulmonary)\s+trunk\b/i,
  /\b(palmar|plantar)\s+arch\b/i,
  /\b(patellar|dorsal carpal)\s+anastomosis\b/i,
];

const EXPLICIT_VEIN_PATTERNS = [
  /\bvein(s)?\b/i,
  /\bvenous\b/i,
  /\bvena\s+cava\b/i,
  /\bsinus(es)?\b/i,
];

/**
 * Determine `{ systems, kind }` from FBX file, node name, and group.
 * Always produces a `kind` in `ALLOWED_KINDS` (or `null` + `reviewReason`).
 *
 * @param {string} file
 * @param {string} nodeName
 * @param {string | null} group
 * @returns {{ systems: string[] | null, kind: string | null, reviewReason: string | null, detail: string | null }}
 */
export function classifySystemAndKind(file, nodeName, group = null) {
  const baseName = nodeName.replace(/\.[rl]$/, '');

  if (file === 'SkeletalSystem100.fbx') {
    let kind = 'bone';
    if (/\bcartilage\b/i.test(baseName)) {
      kind = 'other';
    } else if (/\b(incisor|canine|premolar|molar|tooth|teeth)\b/i.test(baseName)) {
      kind = 'other';
    } else if (/\b(sinus|cells)\b/i.test(baseName)) {
      kind = 'other';
    }
    return { systems: ['skeletal'], kind, reviewReason: null, detail: null };
  }

  if (file === 'MuscularSystem100.fbx') {
    let kind = 'muscle';
    if (/\bligament\b/i.test(baseName)) {
      kind = 'ligament';
    } else if (/\b(tendon|synovial|fibrous)\s+sheath/i.test(baseName)) {
      kind = 'other';
    } else if (/\b(fascia|bursa|retinaculum|septum|trochlea)\b/i.test(baseName)) {
      kind = 'other';
    } else if (/\b(tendon|tendinous|aponeurosis|tract|linea alba)\b/i.test(baseName)) {
      kind = 'tendon';
    }
    return { systems: ['muscular'], kind, reviewReason: null, detail: null };
  }

  if (file === 'NervousSystem100.fbx') {
    if (group && INNER_EAR_GROUPS.has(group)) {
      return {
        systems: null,
        kind: null,
        reviewReason: 'sense_organ_license_review',
        detail: `Internal ear node (${group}) requires review (expansion plan flags inner ear license check)`,
      };
    }

    let kind;
    if (/\bligament\b/i.test(baseName)) {
      kind = 'ligament';
    } else if (/\b(nucleus|nuclei)\b/i.test(baseName)) {
      kind = 'organ';
    } else if (
      /\b(nerve|nerves|plexus|ganglion|ganglia|cauda equina|chorda tympani|optic tract|optic chiasm|sympathetic trunk|root|roots|trunk|cord|division|branch|branches|ramus|rami|ansa)\b/i.test(
        baseName,
      ) &&
      !/\b(choroid plexus|spinal cord|vocal cord)\b/i.test(baseName)
    ) {
      kind = 'nerve';
    } else if (
      (group && CNS_OTHER_GROUPS.has(group)) ||
      /\b(dura|pia|arachnoid|falx|tentorium|ventricle|aqueduct|canal|chamber|segment|duct|canaliculus|sac|choroid plexus|septum pellucidum|zonular fibres|vitreous body)\b/i.test(
        baseName,
      )
    ) {
      kind = 'other';
    } else if (group && CNS_ORGAN_GROUPS.has(group)) {
      kind = 'organ';
    } else if (
      /\b(gyrus|gyri|sulcus|sulci|lobe|cerebr|cerebell|thalam|hypothalam|pons|midbrain|medulla|brainstem|amygdal|caudate|putamen|pallidus|lentiform|fornix|callosum|commissure|habenula|colliculus|nucleus|nuclei|vermis|tract|fasciculus|funiculus|horn|retina|sclera|cornea|iris|lens|eyeball|lacrimal|tympanic|auditory)\b/i.test(
        baseName,
      )
    ) {
      kind = 'organ';
    } else {
      return {
        systems: null,
        kind: null,
        reviewReason: 'unclear_nervous_kind',
        detail: `could not determine nervous kind from name "${baseName}" and group "${group ?? 'none'}"`,
      };
    }

    return { systems: ['nervous'], kind, reviewReason: null, detail: null };
  }

  if (file === 'CardioVascular41.fbx') {
    const isHeartGroup = group !== null && HEART_GROUPS.has(group);
    const matchesVein = EXPLICIT_VEIN_PATTERNS.some((re) => re.test(baseName));
    const matchesArtery =
      !matchesVein && EXPLICIT_ARTERY_PATTERNS.some((re) => re.test(baseName));
    const matchesArteryRaw = EXPLICIT_ARTERY_PATTERNS.some((re) => re.test(baseName));

    // Heart chambers, valves, leaflets, papillary muscles -> review list
    const isHeartPartName =
      /\b(atrium|ventricle|papillary muscle|valve|leaflet|pericardium|myocardium|endocardium|septum)\b/i.test(
        baseName,
      ) &&
      !matchesVein &&
      !matchesArteryRaw;

    if (isHeartGroup || isHeartPartName) {
      return {
        systems: null,
        kind: null,
        reviewReason: 'heart_part',
        detail: `heart structure (group=${group ?? 'none'}) requires manual review`,
      };
    }

    // Check explicit conflict (e.g., name containing both "artery" and "vein")
    const arteryToken = /\barter(y|ies|ial)\b|\baort(a|ic)\b/i.test(baseName);
    const veinToken = /\bvein(s)?\b|\bvenous\b|\bvena\s+cava\b|\bsinus(es)?\b/i.test(baseName);
    if (arteryToken && veinToken) {
      return {
        systems: null,
        kind: null,
        reviewReason: 'ambiguous_cardiovascular_type',
        detail: `name matches both arterial and venous terms: "${baseName}"`,
      };
    }

    if (matchesVein) {
      return { systems: ['venous'], kind: 'vein', reviewReason: null, detail: null };
    }
    if (matchesArtery) {
      return { systems: ['arterial'], kind: 'artery', reviewReason: null, detail: null };
    }

    return {
      systems: null,
      kind: null,
      reviewReason: 'unclear_cardiovascular_type',
      detail: `no explicit artery/vein name rule matched "${baseName}"`,
    };
  }

  return {
    systems: null,
    kind: null,
    reviewReason: 'unsupported_source_file',
    detail: `unsupported FBX file "${file}"`,
  };
}

// ---------------------------------------------------------------------------
// 6. Region Classification (group -> name -> bbox -> review)
// ---------------------------------------------------------------------------

/**
 * Unambiguous `.g` group -> region mapping.
 * Groups that span multiple regions (e.g., `Systemic arteries.g`, `Aorta.g`,
 * `Union of brachiocephalic veins.g`, `Sacral plexus.g`) are intentionally omitted
 * so they fall through to explicit name rules and then bounding box.
 */
const GROUP_TO_REGION = new Map([
  // SkeletalSystem100.fbx
  ['Bones of cranium.g', 'head_neck'],
  ['Extracranial bones of head.g', 'head_neck'],
  ['Auditory ossicles.g', 'head_neck'],
  ['Anterior teeth.g', 'head_neck'],
  ['Posterior teeth.g', 'head_neck'],
  ['Nasal cartilages.g', 'head_neck'],
  ['Cartilages of ear.g', 'head_neck'],
  ['Laryngeal cartilages.g', 'head_neck'],
  ['Cervical vertebrae.g', 'head_neck'],
  ['Thoracic vertebrae.g', 'back'],
  ['Lumbar vertebrae.g', 'back'],
  ['True ribs.g', 'thorax'],
  ['False ribs.g', 'thorax'],
  ['Floating ribs.g', 'thorax'],
  ['Sternum.g', 'thorax'],
  ['Costal cartilages.g', 'thorax'],
  ['Bones of pectoral girdle.g', 'upper_limb'],
  ['Bones of free part of upper limb.g', 'upper_limb'],
  ['Bones of pelvic girdle.g', 'pelvis'],
  ['Bones of free part of lower limb.g', 'lower_limb'],
  ['Bones of foot.g', 'lower_limb'],
  ['Tarsal bones.g', 'lower_limb'],
  ['Metatarsal bones.g', 'lower_limb'],
  ['Phalanges of foot.g', 'lower_limb'],

  // MuscularSystem100.fbx
  ['Fasciae of head.g', 'head_neck'],
  ['Cervical fasciae.g', 'head_neck'],
  ['Extra-ocular muscles.g', 'head_neck'],
  ['Epicranius muscle.g', 'head_neck'],
  ['Facial muscles.g', 'head_neck'],
  ['Masticatory muscles.g', 'head_neck'],
  ['Muscles of tongue.g', 'head_neck'],
  ['Muscles of soft palate.g', 'head_neck'],
  ['Muscles of neck.g', 'head_neck'],
  ['Suprahyoid muscles.g', 'head_neck'],
  ['Digastric muscle.g', 'head_neck'],
  ['Infrahyoid muscles.g', 'head_neck'],
  ['Pharyngeal muscles.g', 'head_neck'],
  ['Laryngeal muscles.g', 'head_neck'],
  ['Thoracolumbar fascia.g', 'back'],
  ['Hypaxial muscles of back.g', 'back'],
  ['Trapezius muscle.g', 'back'],
  ['Suboccipital muscles.g', 'back'],
  ['Splenius muscles.g', 'back'],
  ['Iliocostalis muscles.g', 'back'],
  ['Longissimus muscles.g', 'back'],
  ['Spinalis muscles.g', 'back'],
  ['Multifidus muscles.g', 'back'],
  ['Semispinalis muscles.g', 'back'],
  ['Rotatores.g', 'back'],
  ['Interspinales muscles.g', 'back'],
  ['Fasciae of thorax.g', 'thorax'],
  ['Thoracic part of muscular system.g', 'thorax'],
  ['Muscles of thorax.g', 'thorax'],
  ['Pectoralis major muscle.g', 'thorax'],
  ['Levatores costarum.g', 'thorax'],
  ['Fasciae of abdomen.g', 'abdomen'],
  ['Endo-abdominal fascia.g', 'abdomen'],
  ['Muscles of abdomen.g', 'abdomen'],
  ['Pelvic diaphragm.g', 'pelvis'],
  ['Levator ani.g', 'pelvis'],
  ['Perineal muscles.g', 'pelvis'],
  ['Fasciae of upper limb.g', 'upper_limb'],
  ['Tendon sheaths of upper limb.g', 'upper_limb'],
  ['Palmar carpal tendon sheaths.g', 'upper_limb'],
  ['Dorsal carpal tendon sheaths.g', 'upper_limb'],
  ['Tendon sheaths of digits of hand.g', 'upper_limb'],
  ['Scapulohumeral muscles.g', 'upper_limb'],
  ['Deltoid muscle.g', 'upper_limb'],
  ['Rotator cuff muscles.g', 'upper_limb'],
  ['Anterior compartment of arm.g', 'upper_limb'],
  ['Biceps brachii muscle.g', 'upper_limb'],
  ['Triceps brachii muscle.g', 'upper_limb'],
  ['Superficial part of anterior compartment of forearm.g', 'upper_limb'],
  ['Deep part of anterior compartment of forearm.g', 'upper_limb'],
  ['Superficial part of posterior compartment of forearm.g', 'upper_limb'],
  ['Deep part of posterior compartment of forearm.g', 'upper_limb'],
  ['Muscles of hand.g', 'upper_limb'],
  ['Bursae of upper limb.g', 'upper_limb'],
  ['Fasciae of lower limb.g', 'lower_limb'],
  ['Anterior compartment of thigh.g', 'lower_limb'],
  ['Posterior compartment of thigh.g', 'lower_limb'],
  ['Medial compartment of thigh.g', 'lower_limb'],
  ['Anterior compartment of leg.g', 'lower_limb'],
  ['Lateral compartment of leg.g', 'lower_limb'],
  ['Superficial part of posterior compartment of leg.g', 'lower_limb'],
  ['Deep part of posterior compartment of leg.g', 'lower_limb'],
  ['Muscles of foot.g', 'lower_limb'],
  ['Flexor hallucis brevis.g', 'lower_limb'],
  ['Adductor hallucis.g', 'lower_limb'],
  ['Iliopsoas muscle.g', 'lower_limb'],
  ['Superficial gluteal muscles.g', 'lower_limb'],
  ['Deep gluteal muscles.g', 'lower_limb'],
  ['Bursae of lower limb.g', 'lower_limb'],
  ['Anterior tarsal tendon sheaths.g', 'lower_limb'],
  ['Tibial tarsal tendon sheaths.g', 'lower_limb'],
  ['Fibular tarsal tendon sheaths.g', 'lower_limb'],

  // NervousSystem100.fbx
  ['Accessory visual structures.g', 'head_neck'],
  ['Lacrimal apparatus.g', 'head_neck'],
  ['Eyeball.g', 'head_neck'],
  ['Middle ear.g', 'head_neck'],
  ['External ear.g', 'head_neck'],
  ['Internal ear.g', 'head_neck'],
  ['Cranial dura.g', 'head_neck'],
  ['Cranial pia.g', 'head_neck'],
  ['Telencephalon.g', 'head_neck'],
  ['Commissural fibres of telencephalon.g', 'head_neck'],
  ['Projection fibres of telencephalon.g', 'head_neck'],
  ['Basal forebrain.g', 'head_neck'],
  ['Interlobar sulci.g', 'head_neck'],
  ['Frontal lobe.g', 'head_neck'],
  ['Parietal lobe.g', 'head_neck'],
  ['Occipital lobe.g', 'head_neck'],
  ['Temporal lobe.g', 'head_neck'],
  ['Insula.g', 'head_neck'],
  ['Limbic lobe.g', 'head_neck'],
  ['Corpus striatum.g', 'head_neck'],
  ['Dorsal striatum.g', 'head_neck'],
  ['Walls of lateral ventricle.g', 'head_neck'],
  ['Diencephalon.g', 'head_neck'],
  ['White matter of diencephalon.g', 'head_neck'],
  ['Cerebellum.g', 'head_neck'],
  ['Brainstem.g', 'head_neck'],
  ['Grey matter of pontine tegmentum.g', 'head_neck'],
  ['Midbrain.g', 'head_neck'],
  ['Cerebral peduncle.g', 'head_neck'],
  ['Grey matter of tegmentum of midbrain.g', 'head_neck'],
  ['Oculomotor complex.g', 'head_neck'],
  ['Central mesencephalic structures.g', 'head_neck'],
  ['Tectum of midbrain.g', 'head_neck'],
  ['Cranial nerves.g', 'head_neck'],
  ['Mandibular nerve.g', 'head_neck'],
  ['Cervical nerves.g', 'head_neck'],
  ['Dura.g', 'back'],
  ['White matter of spinal cord.g', 'back'],
  ['Posterior funiculus.g', 'back'],
  ['Lateral funiculus.g', 'back'],
  ['Anterolateral fasciculus.g', 'back'],
  ['Anterior funiculus.g', 'back'],
  ['Central structures of spinal cord.g', 'back'],
  ['Posterior horn of spinal cord.g', 'back'],
  ['Intermediate zone of spinal cord.g', 'back'],
  ['Anterior horn of spinal cord.g', 'back'],
  ['Spinal nerves.g', 'back'],
  ['Roots of nerves.g', 'back'],
  ['Ganglia.g', 'back'],
  ['Brachial plexus.g', 'upper_limb'],
  ['Supraclavicular part of brachial plexus.g', 'upper_limb'],
  ['Infraclavicular part of brachial plexus.g', 'upper_limb'],
  ['Branches of lateral cord of brachial plexus.g', 'upper_limb'],
  ['Branches of posterior cord of brachial plexus.g', 'upper_limb'],
  ['Branches of medial cord of brachial plexus.g', 'upper_limb'],
  ['Supraclavicular branches of brachial plexus.g', 'upper_limb'],
  ['Thoracic nerves.g', 'thorax'],
  ['Anterior rami of lumbar nerves.g', 'abdomen'],

  // CardioVascular41.fbx
  ['Cerebral arterial circle.g', 'head_neck'],
  ['Arteries of spinal cord.g', 'head_neck'],
  ['Dural venous sinuses.g', 'head_neck'],
  ['Confluence of sinuses.g', 'head_neck'],
  ['Orbital veins.g', 'head_neck'],
  ['Pulmonary arteries.g', 'thorax'],
  ['Superior lobar artery of left lung.g', 'thorax'],
  ['Inferior lobar artery of left lung.g', 'thorax'],
  ['Pulmonary veins.g', 'thorax'],
  ['Arteries of heart.g', 'thorax'],
  ['Cardiac veins.g', 'thorax'],
  ['Tributaries of hepatic portal vein.g', 'abdomen'],
]);

/**
 * Specific compound anatomical names where naive keyword matching would hit two regions.
 */
const COMPOUND_NAME_REGION_RULES = [
  { re: /\b(subscapular|suprascapular|circumflex scapular|thoraco-acromial|thoracodorsal)\b/i, region: 'upper_limb' },
  { re: /\b(thyrocervical|costocervical|sternocleidomastoid)\b/i, region: 'head_neck' },
  { re: /\b(musculophrenic|superior phrenic)\b/i, region: 'thorax' },
  { re: /\b(inferior phrenic|superior epigastric|inferior epigastric|superficial epigastric)\b/i, region: 'abdomen' },
  { re: /\b(iliolumbar|anorectal|external pudendal|internal pudendal)\b/i, region: 'pelvis' },
  { re: /\b(genitofemoral)\b/i, region: 'pelvis' },
  { re: /\b(iliohypogastric|ilio-inguinal)\b/i, region: 'abdomen' },
  { re: /\b(posterior femoral cutaneous|lateral femoral cutaneous|circumflex femoral|deep femoral)\b/i, region: 'lower_limb' },
  { re: /\b(perforating femoral)\b/i, region: 'lower_limb' },
];

const REGION_NAME_PATTERNS = [
  {
    region: 'upper_limb',
    patterns: [
      /\b(humeral|humerus|brachial|antebrachial|radial|ulnar|carpal|metacarpal|palmar|axillary|subclavian|deltoid|scapular|acromial|manus|interosseous)\b/i,
      /\bof\s+(hand|arm|forearm)\b/i,
      /\b(middle collateral|superior ulnar collateral|inferior ulnar collateral|radial collateral)\b/i,
    ],
  },
  {
    region: 'lower_limb',
    patterns: [
      /\b(femoral|femur|popliteal|tibial|tibia|fibular|fibula|peroneal|genicular|patellar|patella|saphenous|plantar|tarsal|metatarsal|calcaneal|dorsalis pedis|arcuate artery|gluteal|sciatic|sural|obturator|piriformis|quadratus femoris|crural|infrapatellar)\b/i,
      /\bof\s+(foot|leg|thigh)\b/i,
    ],
  },
  {
    region: 'head_neck',
    patterns: [
      /\b(carotid|jugular|cerebral|cerebellar|basilar|pontine|meningeal|ophthalmic|retinal|ciliary|lacrimal|orbital|supra-orbital|infra-orbital|supratrochlear|ethmoidal|nasal|sphenopalatine|palatine|maxillary|mandibular|retromandibular|alveolar|mylohyoid|mental|facial|labial|angular|submental|lingual|pharyngeal|thyroid|cervical|occipital|temporal|frontobasal|prefrontal|precentral|postcentral|central sulcus|parietal|callosomarginal|pericallosal|orbitofrontal|insular|striate|auricular|buccal|vertebral|cranial|trigeminal|vagus|atlas|axis)\b/i,
      /\b(sigmoid|transverse|petrosal|straight|sagittal|cavernous|intercavernous)\s+sinus\b/i,
      /\boccipital\s+sinus\b/i,
      /\bbasilar\s+venous\s+plexus\b/i,
    ],
  },
  {
    region: 'thorax',
    patterns: [
      /\b(thoracic|aortic arch|ascending aorta|brachiocephalic|superior vena cava|pulmonary|coronary|cardiac|intercostal|subcostal|azygos|hemi-azygos|sternal|sternum|rib|costal|pectoral|lung)\b/i,
      /\binferior vena cava \(thoracic part\)/i,
    ],
  },
  {
    region: 'abdomen',
    patterns: [
      /\b(abdominal|coeliac|celiac|mesenteric|colic|ileocolic|ileal|appendicular|marginal artery|pancreaticoduodenal|splenic|gastric|gastro-omental|gastroduodenal|hepatic|renal|intrarenal|suprarenal|epigastric|portal|lumbar)\b/i,
    ],
  },
  {
    region: 'pelvis',
    patterns: [
      /\b(iliac|sacral|sacrum|coccyx|pudendal|penis|rectal|testicular|genital|pelvic|perineal|vesical|uterine|vaginal)\b/i,
    ],
  },
  {
    region: 'back',
    patterns: [
      /\b(spinal cord|vertebra|interspinal|multifidus|erector spinae|latissimus|rhomboid|trapezius|thoracolumbar)\b/i,
    ],
  },
];

/**
 * Classify region by explicit name rules only.
 * Returns `{ region, ambiguousRegions }`.
 *
 * @param {string} nodeName
 * @returns {{ region: string | null, ambiguousRegions: string[] | null }}
 */
export function classifyRegionByName(nodeName) {
  const baseName = nodeName.replace(/\.[rl]$/, '');

  for (const rule of COMPOUND_NAME_REGION_RULES) {
    if (rule.re.test(baseName)) {
      return { region: rule.region, ambiguousRegions: null };
    }
  }

  const matched = [];
  for (const entry of REGION_NAME_PATTERNS) {
    if (entry.patterns.some((re) => re.test(baseName))) {
      matched.push(entry.region);
    }
  }

  if (matched.length === 1) {
    return { region: matched[0], ambiguousRegions: null };
  }
  if (matched.length > 1) {
    return { region: null, ambiguousRegions: matched };
  }
  return { region: null, ambiguousRegions: null };
}

/**
 * Classify region strictly by bounding box (last-resort fallback).
 * Thresholds derived from Z-Anatomy skeletal landmarks in `z-anatomy-node-names.txt`:
 * - Head/neck: Y >= 1.43 m (C7 = 1.44..1.47, cranium top = 1.71)
 * - Thorax: Y in [1.15, 1.44] (T12..T1 / sternum 1.22..1.40)
 * - Abdomen: Y in [0.99, 1.17] (L5..T12)
 * - Pelvis: Y in [0.78, 1.01] (hip bone 0.80..1.01, coccyx 0.83..0.86)
 * - Lower limb: Y <= 0.78 m (femur distal/shaft..foot 0.01..0.78)
 * - Upper limb lateral zone: Y in [0.68, 1.44] and max(|minX|, |maxX|) > 0.20 m
 *
 * Nodes straddling a region boundary return `{ region: null, detail }` -> review list.
 *
 * @param {[number, number, number]} min
 * @param {[number, number, number]} max
 * @returns {{ region: string | null, detail: string | null }}
 */
export function classifyRegionByBbox(min, max) {
  const [minX, minY] = min;
  const [maxX, maxY] = max;
  const maxAbsX = Math.max(Math.abs(minX), Math.abs(maxX));

  if (minY >= 0.68 && maxY <= 1.44 && maxAbsX > 0.2) {
    return { region: 'upper_limb', detail: null };
  }
  if (minY >= 1.43) {
    return { region: 'head_neck', detail: null };
  }
  if (maxY <= 0.78) {
    return { region: 'lower_limb', detail: null };
  }
  if (minY >= 1.15 && maxY <= 1.44) {
    return { region: 'thorax', detail: null };
  }
  if (minY >= 0.99 && maxY <= 1.17) {
    return { region: 'abdomen', detail: null };
  }
  if (minY >= 0.78 && maxY <= 1.01) {
    return { region: 'pelvis', detail: null };
  }

  return {
    region: null,
    detail: `bounding box Y=[${minY.toFixed(4)}, ${maxY.toFixed(4)}], X=[${minX.toFixed(4)}, ${maxX.toFixed(4)}] straddles region boundaries`,
  };
}

/**
 * Determine region in strict priority order:
 * 1. Group ancestry (`regionBy: 'group'`)
 * 2. Explicit name rules (`regionBy: 'name'`)
 * 3. Bounding box fallback (`regionBy: 'bbox'`)
 * Anything ambiguous goes to review (`region: null`).
 *
 * @param {{ name: string, group: string | null, min: [number, number, number], max: [number, number, number] }} node
 * @returns {{ region: string | null, regionBy: 'group' | 'name' | 'bbox' | null, reviewReason: string | null, detail: string | null }}
 */
export function classifyRegion(node) {
  const nameResult = classifyRegionByName(node.name);

  // 1. Group ancestry (when group maps uniquely to a region)
  if (node.group && GROUP_TO_REGION.has(node.group)) {
    const groupRegion = GROUP_TO_REGION.get(node.group);
    // Sanity guard against Z-Anatomy misparenting (e.g., Superior subscapular nerve.r in lumbar plexus)
    if (nameResult.region === 'upper_limb' && groupRegion !== 'upper_limb') {
      return {
        region: 'upper_limb',
        regionBy: 'name',
        reviewReason: null,
        detail: `overrode group "${node.group}" (${groupRegion}) using explicit upper_limb name match`,
      };
    }
    return { region: groupRegion, regionBy: 'group', reviewReason: null, detail: null };
  }

  // 2. Explicit name rules
  if (nameResult.region) {
    return { region: nameResult.region, regionBy: 'name', reviewReason: null, detail: null };
  }
  if (nameResult.ambiguousRegions) {
    return {
      region: null,
      regionBy: null,
      reviewReason: 'ambiguous_region_name',
      detail: `name matched multiple regions: [${nameResult.ambiguousRegions.join(', ')}]`,
    };
  }

  // 3. Bounding box fallback
  const bboxResult = classifyRegionByBbox(node.min, node.max);
  if (bboxResult.region) {
    return { region: bboxResult.region, regionBy: 'bbox', reviewReason: null, detail: null };
  }

  return {
    region: null,
    regionBy: null,
    reviewReason: 'ambiguous_region_bbox',
    detail: bboxResult.detail,
  };
}

// ---------------------------------------------------------------------------
// 7. Main Proposal Builder
// ---------------------------------------------------------------------------

/**
 * Derive bytes-per-raw-triangle rates per primary system from `size-report.json` when available.
 *
 * @param {Record<string, any> | null | undefined} sizeReport
 * @returns {{ ratesBySystem: Record<string, number>, basisDescription: string }}
 */
export function deriveSizeRates(sizeReport) {
  const rates = { ...DEFAULT_BYTES_PER_RAW_TRI };
  const accum = new Map();

  if (sizeReport && Array.isArray(sizeReport.bundles)) {
    for (const b of sizeReport.bundles) {
      if (!b || b.assetId === 'overview') continue;
      if (typeof b.bytes !== 'number' || typeof b.trianglesBefore !== 'number' || b.trianglesBefore <= 0) {
        continue;
      }
      const sysMatch = String(b.assetId).match(/_(skeletal|muscular|nervous|arterial|venous)$/);
      if (!sysMatch) continue;
      const sys = sysMatch[1];
      const prev = accum.get(sys) ?? { bytes: 0, tris: 0 };
      prev.bytes += b.bytes;
      prev.tris += b.trianglesBefore;
      accum.set(sys, prev);
    }
  }

  const measuredParts = [];
  for (const sys of ['skeletal', 'muscular', 'nervous', 'arterial', 'venous']) {
    const entry = accum.get(sys);
    if (entry && entry.tris > 0) {
      rates[sys] = +(entry.bytes / entry.tris).toFixed(2);
      measuredParts.push(`${sys}=${rates[sys]} B/raw tri (${entry.bytes} B / ${entry.tris} raw tris)`);
    }
  }

  const basisDescription =
    measuredParts.length > 0
      ? `Empirical bytes per raw input triangle measured from built upper-limb GLBs in scripts/assets/size-report.json (quantize 14/10-bit + meshopt medium, including build.mjs >3000-tri simplification on dense bone/muscle): ${measuredParts.join('; ')}. Conservative upper bound uses ${CONSERVATIVE_BYTES_PER_RAW_TRI} B/raw tri (highest unsimplified system rate).`
      : `Default empirical bytes per raw input triangle (skeletal=${rates.skeletal}, muscular=${rates.muscular}, nervous=${rates.nervous}, arterial=${rates.arterial}, venous=${rates.venous}; conservative upper bound=${CONSERVATIVE_BYTES_PER_RAW_TRI} B/raw tri).`;

  return { ratesBySystem: rates, basisDescription };
}

/**
 * Generate per-region proposal configs, accounting stats, unpaired left/right partners,
 * bundle triangle/size estimates, and review items from an inventory text + existing upper-limb config.
 *
 * @param {{
 *   inventoryText: string,
 *   existingConfig: Record<string, any>,
 *   sizeReport?: Record<string, any> | null,
 * }} params
 */
export function generateProposals({ inventoryText, existingConfig, sizeReport = null }) {
  const sections = parseNodeInventory(inventoryText);
  const sectionByFile = new Map(sections.map((s) => [s.file, s]));

  for (const f of TARGET_FBX_FILES) {
    if (!sectionByFile.has(f)) {
      throw new Error(`Missing required FBX section "${f}" in node inventory`);
    }
  }

  // Index nodes & structureIds already in upper-limb.config.json
  const existingNodeKeys = new Set();
  const existingStructureIds = new Set();
  for (const entry of existingConfig.structures ?? []) {
    existingStructureIds.add(entry.structureId);
    for (const nodeName of entry.source?.nodes ?? []) {
      existingNodeKeys.add(`${entry.source.file}::${nodeName}`);
    }
  }

  const totalMeshNodesByFile = {};
  let totalMeshNodes = 0;

  const skipped = [];
  const review = [];
  const candidateProposed = [];

  for (const file of TARGET_FBX_FILES) {
    const section = sectionByFile.get(file);
    totalMeshNodesByFile[file] = section.meshNodes.length;
    totalMeshNodes += section.meshNodes.length;

    for (const node of section.meshNodes) {
      // 1. Excluded non-anatomy suffixes
      const excludedReason = getExcludedSuffixReason(node.name);
      if (excludedReason) {
        skipped.push({
          file: node.file,
          nodeName: node.name,
          group: node.group,
          tris: node.tris,
          reason: excludedReason,
        });
        continue;
      }

      // 2. Already in upper-limb.config.json
      if (existingNodeKeys.has(`${node.file}::${node.name}`)) {
        skipped.push({
          file: node.file,
          nodeName: node.name,
          group: node.group,
          tris: node.tris,
          reason: 'already_in_upper_limb_config',
        });
        continue;
      }

      // 3. Malformed / placeholder node names
      const malformedReason = getMalformedNameReason(node.name);
      if (malformedReason) {
        review.push({
          file: node.file,
          nodeName: node.name,
          group: node.group,
          tris: node.tris,
          min: node.min,
          max: node.max,
          reason: malformedReason,
          detail: `placeholder or malformed Z-Anatomy node name "${node.name}"`,
        });
        continue;
      }

      // 4. System & kind (checked before side so heart parts & sense organs carry their primary reason)
      const kindRes = classifySystemAndKind(node.file, node.name, node.group);
      if (kindRes.reviewReason) {
        review.push({
          file: node.file,
          nodeName: node.name,
          group: node.group,
          tris: node.tris,
          min: node.min,
          max: node.max,
          reason: kindRes.reviewReason,
          detail: kindRes.detail,
        });
        continue;
      }
      if (!ALLOWED_KINDS_SET.has(kindRes.kind)) {
        throw new Error(`Internal error: produced disallowed kind "${kindRes.kind}" for "${node.name}"`);
      }

      // 5. Side & geometry consistency
      const sideRes = classifySide(node.name, node.min, node.max);
      if (sideRes.reviewReason) {
        review.push({
          file: node.file,
          nodeName: node.name,
          group: node.group,
          tris: node.tris,
          min: node.min,
          max: node.max,
          reason: sideRes.reviewReason,
          detail: sideRes.detail,
        });
        continue;
      }

      // 6. Region (group -> name -> bbox)
      const regionRes = classifyRegion(node);
      if (regionRes.reviewReason) {
        review.push({
          file: node.file,
          nodeName: node.name,
          group: node.group,
          tris: node.tris,
          min: node.min,
          max: node.max,
          reason: regionRes.reviewReason,
          detail: regionRes.detail,
        });
        continue;
      }

      if (regionRes.region === 'upper_limb') {
        review.push({
          file: node.file,
          nodeName: node.name,
          group: node.group,
          tris: node.tris,
          min: node.min,
          max: node.max,
          reason: 'upper_limb_not_in_config',
          detail: `belongs to upper_limb (${regionRes.regionBy}: ${node.group ?? 'name/bbox'}) but is not listed in upper-limb.config.json`,
        });
        continue;
      }

      const conceptId = toConceptId(node.name);
      const structureId = `${conceptId}_${sideRes.side}`;

      candidateProposed.push({
        node,
        regionGroup: regionRes.region,
        regionBy: regionRes.regionBy,
        entry: {
          structureId,
          conceptId,
          side: sideRes.side,
          kind: kindRes.kind,
          systems: kindRes.systems,
          regionBy: regionRes.regionBy,
          source: {
            file: node.file,
            nodes: [node.name],
          },
        },
      });
    }
  }

  // Detect any duplicate structureIds among candidates or colliding with upper-limb.config.json
  const candidateCounts = new Map();
  for (const item of candidateProposed) {
    const id = item.entry.structureId;
    candidateCounts.set(id, (candidateCounts.get(id) ?? 0) + 1);
  }

  const proposed = [];
  for (const item of candidateProposed) {
    const id = item.entry.structureId;
    if (existingStructureIds.has(id)) {
      review.push({
        file: item.node.file,
        nodeName: item.node.name,
        group: item.node.group,
        tris: item.node.tris,
        min: item.node.min,
        max: item.node.max,
        reason: 'duplicate_structure_id_existing',
        detail: `candidate structureId "${id}" already exists in upper-limb.config.json`,
      });
      continue;
    }
    if ((candidateCounts.get(id) ?? 0) > 1) {
      review.push({
        file: item.node.file,
        nodeName: item.node.name,
        group: item.node.group,
        tris: item.node.tris,
        min: item.node.min,
        max: item.node.max,
        reason: 'duplicate_structure_id',
        detail: `multiple distinct mesh nodes slugify to structureId "${id}"`,
      });
      continue;
    }
    proposed.push(item);
  }

  // Sort deterministically
  skipped.sort((a, b) => compareAscii(a.file, b.file) || compareAscii(a.nodeName, b.nodeName));
  review.sort((a, b) => compareAscii(a.file, b.file) || compareAscii(a.nodeName, b.nodeName));
  proposed.sort(
    (a, b) =>
      compareAscii(a.regionGroup, b.regionGroup) ||
      compareAscii(a.entry.structureId, b.entry.structureId),
  );

  // Build per-region config objects matching `scripts/assets/config.mjs`
  const byRegion = new Map(TARGET_REGIONS.map((r) => [r.regionGroup, []]));
  for (const item of proposed) {
    byRegion.get(item.regionGroup).push(item);
  }

  const regionConfigs = [];
  const sideOrder = ['left', 'right', 'midline'];

  for (const { regionGroup, filePrefix } of TARGET_REGIONS) {
    const items = byRegion.get(regionGroup);
    items.sort((a, b) => compareAscii(a.entry.structureId, b.entry.structureId));

    const presentSides = new Set(items.map((x) => x.entry.side));
    const sides = sideOrder.filter((s) => presentSides.has(s));
    if (sides.length === 0) {
      sides.push('left', 'right');
    }

    const config = {
      regionGroup,
      filePrefix,
      sides,
      proxies: 'none',
      sourceRelease: { ...existingConfig.sourceRelease },
      structures: items.map((x) => x.entry),
    };

    regionConfigs.push({
      fileName: `${filePrefix}.proposed.json`,
      regionGroup,
      filePrefix,
      config,
    });
  }

  // Identify left/right pairs missing a partner across proposed structures
  const pairMap = new Map();
  for (const item of proposed) {
    if (item.entry.side !== 'left' && item.entry.side !== 'right') continue;
    const key = `${item.node.file}::${item.entry.conceptId}`;
    if (!pairMap.has(key)) {
      pairMap.set(key, {
        file: item.node.file,
        conceptId: item.entry.conceptId,
        regionGroup: item.regionGroup,
        system: item.entry.systems[0],
        sides: new Set(),
        nodes: [],
      });
    }
    const rec = pairMap.get(key);
    rec.sides.add(item.entry.side);
    rec.nodes.push(item.node.name);
  }

  const unpaired = [];
  for (const rec of pairMap.values()) {
    if (rec.sides.size === 1) {
      const present = Array.from(rec.sides)[0];
      const missing = present === 'left' ? 'right' : 'left';
      unpaired.push({
        file: rec.file,
        conceptId: rec.conceptId,
        regionGroup: rec.regionGroup,
        system: rec.system,
        presentSide: present,
        missingSide: missing,
        nodeName: rec.nodes[0],
      });
    }
  }
  unpaired.sort(
    (a, b) =>
      compareAscii(a.regionGroup, b.regionGroup) ||
      compareAscii(a.file, b.file) ||
      compareAscii(a.conceptId, b.conceptId),
  );

  // Estimate triangles and compressed GLB sizes per planned bundle
  const { ratesBySystem, basisDescription } = deriveSizeRates(sizeReport);
  const bundleStatsMap = new Map();
  for (const item of proposed) {
    const system = item.entry.systems[0];
    const side = item.entry.side;
    const assetId = `${item.regionGroup}_${side}_${system}`;
    if (!bundleStatsMap.has(assetId)) {
      bundleStatsMap.set(assetId, {
        assetId,
        filePrefix: `${REGION_PREFIX_BY_GROUP[item.regionGroup]}-${side}-${system}`,
        regionGroup: item.regionGroup,
        side,
        system,
        structureCount: 0,
        triangles: 0,
      });
    }
    const stat = bundleStatsMap.get(assetId);
    stat.structureCount += 1;
    stat.triangles += item.node.tris;
  }

  const bundleEstimates = Array.from(bundleStatsMap.values())
    .map((b) => {
      const rate = ratesBySystem[b.system] ?? ratesBySystem.default;
      const estimatedBytes = Math.round(b.triangles * rate);
      const conservativeBytes = Math.round(b.triangles * CONSERVATIVE_BYTES_PER_RAW_TRI);
      const estimatedMB = +(estimatedBytes / (1024 * 1024)).toFixed(2);
      const conservativeMB = +(conservativeBytes / (1024 * 1024)).toFixed(2);
      const likelyExceeds5MB = estimatedBytes > BUNDLE_WARN_BYTES;
      const conservativeExceeds5MB = conservativeBytes > BUNDLE_WARN_BYTES;
      return {
        ...b,
        bytesPerRawTri: rate,
        estimatedBytes,
        estimatedMB,
        conservativeBytes,
        conservativeMB,
        likelyExceeds5MB,
        conservativeExceeds5MB,
      };
    })
    .sort((a, b) => compareAscii(a.assetId, b.assetId));

  // Accounting summary
  const skippedByReason = {};
  for (const s of skipped) {
    skippedByReason[s.reason] = (skippedByReason[s.reason] ?? 0) + 1;
  }
  const reviewByReason = {};
  for (const r of review) {
    reviewByReason[r.reason] = (reviewByReason[r.reason] ?? 0) + 1;
  }
  const proposedByRegion = {};
  const proposedBySystem = {};
  const proposedBySide = {};
  const proposedByMethod = {};
  for (const item of proposed) {
    proposedByRegion[item.regionGroup] = (proposedByRegion[item.regionGroup] ?? 0) + 1;
    const sys = item.entry.systems[0];
    proposedBySystem[sys] = (proposedBySystem[sys] ?? 0) + 1;
    proposedBySide[item.entry.side] = (proposedBySide[item.entry.side] ?? 0) + 1;
    proposedByMethod[item.regionBy] = (proposedByMethod[item.regionBy] ?? 0) + 1;
  }

  const accounting = {
    totalMeshNodes,
    totalMeshNodesByFile,
    proposedCount: proposed.length,
    skippedCount: skipped.length,
    reviewCount: review.length,
    sum: proposed.length + skipped.length + review.length,
    balanced: proposed.length + skipped.length + review.length === totalMeshNodes,
    skippedByReason,
    reviewByReason,
    proposedByRegion,
    proposedBySystem,
    proposedBySide,
    proposedByMethod,
  };

  return {
    regionConfigs,
    proposed,
    skipped,
    review,
    unpaired,
    bundleEstimates,
    sizeBasis: basisDescription,
    accounting,
  };
}

// ---------------------------------------------------------------------------
// 8. Deterministic Markdown Review Report
// ---------------------------------------------------------------------------

/**
 * Render `review.md` deterministically from `generateProposals()` output.
 *
 * @param {ReturnType<typeof generateProposals>} result
 * @returns {string}
 */
export function renderReviewMarkdown(result) {
  const { accounting, regionConfigs, review, unpaired, bundleEstimates, sizeBasis } = result;
  const lines = [];

  lines.push('# M20b Region Config Proposals — Review Report');
  lines.push('');
  lines.push(
    'Generated from `z-anatomy-node-names.txt` across the four target FBX files (`SkeletalSystem100.fbx`, `MuscularSystem100.fbx`, `NervousSystem100.fbx`, `CardioVascular41.fbx`). Nothing in this directory is consumed by the asset build until reviewed and promoted to `scripts/assets/*.config.json`.',
  );
  lines.push('');

  // 1. Accounting
  lines.push('## Accounting Check');
  lines.push('');
  lines.push('| Category | Count |');
  lines.push('|---|---:|');
  lines.push(`| Proposed | ${accounting.proposedCount} |`);
  lines.push(`| Skipped | ${accounting.skippedCount} |`);
  lines.push(`| Review list | ${accounting.reviewCount} |`);
  lines.push(`| **Sum (proposed + skipped + review)** | **${accounting.sum}** |`);
  lines.push(`| **Total mesh nodes in 4 FBX files** | **${accounting.totalMeshNodes}** |`);
  lines.push(`| **Balanced** | **${accounting.balanced ? 'YES' : 'NO'}** |`);
  lines.push('');

  lines.push('### Mesh Nodes per Source File');
  lines.push('');
  lines.push('| File | Total Mesh Nodes |');
  lines.push('|---|---:|');
  for (const f of TARGET_FBX_FILES) {
    lines.push(`| \`${f}\` | ${accounting.totalMeshNodesByFile[f] ?? 0} |`);
  }
  lines.push('');

  lines.push('### Skipped Breakdown');
  lines.push('');
  lines.push('| Reason | Count |');
  lines.push('|---|---:|');
  for (const reason of Object.keys(accounting.skippedByReason).sort(compareAscii)) {
    lines.push(`| \`${reason}\` | ${accounting.skippedByReason[reason]} |`);
  }
  lines.push('');

  lines.push('### Region Assignment Method (`regionBy`)');
  lines.push('');
  lines.push('| Method | Proposed Structures |');
  lines.push('|---|---:|');
  for (const method of ['group', 'name', 'bbox']) {
    lines.push(`| \`${method}\` | ${accounting.proposedByMethod[method] ?? 0} |`);
  }
  lines.push('');

  // 2. Counts per Region / System / Side
  lines.push('## Proposed Counts per Region, System, and Side');
  lines.push('');
  lines.push('| Region | File | Total | skeletal | muscular | nervous | arterial | venous | left | right | midline |');
  lines.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');

  for (const rc of regionConfigs) {
    const structs = rc.config.structures;
    const countSys = (sys) => structs.filter((s) => s.systems[0] === sys).length;
    const countSide = (side) => structs.filter((s) => s.side === side).length;
    lines.push(
      `| \`${rc.regionGroup}\` | \`${rc.fileName}\` | ${structs.length} | ${countSys('skeletal')} | ${countSys('muscular')} | ${countSys('nervous')} | ${countSys('arterial')} | ${countSys('venous')} | ${countSide('left')} | ${countSide('right')} | ${countSide('midline')} |`,
    );
  }
  lines.push(
    `| **Total** | | **${accounting.proposedCount}** | **${accounting.proposedBySystem.skeletal ?? 0}** | **${accounting.proposedBySystem.muscular ?? 0}** | **${accounting.proposedBySystem.nervous ?? 0}** | **${accounting.proposedBySystem.arterial ?? 0}** | **${accounting.proposedBySystem.venous ?? 0}** | **${accounting.proposedBySide.left ?? 0}** | **${accounting.proposedBySide.right ?? 0}** | **${accounting.proposedBySide.midline ?? 0}** |`,
  );
  lines.push('');

  // 3. Bundle Triangle and Size Estimates
  lines.push('## Estimated Triangles and Size per Planned Bundle');
  lines.push('');
  lines.push(`**Basis for estimate:** ${sizeBasis}`);
  lines.push('');
  const flagged = bundleEstimates.filter((b) => b.likelyExceeds5MB || b.conservativeExceeds5MB);
  if (flagged.length > 0) {
    lines.push(
      `**Flagged bundles (> 5 MB budget):** ${flagged
        .map(
          (b) =>
            `\`${b.assetId}\` (${b.triangles.toLocaleString('en-US')} tris, est. ${b.estimatedMB.toFixed(2)} MB / conservative ${b.conservativeMB.toFixed(2)} MB)`,
        )
        .join('; ')}`,
    );
  } else {
    lines.push('**Flagged bundles (> 5 MB budget):** None.');
  }
  lines.push('');
  lines.push(
    '| Bundle (`assetId`) | Region | Side | System | Structures | Raw Triangles | Rate (B/tri) | Est. Size (MB) | Conservative (MB) | Flag |',
  );
  lines.push('|---|---|---|---|---:|---:|---:|---:|---:|---|');
  for (const b of bundleEstimates) {
    const flag = b.likelyExceeds5MB
      ? '**EXCEEDS 5 MB**'
      : b.conservativeExceeds5MB
        ? 'NEAR 5 MB (conservative > 5 MB)'
        : 'OK';
    lines.push(
      `| \`${b.assetId}\` | \`${b.regionGroup}\` | ${b.side} | ${b.system} | ${b.structureCount} | ${b.triangles} | ${b.bytesPerRawTri.toFixed(2)} | ${b.estimatedMB.toFixed(2)} | ${b.conservativeMB.toFixed(2)} | ${flag} |`,
    );
  }
  lines.push('');

  // 4. Unpaired Left/Right Structures
  lines.push(`## Left/Right Pairs Missing a Partner (${unpaired.length})`);
  lines.push('');
  if (unpaired.length === 0) {
    lines.push('None.');
  } else {
    lines.push('| Region | System | File | Concept ID | Present Side | Missing Side | Source Node |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const u of unpaired) {
      lines.push(
        `| \`${u.regionGroup}\` | ${u.system} | \`${u.file}\` | \`${u.conceptId}\` | ${u.presentSide} | ${u.missingSide} | \`${u.nodeName}\` |`,
      );
    }
  }
  lines.push('');

  // 5. Review List Summary & Full Table
  lines.push(`## Review List (${review.length} items)`);
  lines.push('');
  lines.push('### Review Counts by Reason');
  lines.push('');
  lines.push('| Reason | Count |');
  lines.push('|---|---:|');
  for (const reason of Object.keys(accounting.reviewByReason).sort(compareAscii)) {
    lines.push(`| \`${reason}\` | ${accounting.reviewByReason[reason]} |`);
  }
  lines.push('');

  lines.push('### All Review Items');
  lines.push('');
  lines.push('| File | Node Name | Group | Tris | X Bounds (m) | Y Bounds (m) | Reason | Detail |');
  lines.push('|---|---|---|---:|---|---|---|---|');
  for (const r of review) {
    const xStr = `[${r.min[0].toFixed(3)}, ${r.max[0].toFixed(3)}]`;
    const yStr = `[${r.min[1].toFixed(3)}, ${r.max[1].toFixed(3)}]`;
    const safeName = r.nodeName.replace(/\|/g, '\\|');
    const safeGroup = (r.group ?? '-').replace(/\|/g, '\\|');
    const safeDetail = (r.detail ?? '').replace(/\|/g, '\\|');
    lines.push(
      `| \`${r.file}\` | \`${safeName}\` | \`${safeGroup}\` | ${r.tris} | ${xStr} | ${yStr} | \`${r.reason}\` | ${safeDetail} |`,
    );
  }
  lines.push('');

  return lines.join('\n');
}
