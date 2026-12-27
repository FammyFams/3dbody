import crypto from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { describe, expect, it } from 'vitest';

import {
  validateAtlas,
  validateBindings,
  type AtlasData,
  type DecodedAssetInventory,
  type DecodedMeshNode,
  type GeometryInventory,
  type RegionProxy,
} from '@/lib/anatomy/index';
import {
  ALLOWED_SIDES,
  loadAndValidateAssetConfigs,
  loadValidSystemIds,
  validateAndPlanConfigs,
} from '../../scripts/assets/config.mjs';

import sourcesJson from '@/data/sources.json';
import conceptsJson from '@/data/concepts.json';
import structuresJson from '@/data/structures.json';
import relationshipsJson from '@/data/relationships.json';
import regionsJson from '@/data/regions.json';
import systemsJson from '@/data/systems.json';
import manifestJson from '@/data/assets-manifest.json';
import bindingsJson from '@/data/mesh-bindings.json';
import regionProxiesJson from '@/data/region-proxies.json';

function transformPoint(
  m: readonly number[],
  x: number,
  y: number,
  z: number,
): [number, number, number] {
  return [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
  ];
}

function buildRealAtlasData(): AtlasData {
  return {
    sources: sourcesJson.sources,
    concepts: conceptsJson.concepts,
    structures: structuresJson.structures,
    relationships: relationshipsJson.relationships,
    regions: regionsJson.regions,
    systems: systemsJson.systems,
    manifest: manifestJson,
    bindings: bindingsJson.bindings,
    regionProxies: regionProxiesJson.regionProxies,
  } as unknown as AtlasData;
}

