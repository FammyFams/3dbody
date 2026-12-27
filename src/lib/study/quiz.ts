/**
 * Deterministic quiz generation from published, cited relationships.
 *
 * Safety rules (a wrong "correct answer" teaches a falsehood, so these are strict):
 * - The correct set for a question is every structure the graph links to the subject for that
 *   question type; exactly one member of it is offered as an option.
 * - Distractors exclude: the subject, anything with any direct edge to the subject, every member of
 *   the correct set, and everything before or after it on the same path (branches_from / continues_as).
 *   This keeps e.g. "radial nerve" out of the wrong answers for a muscle that the posterior
 *   interosseous nerve (a radial-nerve continuation) supplies. Sister branches stay in.
 * - For "branches from which artery", arteries it comes from in some people are never wrong answers
 *   (see `VARIABLE_ORIGIN`), and the wrong answers are vessels that others really join or leave.
 * - Edges whose note qualifies the fact (partial, variable, indirect…) are never used as the answer.
 * - A muscle with no innervation in the data is never a wrong answer to "which muscle does N
 *   innervate": unlisted means unknown, and N might truly supply it.
 * - Attachments that sources dispute, or that are indirect or variable, are never wrong answers
 *   (see `UNSAFE_ATTACHMENTS`).
 * - For "into which vein does V drain", veins further along the same route are never wrong answers
 *   (the blood does reach them), nor are known variant endings (see `VARIABLE_DRAINAGE`).
 * - Supply data is known to be incomplete, so an unlisted artery might truly supply the structure.
 *   "Which artery supplies X" is therefore asked only for organs in `ALSO_SUPPLY`, whose other
 *   arteries were listed by hand, and never for muscles.
 * - Clinical questions are written by hand (`CLINICAL_QUESTIONS`). Each one rests on a cited fact, which
 *   is shown word for word as the explanation.
 */
import { CLINICAL_QUESTIONS } from '@/data/clinicalQuestions';
import { formatNodeLabel, getEdgeLabel, type AtlasIndex, type EdgeType, type Id, type Kind, type Relationship, type SourceRef } from '@/lib/anatomy/index';
import { createRng, shuffle } from './random';

export type QuestionKind =
  | 'innervated_by'
  | 'innervates'
  | 'origin'
  | 'insertion'
  | 'branch_of'
  | 'continues_as'
  | 'drains_into'
  | 'supplied_by'
  | 'clinical'
  | 'identify';

export const QUESTION_KINDS: readonly QuestionKind[] = [
  'innervated_by',
  'innervates',
  'origin',
  'insertion',
  'branch_of',
  'continues_as',
  'drains_into',
  'supplied_by',
  'clinical',
];

export interface QuizOption {
  readonly structureId: Id;
  readonly label: string;
}

export interface QuizQuestion {
  /** Stable key for tracking mistakes across sessions: `<kind>:<subjectId>`. */
  readonly key: string;
  readonly kind: QuestionKind;
  readonly prompt: string;
  readonly subjectId: Id;
  readonly options: readonly QuizOption[];
  readonly answerId: Id;
  /** Every structure the data says is correct (only `answerId` is among the options). */
  readonly correctIds: readonly Id[];
  /** Edges that justify the correct set; their sources are the citations shown after answering. */
  readonly evidenceEdgeIds: readonly Id[];
  /** Plain-language justification built from the answer edge. */
  readonly explanation: string;
  /** Structures to highlight in 3D after answering. */
  readonly highlightIds: readonly Id[];
  /** Citations for an explanation that rests on a fact instead of on edges. */
  readonly sources?: readonly SourceRef[];
  /** True when the subject is the answer, so 3D must not show it before the student picks. */
  readonly hideSubject?: boolean;
}

export const OPTION_COUNT = 4;
const QUALIFIER = /\b(half|partial|variab|indirect|accessory|occasional|some|may|when|dual|additional|rare|frequent|usually)/i;
const CONTINUITY: readonly EdgeType[] = ['branches_from', 'continues_as'];

interface Template {
  readonly kind: QuestionKind;
  readonly subjectKind: Kind;
  readonly edgeType: EdgeType;
  /** 'out': subject is `from`, answers are `to`. 'in': subject is `to`, answers are `from`. */
  readonly direction: 'out' | 'in';
  readonly answerKind: Kind;
  readonly prompt: (subject: string) => string;
}

