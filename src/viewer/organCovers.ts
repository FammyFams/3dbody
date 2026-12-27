import type { AtlasIndex, Id } from '@/lib/anatomy/index';

const CORTEX = [
  'superior_frontal_gyrus', 'middle_frontal_gyrus', 'inferior_frontal_gyrus', 'orbital_gyri',
  'precentral_gyrus', 'postcentral_gyrus', 'superior_parietal_lobule', 'supramarginal_gyrus', 'angular_gyrus',
  'anterior_part_of_superior_temporal_gyrus', 'posterior_part_of_superior_temporal_gyrus',
  'middle_temporal_gyrus', 'inferior_temporal_gyrus', 'fusiform_gyrus', 'parahippocampal_gyrus',
  'occipital_lobe', 'cingulate_gyrus',
];
const DEEP_BRAIN = [
  'insula', 'hippocampus', 'amygdala', 'caudate_nucleus', 'putamen', 'globus_pallidus', 'thalamus',
  'internal_capsule', 'corpus_callosum', 'fornix', 'mammillary_bodies', 'hypothalamus',
  'lateral_ventricle', 'third_ventricle', 'cerebral_aqueduct', 'fourth_ventricle',
  'superior_colliculus', 'inferior_colliculus',
];
const HINDBRAIN = ['midbrain', 'pons', 'medulla_oblongata', 'cerebellum'];
const WHOLE_BRAIN = [...CORTEX, ...DEEP_BRAIN, ...HINDBRAIN];
const HEART_CHAMBERS = ['right_atrium', 'right_ventricle', 'left_atrium', 'left_ventricle'];
const LUNGS = ['superior_lobe_of_lung', 'middle_lobe_of_right_lung', 'inferior_lobe_of_lung'];
const FRONT_OF_ABDOMEN = ['liver', 'stomach', 'transverse_colon', 'jejunum_and_ileum'];
const PELVIC_COVERS = ['jejunum_and_ileum', 'descending_and_sigmoid_colon', 'urinary_bladder'];

type CoverList = readonly [Id, readonly Id[]];

/** For a selected organ: the organs that lie in front of or around it. */
const COVER_LISTS: readonly CoverList[] = [
  ...DEEP_BRAIN.map((id): CoverList => [id, WHOLE_BRAIN]),
  ...HINDBRAIN.map((id): CoverList => [id, [...CORTEX, 'cerebellum']]),
  ...['anterior_pituitary', 'posterior_pituitary', 'pineal_gland'].map((id): CoverList => [id, WHOLE_BRAIN]),
  ...['parahippocampal_gyrus', 'cingulate_gyrus', 'fusiform_gyrus'].map((id): CoverList => [id, WHOLE_BRAIN]),
  ...['aortic_valve', 'pulmonary_valve'].map((id): CoverList => [id, HEART_CHAMBERS]),
  ...HEART_CHAMBERS.map((id): CoverList => [id, LUNGS]),
  ...['trachea', 'main_bronchus', 'lobar_and_segmental_bronchi'].map((id): CoverList => [id, [...LUNGS, ...HEART_CHAMBERS, 'thyroid_gland']]),
  ['esophagus', [...LUNGS, ...HEART_CHAMBERS, 'trachea', 'liver']],
  ['thymus', LUNGS],
  ['stomach', ['liver']],
  ...['gallbladder', 'bile_duct', 'pancreas', 'duodenum'].map((id): CoverList => [id, [...FRONT_OF_ABDOMEN, 'duodenum', 'pancreas']]),
  ['spleen', ['stomach', 'transverse_colon', 'descending_and_sigmoid_colon', 'liver']],
  ...['kidney', 'adrenal_gland', 'ureter'].map((id): CoverList => [
    id,
    [...FRONT_OF_ABDOMEN, 'duodenum', 'pancreas', 'cecum_and_ascending_colon', 'descending_and_sigmoid_colon'],
  ]),
  ['vermiform_appendix', ['jejunum_and_ileum', 'cecum_and_ascending_colon']],
  ['descending_and_sigmoid_colon', ['jejunum_and_ileum', 'stomach']],
  ['urinary_bladder', ['jejunum_and_ileum', 'descending_and_sigmoid_colon']],
  ...['rectum', 'prostate', 'seminal_vesicle', 'male_urethra'].map((id): CoverList => [id, PELVIC_COVERS]),
  ...['tongue', 'soft_palate', 'sublingual_gland', 'epiglottis', 'laryngopharynx', 'oropharynx'].map((id): CoverList => [
    id,
    ['parotid_gland', 'submandibular_gland', 'tongue', 'oropharynx'],
  ]),
  ['parathyroid_glands', ['thyroid_gland', 'trachea']],
];
const COVERED_BY: ReadonlyMap<Id, ReadonlySet<Id>> = new Map(
  COVER_LISTS.map(([id, covers]) => [id, new Set(covers.filter((cover) => cover !== id))]),
);

/** These run on the front of the heart, so the chambers behind them stay solid. */
const ON_THE_HEART: ReadonlySet<Id> = new Set([
  'right_coronary_artery', 'anterior_interventricular_artery', 'great_cardiac_vein',
]);

/** Vessels that hide a selected vessel; organs are the usual cover. */
const COVERED_BY_VESSEL: ReadonlyMap<Id, ReadonlySet<Id>> = new Map([
  ['left_coronary_artery', new Set(['pulmonary_trunk'])],
  ['circumflex_artery_of_heart', new Set(['pulmonary_trunk'])],
]);

/**
 * True when an organ (or a listed vessel) would hide the selected structure and should turn see-through. Any organ does that
 * to a selected nerve, vessel, muscle, bone or lymph node; between organs only the listed ones do.
 */
export function organHidesSelection(organId: Id, selectedId: Id, index: AtlasIndex): boolean {
  const conceptOf = (id: Id) => index.conceptsById.get(index.structuresById.get(id)?.conceptId ?? '');
  const organ = conceptOf(organId);
  const selected = conceptOf(selectedId);
  if (!organ || !selected || organ.id === selected.id) return false;
  if (COVERED_BY_VESSEL.get(selected.id)?.has(organ.id)) return true;
  if (organ.description.kind !== 'organ') return false;
  if (selected.description.kind !== 'organ' && !COVERED_BY.has(selected.id)) {
    return !(ON_THE_HEART.has(selected.id) && HEART_CHAMBERS.includes(organ.id));
  }
  return COVERED_BY.get(selected.id)?.has(organ.id) ?? false;
}

export const ORGAN_COVER_CONCEPT_IDS: readonly Id[] = [
  ...new Set([...COVERED_BY].flatMap(([id, covers]) => [id, ...covers]).concat([...ON_THE_HEART], [...COVERED_BY_VESSEL].flatMap(([id, covers]) => [id, ...covers]))),
];
