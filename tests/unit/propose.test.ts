import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { KINDS } from '@/lib/anatomy/schema';
import { loadValidSystemIds, validateAndPlanConfigs } from '../../scripts/assets/config.mjs';
import {
  ALLOWED_KINDS,
  CONCEPT_ID_ALIASES,
  classifyRegion,
  classifySide,
  classifySystemAndKind,
  generateProposals,
  getDeferralReason,
  getExcludedSuffixReason,
  renderReviewMarkdown,
  toConceptId,
} from '../../scripts/assets/propose.mjs';

const validSystemIds = loadValidSystemIds(resolve(process.cwd(), 'src/data/systems.json'));
const realUpperLimbConfig = JSON.parse(
  readFileSync(resolve(process.cwd(), 'scripts/assets/upper-limb.config.json'), 'utf8'),
);

function buildMinimalInventory(overrides: Partial<Record<string, string[]>> = {}): string {
  const sections: Record<string, string[]> = {
    'SkeletalSystem100.fbx': overrides['SkeletalSystem100.fbx'] ?? [],
    'MuscularSystem100.fbx': overrides['MuscularSystem100.fbx'] ?? [],
    'NervousSystem100.fbx': overrides['NervousSystem100.fbx'] ?? [],
    'CardioVascular41.fbx': overrides['CardioVascular41.fbx'] ?? [],
  };

  const out: string[] = [];
  for (const [file, bodyLines] of Object.entries(sections)) {
    const meshCount = bodyLines.filter((l) => l.includes('\ttris=')).length;
    out.push('================================================================');
    out.push(`FILE: ${file} (nodes=${bodyLines.length + 1}, meshNodes=${meshCount})`);
    out.push('================================================================');
    out.push('[GROUP] RootNode\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]');
    out.push(...bodyLines);
  }
  return out.join('\n');
}

