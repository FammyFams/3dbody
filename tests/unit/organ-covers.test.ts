import { describe, expect, it } from 'vitest';
import { buildStaticAtlasBundle } from '@/state/atlasData';
import { createAtlasStore } from '@/state/atlas';
import { isAppearancePickable, resolveAppearance } from '@/viewer/appearance';
import { ORGAN_COVER_CONCEPT_IDS } from '@/viewer/organCovers';

const { index } = buildStaticAtlasBundle();

function appearanceOf(systems: string[], selected: string, other: string) {
  const store = createAtlasStore(index);
  for (const system of systems) {
    if (!store.getState().activeSystemIds.includes(system)) store.getState().toggleSystem(system);
  }
  store.getState().select(selected);
  return resolveAppearance(other, store.getState(), index);
}

describe('organs in front of the selection (src/viewer/organCovers.ts)', () => {
  it('names only concepts that exist', () => {
    for (const id of ORGAN_COVER_CONCEPT_IDS) expect(index.conceptsById.has(id), id).toBe(true);
  });

  it('turns the cortex see-through when a deep part of the brain is selected, and lets clicks through', () => {
    const cortex = appearanceOf(['nervous'], 'thalamus_left', 'precentral_gyrus_left');
    expect(cortex).toBe('see_through');
    expect(isAppearancePickable(cortex)).toBe(false);
  });

  it('keeps the rest of the cortex solid when a part of its surface is selected', () => {
    expect(appearanceOf(['nervous'], 'precentral_gyrus_left', 'postcentral_gyrus_left')).not.toBe('see_through');
  });

  it('shows a nerve or vessel through the organs in front of it', () => {
    expect(appearanceOf(['nervous'], 'trochlear_nerve_left', 'middle_temporal_gyrus_left')).toBe('see_through');
    expect(appearanceOf(['arterial', 'digestive'], 'abdominal_aorta_unpaired', 'stomach_unpaired')).toBe('see_through');
  });

  it('keeps the heart solid under its own arteries, but not the lungs in front', () => {
    const lad = 'anterior_interventricular_artery_unpaired';
    expect(appearanceOf(['arterial', 'respiratory'], lad, 'left_ventricle_unpaired')).not.toBe('see_through');
    expect(appearanceOf(['arterial', 'respiratory'], lad, 'superior_lobe_of_lung_left')).toBe('see_through');
  });

  it('shows the vessels at the back of the heart through it, and the left coronary artery through the pulmonary trunk', () => {
    const systems = ['arterial', 'venous', 'cardiovascular'];
    expect(appearanceOf(systems, 'coronary_sinus_unpaired', 'right_ventricle_unpaired')).toBe('see_through');
    expect(appearanceOf(systems, 'left_coronary_artery_unpaired', 'pulmonary_trunk_unpaired')).toBe('see_through');
    expect(appearanceOf(systems, 'coronary_sinus_unpaired', 'pulmonary_trunk_unpaired')).not.toBe('see_through');
  });
});