describe('3D model assets and mesh bindings verification', () => {
  it('validates real AtlasData including regionProxies with zero violations', () => {
    const data = buildRealAtlasData();
    expect(validateAtlas(data)).toEqual([]);
  });

  it('decodes all GLBs in public/models/, verifies SHA-256 digests, passes validateBindings, and confirms bilateral laterality', async () => {
    await MeshoptDecoder.ready;
    const io = new NodeIO()
      .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
      .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

    const data = buildRealAtlasData();
    expect(data.manifest.assets.length).toBeGreaterThanOrEqual(11);

    const inventory: DecodedAssetInventory[] = [];
    const boundsByNodeName = new Map<string, { min: [number, number, number]; max: [number, number, number] }>();

    for (const asset of data.manifest.assets) {
      const absPath = resolve(process.cwd(), 'public', asset.path);
      expect(existsSync(absPath), `Missing GLB file: ${absPath}`).toBe(true);

      const bytes = readFileSync(absPath);
      const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
      expect(sha256).toBe(asset.sha256);
      expect(bytes.byteLength, `${asset.id} size`).toBe(asset.bytes);

      const doc = await io.readBinary(new Uint8Array(bytes));
      const nodes: DecodedMeshNode[] = [];
      const contextNodes: DecodedMeshNode[] = [];
      const proxyNodeNames: string[] = [];

      for (const node of doc.getRoot().listNodes()) {
        const mesh = node.getMesh();
        if (!mesh) continue;
        const name = node.getName();
        if (name.startsWith('region__')) {
          proxyNodeNames.push(name);
          continue;
        }

        const m = node.getWorldMatrix();
        const min: [number, number, number] = [Infinity, Infinity, Infinity];
        const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
        const tmp: [number, number, number] = [0, 0, 0];

        for (const prim of mesh.listPrimitives()) {
          const pos = prim.getAttribute('POSITION');
          if (!pos) continue;
          for (let i = 0; i < pos.getCount(); i += 1) {
            pos.getElement(i, tmp);
            const [wx, wy, wz] = transformPoint(m, tmp[0], tmp[1], tmp[2]);
            if (wx < min[0]) min[0] = wx;
            if (wy < min[1]) min[1] = wy;
            if (wz < min[2]) min[2] = wz;
            if (wx > max[0]) max[0] = wx;
            if (wy > max[1]) max[1] = wy;
            if (wz > max[2]) max[2] = wz;
          }
        }

        const extras = node.getExtras() as { structureId?: string } | undefined;
        const decoded: DecodedMeshNode =
          extras && typeof extras.structureId === 'string'
            ? { nodeName: name, extras: { structureId: extras.structureId }, bounds: { min, max } }
            : { nodeName: name, bounds: { min, max } };

        boundsByNodeName.set(name, { min, max });
        if (name.startsWith('context__')) {
          contextNodes.push(decoded);
        } else {
          nodes.push(decoded);
        }
      }

      inventory.push({
        assetId: asset.id,
        sha256,
        nodes,
        ...(contextNodes.length > 0 ? { contextNodes } : {}),
        ...(proxyNodeNames.length > 0 ? { proxyNodeNames } : {}),
      });
    }

    const issues = validateBindings(data, inventory as GeometryInventory);
    expect(issues).toEqual([]);

    // Laterality sanity checks in glTF frame (+Y up, +Z anterior, -X right, +X left)
    const radiusR = boundsByNodeName.get('s__radius_right__0');
    const radiusL = boundsByNodeName.get('s__radius_left__0');
    const ulnaR = boundsByNodeName.get('s__ulna_right__0');
    const ulnaL = boundsByNodeName.get('s__ulna_left__0');

    expect(radiusR).toBeDefined();
    expect(radiusL).toBeDefined();
    expect(ulnaR).toBeDefined();
    expect(ulnaL).toBeDefined();

    // Right side strictly negative X; left side strictly positive X
    expect(radiusR!.max[0]).toBeLessThan(0);
    expect(radiusL!.min[0]).toBeGreaterThan(0);
    // In anatomical position, radius is lateral to ulna on both sides
    expect(radiusR!.min[0]).toBeLessThan(ulnaR!.min[0]);
    expect(radiusL!.max[0]).toBeGreaterThan(ulnaL!.max[0]);

    // Every right-side mesh sits on -X and every left-side mesh on +X. Only trunk, head
    // and neck vessels may cross the midline (the left renal vein does), and even their centre must be
    // on their own side. The right vagus nerve is the one exception: below the diaphragm it runs on as
    // the posterior vagal trunk, over to the stomach on the left.
    const systemsOf = new Map(data.structures.map((s) => [s.id, s.systems]));
    for (const binding of data.bindings) {
      const b = boundsByNodeName.get(binding.nodeName);
      expect(b, `Missing bounds for ${binding.nodeName}`).toBeDefined();
      if (binding.structureId === 'vagus_nerve_right') {
        expect(b!.min[0], 'the right vagus nerve starts on the right').toBeLessThan(-0.02);
        continue;
      }
      // The sagittal suture zigzags across the midline.
      const tolerance = binding.structureId.startsWith('parietal_bone_') ? 0.01 : 0.005;
      // The two main bronchi meet at the fork of the windpipe, so each reaches a few millimetres over the midline.
      const mayCross =
        binding.structureId.startsWith('main_bronchus_') ||
        (/^(?:thorax|abdomen|pelvis|head_neck)_/.test(binding.assetId) &&
        (systemsOf.get(binding.structureId) ?? []).some((s) => s === 'arterial' || s === 'venous'));
      if (mayCross && (binding.side === 'left' || binding.side === 'right')) {
        const centre = (b!.min[0] + b!.max[0]) / 2;
        expect(centre * (binding.side === 'left' ? 1 : -1), `${binding.nodeName} centre`).toBeGreaterThan(0);
      } else if (binding.side === 'right') {
        expect(b!.max[0], `${binding.nodeName} should sit at X <= 0`).toBeLessThanOrEqual(tolerance);
      } else if (binding.side === 'left') {
        expect(b!.min[0], `${binding.nodeName} should sit at X >= 0`).toBeGreaterThanOrEqual(-tolerance);
      }
    }
  }, 30000);

  it('ships public/models/LICENSE.md with CC BY-SA 4.0 and verbatim BodyParts3D attribution', () => {
    const licensePath = resolve(process.cwd(), 'public/models/LICENSE.md');
    expect(existsSync(licensePath)).toBe(true);
    const text = readFileSync(licensePath, 'utf8');
    expect(text).toContain('CC BY-SA 4.0');
    expect(text).toContain('Z-Anatomy');
    expect(text).toContain(
      'BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International',
    );
    expect(text).toContain('MIT License');
  });
});