function buildSyntheticInventory(): string {
  return [
    '================================================================',
    'FILE: SkeletalSystem100.fbx (nodes=12, meshNodes=10)',
    '================================================================',
    '[GROUP] RootNode\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    '[GROUP] Bones of pectoral girdle.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Clavicle.r\ttris=1000\tverts=500\tmin=[-0.1540,1.3890,-0.0520]\tmax=[-0.0110,1.4250,0.0510]',
    'Clavicle.l\ttris=1000\tverts=500\tmin=[0.0110,1.3890,-0.0520]\tmax=[0.1540,1.4250,0.0510]',
    '[GROUP] Bones of free part of lower limb.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Femur.r\ttris=5000\tverts=2500\tmin=[-0.1480,0.4300,-0.0590]\tmax=[-0.0320,0.8840,0.0190]',
    'Femur.l\ttris=5000\tverts=2500\tmin=[0.0320,0.4300,-0.0590]\tmax=[0.1480,0.8840,0.0190]',
    'Femur.j\ttris=12\tverts=24\tmin=[-0.2000,0.6000,0.0000]\tmax=[-0.1000,0.6020,0.0020]',
    'Head of femur.i\ttris=12\tverts=24\tmin=[-0.1000,0.8500,0.0000]\tmax=[-0.0800,0.8600,0.0100]',
    'Rectus femoris muscle.ol\ttris=60\tverts=40\tmin=[0.0500,0.8500,0.0100]\tmax=[0.0700,0.8800,0.0200]',
    'Longissimus thoracis muscle.e26r\ttris=40\tverts=30\tmin=[-0.0500,1.1500,-0.0500]\tmax=[-0.0400,1.1600,-0.0400]',
    '[GROUP] Sternum.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Manubrium of sternum\ttris=1200\tverts=600\tmin=[-0.0287,1.3499,0.0320]\tmax=[0.0284,1.4039,0.0840]',
    '[GROUP] Costal cartilages.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Costal cartilage of first rib.r\ttris=400\tverts=200\tmin=[-0.0500,1.3800,0.0200]\tmax=[-0.0150,1.4000,0.0500]',
    '================================================================',
    'FILE: MuscularSystem100.fbx (nodes=14, meshNodes=10)',
    '================================================================',
    '[GROUP] RootNode\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    '[GROUP] Anterior compartment of thigh.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Rectus femoris muscle.r\ttris=4000\tverts=2000\tmin=[-0.1200,0.4800,0.0050]\tmax=[-0.0500,0.8700,0.0600]',
    'Rectus femoris muscle.l\ttris=4000\tverts=2000\tmin=[0.0500,0.4800,0.0050]\tmax=[0.1200,0.8700,0.0600]',
    '[GROUP] Posterior compartment of thigh.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Long head of biceps femoris.l\ttris=2000\tverts=1000\tmin=[0.0500,0.4800,-0.0600]\tmax=[0.1100,0.8400,-0.0200]',
    'Short head of biceps femoris.l\ttris=1500\tverts=750\tmin=[0.0600,0.4800,-0.0500]\tmax=[0.1100,0.7200,-0.0100]',
    '[GROUP] Fasciae of lower limb.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Fascia lata.l\ttris=3500\tverts=1750\tmin=[0.0500,0.4800,-0.0600]\tmax=[0.1400,0.9200,0.0600]',
    'Plantar aponeurosis.l\ttris=800\tverts=400\tmin=[0.0500,0.0100,-0.0500]\tmax=[0.1000,0.0300,0.0500]',
    '[GROUP] Iliocostalis muscles.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Iliocostalis colli muscle.r\ttris=2050\tverts=1025\tmin=[-0.0749,1.3155,-0.0700]\tmax=[-0.0245,1.4919,-0.0300]',
    'Iliocostalis colli muscle\ttris=2050\tverts=1025\tmin=[0.0245,1.3155,-0.0700]\tmax=[0.0749,1.4919,-0.0300]',
    '[GROUP] Thoracic part of muscular system.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Diaphragm\ttris=8000\tverts=4000\tmin=[-0.1258,1.0423,-0.0800]\tmax=[0.1250,1.2621,0.0800]',
    '[GROUP] Muscles of hand.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Abductor pollicis brevis.r\ttris=624\tverts=312\tmin=[-0.3130,0.8190,0.0200]\tmax=[-0.2720,0.8590,0.0500]',
    '================================================================',
    'FILE: NervousSystem100.fbx (nodes=10, meshNodes=7)',
    '================================================================',
    '[GROUP] RootNode\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    '[GROUP] Mandibular nerve.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Vagus nerve (X).l\ttris=40000\tverts=20000\tmin=[0.0050,1.1050,-0.0300]\tmax=[0.0450,1.5760,0.0200]',
    'Vagus nerve (X).r\ttris=45920\tverts=22000\tmin=[-0.0290,1.1050,-0.0300]\tmax=[0.0698,1.5760,0.0200]',
    '[GROUP] Frontal lobe.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Precentral gyrus.l\ttris=8000\tverts=4000\tmin=[0.0050,1.6100,-0.0300]\tmax=[0.0600,1.6900,0.0200]',
    '[GROUP] Central structures of spinal cord.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Central canal\ttris=3232\tverts=1616\tmin=[-0.0004,1.0547,-0.0500]\tmax=[0.0001,1.5443,-0.0450]',
    "Central canal'\ttris=576\tverts=288\tmin=[-0.0015,1.5308,-0.0500]\tmax=[0.0015,1.5683,-0.0450]",
    '[GROUP] Thoracolumbar part of autonomic division.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Sympathetic trunk.l\ttris=25329\tverts=12000\tmin=[0.0046,1.1331,-0.0600]\tmax=[0.0248,1.5041,-0.0300]',
    '[GROUP] Internal ear.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Cochlea.l\ttris=6168\tverts=3084\tmin=[0.0360,1.5760,-0.0100]\tmax=[0.0430,1.5840,-0.0050]',
    '================================================================',
    'FILE: CardioVascular41.fbx (nodes=16, meshNodes=12)',
    '================================================================',
    '[GROUP] RootNode\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    '[GROUP] Systemic arteries.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Femoral artery.r\ttris=1800\tverts=900\tmin=[-0.0800,0.5600,-0.0100]\tmax=[-0.0500,0.9000,0.0200]',
    'Femoral artery.l\ttris=1800\tverts=900\tmin=[0.0500,0.5600,-0.0100]\tmax=[0.0800,0.9000,0.0200]',
    'Anterior temporal branch.r\ttris=4249\tverts=2100\tmin=[-0.0681,1.5911,-0.0200]\tmax=[-0.0462,1.6276,0.0200]',
    '?x.r\ttris=1534\tverts=767\tmin=[-0.0059,1.5665,-0.0100]\tmax=[-0.0004,1.5750,0.0000]',
    'Artery of pterygoid canal.r\ttris=300\tverts=150\tmin=[-0.0300,1.5700,0.0000]\tmax=[-0.0100,1.5800,0.0200]',
    'Orphan crossed artery.r\ttris=300\tverts=150\tmin=[-0.0300,1.5700,0.0000]\tmax=[0.0400,1.5800,0.0200]',
    '[GROUP] Aorta.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Abdominal aorta\ttris=1000\tverts=500\tmin=[-0.0038,1.0286,-0.0400]\tmax=[0.0191,1.2106,-0.0100]',
    'Coeliac trunk\ttris=236\tverts=118\tmin=[0.0029,1.1350,-0.0300]\tmax=[0.0139,1.1600,-0.0100]',
    '[GROUP] Heart.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Left ventricle\ttris=9122\tverts=4561\tmin=[0.0025,1.2367,0.0100]\tmax=[0.0823,1.3263,0.0800]',
    '[GROUP] Union of brachiocephalic veins.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Femoral vein.r\ttris=1600\tverts=800\tmin=[-0.0800,0.5700,-0.0100]\tmax=[-0.0400,0.8900,0.0200]',
    'Femoral vein.l\ttris=1600\tverts=800\tmin=[0.0400,0.5700,-0.0100]\tmax=[0.0800,0.8900,0.0200]',
    '[GROUP] Confluence of sinuses.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Superior sagittal sinus\ttris=2200\tverts=1100\tmin=[-0.0020,1.5805,-0.0900]\tmax=[0.0020,1.7015,0.0800]',
  ].join('\n');
}