const TEMPLATES: readonly Template[] = [
  { kind: 'innervated_by', subjectKind: 'muscle', edgeType: 'innervates', direction: 'in', answerKind: 'nerve', prompt: (s) => `Which nerve innervates ${s}?` },
  { kind: 'innervates', subjectKind: 'nerve', edgeType: 'innervates', direction: 'out', answerKind: 'muscle', prompt: (s) => `Which of these muscles does ${s} innervate?` },
  { kind: 'origin', subjectKind: 'muscle', edgeType: 'originates_on', direction: 'out', answerKind: 'bone', prompt: (s) => `${s} originates on which bone?` },
  { kind: 'insertion', subjectKind: 'muscle', edgeType: 'inserts_on', direction: 'out', answerKind: 'bone', prompt: (s) => `${s} inserts on which bone?` },
  { kind: 'branch_of', subjectKind: 'nerve', edgeType: 'branches_from', direction: 'out', answerKind: 'nerve', prompt: (s) => `${s} branches from which structure?` },
  { kind: 'branch_of', subjectKind: 'artery', edgeType: 'branches_from', direction: 'out', answerKind: 'artery', prompt: (s) => `${s} branches from which artery?` },
  { kind: 'continues_as', subjectKind: 'nerve', edgeType: 'continues_as', direction: 'out', answerKind: 'nerve', prompt: (s) => `${s} continues as which nerve?` },
  { kind: 'continues_as', subjectKind: 'artery', edgeType: 'continues_as', direction: 'out', answerKind: 'artery', prompt: (s) => `${s} continues as which artery?` },
  { kind: 'drains_into', subjectKind: 'vein', edgeType: 'drains_into', direction: 'out', answerKind: 'vein', prompt: (s) => `Into which vein does ${s} drain?` },
  { kind: 'supplied_by', subjectKind: 'organ', edgeType: 'supplies', direction: 'in', answerKind: 'artery', prompt: (s) => `Which artery supplies ${s}?` },
  { kind: 'supplied_by', subjectKind: 'lymphatic', edgeType: 'supplies', direction: 'in', answerKind: 'artery', prompt: (s) => `Which artery supplies ${s}?` },
];

/**
 * Bones that some sources list for a muscle although the data does not: sources disagree, the link is
 * indirect (the quadriceps reaches the tibia through the patellar ligament) or it is a known variant.
 * Offering one as a wrong answer could mark a defensible answer as false.
 */
export const UNSAFE_ATTACHMENTS: Readonly<Record<Id, readonly Id[]>> = {
  abductor_digiti_minimi_of_foot: ['fifth_metatarsal_bone'],
  adductor_hallucis: ['first_metatarsal_bone', 'fifth_metatarsal_bone', 'phalanges_of_second_toe'],
  fibularis_longus: ['tibia', 'second_metatarsal_bone', 'third_metatarsal_bone', 'fourth_metatarsal_bone', 'fifth_metatarsal_bone'],
  fibularis_tertius: ['fourth_metatarsal_bone'],
  flexor_digitorum_longus: ['fibula'],
  flexor_hallucis_brevis: ['calcaneus', 'medial_cuneiform_bone', 'phalanges_of_second_toe', 'sesamoid_bones_of_foot'],
  abductor_hallucis: ['phalanges_of_second_toe', 'sesamoid_bones_of_foot'],
  gluteus_maximus: ['tibia'],
  piriformis: ['hip_bone'],
  popliteus: ['fibula'],
  rectus_femoris: ['tibia'],
  semimembranosus: ['femur'],
  tibialis_anterior: ['fibula', 'talus', 'phalanges_of_great_toe'],
  tibialis_posterior: ['fifth_metatarsal_bone', 'first_metatarsal_bone'],
  vastus_intermedius: ['tibia'],
  vastus_lateralis: ['tibia'],
  vastus_medialis: ['tibia'],
};

/** Veins that a vein drains into in some people, although the data lists its usual ending. */
export const VARIABLE_DRAINAGE: Readonly<Record<Id, readonly Id[]>> = {
  small_saphenous_vein: ['great_saphenous_vein', 'deep_femoral_vein', 'femoral_vein', 'inferior_gluteal_veins'],
  popliteal_vein: ['deep_femoral_vein'],
  // The face, orbit and cavernous sinus are joined by veins in which blood can flow either way.
  angular_vein: ['superior_ophthalmic_vein', 'cavernous_sinus'],
  superior_ophthalmic_vein: ['angular_vein', 'facial_vein', 'inferior_ophthalmic_vein'],
  facial_vein: ['external_jugular_vein'],
  lingual_vein: ['common_facial_vein', 'facial_vein', 'retromandibular_vein'],
  superior_thyroid_vein: ['common_facial_vein', 'facial_vein'],
  submental_vein: ['anterior_jugular_vein'],
  // These join each other to form the vein they drain into.
  maxillary_veins: ['superficial_temporal_veins'],
  superficial_temporal_veins: ['maxillary_veins'],
  posterior_auricular_vein: ['posterior_division_of_retromandibular_vein', 'retromandibular_vein'],
  posterior_division_of_retromandibular_vein: ['posterior_auricular_vein'],
  superior_mesenteric_vein: ['splenic_vein'],
  splenic_vein: ['superior_mesenteric_vein'],
  superior_petrosal_sinus: ['transverse_sinus'],
  occipital_sinus: ['sigmoid_sinus', 'internal_jugular_vein'],
  // Tributaries of the gut veins often share a trunk.
  middle_colic_vein: ['splenic_vein', 'inferior_mesenteric_vein', 'right_colic_vein', 'right_gastro_omental_vein'],
  right_colic_vein: ['middle_colic_vein', 'right_gastro_omental_vein'],
  right_gastro_omental_vein: ['splenic_vein', 'middle_colic_vein', 'right_colic_vein'],
  azygos_vein: ['inferior_vena_cava'],
  hemi_azygos_vein: ['accessory_hemi_azygos_vein'],
  superficial_epigastric_vein: ['femoral_vein', 'external_pudendal_veins', 'lateral_thoracic_vein'],
  external_pudendal_veins: ['femoral_vein', 'superficial_epigastric_vein'],
};