describe('region click zones (src/data/region-proxies.json)', () => {
  const all = regionProxiesJson.regionProxies as unknown as readonly RegionProxy[];
  const zones = new Map(all.flatMap((p) => (p.kind === 'capsule' ? [[p.regionId, p] as const] : [])));
  const ellipsoids = new Map(all.flatMap((p) => (p.kind === 'ellipsoid' ? [[p.regionId, p] as const] : [])));

  it('gives every region a zone except the groups that only hold other regions', () => {
    const groups = ['head_and_neck', 'lower_limb_left', 'lower_limb_right', 'trunk', 'upper_limb_left', 'upper_limb_right'];
    const withZone = new Set(all.map((p) => p.regionId));
    expect(regionsJson.regions.map((r) => r.id).filter((id) => !withZone.has(id)).sort()).toEqual(groups);
  });

  it('picks the head and trunk regions a viewer would expect from the front and from behind', () => {
    expect([...ellipsoids.keys()].sort()).toEqual(['abdomen', 'back', 'head', 'pelvis', 'thorax']);
    /** Nearest zone along a straight line through (x, y), looking from +z (front) or -z (behind). */
    const pick = (x: number, y: number, from: 1 | -1) => {
      let best: { id: string; depth: number } | undefined;
      for (const { regionId, center, radii } of ellipsoids.values()) {
        const rest = 1 - ((x - center[0]) / radii[0]) ** 2 - ((y - center[1]) / radii[1]) ** 2;
        if (rest < 0) continue;
        const depth = from * center[2] + radii[2] * Math.sqrt(rest);
        if (!best || depth > best.depth) best = { id: regionId, depth };
      }
      return best?.id;
    };
    const front = [['head', 1.6], ['thorax', 1.4], ['thorax', 1.25], ['abdomen', 1.06], ['pelvis', 0.88]] as const;
    for (const [id, y] of front) expect(pick(0, y, 1), `front at height ${y}`).toBe(id);
    for (const x of [-0.1, 0.1]) expect(pick(x, 1.25, 1)).toBe('thorax');
    for (const y of [1.4, 1.2, 1.02]) expect(pick(0.05, y, -1), `behind at height ${y}`).toBe('back');
    expect(pick(0, 1.6, -1)).toBe('head');
    expect(pick(0, 0.86, -1)).toBe('pelvis');
  });

  it('covers every limb region on both sides, on the correct side, as mirror images', () => {
    for (const region of ['shoulder', 'upper_arm', 'elbow', 'forearm', 'wrist', 'hand', 'hip', 'thigh', 'knee', 'leg', 'ankle', 'foot']) {
      const left = zones.get(`${region}_left`);
      const right = zones.get(`${region}_right`);
      expect(left && right, region).toBeTruthy();
      if (!left || !right) continue;
      expect(Math.min(left.a[0]!, left.b[0]!), `${region} left`).toBeGreaterThan(0);
      expect(Math.max(right.a[0]!, right.b[0]!), `${region} right`).toBeLessThan(0);
      expect(left.radius).toBeCloseTo(right.radius, 2);
    }
  });

  it('gives the neck a zone between the head and the shoulders', () => {
    const neck = zones.get('neck')!;
    expect(neck.side).toBe('midline');
    expect(Math.min(neck.a[1]!, neck.b[1]!)).toBeGreaterThan(1.42);
    expect(Math.max(neck.a[1]!, neck.b[1]!)).toBeLessThan(1.55);
    expect(neck.radius).toBeLessThan(0.08);
  });

  it('stacks the zones of each limb and keeps every joint clear of its neighbours', () => {
    const height = (id: string) => {
      const p = zones.get(id)!;
      return (p.a[1]! + p.b[1]!) / 2;
    };
    const limbs = [
      ['shoulder', 'upper_arm', 'elbow', 'forearm', 'wrist', 'hand'],
      ['hip', 'thigh', 'knee', 'leg', 'ankle', 'foot'],
    ];
    for (const limb of limbs) {
      const order = limb.map((r) => height(`${r}_right`));
      expect(order).toEqual([...order].sort((a, b) => b - a));
    }
    // A segment's round cap must not cover an arm joint's centre, or clicks there miss the joint.
    const reach = (id: string) => {
      const p = zones.get(id)!;
      return { top: Math.max(p.a[1]!, p.b[1]!) + p.radius, bottom: Math.min(p.a[1]!, p.b[1]!) - p.radius };
    };
    expect(reach('upper_arm_right').top).toBeLessThan(height('shoulder_right'));
    expect(reach('upper_arm_right').bottom).toBeGreaterThan(height('elbow_right'));
    expect(reach('forearm_right').top).toBeLessThan(height('elbow_right'));
    expect(reach('forearm_right').bottom).toBeGreaterThan(height('wrist_right'));
    expect(reach('hand_right').top).toBeLessThan(height('wrist_right'));

    // The lower leg's rounded end must not cover the ankle's centre, or clicks there pick the leg.
    const leg = zones.get('leg_right')!;
    expect(Math.min(leg.a[1]!, leg.b[1]!) - leg.radius).toBeGreaterThan(height('ankle_right'));
  });
});

