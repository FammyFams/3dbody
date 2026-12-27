import type { Id } from '@/lib/anatomy/index';

export interface WhatsNewItem {
  readonly id: string;
  /** Day it went live, as YYYY-MM-DD. */
  readonly date: string;
  readonly title: string;
  readonly text: string;
  /** Region that "Show" opens in the 3D view. */
  readonly regionId?: Id;
}

/** Newest first. Add an entry at the top when something students can notice goes live. */
export const WHATS_NEW: readonly WhatsNewItem[] = [
  {
    id: 'clinical-quiz',
    date: '2026-12-27',
    title: 'Quiz questions like the exam',
    text: 'The quiz now also gives you a finding, such as wrist drop, and asks for the structure. 110 questions, each explained by a fact with its source. Checked by AI only.',
  },
  {
    id: 'organs',
    date: '2026-12-27',
    title: 'Organs are here',
    text: 'Heart, lungs, gut, liver, kidneys, glands, lymph nodes and more, with key facts and quiz questions on their arteries. Checked by AI only.',
    regionId: 'abdomen',
  },
  {
    id: 'brain',
    date: '2026-12-27',
    title: 'A brain you can explore',
    text: '39 parts, from the Broca area to the medulla, with what happens when each one is damaged. Checked by AI only.',
    regionId: 'head_and_neck',
  },
  {
    id: 'high-yield-facts',
    date: '2026-12-27',
    title: 'Hundreds of new exam facts',
    text: 'Head, neck, chest, belly and spine: nerve palsies, artery territories, fractures and other classics, each with its source. Checked by AI only.',
  },
  {
    id: 'brain-gut-pelvis-facts',
    date: '2026-12-18',
    title: 'Cranial nerves, brain and gut arteries, and more',
    text: 'First facts with sources for 24 structures, from the facial nerve to the pudendal nerve. Checked by AI only.',
  },
  {
    id: 'arm-plexus-facts',
    date: '2026-12-18',
    title: 'Brachial plexus, rotator cuff and nerve injuries',
    text: 'New arm structures with sources, and classic signs such as wrist drop and claw hand. Checked by AI only.',
    regionId: 'shoulder_right',
  },
  {
    id: 'legs-complete',
    date: '2026-12-18',
    title: 'The legs are complete',
    text: 'Every leg structure now has sourced facts, including its tendons and small nerve branches. Checked by AI only.',
    regionId: 'lower_limb_right',
  },
  {
    id: 'leg-bone-facts',
    date: '2026-12-18',
    title: 'Leg bone facts',
    text: 'Landmarks, common injuries and joints of 23 hip, leg and foot bones, with sources. Checked by AI only.',
    regionId: 'lower_limb_right',
  },
  {
    id: 'leg-vessel-facts',
    date: '2026-12-18',
    title: 'Leg artery and vein facts',
    text: 'Where 57 leg vessels run, branch and drain, and which muscles they supply, with sources. Checked by AI only.',
    regionId: 'lower_limb_right',
  },
  {
    id: 'leg-muscle-facts',
    date: '2026-12-18',
    title: 'Leg muscle facts',
    text: 'What 52 hip, leg and foot muscles do and where they attach, with sources. Checked by AI only.',
    regionId: 'lower_limb_right',
  },
  {
    id: 'whole-body-start',
    date: '2026-12-18',
    title: 'The whole body from the start',
    text: 'The first view now shows your chosen systems in the whole body, not only in the arms.',
  },
  {
    id: 'pick-region-whole-body',
    date: '2026-12-18',
    title: 'Pick region covers the whole body',
    text: 'Turn on Pick region, then click the head, thorax, abdomen, pelvis or back.',
  },
  {
    id: 'head-and-neck',
    date: '2026-12-17',
    title: 'Head and neck in 3D',
    text: 'Bones, muscles, nerves, arteries and veins. Most have a name and a model only; facts come later.',
    regionId: 'head_and_neck',
  },
  {
    id: 'trunk',
    date: '2026-12-17',
    title: 'Trunk in 3D',
    text: 'Thorax, abdomen, pelvis and back. Most structures have a name and a model only; facts come later.',
    regionId: 'trunk',
  },
  {
    id: 'arm-joints',
    date: '2026-12-17',
    title: 'Shoulder, elbow and wrist',
    text: 'Each arm joint is now a region of its own.',
    regionId: 'shoulder_right',
  },
  {
    id: 'legs',
    date: '2026-12-17',
    title: 'Legs in 3D, with nerve facts',
    text: 'Both legs from hip to foot, with cited facts for the nerves.',
    regionId: 'lower_limb_right',
  },
  {
    id: 'study-modes',
    date: '2026-12-17',
    title: 'Study modes',
    text: 'Quiz, flashcards and Identify, plus bookmarks and progress saved in your browser.',
  },
];