/**
 * Arteries that begin from another artery in some people, or that books place differently.
 * Those are never offered as wrong answers to where the artery comes from.
 */
export const VARIABLE_ORIGIN: Readonly<Record<Id, readonly Id[]>> = {
  // Pelvis and thigh.
  obturator_artery: ['external_iliac_artery', 'femoral_artery'],
  inferior_epigastric_artery: ['internal_iliac_artery', 'anterior_division_of_internal_iliac_artery'],
  iliolumbar_artery: ['external_iliac_artery', 'anterior_division_of_internal_iliac_artery'],
  internal_pudendal_artery: ['posterior_division_of_internal_iliac_artery'],
  deep_artery_of_penis: ['external_iliac_artery'],
  dorsal_artery_of_penis: ['external_iliac_artery'],
  deep_external_pudendal_artery: ['deep_femoral_artery'],
  // Leg and foot: the arteries of the top and the sole of the foot join each other.
  fibular_artery: ['anterior_tibial_artery'],
  dorsalis_pedis_artery: ['fibular_artery'],
  anterior_tibial_artery: ['fibular_artery'],
  lateral_tarsal_artery: ['fibular_artery'],
  dorsal_metatarsal_arteries: ['plantar_arch', 'plantar_metatarsal_arteries'],
  dorsal_digital_arteries_of_foot: ['plantar_arch', 'plantar_metatarsal_arteries'],
  plantar_metatarsal_arteries: ['dorsalis_pedis_artery', 'dorsal_metatarsal_arteries'],
  proper_plantar_digital_arteries: ['dorsal_metatarsal_arteries', 'medial_plantar_artery'],
  // Neck and chest.
  vertebral_artery: ['common_carotid_artery', 'internal_carotid_artery', 'brachiocephalic_trunk'],
  suprascapular_artery: ['axillary_artery', 'costocervical_trunk'],
  transverse_cervical_artery: ['costocervical_trunk'],
  inferior_thyroid_artery: ['common_carotid_artery', 'vertebral_artery'],
  deep_cervical_artery: ['thyrocervical_trunk'],
  supreme_intercostal_artery: ['thyrocervical_trunk', 'vertebral_artery'],
  internal_thoracic_artery: ['axillary_artery'],
  // Arm and hand: each forearm artery also helps to form the other palmar arch.
  deep_brachial_artery: ['subscapular_artery'],
  radial_artery: ['superficial_palmar_arch'],
  ulnar_artery: ['deep_palmar_arch'],
  common_interosseous_artery: ['radial_artery'],
  anterior_interosseous_artery: ['radial_artery'],
  posterior_interosseous_artery: ['radial_artery'],
  radial_recurrent_artery: ['ulnar_artery'],
  // Head and brain.
  ascending_pharyngeal_artery: ['internal_carotid_artery'],
  occipital_artery: ['internal_carotid_artery'],
  middle_meningeal_artery: ['ophthalmic_artery', 'internal_carotid_artery'],
  ophthalmic_artery: ['maxillary_artery'],
  lacrimal_artery: ['maxillary_artery'],
  angular_artery: ['ophthalmic_artery'],
  supratrochlear_artery: ['facial_artery'],
  transverse_facial_artery: ['facial_artery'],
  buccal_artery: ['facial_artery'],
  anterior_deep_temporal_artery: ['superficial_temporal_artery'],
  posterior_deep_temporal_artery: ['superficial_temporal_artery'],
  posterior_communicating_artery: ['posterior_cerebral_artery'],
  posterior_cerebral_artery: ['internal_carotid_artery'],
  // Gut.
  common_hepatic_artery: ['superior_mesenteric_artery'],
  proper_hepatic_artery: ['superior_mesenteric_artery'],
  gastroduodenal_artery: ['superior_mesenteric_artery'],
  splenic_artery: ['superior_mesenteric_artery'],
  middle_colic_artery: ['coeliac_trunk', 'common_hepatic_artery'],
  left_colic_artery: ['superior_mesenteric_artery'],
  inferior_pancreaticoduodenal_artery: ['coeliac_trunk', 'common_hepatic_artery'],
  anterior_inferior_pancreaticoduodenal_artery: ['coeliac_trunk', 'common_hepatic_artery'],
};

/**
 * Arteries that also reach an organ, or do so in some people, although the data does not link them.
 * They are never offered as wrong answers to "which artery supplies this organ".
 */
