import type { Id } from '@/lib/anatomy/schema';

/**
 * Neighbouring organs of one system would all have the same colour, which hides where one ends and the
 * next begins. These concepts get their own shade; everything else keeps the colour of its system.
 */
export const ORGAN_COLORS: Readonly<Record<Id, string>> = {
  // Heart: right side cooler, left side warmer
  right_atrium: '#6f6299',
  right_ventricle: '#82609c',
  left_atrium: '#b05568',
  left_ventricle: '#96384a',
  aortic_valve: '#dcc39c',
  pulmonary_valve: '#dcc39c',
  // Airway and lungs
  trachea: '#8db4bc',
  main_bronchus: '#7aa5ae',
  lobar_and_segmental_bronchi: '#6a969f',
  superior_lobe_of_lung: '#5b909f',
  middle_lobe_of_right_lung: '#7cb0a6',
  inferior_lobe_of_lung: '#43707f',
  // Digestive tract
  tongue: '#bd666a',
  soft_palate: '#cb8d88',
  oropharynx: '#b7746c',
  laryngopharynx: '#a05f59',
  esophagus: '#b27869',
  stomach: '#c98d7a',
  duodenum: '#c07a52',
  jejunum_and_ileum: '#d0a08a',
  cecum_and_ascending_colon: '#a56c55',
  vermiform_appendix: '#d98b57',
  transverse_colon: '#b57e64',
  descending_and_sigmoid_colon: '#9a6350',
  rectum: '#87503f',
  // Glands and bile
  liver: '#7d4230',
  gallbladder: '#5f8c3c',
  bile_duct: '#76a04b',
  pancreas: '#d3a95f',
  parotid_gland: '#c9a163',
  submandibular_gland: '#b98e4e',
  sublingual_gland: '#a87b45',
};