describe('M20b proposal generator pure logic (scripts/assets/propose.mjs)', () => {
  it('restricts ALLOWED_KINDS to exact schema.ts KINDS', () => {
    expect([...ALLOWED_KINDS]).toEqual([...KINDS]);
  });

  it('maps suffixes .r/.l to right/left and validates against world-space X bounds', () => {
    const rightOk = classifySide('Femur.r', [-0.148, 0.43, -0.059], [-0.032, 0.884, 0.019]);
    expect(rightOk.side).toBe('right');
    expect(rightOk.reviewReason).toBeNull();

    const leftOk = classifySide('Femur.l', [0.032, 0.43, -0.059], [0.148, 0.884, 0.019]);
    expect(leftOk.side).toBe('left');
    expect(leftOk.reviewReason).toBeNull();

    // Small midline suture overlap (< 15 mm) on correct side is accepted
    const parietalRight = classifySide('Parietal bone.r', [-0.0744, 1.6, -0.05], [0.0056, 1.7, 0.03]);
    expect(parietalRight.side).toBe('right');
    expect(parietalRight.reviewReason).toBeNull();
  });

  it('sends suffix/geometry mismatches to the review list', () => {
    // .r suffix sitting on +X
    const flipped = classifySide('Vagus nerve (X).r', [-0.029, 1.105, -0.03], [0.0698, 1.576, 0.02]);
    expect(flipped.side).toBeNull();
    expect(flipped.reviewReason).toBe('side_geometry_mismatch');

    // .l suffix intruding far into -X
    const crossedLeft = classifySide('Common iliac vein.l', [-0.0171, 0.977, -0.02], [0.0241, 1.032, 0.01]);
    expect(crossedLeft.side).toBeNull();
    expect(crossedLeft.reviewReason).toBe('side_geometry_mismatch');
  });

  it('classifies centered unsuffixed nodes as midline and flags one-sided or non-leading lateral-named unsuffixed nodes', () => {
    const sternum = classifySide('Manubrium of sternum', [-0.0287, 1.3499, 0.032], [0.0284, 1.4039, 0.084]);
    expect(sternum.side).toBe('midline');
    expect(sternum.sideBy).toBe('midline');
    expect(sternum.reviewReason).toBeNull();

    const oneSided = classifySide('Coeliac trunk', [0.0029, 1.135, -0.03], [0.0139, 1.16, -0.01]);
    expect(oneSided.side).toBeNull();
    expect(oneSided.reviewReason).toBe('unsuffixed_one_sided');

    const namedLateral = classifySide(
      'Superior lobar artery of right lung',
      [-0.0238, 1.33, -0.02],
      [0.0131, 1.355, 0.02],
    );
    expect(namedLateral.side).toBeNull();
    expect(namedLateral.reviewReason).toBe('unsuffixed_named_lateral');
  });

  // Decision 1: Unsuffixed twin of a sided node
  it('assigns side from geometry (sideBy: geometry_twin) when an unsuffixed one-sided node has an opposite-suffix twin in the same file', () => {
    const twinResult = classifySide(
      'Iliocostalis colli muscle',
      [0.0245, 1.3155, -0.07],
      [0.0749, 1.4919, -0.03],
      new Set(['Iliocostalis colli muscle', 'Iliocostalis colli muscle.r']),
    );
    expect(twinResult).toMatchObject({
      side: 'left',
      sideBy: 'geometry_twin',
      reviewReason: null,
    });

    const rightTwin = classifySide(
      'Cochlear nerve',
      [-0.0405, 1.578, -0.01],
      [-0.0188, 1.583, 0.0],
      new Set(['Cochlear nerve', 'Cochlear nerve.l']),
    );
    expect(rightTwin).toMatchObject({
      side: 'right',
      sideBy: 'geometry_twin',
      reviewReason: null,
    });

    // Without an opposite-suffix twin in the same file, stays in review
    const noTwin = classifySide(
      'Coeliac trunk',
      [0.0029, 1.135, -0.03],
      [0.0139, 1.16, -0.01],
      new Set(['Coeliac trunk']),
    );
    expect(noTwin.side).toBeNull();
    expect(noTwin.reviewReason).toBe('unsuffixed_one_sided');

    // End-to-end check across all four known geometry_twin cases
    const inv = buildMinimalInventory({
      'MuscularSystem100.fbx': [
        '[GROUP] Iliocostalis muscles.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Iliocostalis colli muscle.r\ttris=2050\tverts=1025\tmin=[-0.0749,1.3155,-0.0700]\tmax=[-0.0245,1.4919,-0.0300]',
        'Iliocostalis colli muscle\ttris=2050\tverts=1025\tmin=[0.0245,1.3155,-0.0700]\tmax=[0.0749,1.4919,-0.0300]',
      ],
      'NervousSystem100.fbx': [
        '[GROUP] Mandibular nerve.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Cochlear nerve.l\ttris=1758\tverts=879\tmin=[0.0188,1.5780,-0.0100]\tmax=[0.0405,1.5830,0.0000]',
        'Cochlear nerve\ttris=1758\tverts=879\tmin=[-0.0405,1.5780,-0.0100]\tmax=[-0.0188,1.5830,0.0000]',
        '[GROUP] Sacral plexus.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Common plantar digital branches of medial plantar nerve.l\ttris=1728\tverts=864\tmin=[0.0596,0.0140,-0.0200]\tmax=[0.0984,0.0310,0.0200]',
        'Common plantar digital branches of medial plantar nerve\ttris=1728\tverts=864\tmin=[-0.0984,0.0140,-0.0200]\tmax=[-0.0596,0.0310,0.0200]',
      ],
      'CardioVascular41.fbx': [
        '[GROUP] Systemic arteries.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Descending branch of lateral circumflex femoral artery.l\ttris=944\tverts=472\tmin=[0.0779,0.5010,-0.0100]\tmax=[0.1267,0.8330,0.0200]',
        'Descending branch of lateral circumflex femoral artery\ttris=944\tverts=472\tmin=[-0.1267,0.5010,-0.0100]\tmax=[-0.0779,0.8330,0.0200]',
      ],
    });
    const res = generateProposals({ inventoryText: inv, existingConfig: realUpperLimbConfig });
    const twins = res.proposed.filter((p) => p.entry.sideBy === 'geometry_twin');
    expect(twins.map((p) => `${p.entry.structureId}:${p.entry.side}`).sort()).toEqual([
      'cochlear_nerve_right:right',
      'common_plantar_digital_branches_of_medial_plantar_nerve_right:right',
      'descending_branch_of_lateral_circumflex_femoral_artery_right:right',
      'iliocostalis_colli_left:left',
    ]);
    expect(res.unpaired).toHaveLength(0);
  });

  // Decision 2: Suffixed node that crosses the midline
  it('trusts suffix (sideBy: suffix_crosses_midline) when a midline-crossing suffixed node has an opposite-suffix partner in the same file, else leaves it in review', () => {
    const vagusWithPartner = classifySide(
      'Vagus nerve (X).r',
      [-0.029, 1.105, -0.03],
      [0.0698, 1.576, 0.02],
      new Set(['Vagus nerve (X).r', 'Vagus nerve (X).l']),
    );
    expect(vagusWithPartner).toMatchObject({
      side: 'right',
      sideBy: 'suffix_crosses_midline',
      reviewReason: null,
    });

    const iliacWithPartner = classifySide(
      'Common iliac vein.l',
      [-0.0171, 0.977, -0.02],
      [0.0241, 1.032, 0.01],
      new Set(['Common iliac vein.l', 'Common iliac vein.r']),
    );
    expect(iliacWithPartner).toMatchObject({
      side: 'left',
      sideBy: 'suffix_crosses_midline',
      reviewReason: null,
    });

    // Without opposite-suffix partner -> stays in review
    const vagusWithoutPartner = classifySide(
      'Vagus nerve (X).r',
      [-0.029, 1.105, -0.03],
      [0.0698, 1.576, 0.02],
      new Set(['Vagus nerve (X).r']),
    );
    expect(vagusWithoutPartner.side).toBeNull();
    expect(vagusWithoutPartner.reviewReason).toBe('side_geometry_mismatch');

    // Purely on the wrong side (does not cross X=0) -> stays in review even with partner
    const completelyWrongSide = classifySide(
      'Femoral artery.r',
      [0.05, 0.56, -0.01],
      [0.08, 0.9, 0.02],
      new Set(['Femoral artery.r', 'Femoral artery.l']),
    );
    expect(completelyWrongSide.side).toBeNull();
    expect(completelyWrongSide.reviewReason).toBe('side_geometry_mismatch');
  });

  // Decision 3: Side words inside names
  it('strips leading Left/Right and uses it as side when bounding-box centre agrees, and leaves disagreements in review', () => {
    // Midline-crossing vessels whose centre agrees with leading Left/Right
    const rightRenal = classifySide('Right renal artery', [-0.0321, 1.1037, -0.03], [0.0098, 1.1235, 0.01]);
    expect(rightRenal).toMatchObject({
      side: 'right',
      sideBy: 'name_prefix',
      stripLeadingSide: true,
      reviewReason: null,
    });

    const leftRenalVein = classifySide('Left renal vein', [-0.0127, 1.099, -0.02], [0.0278, 1.113, 0.01]);
    expect(leftRenalVein).toMatchObject({
      side: 'left',
      sideBy: 'name_prefix',
      stripLeadingSide: true,
      reviewReason: null,
    });

    // Name and centre disagree -> stays in review
    const rightCoronary = classifySide('Right coronary artery', [-0.0226, 1.24, 0.0], [0.058, 1.334, 0.05]);
    expect(rightCoronary.side).toBeNull();
    expect(rightCoronary.reviewReason).toBe('unsuffixed_named_lateral');

    // A mirrored vessel whose name and bounding-box centre disagree is never assigned a side
    const misplacedRenal = classifySide('Right renal artery', [-0.01, 1.0, 0], [0.06, 1.1, 0.02]);
    expect(misplacedRenal.side).toBeNull();
    expect(misplacedRenal.reviewReason).toBe('side_name_geometry_mismatch');

    // End-to-end pairing: Right testicular artery.r + Left testicular artery -> concept testicular_artery
    const inv = buildMinimalInventory({
      'CardioVascular41.fbx': [
        '[GROUP] Aorta.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Right testicular artery.r\ttris=3660\tverts=1830\tmin=[-0.0671,0.7280,-0.0200]\tmax=[0.0052,1.0850,0.0300]',
        'Left testicular artery\ttris=3660\tverts=1830\tmin=[0.0120,0.7280,-0.0200]\tmax=[0.0671,1.0850,0.0300]',
        'Right renal artery\ttris=354\tverts=177\tmin=[-0.0321,1.1037,-0.0300]\tmax=[0.0098,1.1235,0.0100]',
        'Left renal artery\ttris=118\tverts=59\tmin=[0.0050,1.1120,-0.0300]\tmax=[0.0325,1.1220,0.0100]',
        '[GROUP] Arteries of heart.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Right coronary artery\ttris=11098\tverts=5549\tmin=[-0.0226,1.2400,0.0000]\tmax=[0.0580,1.3340,0.0500]',
      ],
    });
    const res = generateProposals({ inventoryText: inv, existingConfig: realUpperLimbConfig });
    const ids = res.proposed.map((p) => `${p.entry.conceptId}:${p.entry.structureId}`).sort();
    expect(ids).toEqual([
      'renal_artery:renal_artery_left',
      'renal_artery:renal_artery_right',
      'testicular_artery:testicular_artery_left',
      'testicular_artery:testicular_artery_right',
    ]);
    expect(res.unpaired).toHaveLength(0);
    expect(res.review.map((r) => `${r.nodeName}:${r.reason}`)).toEqual([
      'Right coronary artery:unsuffixed_named_lateral',
    ]);
  });

  // Decision 4: Spelling variants of one concept via explicit alias table
  it('merges explicit spelling variants via CONCEPT_ID_ALIASES without fuzzy matching', () => {
    expect(CONCEPT_ID_ALIASES.insular_branches_of_middle_cerebral_artery_m2_segment).toBe(
      'insular_branches_of_middle_cerebral_artery_m2',
    );
    expect(toConceptId('Insular branches of middle cerebral artery (M2).r')).toBe(
      'insular_branches_of_middle_cerebral_artery_m2',
    );
    expect(toConceptId('Insular branches of middle cerebral artery (M2-segment).l')).toBe(
      'insular_branches_of_middle_cerebral_artery_m2',
    );
    // Unlisted variant is NOT fuzzy-matched
    expect(toConceptId('Insular branches of middle cerebral artery (M3-segment).l')).toBe(
      'insular_branches_of_middle_cerebral_artery_m3_segment',
    );

    const inv = buildMinimalInventory({
      'CardioVascular41.fbx': [
        '[GROUP] Systemic arteries.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Insular branches of middle cerebral artery (M2).r\ttris=2000\tverts=1000\tmin=[-0.0450,1.6000,-0.0100]\tmax=[-0.0300,1.6200,0.0200]',
        'Insular branches of middle cerebral artery (M2-segment).l\ttris=2000\tverts=1000\tmin=[0.0300,1.6000,-0.0100]\tmax=[0.0450,1.6200,0.0200]',
      ],
    });
    const res = generateProposals({ inventoryText: inv, existingConfig: realUpperLimbConfig });
    expect(res.proposed.map((p) => p.entry.structureId).sort()).toEqual([
      'insular_branches_of_middle_cerebral_artery_m2_left',
      'insular_branches_of_middle_cerebral_artery_m2_right',
    ]);
    expect(res.unpaired).toHaveLength(0);
  });

  // Decision 5: Drop trailing _muscle/_muscles (unless collision) and trailing nerve numerals
  it('drops trailing _muscle/_muscles from muscle ids unless colliding, and drops cranial nerve numerals', () => {
    expect(toConceptId('Rectus femoris muscle.l', { kind: 'muscle', stripMuscleSuffix: true })).toBe(
      'rectus_femoris',
    );
    expect(toConceptId('External intercostal muscles.r', { kind: 'muscle', stripMuscleSuffix: true })).toBe(
      'external_intercostal',
    );
    // Non-muscle keeps _muscle
    expect(
      toConceptId('Intermediate tendon of digastric muscle.l', { kind: 'tendon', stripMuscleSuffix: true }),
    ).toBe('intermediate_tendon_of_digastric_muscle');

    // Nerve Roman numerals dropped
    expect(toConceptId('Vagus nerve (X).r', { kind: 'nerve' })).toBe('vagus_nerve');
    expect(toConceptId('Olfactory nerve (I).l', { kind: 'nerve' })).toBe('olfactory_nerve');
    expect(toConceptId('Hypoglossal nerve (XII).r', { kind: 'nerve' })).toBe('hypoglossal_nerve');

    // Collision guard: if stripping _muscle would collide with another structure, keep _muscle and list it
    const inv = buildMinimalInventory({
      'SkeletalSystem100.fbx': [
        '[GROUP] Bones of free part of lower limb.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Popliteus.l\ttris=500\tverts=250\tmin=[0.0400,0.4200,-0.0200]\tmax=[0.0600,0.4500,0.0100]',
      ],
      'MuscularSystem100.fbx': [
        '[GROUP] Deep part of posterior compartment of leg.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Popliteus muscle.l\ttris=1000\tverts=500\tmin=[0.0400,0.4000,-0.0300]\tmax=[0.0700,0.4400,-0.0100]',
        'Popliteus muscle.r\ttris=1000\tverts=500\tmin=[-0.0700,0.4000,-0.0300]\tmax=[-0.0400,0.4400,-0.0100]',
        'Tibialis posterior muscle.l\ttris=1200\tverts=600\tmin=[0.0400,0.1000,-0.0300]\tmax=[0.0700,0.3800,0.0000]',
      ],
      'NervousSystem100.fbx': [
        '[GROUP] Cranial nerves.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Vagus nerve (X).l\ttris=40000\tverts=20000\tmin=[0.0050,1.1050,-0.0300]\tmax=[0.0450,1.5760,0.0200]',
      ],
    });
    const res = generateProposals({ inventoryText: inv, existingConfig: realUpperLimbConfig });
    const ids = res.proposed.map((p) => p.entry.structureId).sort();
    expect(ids).toContain('popliteus_left'); // bone
    expect(ids).toContain('popliteus_muscle_left'); // muscle kept _muscle due to collision
    expect(ids).toContain('popliteus_muscle_right'); // kept consistent across pair
    expect(ids).toContain('tibialis_posterior_left'); // no collision -> stripped
    expect(ids).toContain('vagus_nerve_left'); // numeral dropped
    expect(res.preservedMuscleSuffixes.map((x) => `${x.keptConceptId}_${x.side}`)).toEqual([
      'popliteus_muscle_left',
      'popliteus_muscle_right',
    ]);
    expect(renderReviewMarkdown(res)).toContain('`popliteus_muscle`');
  });

  // Decision 6: Coverings moved to deferred.json with covering_structure; tendons/ligaments/aponeuroses stay
  it('defers fasciae, bursae, tendon sheaths, retinacula and intermuscular septa while keeping tendons, ligaments and aponeuroses', () => {
    expect(getDeferralReason('MuscularSystem100.fbx', 'Fascia lata.l', 'Fasciae of lower limb.g', 'other')).toMatchObject({
      reason: 'covering_structure',
    });
    expect(getDeferralReason('MuscularSystem100.fbx', 'Plantar aponeurosis.l', 'Fasciae of lower limb.g', 'tendon')).toBeNull();
    expect(getDeferralReason('MuscularSystem100.fbx', 'Tensor fasciae latae.l', 'Superficial gluteal muscles.g', 'muscle')).toBeNull();

    const inv = buildMinimalInventory({
      'MuscularSystem100.fbx': [
        '[GROUP] Fasciae of lower limb.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Fascia lata.l\ttris=3500\tverts=1750\tmin=[0.0500,0.4800,-0.0600]\tmax=[0.1400,0.9200,0.0600]',
        'Flexor retinaculum of ankle.l\ttris=400\tverts=200\tmin=[0.0400,0.0400,-0.0300]\tmax=[0.0700,0.0800,0.0100]',
        'Lateral femoral intermuscular septum.l\ttris=600\tverts=300\tmin=[0.0800,0.4800,-0.0300]\tmax=[0.1200,0.8500,0.0100]',
        'Plantar aponeurosis.l\ttris=800\tverts=400\tmin=[0.0500,0.0100,-0.0500]\tmax=[0.1000,0.0300,0.0500]',
        'Superficial transverse metatarsal ligament.l\ttris=200\tverts=100\tmin=[0.0500,0.0100,0.0400]\tmax=[0.1100,0.0250,0.0600]',
        '[GROUP] Bursae of lower limb.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Suprapatellar bursa.l\ttris=500\tverts=250\tmin=[0.0600,0.4800,0.0200]\tmax=[0.0900,0.5200,0.0400]',
        'Intermuscular gluteal bursae.l\ttris=500\tverts=250\tmin=[0.0900,0.8200,-0.0900]\tmax=[0.1300,0.8600,-0.0500]',
        '[GROUP] Anterior tarsal tendon sheaths.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Tendon sheath of tibialis anterior.l\ttris=600\tverts=300\tmin=[0.0500,0.0400,0.0000]\tmax=[0.0800,0.1200,0.0300]',
        '[GROUP] Superficial gluteal muscles.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Tensor fasciae latae.l\ttris=1500\tverts=750\tmin=[0.1100,0.7500,-0.0100]\tmax=[0.1500,0.9400,0.0400]',
        '[GROUP] Superficial part of posterior compartment of leg.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Calcaneal tendon.l\ttris=900\tverts=450\tmin=[0.0500,0.0400,-0.0700]\tmax=[0.0800,0.2000,-0.0400]',
      ],
    });
    const res = generateProposals({ inventoryText: inv, existingConfig: realUpperLimbConfig });
    expect(res.accounting.balanced).toBe(true);
    expect(res.accounting.deferredCount).toBe(6);
    expect(res.accounting.deferredByReason.covering_structure).toBe(6);
    expect(res.deferred.map((d) => d.nodeName).sort()).toEqual([
      'Fascia lata.l',
      'Flexor retinaculum of ankle.l',
      'Intermuscular gluteal bursae.l',
      'Lateral femoral intermuscular septum.l',
      'Suprapatellar bursa.l',
      'Tendon sheath of tibialis anterior.l',
    ]);
    expect(res.proposed.map((p) => p.entry.conceptId).sort()).toEqual([
      'calcaneal_tendon',
      'plantar_aponeurosis',
      'superficial_transverse_metatarsal_ligament',
      'tensor_fasciae_latae',
    ]);
  });

  // Decision 7: Brain, spinal cord tracts, eye and ear parts -> deferred.json (cns_detail); nerves stay
  it('defers brain, spinal cord tracts, eye and ear parts as cns_detail while keeping peripheral and cranial nerves', () => {
    const inv = buildMinimalInventory({
      'NervousSystem100.fbx': [
        '[GROUP] Frontal lobe.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Precentral gyrus.l\ttris=8000\tverts=4000\tmin=[0.0050,1.6100,-0.0300]\tmax=[0.0600,1.6900,0.0200]',
        '[GROUP] Posterior funiculus.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Gracile fasciculus\ttris=12000\tverts=6000\tmin=[-0.0040,1.0500,-0.0550]\tmax=[0.0040,1.5400,-0.0450]',
        '[GROUP] Cranial dura.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Falx cerebri\ttris=4000\tverts=2000\tmin=[-0.0020,1.5900,-0.0800]\tmax=[0.0020,1.7000,0.0700]',
        '[GROUP] Eyeball.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Cornea.l\ttris=2000\tverts=1000\tmin=[0.0200,1.5800,0.0700]\tmax=[0.0400,1.6000,0.0850]',
        '[GROUP] Accessory visual structures.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Suspensory ligament of eyeball.l\ttris=500\tverts=250\tmin=[0.0200,1.5750,0.0600]\tmax=[0.0400,1.5950,0.0750]',
        '[GROUP] Middle ear.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Tympanic membrane.l\ttris=800\tverts=400\tmin=[0.0450,1.5750,-0.0150]\tmax=[0.0550,1.5850,-0.0050]',
        '[GROUP] Cranial nerves.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Vagus nerve (X).l\ttris=40000\tverts=20000\tmin=[0.0050,1.1050,-0.0300]\tmax=[0.0450,1.5760,0.0200]',
        '[GROUP] Branches of posterior part of lumbar plexus.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Femoral nerve.l\ttris=5000\tverts=2500\tmin=[0.0500,0.5500,-0.0100]\tmax=[0.0900,0.9500,0.0300]',
        '[GROUP] Internal ear.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
        'Cochlea.l\ttris=6168\tverts=3084\tmin=[0.0360,1.5760,-0.0100]\tmax=[0.0430,1.5840,-0.0050]',
      ],
    });
    const res = generateProposals({ inventoryText: inv, existingConfig: realUpperLimbConfig });
    expect(res.accounting.balanced).toBe(true);
    expect(res.accounting.deferredByReason.cns_detail).toBe(6);
    expect(res.proposed.map((p) => p.entry.structureId).sort()).toEqual([
      'femoral_nerve_left',
      'vagus_nerve_left',
    ]);
    // Inner ear stays in license review (not silently deferred)
    expect(res.review.map((r) => `${r.nodeName}:${r.reason}`)).toEqual([
      'Cochlea.l:sense_organ_license_review',
    ]);
  });

  it('recognizes all real non-anatomy excluded suffixes (.j/.i/.t and .o*/.e*)', () => {
    expect(getExcludedSuffixReason('Axial skeleton.j')).toBe('excluded_callout_suffix');
    expect(getExcludedSuffixReason('Petrous part of temporal bone.i')).toBe('excluded_callout_suffix');
    expect(getExcludedSuffixReason('Upper eyelid.t')).toBe('excluded_callout_suffix');

    expect(getExcludedSuffixReason('Procerus muscle.ol')).toBe('excluded_attachment_suffix');
    expect(getExcludedSuffixReason('Frontalis muscle.or')).toBe('excluded_attachment_suffix');
    expect(getExcludedSuffixReason('Sternocleidomastoid muscle.er')).toBe('excluded_attachment_suffix');
    expect(getExcludedSuffixReason('Temporalis muscle.o4l')).toBe('excluded_attachment_suffix');
    expect(getExcludedSuffixReason('Longissimus thoracis muscle.e26r')).toBe('excluded_attachment_suffix');

    expect(getExcludedSuffixReason('Femur.r')).toBeNull();
    expect(getExcludedSuffixReason('Sternum')).toBeNull();
  });

  it('classifies CardioVascular arteries vs veins explicitly and sends heart parts and unclear names to review', () => {
    expect(classifySystemAndKind('CardioVascular41.fbx', 'Femoral artery.r', 'Systemic arteries.g')).toMatchObject({
      systems: ['arterial'],
      kind: 'artery',
      reviewReason: null,
    });
    expect(classifySystemAndKind('CardioVascular41.fbx', 'Abdominal aorta', 'Aorta.g')).toMatchObject({
      systems: ['arterial'],
      kind: 'artery',
      reviewReason: null,
    });
    expect(classifySystemAndKind('CardioVascular41.fbx', 'Brachiocephalic trunk', 'Aorta.g')).toMatchObject({
      systems: ['arterial'],
      kind: 'artery',
      reviewReason: null,
    });

    expect(
      classifySystemAndKind('CardioVascular41.fbx', 'Great saphenous vein.l', 'Union of brachiocephalic veins.g'),
    ).toMatchObject({
      systems: ['venous'],
      kind: 'vein',
      reviewReason: null,
    });
    expect(
      classifySystemAndKind('CardioVascular41.fbx', 'Superior sagittal sinus', 'Confluence of sinuses.g'),
    ).toMatchObject({
      systems: ['venous'],
      kind: 'vein',
      reviewReason: null,
    });
    expect(
      classifySystemAndKind('CardioVascular41.fbx', 'Superior vena cava', 'Systemic veins.g'),
    ).toMatchObject({
      systems: ['venous'],
      kind: 'vein',
      reviewReason: null,
    });

    // Heart parts -> review
    expect(classifySystemAndKind('CardioVascular41.fbx', 'Left ventricle', 'Heart.g')).toMatchObject({
      systems: null,
      kind: null,
      reviewReason: 'heart_part',
    });
    expect(
      classifySystemAndKind('CardioVascular41.fbx', 'Left coronary leaflet', 'Aortic valve.g'),
    ).toMatchObject({
      systems: null,
      kind: null,
      reviewReason: 'heart_part',
    });

    // Unclear vessel name -> review
    expect(
      classifySystemAndKind('CardioVascular41.fbx', 'Anterior temporal branch.r', 'Systemic arteries.g'),
    ).toMatchObject({
      systems: null,
      kind: null,
      reviewReason: 'unclear_cardiovascular_type',
    });
  });

  it('assigns regions via group -> name -> bbox and routes ambiguous nodes to review', () => {
    const byGroup = classifyRegion({
      name: 'Femur.r',
      group: 'Bones of free part of lower limb.g',
      min: [-0.148, 0.43, -0.059],
      max: [-0.032, 0.884, 0.019],
    });
    expect(byGroup).toMatchObject({ region: 'lower_limb', regionBy: 'group', reviewReason: null });

    const byName = classifyRegion({
      name: 'Femoral artery.r',
      group: 'Systemic arteries.g',
      min: [-0.08, 0.56, -0.01],
      max: [-0.05, 0.9, 0.02],
    });
    expect(byName).toMatchObject({ region: 'lower_limb', regionBy: 'name', reviewReason: null });

    const byBbox = classifyRegion({
      name: 'Artery of pterygoid canal.r',
      group: 'Systemic arteries.g',
      min: [-0.03, 1.57, 0.0],
      max: [-0.01, 1.58, 0.02],
    });
    expect(byBbox).toMatchObject({ region: 'head_neck', regionBy: 'bbox', reviewReason: null });

    // Multi-region vertical straddler -> review
    const ambiguousBbox = classifyRegion({
      name: 'Sympathetic trunk.l',
      group: 'Thoracolumbar part of autonomic division.g',
      min: [0.0046, 1.1331, -0.06],
      max: [0.0248, 1.5041, -0.03],
    });
    expect(ambiguousBbox.region).toBeNull();
    expect(ambiguousBbox.reviewReason).toBe('ambiguous_region_bbox');

    // Conflicting region tokens in name -> review
    const ambiguousName = classifyRegion({
      name: 'Thoracic femoral anastomotic vessel.r',
      group: 'Systemic arteries.g',
      min: [-0.05, 1.1, -0.01],
      max: [-0.03, 1.15, 0.01],
    });
    expect(ambiguousName.region).toBeNull();
    expect(ambiguousName.reviewReason).toBe('ambiguous_region_name');
  });

  it('produces exact 4-category accounting, validates with real upper-limb.config.json, groups review sections, and is byte-deterministic', () => {
    const inventoryText = buildSyntheticInventory();
    const runA = generateProposals({ inventoryText, existingConfig: realUpperLimbConfig });
    const runB = generateProposals({ inventoryText, existingConfig: realUpperLimbConfig });

    // Exact 4-category accounting balance: proposed + deferred + skipped + review = total
    expect(runA.accounting.totalMeshNodes).toBe(39);
    expect(runA.accounting.balanced).toBe(true);
    expect(
      runA.accounting.proposedCount +
        runA.accounting.deferredCount +
        runA.accounting.skippedCount +
        runA.accounting.reviewCount,
    ).toBe(runA.accounting.totalMeshNodes);

    // Deferred breakdown (1 covering + 3 CNS detail)
    expect(runA.accounting.deferredByReason.covering_structure).toBe(1);
    expect(runA.accounting.deferredByReason.cns_detail).toBe(3);

    // Existing upper-limb nodes skipped; unconfigured upper-limb nodes routed to review
    expect(runA.accounting.skippedByReason.already_in_upper_limb_config).toBe(2);
    expect(runA.accounting.skippedByReason.excluded_callout_suffix).toBe(2);
    expect(runA.accounting.skippedByReason.excluded_attachment_suffix).toBe(2);
    expect(runA.accounting.reviewByReason.upper_limb_not_in_config).toBe(1);
    expect(runA.accounting.reviewByReason.side_geometry_mismatch).toBe(1);
    expect(runA.accounting.reviewByReason.unsuffixed_one_sided).toBe(1);
    expect(runA.accounting.reviewByReason.heart_part).toBe(1);
    expect(runA.accounting.reviewByReason.unclear_cardiovascular_type).toBe(1);
    expect(runA.accounting.reviewByReason.malformed_node_name).toBe(1);
    expect(runA.accounting.reviewByReason.ambiguous_region_bbox).toBe(1);
    expect(runA.accounting.reviewByReason.sense_organ_license_review).toBe(1);

    // Decision 1 & 2 sideBy methods recorded in synthetic run
    expect(runA.accounting.proposedBySideMethod.geometry_twin).toBe(1);
    expect(runA.accounting.proposedBySideMethod.suffix_crosses_midline).toBe(1);

    // Every proposed config + real upper-limb.config.json passes validateAndPlanConfigs
    const entries = [
      { fileName: 'upper-limb.config.json', config: realUpperLimbConfig },
      ...runA.regionConfigs.map((rc) => ({ fileName: rc.fileName, config: rc.config })),
    ];
    const plan = validateAndPlanConfigs(entries, validSystemIds);
    expect(plan.configs).toHaveLength(7);
    expect(plan.allStructures.length).toBe(
      realUpperLimbConfig.structures.length + runA.accounting.proposedCount,
    );

    // Proposal filenames never end in .config.json
    for (const rc of runA.regionConfigs) {
      expect(rc.fileName.endsWith('.config.json')).toBe(false);
      expect(rc.fileName.endsWith('.proposed.json')).toBe(true);
    }

    // Decision 8 & 9 headings appear in review.md
    const mdA = renderReviewMarkdown(runA);
    expect(mdA).toContain('## Likely Multi-Part Muscle Merges (For Later Decision)');
    expect(mdA).toContain('`biceps_femoris`');
    expect(mdA).toContain('### Unpaired One-Sided Vessels and Viscera');
    expect(mdA).toContain('### Upper-Limb Structures Not in Upper-Limb Config');
    expect(mdA).toContain('### Other Review Items');

    // Strict determinism: identical JSON, deferred.json, and review.md across repeated runs
    expect(JSON.stringify(runA.regionConfigs)).toBe(JSON.stringify(runB.regionConfigs));
    expect(JSON.stringify(runA.deferredOutput)).toBe(JSON.stringify(runB.deferredOutput));
    expect(mdA).toBe(renderReviewMarkdown(runB));
  });

  it('does not pair vessels whose left and right versions are different structures', async () => {
    const { extractLeadingSideWord } = await import('../../scripts/assets/propose.mjs');
    for (const name of ['Left colic artery', 'Right colic vein', 'Left gastric artery', 'Right gastro-omental vein', 'Left coronary artery']) {
      expect(extractLeadingSideWord(name), name).toBeNull();
    }
    expect(extractLeadingSideWord('Right renal artery')).toEqual({ side: 'right', strippedName: 'renal artery' });
    expect(extractLeadingSideWord('Right testicular artery.r')).toEqual({ side: 'right', strippedName: 'testicular artery' });
  });
});