describe('multi-region asset pipeline config discovery and validation (scripts/assets/config.mjs)', () => {
  const validSystemIds = loadValidSystemIds(resolve(process.cwd(), 'src/data/systems.json'));

  const baseRelease = {
    repo: 'Z-Anatomy/Unity-app_Z-Anatomy',
    commit: '24cd3fb4873e546f5c569e80361fcd47de8a2936',
    sourceId: 'z_anatomy_unity_24cd3fb',
  };

  function makeStructure(overrides: Record<string, unknown> = {}) {
    return {
      structureId: 'test_bone_left',
      conceptId: 'test_bone',
      side: 'left',
      kind: 'bone',
      systems: ['skeletal'],
      source: { file: 'SkeletalSystem100.fbx', nodes: ['Test bone.l'] },
      ...overrides,
    };
  }

  it('discovers and validates scripts/assets/*.config.json and plans one bundle per body area, side and system', () => {
    const plan = loadAndValidateAssetConfigs(
      resolve(process.cwd(), 'scripts/assets'),
      resolve(process.cwd(), 'src/data/systems.json'),
    );

    expect(ALLOWED_SIDES).toEqual(['left', 'right', 'midline', 'unpaired']);
    expect(plan.configs.map((c) => [c.regionGroup, c.filePrefix, c.proxies])).toEqual([
      ['abdomen', 'abdomen', 'abdomen'],
      ['back', 'back', 'back'],
      ['brain', 'brain', 'none'],
      ['head_neck', 'head-neck', 'head_neck'],
      ['lower_limb', 'lower-limb', 'lower_limb'],
      ['pelvis', 'pelvis', 'pelvis'],
      ['thorax', 'thorax', 'thorax'],
      ['upper_limb', 'upper-limb', 'upper_limb'],
    ]);
    const systems = ['arterial', 'muscular', 'nervous', 'skeletal', 'venous'];
    const ids = plan.bundles.map((b) => b.assetId);
    for (const limb of ['lower_limb', 'upper_limb']) {
      expect(ids.filter((id) => id.startsWith(limb))).toEqual(
        ['left', 'right'].flatMap((side) => systems.map((system) => `${limb}_${side}_${system}`)),
      );
    }
    expect(ids).toContain('thorax_unpaired_arterial');
    expect(ids).toContain('back_midline_skeletal');
    // One bundle holds one area, side and system, and every structure is in exactly one bundle.
    const planned = plan.bundles.flatMap((b) => b.entries.map((e: { structureId: string }) => e.structureId));
    expect(new Set(planned).size).toBe(plan.allStructures.length);
  });

  it('plans multi-region configs including midline structures and proxy opt-out deterministically', () => {
    const plan = validateAndPlanConfigs(
      [
        {
          fileName: 'upper-limb.config.json',
          config: {
            regionGroup: 'upper_limb',
            filePrefix: 'upper-limb',
            sides: ['left', 'right'],
            proxies: 'upper_limb',
            sourceRelease: baseRelease,
            structures: [
              makeStructure({ structureId: 'humerus_left', conceptId: 'humerus', side: 'left' }),
              makeStructure({ structureId: 'humerus_right', conceptId: 'humerus', side: 'right' }),
            ],
          },
        },
        {
          fileName: 'thorax.config.json',
          config: {
            regionGroup: 'thorax',
            filePrefix: 'thorax',
            sides: ['left', 'right', 'midline'],
            sourceRelease: baseRelease,
            structures: [
              makeStructure({
                structureId: 'sternum_midline',
                conceptId: 'sternum',
                side: 'midline',
                systems: ['skeletal'],
                source: { file: 'SkeletalSystem100.fbx', nodes: ['Sternum'] },
              }),
              makeStructure({
                structureId: 'aorta_midline',
                conceptId: 'aorta',
                side: 'midline',
                kind: 'artery',
                systems: ['arterial'],
                source: { file: 'CardioVascular41.fbx', nodes: ['Aorta'] },
              }),
            ],
          },
        },
      ],
      validSystemIds,
    );

    expect(plan.configs.map((c) => [c.regionGroup, c.proxies])).toEqual([
      ['thorax', 'none'],
      ['upper_limb', 'upper_limb'],
    ]);
    expect(plan.bundles.map((b) => [b.assetId, b.filePrefix])).toEqual([
      ['thorax_midline_arterial', 'thorax-midline-arterial'],
      ['thorax_midline_skeletal', 'thorax-midline-skeletal'],
      ['upper_limb_left_skeletal', 'upper-limb-left-skeletal'],
      ['upper_limb_right_skeletal', 'upper-limb-right-skeletal'],
    ]);
  });

  it('rejects duplicate structureIds across configs', () => {
    expect(() =>
      validateAndPlanConfigs(
        [
          {
            fileName: 'a.config.json',
            config: {
              regionGroup: 'region_a',
              filePrefix: 'region-a',
              sides: ['left'],
              sourceRelease: baseRelease,
              structures: [makeStructure({ structureId: 'shared_bone_left' })],
            },
          },
          {
            fileName: 'b.config.json',
            config: {
              regionGroup: 'region_b',
              filePrefix: 'region-b',
              sides: ['left'],
              sourceRelease: baseRelease,
              structures: [makeStructure({ structureId: 'shared_bone_left' })],
            },
          },
        ],
        validSystemIds,
      ),
    ).toThrow(/Duplicate structureId "shared_bone_left"/);
  });

  it('rejects sides outside the allowed set or undeclared in config.sides', () => {
    expect(() =>
      validateAndPlanConfigs(
        [
          {
            fileName: 'bad-side.config.json',
            config: {
              regionGroup: 'bad_side',
              filePrefix: 'bad-side',
              sides: ['left', 'sideways'],
              sourceRelease: baseRelease,
              structures: [makeStructure()],
            },
          },
        ],
        validSystemIds,
      ),
    ).toThrow(/invalid side "sideways"/);

    expect(() =>
      validateAndPlanConfigs(
        [
          {
            fileName: 'undeclared-side.config.json',
            config: {
              regionGroup: 'upper_limb',
              filePrefix: 'upper-limb',
              sides: ['left', 'right'],
              sourceRelease: baseRelease,
              structures: [makeStructure({ structureId: 'sternum_midline', side: 'midline' })],
            },
          },
        ],
        validSystemIds,
      ),
    ).toThrow(/not in config\.sides/);
  });

  it('rejects systems missing from src/data/systems.json and structures excluded from bundles', () => {
    expect(() =>
      validateAndPlanConfigs(
        [
          {
            fileName: 'bad-sys.config.json',
            config: {
              regionGroup: 'thorax',
              filePrefix: 'thorax',
              sides: ['midline'],
              sourceRelease: baseRelease,
              structures: [
                makeStructure({
                  structureId: 'mystery_midline',
                  side: 'midline',
                  systems: ['nonexistent_system'],
                }),
              ],
            },
          },
        ],
        validSystemIds,
      ),
    ).toThrow(/unknown system "nonexistent_system"/);

    expect(() =>
      validateAndPlanConfigs(
        [
          {
            fileName: 'excluded-sys.config.json',
            config: {
              regionGroup: 'thorax',
              filePrefix: 'thorax',
              sides: ['midline'],
              systems: ['skeletal'],
              sourceRelease: baseRelease,
              structures: [
                makeStructure({
                  structureId: 'aorta_midline',
                  side: 'midline',
                  systems: ['arterial'],
                }),
              ],
            },
          },
        ],
        validSystemIds,
      ),
    ).toThrow(/not listed in config\.systems/);
  });

  it('rejects invalid proxy modes and duplicate regionGroup/filePrefix', () => {
    expect(() =>
      validateAndPlanConfigs(
        [
          {
            fileName: 'bad-proxy.config.json',
            config: {
              regionGroup: 'lower_limb',
              filePrefix: 'lower-limb',
              sides: ['left'],
              proxies: 'not_a_mode',
              sourceRelease: baseRelease,
              structures: [makeStructure()],
            },
          },
        ],
        validSystemIds,
      ),
    ).toThrow(/invalid proxies "not_a_mode"/);

    expect(() =>
      validateAndPlanConfigs(
        [
          {
            fileName: 'a.config.json',
            config: {
              regionGroup: 'dup_region',
              filePrefix: 'dup-a',
              sides: ['left'],
              sourceRelease: baseRelease,
              structures: [makeStructure({ structureId: 'bone_a_left' })],
            },
          },
          {
            fileName: 'b.config.json',
            config: {
              regionGroup: 'dup_region',
              filePrefix: 'dup-b',
              sides: ['left'],
              sourceRelease: baseRelease,
              structures: [makeStructure({ structureId: 'bone_b_left' })],
            },
          },
        ],
        validSystemIds,
      ),
    ).toThrow(/Duplicate regionGroup "dup_region"/);
  });
});