export const ALSO_SUPPLY: Readonly<Record<Id, readonly Id[]>> = {
  stomach: ['proper_hepatic_artery', 'common_hepatic_artery', 'inferior_phrenic_artery'],
  esophagus: ['inferior_thyroid_artery', 'inferior_phrenic_artery', 'posterior_intercostal_arteries', 'splenic_artery'],
  liver: [
    'left_gastric_artery',
    'superior_mesenteric_artery',
    'inferior_phrenic_artery',
    'gastroduodenal_artery',
    'common_hepatic_artery',
    'splenic_artery',
  ],
  duodenum: [
    'proper_hepatic_artery',
    'common_hepatic_artery',
    'anterior_inferior_pancreaticoduodenal_artery',
    'splenic_artery',
    'coeliac_trunk',
  ],
  pancreas: [
    'proper_hepatic_artery',
    'common_hepatic_artery',
    'anterior_inferior_pancreaticoduodenal_artery',
    'coeliac_trunk',
  ],
  spleen: ['left_gastric_artery', 'gastroduodenal_artery'],
  jejunum_and_ileum: [
    'appendicular_artery',
    'right_colic_artery',
    'middle_colic_artery',
    'inferior_pancreaticoduodenal_artery',
  ],
  cecum_and_ascending_colon: ['marginal_artery', 'appendicular_artery', 'middle_colic_artery', 'superior_mesenteric_artery'],
  vermiform_appendix: ['right_colic_artery', 'superior_mesenteric_artery', 'ileocolic_artery'],
  transverse_colon: [
    'marginal_artery',
    'right_colic_artery',
    'left_colic_artery',
    'inferior_mesenteric_artery',
    'superior_mesenteric_artery',
  ],
  descending_and_sigmoid_colon: [
    'marginal_artery',
    'middle_colic_artery',
    'superior_anorectal_artery',
    'superior_mesenteric_artery',
  ],
  rectum: [
    'sigmoid_arteries',
    'internal_iliac_artery',
    'anterior_division_of_internal_iliac_artery',
    'internal_pudendal_artery',
    'median_sacral_artery',
  ],
  kidney: [
    'inferior_suprarenal_artery',
    'testicular_artery',
    'lumbar_arteries',
    'anterior_branch_of_renal_artery',
    'posterior_branch_of_renal_artery',
  ],
  adrenal_gland: ['renal_artery', 'inferior_phrenic_artery'],
  testis: [
    'inferior_epigastric_artery',
    'internal_iliac_artery',
    'anterior_division_of_internal_iliac_artery',
    'internal_pudendal_artery',
    'deep_external_pudendal_artery',
  ],
  epididymis: [
    'inferior_epigastric_artery',
    'internal_iliac_artery',
    'anterior_division_of_internal_iliac_artery',
    'internal_pudendal_artery',
    'deep_external_pudendal_artery',
  ],
  right_atrium: ['left_coronary_artery', 'circumflex_artery_of_heart'],
  left_atrium: ['right_coronary_artery', 'anterior_interventricular_artery'],
  right_ventricle: ['left_coronary_artery', 'anterior_interventricular_artery'],
  left_ventricle: ['right_coronary_artery'],
  main_bronchus: [
    'posterior_intercostal_arteries',
    'first_posterior_intercostal_artery',
    'internal_thoracic_artery',
    'subclavian_artery',
    'right_coronary_artery',
    'left_coronary_artery',
    'circumflex_artery_of_heart',
  ],
  superior_frontal_gyrus: [
    'callosomarginal_artery',
    'frontal_branches_of_callosomarginal_artery',
    'pericallosal_artery',
    'prefrontal_artery',
    'middle_cerebral_artery_m1_segment',
    'insular_branches_of_middle_cerebral_artery_m2',
    'middle_cerebral_artery_m3_segment',
  ],
  cingulate_gyrus: ['callosomarginal_artery', 'pericallosal_artery', 'posterior_cerebral_artery'],
  corpus_callosum: [
    'posterior_cerebral_artery',
    'posterior_communicating_artery',
    'anterior_communicating_artery',
    'callosomarginal_artery',
  ],
  putamen: [
    'anterior_cerebral_artery',
    'internal_carotid_artery',
    'middle_cerebral_artery_m1_segment',
    'insular_branches_of_middle_cerebral_artery_m2',
    'middle_cerebral_artery_m3_segment',
  ],
  globus_pallidus: [
    'anterior_cerebral_artery',
    'internal_carotid_artery',
    'posterior_communicating_artery',
    'middle_cerebral_artery_m1_segment',
    'insular_branches_of_middle_cerebral_artery_m2',
    'middle_cerebral_artery_m3_segment',
  ],
  internal_capsule: [
    'posterior_cerebral_artery',
    'anterior_cerebral_artery',
    'internal_carotid_artery',
    'posterior_communicating_artery',
    'middle_cerebral_artery_m1_segment',
    'insular_branches_of_middle_cerebral_artery_m2',
    'middle_cerebral_artery_m3_segment',
  ],
  insula: [
    'lateral_frontobasal_artery',
    'middle_cerebral_artery_m1_segment',
    'insular_branches_of_middle_cerebral_artery_m2',
    'middle_cerebral_artery_m3_segment',
  ],
  occipital_lobe: [
    'posterior_communicating_artery',
    'vertebral_artery',
    'middle_cerebral_artery_m3_segment',
    'parietal_branches_of_middle_cerebral_artery',
    'temporal_branches_of_middle_cerebral_artery',
    'posterior_parietal_artery',
    'angular_artery',
    'middle_cerebral_artery_m1_segment',
    'insular_branches_of_middle_cerebral_artery_m2',
  ],
  thalamus: [
    'vertebral_artery',
    'basilar_artery',
    'internal_carotid_artery',
    'superior_cerebellar_artery',
    'middle_cerebral_artery_m1_segment',
  ],
  midbrain: ['vertebral_artery', 'superior_cerebellar_artery', 'posterior_communicating_artery'],
  pons: [
    'superior_cerebellar_artery',
    'vertebral_artery',
    'posterior_cerebral_artery',
    'posterior_inferior_cerebellar_artery',
  ],
  medulla_oblongata: ['basilar_artery', 'anterior_inferior_cerebellar_artery'],
  cerebellum: ['basilar_artery', 'vertebral_artery'],
};

