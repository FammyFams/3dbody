import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { KINDS } from '@/lib/anatomy/schema';
import { loadValidSystemIds, validateAndPlanConfigs } from '../../scripts/assets/config.mjs';
import {
  ALLOWED_KINDS,
  classifyRegion,
  classifySide,
  classifySystemAndKind,
  generateProposals,
  getExcludedSuffixReason,
  renderReviewMarkdown,
} from '../../scripts/assets/propose.mjs';

const validSystemIds = loadValidSystemIds(resolve(process.cwd(), 'src/data/systems.json'));
const realUpperLimbConfig = JSON.parse(
  readFileSync(resolve(process.cwd(), 'scripts/assets/upper-limb.config.json'), 'utf8'),
);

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
    'FILE: MuscularSystem100.fbx (nodes=8, meshNodes=6)',
    '================================================================',
    '[GROUP] RootNode\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    '[GROUP] Anterior compartment of thigh.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Rectus femoris muscle.r\ttris=4000\tverts=2000\tmin=[-0.1200,0.4800,0.0050]\tmax=[-0.0500,0.8700,0.0600]',
    'Rectus femoris muscle.l\ttris=4000\tverts=2000\tmin=[0.0500,0.4800,0.0050]\tmax=[0.1200,0.8700,0.0600]',
    '[GROUP] Iliocostalis muscles.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Iliocostalis colli muscle.r\ttris=2050\tverts=1025\tmin=[-0.0749,1.3155,-0.0700]\tmax=[-0.0245,1.4919,-0.0300]',
    'Iliocostalis colli muscle\ttris=2050\tverts=1025\tmin=[0.0245,1.3155,-0.0700]\tmax=[0.0749,1.4919,-0.0300]',
    '[GROUP] Thoracic part of muscular system.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Diaphragm\ttris=8000\tverts=4000\tmin=[-0.1258,1.0423,-0.0800]\tmax=[0.1250,1.2621,0.0800]',
    '[GROUP] Muscles of hand.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Abductor pollicis brevis.r\ttris=624\tverts=312\tmin=[-0.3130,0.8190,0.0200]\tmax=[-0.2720,0.8590,0.0500]',
    '================================================================',
    'FILE: NervousSystem100.fbx (nodes=8, meshNodes=6)',
    '================================================================',
    '[GROUP] RootNode\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    '[GROUP] Mandibular nerve.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Vagus nerve (X).l\ttris=40000\tverts=20000\tmin=[0.0050,1.1050,-0.0300]\tmax=[0.0450,1.5760,0.0200]',
    'Vagus nerve (X).r\ttris=45920\tverts=22000\tmin=[-0.0290,1.1050,-0.0300]\tmax=[0.0698,1.5760,0.0200]',
    '[GROUP] Central structures of spinal cord.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Central canal\ttris=3232\tverts=1616\tmin=[-0.0004,1.0547,-0.0500]\tmax=[0.0001,1.5443,-0.0450]',
    "Central canal'\ttris=576\tverts=288\tmin=[-0.0015,1.5308,-0.0500]\tmax=[0.0015,1.5683,-0.0450]",
    '[GROUP] Thoracolumbar part of autonomic division.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Sympathetic trunk.l\ttris=25329\tverts=12000\tmin=[0.0046,1.1331,-0.0600]\tmax=[0.0248,1.5041,-0.0300]',
    '[GROUP] Internal ear.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Cochlea.l\ttris=6168\tverts=3084\tmin=[0.0360,1.5760,-0.0100]\tmax=[0.0430,1.5840,-0.0050]',
    '================================================================',
    'FILE: CardioVascular41.fbx (nodes=12, meshNodes=10)',
    '================================================================',
    '[GROUP] RootNode\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    '[GROUP] Systemic arteries.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Femoral artery.r\ttris=1800\tverts=900\tmin=[-0.0800,0.5600,-0.0100]\tmax=[-0.0500,0.9000,0.0200]',
    'Femoral artery.l\ttris=1800\tverts=900\tmin=[0.0500,0.5600,-0.0100]\tmax=[0.0800,0.9000,0.0200]',
    'Anterior temporal branch.r\ttris=4249\tverts=2100\tmin=[-0.0681,1.5911,-0.0200]\tmax=[-0.0462,1.6276,0.0200]',
    '?x.r\ttris=1534\tverts=767\tmin=[-0.0059,1.5665,-0.0100]\tmax=[-0.0004,1.5750,0.0000]',
    'Artery of pterygoid canal.r\ttris=300\tverts=150\tmin=[-0.0300,1.5700,0.0000]\tmax=[-0.0100,1.5800,0.0200]',
    '[GROUP] Aorta.g\tt=[0,0,0]\tr=[0,0,0,1]\ts=[1,1,1]',
    'Abdominal aorta\ttris=1000\tverts=500\tmin=[-0.0038,1.0286,-0.0400]\tmax=[0.0191,1.2106,-0.0100]',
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

  it('classifies centered unsuffixed nodes as midline and flags one-sided or lateral-named unsuffixed nodes', () => {
    const sternum = classifySide('Manubrium of sternum', [-0.0287, 1.3499, 0.032], [0.0284, 1.4039, 0.084]);
    expect(sternum.side).toBe('midline');
    expect(sternum.reviewReason).toBeNull();

    const oneSided = classifySide('Iliocostalis colli muscle', [0.0245, 1.3155, -0.07], [0.0749, 1.4919, -0.03]);
    expect(oneSided.side).toBeNull();
    expect(oneSided.reviewReason).toBe('unsuffixed_one_sided');

    const namedLateral = classifySide('Right renal artery', [-0.0321, 1.1037, -0.03], [0.0098, 1.1235, 0.01]);
    expect(namedLateral.side).toBeNull();
    expect(namedLateral.reviewReason).toBe('unsuffixed_named_lateral');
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

  it('produces exact accounting, validates with real upper-limb.config.json, and is byte-deterministic', () => {
    const inventoryText = buildSyntheticInventory();
    const runA = generateProposals({ inventoryText, existingConfig: realUpperLimbConfig });
    const runB = generateProposals({ inventoryText, existingConfig: realUpperLimbConfig });

    // Exact accounting balance
    expect(runA.accounting.totalMeshNodes).toBe(32);
    expect(runA.accounting.balanced).toBe(true);
    expect(
      runA.accounting.proposedCount + runA.accounting.skippedCount + runA.accounting.reviewCount,
    ).toBe(runA.accounting.totalMeshNodes);

    // Existing upper-limb nodes skipped; unconfigured upper-limb nodes routed to review
    expect(runA.accounting.skippedByReason.already_in_upper_limb_config).toBe(2);
    expect(runA.accounting.skippedByReason.excluded_callout_suffix).toBe(2);
    expect(runA.accounting.skippedByReason.excluded_attachment_suffix).toBe(2);
    expect(runA.accounting.reviewByReason.upper_limb_not_in_config).toBe(1);
    expect(runA.accounting.reviewByReason.side_geometry_mismatch).toBe(1);
    expect(runA.accounting.reviewByReason.unsuffixed_one_sided).toBe(1);
    expect(runA.accounting.reviewByReason.duplicate_structure_id).toBe(2);
    expect(runA.accounting.reviewByReason.heart_part).toBe(1);
    expect(runA.accounting.reviewByReason.unclear_cardiovascular_type).toBe(1);
    expect(runA.accounting.reviewByReason.malformed_node_name).toBe(1);
    expect(runA.accounting.reviewByReason.ambiguous_region_bbox).toBe(1);
    expect(runA.accounting.reviewByReason.sense_organ_license_review).toBe(1);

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

    // Strict determinism: identical JSON and review.md across repeated runs
    expect(JSON.stringify(runA.regionConfigs)).toBe(JSON.stringify(runB.regionConfigs));
    expect(renderReviewMarkdown(runA)).toBe(renderReviewMarkdown(runB));
  });
});