interface Adjacency {
  readonly edges: readonly Relationship[];
  readonly byNode: ReadonlyMap<Id, readonly Relationship[]>;
}

function buildAdjacency(index: AtlasIndex): Adjacency {
  const byNode = new Map<Id, Relationship[]>();
  const add = (id: Id, rel: Relationship) => {
    const list = byNode.get(id);
    if (list) list.push(rel);
    else byNode.set(id, [rel]);
  };
  for (const rel of index.relationships) {
    add(rel.from, rel);
    add(rel.to, rel);
  }
  return { edges: index.relationships, byNode };
}

function kindOf(index: AtlasIndex, id: Id): Kind | undefined {
  const structure = index.structuresById.get(id);
  return structure ? index.conceptsById.get(structure.conceptId)?.description.kind : undefined;
}

function sideOf(index: AtlasIndex, id: Id): string | undefined {
  return index.structuresById.get(id)?.side;
}

/**
 * Muscles that a second nerve supplies in some people. That nerve and the muscle are never offered as
 * wrong answers for each other.
 */
export const VARIABLE_INNERVATION: Readonly<Record<Id, readonly Id[]>> = {
  brachialis: ['radial_nerve'],
  bucinator: ['buccal_nerve'],
  extensor_digitorum_brevis: ['superficial_fibular_nerve'],
  external_abdominal_oblique: ['iliohypogastric_nerve', 'ilio_inguinal_nerve'],
  fibularis_longus: ['deep_fibular_nerve', 'muscular_branches_of_deep_fibular_nerve'],
  flexor_hallucis_brevis: ['lateral_plantar_nerve'],
  flexor_pollicis_brevis: ['ulnar_nerve', 'median_nerve'],
  levator_palpebrae_superioris: ['sympathetic_trunk'],
  opponens_pollicis: ['ulnar_nerve'],
  pectoralis_minor: ['lateral_pectoral_nerve'],
  rectus_abdominis: ['iliohypogastric_nerve', 'ilio_inguinal_nerve'],
  teres_major: ['thoracodorsal_nerve', 'axillary_nerve'],
  triceps_brachii: ['axillary_nerve'],
  // Vagus muscles: books differ on the share of the accessory nerve's cranial root and of the pharyngeal plexus.
  ...Object.fromEntries(
    [
      'cricothyroid',
      'posterior_crico_arytenoid',
      'lateral_crico_arytenoid',
      'transverse_arytenoid',
      'thyro_arytenoid',
      'superior_pharyngeal_constrictor',
      'middle_pharyngeal_constrictor',
      'inferior_pharyngeal_constrictor',
      'palatopharyngeus',
    ].map((muscle) => [muscle, ['accessory_nerve', 'glossopharyngeal_nerve']]),
  ),
};

/** Questions whose answer is a vessel or nerve that others join or leave. */
const HUB_KINDS: readonly QuestionKind[] = ['branch_of', 'continues_as', 'drains_into'];
const HUB_EDGES: readonly EdgeType[] = ['branches_from', 'continues_as', 'drains_into'];

/** Roots whose fibers reach many muscles through named nerves: never a wrong answer to "which nerve innervates M". */
const ROOT_NERVES: readonly Id[] = ['anterior_root_of_spinal_nerve', 'motor_root_of_trigeminal_nerve'];

/**
 * The nerves or arteries `ids` come from, back to the first one, and everything they give rise to. Sister branches
 * are left out: the plexus joins every nerve of the arm, but the axillary nerve is a fair wrong answer
 * for a muscle of the radial nerve.
 */
function lineage(adj: Adjacency, ids: readonly Id[]): Set<Id> {
  const out = new Set<Id>(ids);
  for (const up of [true, false]) {
    const seen = new Set<Id>(ids);
    const queue = [...ids];
    while (queue.length > 0) {
      const id = queue.shift() as Id;
      for (const rel of adj.byNode.get(id) ?? []) {
        if (!CONTINUITY.includes(rel.type)) continue;
        const [child, parent] = rel.type === 'branches_from' ? [rel.from, rel.to] : [rel.to, rel.from];
        const next = up ? parent : child;
        if ((up ? child : parent) !== id || seen.has(next)) continue;
        seen.add(next);
        out.add(next);
        queue.push(next);
      }
    }
  }
  return out;
}

/** Every vein that blood from `id` passes through on its way. */
function downstreamVeins(adj: Adjacency, id: Id): Set<Id> {
  const seen = new Set<Id>();
  const queue = [id];
  while (queue.length > 0) {
    const current = queue.shift() as Id;
    for (const rel of adj.byNode.get(current) ?? []) {
      if (rel.type !== 'drains_into' || rel.from !== current || seen.has(rel.to)) continue;
      seen.add(rel.to);
      queue.push(rel.to);
    }
  }
  return seen;
}

function directNeighbors(adj: Adjacency, id: Id): Set<Id> {
  const out = new Set<Id>();
  for (const rel of adj.byNode.get(id) ?? []) out.add(rel.from === id ? rel.to : rel.from);
  return out;
}

function sortedIds(ids: Iterable<Id>): Id[] {
  return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Top-level regions (e.g. right lower limb) that contain the structure. */
function rootRegions(index: AtlasIndex, id: Id): readonly Id[] {
  return index.regions
    .getRegionsForStructure(id)
    .filter((regionId) => index.regions.getAncestors(regionId).length === 0);
}

/** Regions below the top level (e.g. abdomen) that contain the structure. */
function subRegions(index: AtlasIndex, id: Id): readonly Id[] {
  return index.regions
    .getRegionsForStructure(id)
    .filter((regionId) => index.regions.getAncestors(regionId).length > 0);
}

/**
 * Picks wrong answers from the same limb as the question: an arm muscle among leg muscles would give
 * the answer away. `nearIds` are the subject and the answer, since some (e.g. the brachial plexus
 * cords) are in no region. Returns null when the limb has too few safe ones, so the question is not asked.
 */
function pickDistractors(index: AtlasIndex, pool: readonly Id[], nearIds: readonly Id[], rng: () => number): Id[] | null {
  const roots = new Set(nearIds.flatMap((id) => rootRegions(index, id)));
  const near = pool.filter((id) => rootRegions(index, id).some((regionId) => roots.has(regionId)));
  return near.length < OPTION_COUNT - 1 ? null : shuffle(near, rng).slice(0, OPTION_COUNT - 1);
}

function buildFromTemplate(
  index: AtlasIndex,
  adj: Adjacency,
  template: Template,
  subjectId: Id,
  rng: () => number,
): QuizQuestion | null {
  const edges = (adj.byNode.get(subjectId) ?? []).filter(
    (rel) =>
      rel.type === template.edgeType &&
      (template.direction === 'out' ? rel.from === subjectId : rel.to === subjectId),
  );
  if (edges.length === 0) return null;
  const alsoSupply = ALSO_SUPPLY[index.structuresById.get(subjectId)?.conceptId ?? ''];
  if (template.kind === 'supplied_by' && !alsoSupply) return null;
  const answerOf = (rel: Relationship) => (template.direction === 'out' ? rel.to : rel.from);
  const correct = new Set(edges.map(answerOf));
  const side = sideOf(index, subjectId);
  // The wrong answers share the subject's side, so an unpaired bone (e.g. the sacrum) would stand out.
  const answerEdges = edges.filter(
    (rel) => !(rel.note && QUALIFIER.test(rel.note)) && sideOf(index, answerOf(rel)) === side,
  );
  if (answerEdges.length === 0) return null;
  const answerEdge = shuffle(answerEdges, rng)[0] as Relationship;
  const answerId = answerOf(answerEdge);

  // Sister branches are fair wrong answers; parents and further branches are not.
  const excluded = lineage(adj, [...correct]);
  excluded.add(subjectId);
  for (const id of directNeighbors(adj, subjectId)) excluded.add(id);
  // For "which muscle does N innervate", muscles innervated by N's ancestors/descendants are also excluded.
  if (template.kind === 'innervates') {
    for (const nerve of lineage(adj, [subjectId])) {
      for (const rel of adj.byNode.get(nerve) ?? []) if (rel.type === 'innervates' && rel.from === nerve) excluded.add(rel.to);
    }
    const known = new Set(adj.edges.filter((rel) => rel.type === 'innervates').map((rel) => rel.to));
    for (const s of index.structures) if (!known.has(s.id)) excluded.add(s.id);
  }
  if (template.kind === 'origin' || template.kind === 'insertion') {
    const unsafe = UNSAFE_ATTACHMENTS[index.structuresById.get(subjectId)?.conceptId ?? ''] ?? [];
    for (const s of index.structures) if (unsafe.includes(s.conceptId)) excluded.add(s.id);
  }
  if (template.kind === 'innervated_by' || template.kind === 'innervates') {
    const subject = index.structuresById.get(subjectId)?.conceptId ?? '';
    for (const s of index.structures) {
      const [muscle, nerve] = template.kind === 'innervated_by' ? [subject, s.conceptId] : [s.conceptId, subject];
      if (VARIABLE_INNERVATION[muscle]?.includes(nerve) || ROOT_NERVES.includes(nerve)) excluded.add(s.id);
    }
  }
  if (template.kind === 'drains_into') {
    for (const id of downstreamVeins(adj, subjectId)) excluded.add(id);
    const variable = VARIABLE_DRAINAGE[index.structuresById.get(subjectId)?.conceptId ?? ''] ?? [];
    for (const s of index.structures) if (variable.includes(s.conceptId)) excluded.add(s.id);
  }
  if (template.answerKind === 'artery' && template.kind !== 'supplied_by') {
    const variable = VARIABLE_ORIGIN[index.structuresById.get(subjectId)?.conceptId ?? ''] ?? [];
    for (const s of index.structures) if (variable.includes(s.conceptId)) excluded.add(s.id);
  }
  if (HUB_KINDS.includes(template.kind)) {
    // Only vessels and nerves that something else really joins or leaves: a tiny end branch is no believable answer.
    const hubs = new Set(adj.edges.filter((rel) => HUB_EDGES.includes(rel.type)).map((rel) => rel.to));
    for (const s of index.structures) if (!hubs.has(s.id)) excluded.add(s.id);
  }
  if (template.kind === 'supplied_by') {
    for (const s of index.structures) if (alsoSupply?.includes(s.conceptId)) excluded.add(s.id);
  }
  const pool = sortedIds(
    index.structures
      .filter((s) => s.side === side && !excluded.has(s.id) && kindOf(index, s.id) === template.answerKind)
      .map((s) => s.id),
  );
  const pick = (ids: readonly Id[]) => pickDistractors(index, ids, [subjectId, answerId], rng);
  const parts = new Set([subjectId, ...(HUB_KINDS.includes(template.kind) ? [answerId] : [])].flatMap((id) => subRegions(index, id)));
  const nearby = pool.filter((id) => subRegions(index, id).some((regionId) => parts.has(regionId)));
  let distractors: Id[] | null = null;
  if (HUB_KINDS.includes(template.kind)) {
    // A heart artery gives itself away in a question about the colon. With few nearby, one option comes from
    // farther away, so that the options still change.
    const close = nearby.length > OPTION_COUNT ? nearby : shuffle(nearby, rng).slice(0, OPTION_COUNT - 2);
    const missing = OPTION_COUNT - 1 - close.length;
    const far = missing > 0 ? pick(pool.filter((id) => !nearby.includes(id))) : null;
    distractors = missing > 0 ? far && [...close, ...far.slice(0, missing)] : pick(close);
  }
  if (template.kind === 'innervated_by') {
    // Prefer nerves that supply some muscle: the optic tract gives itself away.
    const motor = new Set(adj.edges.filter((rel) => rel.type === 'innervates').map((rel) => rel.from));
    distractors = pick(pool.filter((id) => motor.has(id)));
  }
  if (template.kind === 'supplied_by') {
    // Only arteries known to supply another organ, best from the same part of the body: a colon artery gives
    // itself away in a question about the heart. A part with few of them can use arteries that others branch from.
    const organArteries = new Set(
      adj.edges
        .filter((rel) => rel.type === 'supplies' && ['organ', 'lymphatic'].includes(kindOf(index, rel.to) ?? ''))
        .map((rel) => rel.from),
    );
    const stems = new Set(adj.edges.filter((rel) => rel.type === 'branches_from').map((rel) => rel.to));
    distractors =
      pick(nearby.filter((id) => organArteries.has(id))) ??
      pick(nearby.filter((id) => organArteries.has(id) || stems.has(id))) ??
      pick(pool.filter((id) => organArteries.has(id)));
  } else {
    distractors ??= pick(pool);
  }
  if (!distractors) return null;
  const options = shuffle([answerId, ...distractors], rng).map((id) => ({ structureId: id, label: formatNodeLabel(id, index) }));
  const subjectLabel = formatNodeLabel(subjectId, index);
  const label = getEdgeLabel(answerEdge.type, false);
  const explanation = `${formatNodeLabel(answerEdge.from, index)} ${label} ${formatNodeLabel(answerEdge.to, index)}${answerEdge.note ? ` (${answerEdge.note})` : ''}.`;
  return {
    key: `${template.kind}:${subjectId}`,
    kind: template.kind,
    prompt: template.prompt(subjectLabel),
    subjectId,
    options,
    answerId,
    correctIds: sortedIds(correct),
    evidenceEdgeIds: sortedIds(edges.map((rel) => rel.id)),
    explanation,
    highlightIds: sortedIds([subjectId, ...correct]),
  };
}

export interface QuizRequest {
  /** Structures questions may be about (e.g. current region ∩ active systems). */
  readonly subjectIds: readonly Id[];
  readonly seed: number;
  readonly count?: number;
  readonly kinds?: readonly QuestionKind[];
}

/** The hand-written clinical questions whose answer is among the subjects, one per concept. */
function buildClinicalQuestions(index: AtlasIndex, subjects: readonly Id[], rng: () => number): QuizQuestion[] {
  const byConcept = new Map<Id, Id[]>();
  for (const structure of index.structures) {
    byConcept.set(structure.conceptId, [...(byConcept.get(structure.conceptId) ?? []), structure.id]);
  }
  const inScope = new Set(subjects);
  const questions: QuizQuestion[] = [];
  for (const item of CLINICAL_QUESTIONS) {
    const fact = index.conceptsById.get(item.answer)?.description?.clinical?.find((f) => f.value.startsWith(item.fact));
    const candidates = sortedIds(byConcept.get(item.answer) ?? []).filter(
      (id) => inScope.has(id) && (!item.side || index.structuresById.get(id)?.side === item.side),
    );
    const answerId = shuffle(candidates, rng)[0];
    if (!fact || !answerId) continue;
    // Match the side of the answer where the wrong answer has one, so "Show in atlas" and labels agree.
    const side = index.structuresById.get(answerId)?.side;
    const wrongIds = item.wrong.flatMap((conceptId) => {
      const ids = sortedIds(byConcept.get(conceptId) ?? []);
      return ids.find((id) => index.structuresById.get(id)?.side === side) ?? ids[0] ?? [];
    });
    if (wrongIds.length !== OPTION_COUNT - 1) continue;
    questions.push({
      key: `clinical:${answerId}`,
      kind: 'clinical',
      prompt: item.prompt,
      subjectId: answerId,
      // No "(left)" or "(right)": the question is about which structure, not which side.
      options: shuffle([answerId, ...wrongIds], rng).map((id) => ({ structureId: id, label: conceptLabel(index, id) })),
      answerId,
      correctIds: [answerId],
      evidenceEdgeIds: [],
      explanation: fact.value,
      highlightIds: [answerId],
      sources: fact.sources,
      hideSubject: true,
    });
  }
  return questions;
}

function conceptLabel(index: AtlasIndex, structureId: Id): string {
  const conceptId = index.structuresById.get(structureId)?.conceptId;
  return (conceptId && index.conceptsById.get(conceptId)?.name.value) || formatNodeLabel(structureId, index);
}

/** Every question the data supports for the subjects (one per template × subject), deterministic for the seed. */
export function generateQuestionPool(index: AtlasIndex, request: QuizRequest): QuizQuestion[] {
  const rng = createRng(request.seed);
  const adj = buildAdjacency(index);
  const kinds = new Set(request.kinds ?? QUESTION_KINDS);
  const subjects = sortedIds(new Set(request.subjectIds)).filter((id) => index.structuresById.has(id));
  const questions: QuizQuestion[] = [];
  for (const template of TEMPLATES) {
    if (!kinds.has(template.kind)) continue;
    for (const subjectId of subjects) {
      if (kindOf(index, subjectId) !== template.subjectKind) continue;
      const question = buildFromTemplate(index, adj, template, subjectId, rng);
      if (question) questions.push(question);
    }
  }
  if (kinds.has('clinical')) questions.push(...buildClinicalQuestions(index, subjects, rng));
  return questions;
}

/** A quiz of up to `count` questions, mixing question kinds round-robin, deterministic for the seed. */
export function generateQuiz(index: AtlasIndex, request: QuizRequest): QuizQuestion[] {
  const count = request.count ?? 10;
  const rng = createRng(request.seed ^ 0x9e3779b9);
  const byKind = new Map<QuestionKind, QuizQuestion[]>();
  for (const question of generateQuestionPool(index, request)) {
    const list = byKind.get(question.kind) ?? [];
    list.push(question);
    byKind.set(question.kind, list);
  }
  // Clinical questions are closest to the exam, so they take two turns in every round.
  const queues = shuffle([...byKind.keys()].sort(), rng).flatMap((kind) => {
    const list = shuffle(byKind.get(kind) ?? [], rng);
    if (kind !== 'clinical') return [list];
    const half = Math.ceil(list.length / 2);
    return [list.slice(0, half), list.slice(half)];
  });
  const quiz: QuizQuestion[] = [];
  const usedSubjects = new Set<Id>();
  while (quiz.length < count && queues.some((q) => q.length > 0)) {
    for (const queue of queues) {
      if (quiz.length >= count) break;
      while (queue.length > 0) {
        const next = queue.shift() as QuizQuestion;
        if (usedSubjects.has(next.subjectId) && queues.some((q) => q.some((x) => !usedSubjects.has(x.subjectId)))) continue;
        usedSubjects.add(next.subjectId);
        quiz.push(next);
        break;
      }
    }
  }
  return quiz;
}

/**
 * "Identify the highlighted structure": the answer is the subject itself; distractors are other
 * structures of the same side and system, preferring ones from the candidate set.
 */
export function generateIdentifyQuestion(
  index: AtlasIndex,
  candidateIds: readonly Id[],
  seed: number,
): QuizQuestion | null {
  const rng = createRng(seed);
  const bound = sortedIds(candidateIds).filter((id) => index.structuresById.get(id)?.geometry === 'bound');
  if (bound.length === 0) return null;
  const subjectId = shuffle(bound, rng)[0] as Id;
  const subject = index.structuresById.get(subjectId);
  if (!subject) return null;
  const system = subject.systems[0];
  const pool = sortedIds(
    index.structures
      .filter((s) => s.id !== subjectId && s.side === subject.side && s.geometry === 'bound' && s.conceptId !== subject.conceptId && s.systems.includes(system))
      .map((s) => s.id),
  );
  const inCandidates = pool.filter((id) => bound.includes(id));
  const preferred = inCandidates.length >= OPTION_COUNT - 1 ? inCandidates : pool;
  const distractors = pickDistractors(index, preferred, [subjectId], rng);
  if (!distractors) return null;
  return {
    key: `identify:${subjectId}`,
    kind: 'identify',
    prompt: 'Which structure is highlighted?',
    subjectId,
    options: shuffle([subjectId, ...distractors], rng).map((id) => ({ structureId: id, label: formatNodeLabel(id, index) })),
    answerId: subjectId,
    correctIds: [subjectId],
    evidenceEdgeIds: [],
    explanation: `The highlighted structure is ${formatNodeLabel(subjectId, index)}.`,
    highlightIds: [subjectId],
  };
}
