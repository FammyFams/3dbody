#!/usr/bin/env node
/**
 * Reproducible 3D asset build pipeline for 3D Body (M02 / M20a).
 *
 * Discovers all `scripts/assets/*.config.json` region configs, validates them against
 * `src/data/systems.json`, converts pinned Z-Anatomy Unity FBX sources (in BODY_CACHE)
 * into meshopt-compressed glTF/GLB bundles in `public/models/`, computes opted-in
 * bone-derived region capsules, verifies post-compression node inventory & world
 * bounding boxes (<= 0.5 mm error), and emits deterministic metadata JSON files.
 *
 * Usage:
 *   npm run assets:build
 *   BODY_CACHE=/path/to/3dbody-cache npm run assets:build
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import convertFbx from 'fbx2gltf';
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { meshopt, quantize } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

import { BP3D_FORMAT, readBp3dParts } from './bp3d.mjs';
import { loadAndValidateAssetConfigs } from './config.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

const CACHE_DIR = process.env.BODY_CACHE
  ? path.resolve(process.env.BODY_CACHE)
  : path.resolve(REPO_ROOT, '../3dbody-cache');

const MODELS_OUT_DIR = path.join(REPO_ROOT, 'public/models');
const DATA_OUT_DIR = path.join(REPO_ROOT, 'src/data');
const SYSTEMS_PATH = path.join(DATA_OUT_DIR, 'systems.json');

const BBOX_TOLERANCE_M = 0.0005; // 0.5 mm
const OVERVIEW_MAX_BYTES = 6 * 1024 * 1024;

const VERIFICATION_STAMP = {
  status: 'ai_source_checked',
  model: 'gemini-4-neon-high',
  checkedOn: '2026-12-17',
};

const BP3D_ATTRIBUTION_VERBATIM =
  'BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International';

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function stableJson(value) {
  return JSON.stringify(value, null, 2) + '\n';
}

// ---------------------------------------------------------------------------
// 3D Math Helpers (column-major 4x4 matrices matching glTF-Transform)
// ---------------------------------------------------------------------------

function transformPoint(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function upper3x3Det(m) {
  const a00 = m[0], a01 = m[4], a02 = m[8];
  const a10 = m[1], a11 = m[5], a12 = m[9];
  const a20 = m[2], a21 = m[6], a22 = m[10];
  return (
    a00 * (a11 * a22 - a12 * a21) -
    a01 * (a10 * a22 - a12 * a20) +
    a02 * (a10 * a21 - a11 * a20)
  );
}

/** Compute inverse-transpose of the upper-left 3x3 of column-major mat4 `m`. */
function normalMatrix3x3(m) {
  const a00 = m[0], a01 = m[4], a02 = m[8];
  const a10 = m[1], a11 = m[5], a12 = m[9];
  const a20 = m[2], a21 = m[6], a22 = m[10];

  const c00 = a11 * a22 - a12 * a21;
  const c01 = -(a10 * a22 - a12 * a20);
  const c02 = a10 * a21 - a11 * a20;

  const c10 = -(a01 * a22 - a02 * a21);
  const c11 = a00 * a22 - a02 * a20;
  const c12 = -(a00 * a21 - a01 * a20);

  const c20 = a01 * a12 - a02 * a11;
  const c21 = -(a00 * a12 - a02 * a10);
  const c22 = a00 * a11 - a01 * a10;

  const det = a00 * c00 + a01 * c01 + a02 * c02;
  if (Math.abs(det) < 1e-12) {
    return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  }
  const invDet = 1 / det;
  // Cofactor matrix divided by det IS inverse-transpose!
  // Return row-major 3x3: row 0 = (c00, c01, c02), etc.
  return [
    c00 * invDet, c01 * invDet, c02 * invDet,
    c10 * invDet, c11 * invDet, c12 * invDet,
    c20 * invDet, c21 * invDet, c22 * invDet,
  ];
}

function transformNormal(nm, x, y, z) {
  const nx = nm[0] * x + nm[1] * y + nm[2] * z;
  const ny = nm[3] * x + nm[4] * y + nm[5] * z;
  const nz = nm[6] * x + nm[7] * y + nm[8] * z;
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-12) return [0, 1, 0];
  return [nx / len, ny / len, nz / len];
}

function computeSmoothNormals(positions, indices) {
  const vertCount = positions.length / 3;
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3;
    const i1 = indices[i + 1] * 3;
    const i2 = indices[i + 2] * 3;
    const ax = positions[i1] - positions[i0];
    const ay = positions[i1 + 1] - positions[i0 + 1];
    const az = positions[i1 + 2] - positions[i0 + 2];
    const bx = positions[i2] - positions[i0];
    const by = positions[i2 + 1] - positions[i0 + 1];
    const bz = positions[i2 + 2] - positions[i0 + 2];
    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;
    normals[i0] += cx; normals[i0 + 1] += cy; normals[i0 + 2] += cz;
    normals[i1] += cx; normals[i1 + 1] += cy; normals[i1 + 2] += cz;
    normals[i2] += cx; normals[i2 + 1] += cy; normals[i2 + 2] += cz;
  }
  for (let v = 0; v < vertCount; v++) {
    const o = v * 3;
    const len = Math.hypot(normals[o], normals[o + 1], normals[o + 2]);
    if (len > 1e-12) {
      normals[o] /= len;
      normals[o + 1] /= len;
      normals[o + 2] /= len;
    } else {
      normals[o] = 0;
      normals[o + 1] = 1;
      normals[o + 2] = 0;
    }
  }
  return normals;
}

function computeBounds(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
  }
  return { min, max };
}

function maxBoundsDiff(a, b) {
  let d = 0;
  for (let k = 0; k < 3; k++) {
    d = Math.max(d, Math.abs(a.min[k] - b.min[k]), Math.abs(a.max[k] - b.max[k]));
  }
  return d;
}

/**
 * Bake a glTF-Transform Node's mesh into flat world-space Float32Array positions,
 * Float32Array normals, and Uint32Array triangle indices.
 * Drops materials, UVs, tangents, vertex colors, and skinning attributes.
 */
function bakeNodeGeometry(node) {
  const mesh = node.getMesh();
  if (!mesh) {
    throw new Error(`Node "${node.getName()}" has no mesh`);
  }
  const m = node.getWorldMatrix();
  const nm = normalMatrix3x3(m);
  const flipWinding = upper3x3Det(m) < 0;

  let totalVerts = 0;
  let totalIndices = 0;
  const prims = [];

  for (const prim of mesh.listPrimitives()) {
    const posAcc = prim.getAttribute('POSITION');
    if (!posAcc) continue;
    const count = posAcc.getCount();
    const idxAcc = prim.getIndices();
    const iCount = idxAcc ? idxAcc.getCount() : count;
    prims.push({ prim, posAcc, count, idxAcc, iCount });
    totalVerts += count;
    totalIndices += iCount;
  }

  if (totalVerts === 0 || totalIndices < 3) {
    throw new Error(`Node "${node.getName()}" has empty geometry`);
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const indices = new Uint32Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;
  let hadNormals = true;
  const tmp = [0, 0, 0];

  for (const { prim, posAcc, count, idxAcc, iCount } of prims) {
    const normAcc = prim.getAttribute('NORMAL');
    if (!normAcc) hadNormals = false;

    for (let v = 0; v < count; v++) {
      posAcc.getElement(v, tmp);
      const [wx, wy, wz] = transformPoint(m, tmp[0], tmp[1], tmp[2]);
      const o = (vOffset + v) * 3;
      positions[o] = wx;
      positions[o + 1] = wy;
      positions[o + 2] = wz;

      if (normAcc) {
        normAcc.getElement(v, tmp);
        const [nx, ny, nz] = transformNormal(nm, tmp[0], tmp[1], tmp[2]);
        normals[o] = nx;
        normals[o + 1] = ny;
        normals[o + 2] = nz;
      }
    }

    if (idxAcc) {
      for (let i = 0; i < iCount; i += 3) {
        const a = idxAcc.getScalar(i) + vOffset;
        const b = idxAcc.getScalar(i + 1) + vOffset;
        const c = idxAcc.getScalar(i + 2) + vOffset;
        indices[iOffset + i] = a;
        indices[iOffset + i + 1] = flipWinding ? c : b;
        indices[iOffset + i + 2] = flipWinding ? b : c;
      }
    } else {
      for (let i = 0; i < iCount; i += 3) {
        const a = vOffset + i;
        const b = vOffset + i + 1;
        const c = vOffset + i + 2;
        indices[iOffset + i] = a;
        indices[iOffset + i + 1] = flipWinding ? c : b;
        indices[iOffset + i + 2] = flipWinding ? b : c;
      }
    }

    vOffset += count;
    iOffset += iCount;
  }

  const finalNormals = hadNormals ? normals : computeSmoothNormals(positions, indices);
  return { positions, normals: finalNormals, indices };
}

/** Compact vertices to only those referenced by `indices`. */
function compactGeometry(positions, normals, indices) {
  const vertCount = positions.length / 3;
  const remap = new Int32Array(vertCount).fill(-1);
  let nextIdx = 0;
  const newIndices = new Uint32Array(indices.length);

  for (let i = 0; i < indices.length; i++) {
    const oldV = indices[i];
    let newV = remap[oldV];
    if (newV === -1) {
      newV = nextIdx++;
      remap[oldV] = newV;
    }
    newIndices[i] = newV;
  }

  const newPos = new Float32Array(nextIdx * 3);
  const newNorm = new Float32Array(nextIdx * 3);
  for (let oldV = 0; oldV < vertCount; oldV++) {
    const newV = remap[oldV];
    if (newV === -1) continue;
    const o = oldV * 3;
    const n = newV * 3;
    newPos[n] = positions[o];
    newPos[n + 1] = positions[o + 1];
    newPos[n + 2] = positions[o + 2];
    newNorm[n] = normals[o];
    newNorm[n + 1] = normals[o + 1];
    newNorm[n + 2] = normals[o + 2];
  }

  return { positions: newPos, normals: newNorm, indices: newIndices };
}

/** Nerves and vessels are thin tubes. */
function isTubular(system) {
  return system === 'nervous' || system === 'arterial' || system === 'venous';
}

/**
 * Safely simplify a single baked geometry using MeshoptSimplifier.
 * Returns original geometry if simplification produces empty geometry or exceeds bbox tolerance.
 */
function simplifyBakedGeometry(geom, { ratio, error, maxBboxDelta, errorInMetres = false }) {
  const origTris = Math.floor(geom.indices.length / 3);
  const targetIndices = Math.max(12, Math.floor(origTris * ratio) * 3);
  if (targetIndices >= geom.indices.length) {
    return { geom, simplified: false, achievedError: 0 };
  }

  const [simplifiedIndices, achievedError] = MeshoptSimplifier.simplify(
    geom.indices,
    geom.positions,
    3,
    targetIndices,
    error,
    errorInMetres ? ['LockBorder', 'ErrorAbsolute'] : ['LockBorder'],
  );

  if (simplifiedIndices.length < 12 || simplifiedIndices.length >= geom.indices.length) {
    return { geom, simplified: false, achievedError: 0 };
  }

  const compacted = compactGeometry(geom.positions, geom.normals, simplifiedIndices);
  if (maxBboxDelta !== undefined) {
    const b0 = computeBounds(geom.positions);
    const b1 = computeBounds(compacted.positions);
    if (maxBoundsDiff(b0, b1) > maxBboxDelta) {
      return { geom, simplified: false, achievedError: 0 };
    }
  }
  return { geom: compacted, simplified: true, achievedError };
}

/** Merge multiple baked geometries into one (used ONLY for non-pickable overview context nodes). */
function mergeBakedGeometries(list) {
  let totalPos = 0;
  let totalIdx = 0;
  for (const g of list) {
    totalPos += g.positions.length;
    totalIdx += g.indices.length;
  }
  const positions = new Float32Array(totalPos);
  const normals = new Float32Array(totalPos);
  const indices = new Uint32Array(totalIdx);

  let pOff = 0;
  let vOff = 0;
  let iOff = 0;
  for (const g of list) {
    positions.set(g.positions, pOff);
    normals.set(g.normals, pOff);
    for (let i = 0; i < g.indices.length; i++) {
      indices[iOff + i] = g.indices[i] + vOff;
    }
    pOff += g.positions.length;
    vOff += g.positions.length / 3;
    iOff += g.indices.length;
  }
  return { positions, normals, indices };
}

function addBakedMeshNode(doc, scene, buffer, { nodeName, extras, geom }) {
  const posAcc = doc.createAccessor(`${nodeName}__pos`).setType('VEC3').setArray(geom.positions).setBuffer(buffer);
  const normAcc = doc.createAccessor(`${nodeName}__norm`).setType('VEC3').setArray(geom.normals).setBuffer(buffer);

  const vertCount = geom.positions.length / 3;
  const idxArray = vertCount <= 65535 ? new Uint16Array(geom.indices) : geom.indices;
  const idxAcc = doc.createAccessor(`${nodeName}__idx`).setType('SCALAR').setArray(idxArray).setBuffer(buffer);

  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', posAcc)
    .setAttribute('NORMAL', normAcc)
    .setIndices(idxAcc);

  const mesh = doc.createMesh(nodeName).addPrimitive(prim);
  const node = doc.createNode(nodeName).setMesh(mesh);
  if (extras) {
    node.setExtras(extras);
  }
  scene.addChild(node);
  return node;
}

/** Decode a written GLB from disk and return node inventory with world-space bounding boxes. */
async function decodeGlbInventory(glbPath, io) {
  const doc = await io.read(glbPath);
  const nodes = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    let tris = 0;
    const tmp = [0, 0, 0];
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      const idx = prim.getIndices();
      tris += idx ? Math.floor(idx.getCount() / 3) : Math.floor(pos.getCount() / 3);
      for (let i = 0; i < pos.getCount(); i++) {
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
    nodes.push({
      nodeName: node.getName(),
      extras: node.getExtras(),
      bounds: { min, max },
      tris,
    });
  }
  return nodes;
}

// ---------------------------------------------------------------------------
// Region Capsule & Membership Geometry Helpers
// ---------------------------------------------------------------------------

/** Power iteration to find dominant eigenvector (principal axis) of 3D point cloud. */
function principalAxis(pointsList) {
  let n = 0;
  let cx = 0, cy = 0, cz = 0;
  for (const arr of pointsList) {
    for (let i = 0; i < arr.length; i += 3) {
      cx += arr[i]; cy += arr[i + 1]; cz += arr[i + 2];
      n++;
    }
  }
  cx /= n; cy /= n; cz /= n;

  let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
  for (const arr of pointsList) {
    for (let i = 0; i < arr.length; i += 3) {
      const dx = arr[i] - cx, dy = arr[i + 1] - cy, dz = arr[i + 2] - cz;
      xx += dx * dx; xy += dx * dy; xz += dx * dz;
      yy += dy * dy; yz += dy * dz; zz += dz * dz;
    }
  }

  let vx = 0, vy = 1, vz = 0;
  for (let iter = 0; iter < 50; iter++) {
    const nx = xx * vx + xy * vy + xz * vz;
    const ny = xy * vx + yy * vy + yz * vz;
    const nz = xz * vx + yz * vy + zz * vz;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-12) break;
    vx = nx / len; vy = ny / len; vz = nz / len;
  }
  // Orient proximal (+Y) -> distal (-Y) consistently
  if (vy > 0) { vx = -vx; vy = -vy; vz = -vz; }
  return { centroid: [cx, cy, cz], dir: [vx, vy, vz] };
}

function pointToSegmentDist(px, py, pz, a, b) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const abLenSq = abx * abx + aby * aby + abz * abz;
  const apx = px - a[0], apy = py - a[1], apz = pz - a[2];
  const t = abLenSq > 1e-12 ? Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / abLenSq)) : 0;
  const qx = a[0] + t * abx, qy = a[1] + t * aby, qz = a[2] + t * abz;
  return { dist: Math.hypot(px - qx, py - qy, pz - qz), t };
}

function centroidOfExtremeY(pointsList, mode, fraction = 0.1) {
  let minY = Infinity, maxY = -Infinity;
  for (const arr of pointsList) {
    for (let i = 1; i < arr.length; i += 3) {
      if (arr[i] < minY) minY = arr[i];
      if (arr[i] > maxY) maxY = arr[i];
    }
  }
  const span = maxY - minY;
  const threshold = mode === 'min' ? minY + span * fraction : maxY - span * fraction;
  let sx = 0, sy = 0, sz = 0, c = 0;
  for (const arr of pointsList) {
    for (let i = 0; i < arr.length; i += 3) {
      const y = arr[i + 1];
      if ((mode === 'min' && y <= threshold) || (mode === 'max' && y >= threshold)) {
        sx += arr[i]; sy += y; sz += arr[i + 2]; c++;
      }
    }
  }
  return [sx / c, sy / c, sz / c];
}

function enclosingRadius(pointsList, a, b, percentile = 0.95, pad = 0.008) {
  const dists = [];
  for (const arr of pointsList) {
    for (let i = 0; i < arr.length; i += 3) {
      const { dist, t } = pointToSegmentDist(arr[i], arr[i + 1], arr[i + 2], a, b);
      // Only sample vertices projecting onto the segment interior to avoid distant tendons
      if (t >= 0.02 && t <= 0.98) {
        dists.push(dist);
      }
    }
  }
  if (dists.length === 0) return 0.05;
  dists.sort((x, y) => x - y);
  const idx = Math.min(dists.length - 1, Math.floor(dists.length * percentile));
  return dists[idx] + pad;
}

function computeUpperLimbRegionProxies(config, bakedByStructureId) {
  const proxies = [];
  const bilateralSides = config.sides.filter((s) => s === 'right' || s === 'left');
  for (const side of bilateralSides) {
    const getPos = (conceptId) => {
      const parts = bakedByStructureId.get(`${conceptId}_${side}`);
      if (!parts) return [];
      return parts.map((p) => p.positions);
    };

    // 1. Upper arm capsule: principal axis of humerus, radius from upper-arm muscles
    const humerusPts = getPos('humerus');
    const { centroid: hCent, dir: hDir } = principalAxis(humerusPts);
    let tMin = Infinity, tMax = -Infinity;
    for (const arr of humerusPts) {
      for (let i = 0; i < arr.length; i += 3) {
        const t =
          (arr[i] - hCent[0]) * hDir[0] +
          (arr[i + 1] - hCent[1]) * hDir[1] +
          (arr[i + 2] - hCent[2]) * hDir[2];
        if (t < tMin) tMin = t;
        if (t > tMax) tMax = t;
      }
    }
    const upperA = [
      hCent[0] + hDir[0] * tMin,
      hCent[1] + hDir[1] * tMin,
      hCent[2] + hDir[2] * tMin,
    ];
    const upperB = [
      hCent[0] + hDir[0] * tMax,
      hCent[1] + hDir[1] * tMax,
      hCent[2] + hDir[2] * tMax,
    ];
    const upperMusclePts = [
      ...getPos('deltoid'),
      ...getPos('biceps_brachii'),
      ...getPos('coracobrachialis'),
      ...getPos('brachialis'),
      ...getPos('triceps_brachii'),
    ];
    const upperRadius = enclosingRadius(upperMusclePts, upperA, upperB, 0.92, 0.008);
    proxies.push({
      regionId: `upper_arm_${side}`,
      side,
      kind: 'capsule',
      a: upperA.map(round4),
      b: upperB.map(round4),
      radius: round4(upperRadius),
    });

    // 2. Forearm capsule: elbow (distal humerus) -> wrist (distal radius/ulna), radius from forearm muscles
    const radiusUlnaPts = [...getPos('radius'), ...getPos('ulna')];
    const elbowPt = centroidOfExtremeY(humerusPts, 'min', 0.12);
    const wristPt = centroidOfExtremeY(radiusUlnaPts, 'min', 0.10);
    const forearmMusclePts = [
      ...getPos('anconeus'),
      ...getPos('brachioradialis'),
      ...getPos('pronator_teres'),
      ...getPos('flexor_carpi_radialis'),
      ...getPos('palmaris_longus'),
      ...getPos('flexor_carpi_ulnaris'),
      ...getPos('flexor_digitorum_superficialis'),
      ...getPos('flexor_digitorum_profundus'),
      ...getPos('flexor_pollicis_longus'),
      ...getPos('pronator_quadratus'),
      ...getPos('extensor_carpi_radialis_longus'),
      ...getPos('extensor_carpi_radialis_brevis'),
      ...getPos('extensor_digitorum'),
      ...getPos('extensor_digiti_minimi'),
      ...getPos('extensor_carpi_ulnaris'),
      ...getPos('supinator'),
      ...getPos('abductor_pollicis_longus'),
      ...getPos('extensor_pollicis_brevis'),
      ...getPos('extensor_pollicis_longus'),
      ...getPos('extensor_indicis'),
    ];
    const forearmRadius = enclosingRadius(forearmMusclePts, elbowPt, wristPt, 0.95, 0.008);
    proxies.push({
      regionId: `forearm_${side}`,
      side,
      kind: 'capsule',
      a: elbowPt.map(round4),
      b: wristPt.map(round4),
      radius: round4(forearmRadius),
    });

    // 3. Hand capsule: carpals + metacarpals + phalanges
    const handConcepts = [
      'scaphoid_bone', 'lunate_bone', 'triquetrum_bone', 'pisiform_bone',
      'trapezium_bone', 'trapezoid_bone', 'capitate_bone', 'hamate_bone',
      'first_metacarpal_bone', 'second_metacarpal_bone', 'third_metacarpal_bone',
      'fourth_metacarpal_bone', 'fifth_metacarpal_bone',
      'phalanges_of_thumb', 'phalanges_of_index_finger', 'phalanges_of_middle_finger',
      'phalanges_of_ring_finger', 'phalanges_of_little_finger',
    ];
    const handPts = handConcepts.flatMap((c) => getPos(c));
    const { centroid: handCent, dir: handDir } = principalAxis(handPts);
    let htMin = Infinity, htMax = -Infinity;
    for (const arr of handPts) {
      for (let i = 0; i < arr.length; i += 3) {
        const t =
          (arr[i] - handCent[0]) * handDir[0] +
          (arr[i + 1] - handCent[1]) * handDir[1] +
          (arr[i + 2] - handCent[2]) * handDir[2];
        if (t < htMin) htMin = t;
        if (t > htMax) htMax = t;
      }
    }
    const handA = [
      handCent[0] + handDir[0] * htMin,
      handCent[1] + handDir[1] * htMin,
      handCent[2] + handDir[2] * htMin,
    ];
    const handB = [
      handCent[0] + handDir[0] * htMax,
      handCent[1] + handDir[1] * htMax,
      handCent[2] + handDir[2] * htMax,
    ];
    const handRadius = enclosingRadius(handPts, handA, handB, 0.95, 0.010);
    proxies.push({
      regionId: `hand_${side}`,
      side,
      kind: 'capsule',
      a: handA.map(round4),
      b: handB.map(round4),
      radius: round4(handRadius),
    });

    // 4. Joints. The segment capsules above are shortened so their round caps stop short of each
    // joint; otherwise every click on the elbow or wrist would pick the neighbouring segment.
    const lerp = (p, q, t) => p.map((v, i) => v + (q[i] - v) * t);
    const topDown = (p, q) => (p[1] >= q[1] ? [p, q] : [q, p]);
    const [armTop, armBottom] = topDown(upperA, upperB);
    const [handTop, handTip] = topDown(handA, handB);
    const shorten = (regionId, from, to) => {
      const zone = proxies.find((p) => p.regionId === regionId);
      zone.a = from.map(round4);
      zone.b = to.map(round4);
    };
    shorten(`upper_arm_${side}`, lerp(armTop, armBottom, 0.36), lerp(armTop, armBottom, 0.7));
    shorten(`forearm_${side}`, lerp(elbowPt, wristPt, 0.26), lerp(elbowPt, wristPt, 0.74));
    shorten(`hand_${side}`, lerp(handTop, handTip, 0.48), handTip);

    const addJoint = (region, a, b, radiusPoints, percentile, pad) =>
      proxies.push({
        regionId: `${region}_${side}`,
        side,
        kind: 'capsule',
        a: a.map(round4),
        b: b.map(round4),
        radius: round4(enclosingRadius(radiusPoints, a, b, percentile, pad)),
      });
    const head = centroidOfExtremeY(humerusPts, 'max', 0.12);
    addJoint('shoulder', [head[0], head[1] + 0.025, head[2]], [head[0], head[1] - 0.025, head[2]], getPos('deltoid'), 0.8, 0);
    addJoint('elbow', lerp(armTop, armBottom, 0.95), lerp(elbowPt, wristPt, 0.06), [...humerusPts, ...radiusUlnaPts], 0.95, 0.015);
    const carpalPts = ['scaphoid_bone', 'lunate_bone', 'capitate_bone', 'hamate_bone', 'trapezium_bone'].flatMap((c) => getPos(c));
    addJoint('wrist', lerp(elbowPt, wristPt, 0.97), principalAxis(carpalPts).centroid, [...radiusUlnaPts, ...carpalPts], 0.95, 0.012);
  }

  proxies.sort((x, y) => x.regionId.localeCompare(y.regionId));
  return proxies;
}

/**
 * Leg capsules follow the bones: hip, knee and ankle are short capsules around each joint, thigh and
 * lower leg fill the space between them, and the foot follows its own long axis.
 */
function computeLowerLimbRegionProxies(config, bakedByStructureId) {
  const proxies = [];
  const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  for (const side of config.sides.filter((s) => s === 'right' || s === 'left')) {
    const pts = (...conceptIds) =>
      conceptIds.flatMap((conceptId) => {
        const parts = bakedByStructureId.get(`${conceptId}_${side}`);
        if (!parts) throw new Error(`Lower limb click zones need "${conceptId}_${side}"`);
        return parts.map((p) => p.positions);
      });
    const hip = centroidOfExtremeY(pts('femur'), 'max', 0.12);
    const kneeTop = centroidOfExtremeY(pts('femur'), 'min', 0.1);
    const kneeBottom = centroidOfExtremeY(pts('tibia'), 'max', 0.08);
    const ankle = centroidOfExtremeY(pts('tibia', 'fibula'), 'min', 0.08);
    const talus = principalAxis(pts('talus')).centroid;
    const add = (region, a, b, radiusPoints, percentile, pad) =>
      proxies.push({
        regionId: `${region}_${side}`,
        side,
        kind: 'capsule',
        a: a.map(round4),
        b: b.map(round4),
        radius: round4(enclosingRadius(radiusPoints, a, b, percentile, pad)),
      });

    add('hip', [hip[0], hip[1] + 0.06, hip[2]], lerp(hip, kneeTop, 0.1),
      pts('gluteus_maximus', 'gluteus_medius', 'tensor_fasciae_latae'), 0.8, 0);
    add('thigh', lerp(hip, kneeTop, 0.25), lerp(hip, kneeTop, 0.82),
      pts('rectus_femoris', 'vastus_lateralis', 'vastus_medialis', 'biceps_femoris', 'semitendinosus', 'adductor_magnus'), 0.92, 0.005);
    add('knee', lerp(hip, kneeTop, 0.95), lerp(kneeBottom, ankle, 0.06),
      pts('femur', 'tibia', 'patella'), 0.95, 0.015);
    // Ends well above the ankle: the capsule's round cap adds its radius below this point.
    add('leg', lerp(kneeBottom, ankle, 0.22), lerp(kneeBottom, ankle, 0.64),
      pts('gastrocnemius', 'soleus', 'tibialis_anterior', 'fibularis_longus'), 0.92, 0.005);
    add('ankle', lerp(kneeBottom, ankle, 0.96), talus, pts('tibia', 'fibula', 'talus'), 0.95, 0.015);

    const footPts = pts(
      'calcaneus', 'cuboid_bone', 'navicular_bone',
      'first_metatarsal_bone', 'third_metatarsal_bone', 'fifth_metatarsal_bone',
      'phalanges_of_great_toe', 'phalanges_of_third_toe', 'phalanges_of_little_toe',
    );
    const { centroid, dir } = principalAxis(footPts);
    let tMin = Infinity, tMax = -Infinity;
    for (const arr of footPts) {
      for (let i = 0; i < arr.length; i += 3) {
        const t = (arr[i] - centroid[0]) * dir[0] + (arr[i + 1] - centroid[1]) * dir[1] + (arr[i + 2] - centroid[2]) * dir[2];
        if (t < tMin) tMin = t;
        if (t > tMax) tMax = t;
      }
    }
    add('foot', centroid.map((v, i) => v + dir[i] * tMin), centroid.map((v, i) => v + dir[i] * tMax), footPts, 0.9, 0.005);
  }
  return proxies;
}

/** Positions of midline structures, or of both sides of paired ones. Throws when one is missing. */
function zonePoints(bakedByStructureId, conceptIds) {
  return conceptIds.flatMap((id) => {
    const parts = [`${id}_midline`, `${id}_left`, `${id}_right`].flatMap((s) => bakedByStructureId.get(s) ?? []);
    if (parts.length === 0) throw new Error(`Click zones need "${id}"`);
    return parts.map((p) => p.positions);
  });
}

function extent(pointsList, axis) {
  let min = Infinity, max = -Infinity;
  for (const arr of pointsList) {
    for (let i = axis; i < arr.length; i += 3) {
      if (arr[i] < min) min = arr[i];
      if (arr[i] > max) max = arr[i];
    }
  }
  return { min, max };
}

/**
 * Ellipsoid on the midline whose width, height and depth each follow the named structures, times
 * `grow`. Neighbouring zones overlap on purpose: a click picks the zone nearest to the viewer.
 */
function midlineEllipsoid(bakedByStructureId, regionId, { x, y, z, grow }) {
  const [ex, ey, ez] = [x, y, z].map((ids, axis) => extent(zonePoints(bakedByStructureId, ids), axis));
  return {
    regionId,
    side: 'midline',
    kind: 'ellipsoid',
    center: [0, (ey.min + ey.max) / 2, (ez.min + ez.max) / 2].map(round4),
    radii: [
      Math.max(-ex.min, ex.max) * grow[0],
      ((ey.max - ey.min) / 2) * grow[1],
      ((ez.max - ez.min) / 2) * grow[2],
    ].map(round4),
  };
}

const RIB_CAGE = ['first_rib', 'fifth_rib', 'eighth_rib', 'tenth_rib', 'manubrium_of_sternum', 'body_of_sternum'];

function computeThoraxRegionProxies(config, baked) {
  return [midlineEllipsoid(baked, 'thorax', { x: RIB_CAGE, y: RIB_CAGE, z: RIB_CAGE, grow: [1.08, 1, 1.05] })];
}

function computeAbdomenRegionProxies(config, baked) {
  const wall = ['external_abdominal_oblique', 'rectus_abdominis'];
  // The wall muscles reach up over the ribs and down to the pubis, so the lumbar spine sets the height.
  return [midlineEllipsoid(baked, 'abdomen', { x: wall, y: ['vertebra_l1', 'vertebra_l5'], z: wall, grow: [1.05, 1.5, 1.05] })];
}

function computePelvisRegionProxies(config, baked) {
  const ring = ['hip_bone', 'sacrum'];
  return [midlineEllipsoid(baked, 'pelvis', { x: ring, y: ring, z: ring, grow: [1.1, 1.1, 1.15] })];
}

/** A flat zone behind the rib cage, so the back is picked from behind and the chest from the front. */
function computeBackRegionProxies(config, baked) {
  const surface = ['trapezius', 'latissimus_dorsi'];
  return [midlineEllipsoid(baked, 'back', { x: ['tenth_rib'], y: ['vertebra_t1', 'vertebra_l5'], z: surface, grow: [1.15, 1.05, 1] })];
}

/** The neck is close to a cylinder around the cervical spine; the skull is closer to an ellipsoid. */
function computeHeadNeckRegionProxies(config, bakedByStructureId) {
  const skull = ['frontal_bone', 'parietal_bone', 'occipital_bone', 'mandible'];
  const pts = (...ids) =>
    ids.flatMap((id) => {
      const parts = bakedByStructureId.get(id);
      if (!parts) throw new Error(`Neck click zone needs "${id}"`);
      return parts.map((p) => p.positions);
    });
  // Halfway between the spine and the larynx, so the zone covers the front of the neck as well.
  const middle = (a, b) => a.map((v, i) => (v + b[i]) / 2);
  const top = middle(principalAxis(pts('vertebra_c3_midline')).centroid, principalAxis(pts('hyoid_bone_midline')).centroid);
  const bottom = middle(principalAxis(pts('vertebra_c7_midline')).centroid, principalAxis(pts('cricoid_cartilage_midline')).centroid);
  top[0] = 0;
  bottom[0] = 0;
  const around = pts('sternocleidomastoid_left', 'sternocleidomastoid_right', 'vertebra_c5_midline', 'thyroid_cartilage_midline');
  return [
    {
      regionId: 'neck',
      side: 'midline',
      kind: 'capsule',
      a: top.map(round4),
      b: bottom.map(round4),
      radius: round4(enclosingRadius(around, top, bottom, 0.95, 0.005)),
    },
    midlineEllipsoid(bakedByStructureId, 'head', { x: skull, y: skull, z: skull, grow: [1.12, 1.08, 1.12] }),
  ];
}

const PROXY_GENERATORS = {
  upper_limb: computeUpperLimbRegionProxies,
  lower_limb: computeLowerLimbRegionProxies,
  head_neck: computeHeadNeckRegionProxies,
  thorax: computeThoraxRegionProxies,
  abdomen: computeAbdomenRegionProxies,
  pelvis: computePelvisRegionProxies,
  back: computeBackRegionProxies,
};

function computeAllRegionProxies(configs, bakedByStructureId) {
  const proxies = [];
  const seenRegionIds = new Set();

  for (const config of configs) {
    if (!config.proxies || config.proxies === 'none') continue;
    const generator = PROXY_GENERATORS[config.proxies];
    if (!generator) {
      throw new Error(`Unknown region proxy generator "${config.proxies}" in "${config.fileName}"`);
    }
    const generated = generator(config, bakedByStructureId);
    for (const proxy of generated) {
      if (seenRegionIds.has(proxy.regionId)) {
        throw new Error(`Duplicate region proxy regionId "${proxy.regionId}"`);
      }
      seenRegionIds.add(proxy.regionId);
      proxies.push(proxy);
    }
  }

  proxies.sort((x, y) => x.regionId.localeCompare(y.regionId));
  return proxies;
}

/** True when a point is inside the zone, or within `margin` metres of it (approximate for ellipsoids). */
function insideZone(proxy, x, y, z, margin) {
  if (proxy.kind === 'ellipsoid') {
    const [rx, ry, rz] = proxy.radii;
    const [cx, cy, cz] = proxy.center;
    return Math.hypot((x - cx) / (rx + margin), (y - cy) / (ry + margin), (z - cz) / (rz + margin)) <= 1;
  }
  return pointToSegmentDist(x, y, z, proxy.a, proxy.b).dist <= proxy.radius + margin;
}

function computeRegionMembershipSuggestions(allStructures, bakedByStructureId, proxies) {
  const byRegion = {};
  for (const p of proxies) {
    byRegion[p.regionId] = [];
  }

  for (const entry of allStructures) {
    const parts = bakedByStructureId.get(entry.structureId);
    if (!parts) continue;
    let totalVerts = 0;
    for (const part of parts) totalVerts += part.positions.length / 3;

    const sideProxies = proxies.filter((p) => p.side === entry.side);
    for (const proxy of sideProxies) {
      let inside = 0;
      for (const part of parts) {
        const pos = part.positions;
        for (let i = 0; i < pos.length; i += 3) {
          // 15 mm soft-tissue margin for superficial vessels/nerves
          if (insideZone(proxy, pos[i], pos[i + 1], pos[i + 2], 0.015)) inside++;
        }
      }
      const fraction = inside / totalVerts;
      if (fraction >= 0.15) {
        byRegion[proxy.regionId].push({
          structureId: entry.structureId,
          kind: entry.kind,
          fractionInside: round4(fraction),
        });
      }
    }
  }

  for (const regionId of Object.keys(byRegion)) {
    byRegion[regionId].sort((a, b) => a.structureId.localeCompare(b.structureId));
  }

  return {
    note: 'Geometry-derived capsule intersection suggestions ONLY. Do not publish directly; curate anatomically standard memberships in src/data/regions.json with textbook citations.',
    generatedFrom: 'Z-Anatomy baked glTF world geometry vs region-proxies.json capsules (+15 mm superficial margin)',
    regions: byRegion,
  };
}

// ---------------------------------------------------------------------------
// Main Pipeline
// ---------------------------------------------------------------------------

async function ensureConvertedFbx(fbxFileName, sha) {
  const srcPath = path.join(CACHE_DIR, 'downloads/z-anatomy', sha, fbxFileName);
  if (!fs.existsSync(srcPath)) {
    throw new Error(`Missing source FBX in cache: ${srcPath}`);
  }
  const cacheOutDir = path.join(CACHE_DIR, 'build-cache/z-anatomy', sha);
  fs.mkdirSync(cacheOutDir, { recursive: true });
  const rawGlbPath = path.join(cacheOutDir, fbxFileName.replace(/\.fbx$/i, '.raw.glb'));

  if (!fs.existsSync(rawGlbPath)) {
    console.log(`[fbx2gltf] Converting ${fbxFileName}...`);
    await convertFbx(srcPath, rawGlbPath, ['--binary']);
  }
  return rawGlbPath;
}

function removeStaleBundleFiles(prefix, keepFileName) {
  if (!fs.existsSync(MODELS_OUT_DIR)) return;
  for (const name of fs.readdirSync(MODELS_OUT_DIR)) {
    if (name.startsWith(`${prefix}.`) && name.endsWith('.glb') && name !== keepFileName) {
      fs.unlinkSync(path.join(MODELS_OUT_DIR, name));
    }
  }
}

function buildZAnatomyRepoUrl(sourceRelease) {
  return `https://github.com/${sourceRelease.repo}/tree/${sourceRelease.commit}/Z-Anatomy%20PC/Assets/Models/1.0%20Models`;
}

async function main() {
  await MeshoptEncoder.ready;
  await MeshoptDecoder.ready;
  await MeshoptSimplifier.ready;

  const { configs, bundles, allStructures, allAbsent, primarySourceRelease } =
    loadAndValidateAssetConfigs(__dirname, SYSTEMS_PATH);

  fs.mkdirSync(MODELS_OUT_DIR, { recursive: true });

  const rawIo = new NodeIO();
  const compressedIo = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
    .registerDependencies({
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptDecoder,
    });

  // 1. Convert & load all required FBX source documents once (keyed by commit::file)
  const fbxPairsNeeded = new Map();
  const addFbxNeeded = (sha, fbxName) => {
    const key = `${sha}::${fbxName}`;
    if (!fbxPairsNeeded.has(key)) {
      fbxPairsNeeded.set(key, { sha, fbxName });
    }
  };
  const bp3dNeeded = new Map();
  for (const entry of allStructures) {
    if (entry._sourceRelease.format === BP3D_FORMAT) {
      const key = `${entry._sourceRelease.commit}::${entry.source.file}`;
      const need = bp3dNeeded.get(key) ?? { release: entry._sourceRelease, file: entry.source.file, parts: [] };
      need.parts.push(...entry.source.nodes);
      bp3dNeeded.set(key, need);
      continue;
    }
    addFbxNeeded(entry._sourceRelease.commit, entry.source.file);
  }
  addFbxNeeded(primarySourceRelease.commit, 'SkeletalSystem100.fbx');
  addFbxNeeded(primarySourceRelease.commit, 'Regions of human body100.fbx');

  const sourceDocs = new Map();
  const nodeIndexBySourceKey = new Map();

  const loadSource = async (key) => {
    const bp3d = bp3dNeeded.get(key);
    if (bp3d) {
      const objDir = path.join(CACHE_DIR, `downloads/bp3d-${bp3d.release.commit}/obj`, bp3d.file);
      return readBp3dParts(objDir, bp3d.parts, bp3d.release.placement);
    }
    const { sha, fbxName } = fbxPairsNeeded.get(key);
    return rawIo.read(await ensureConvertedFbx(fbxName, sha));
  };

  for (const key of [...fbxPairsNeeded.keys(), ...bp3dNeeded.keys()].sort()) {
    const doc = await loadSource(key);
    sourceDocs.set(key, doc);
    const byName = new Map();
    for (const node of doc.getRoot().listNodes()) {
      if (node.getMesh()) {
        byName.set(node.getName(), node);
      }
    }
    nodeIndexBySourceKey.set(key, byName);
  }

  // Validate all configured FBX nodes exist before emitting
  for (const entry of allStructures) {
    const sourceKey = `${entry._sourceRelease.commit}::${entry.source.file}`;
    const fileMap = nodeIndexBySourceKey.get(sourceKey);
    for (const nodeName of entry.source.nodes) {
      if (!fileMap?.has(nodeName)) {
        throw new Error(
          `Configured node "${nodeName}" not found in "${entry.source.file}" (config "${entry._configFileName}")`,
        );
      }
    }
  }

  // 2. Build each planned region bundle (<filePrefix>-<side>-<system>)
  const manifestAssets = [];
  const meshBindings = [];
  const sizeReportBundles = [];
  const bakedByStructureId = new Map();
  const bytesByRegionGroup = new Map();
  let totalRegionBytes = 0;

  for (const bundle of bundles) {
    const sha = bundle.sourceRelease.commit;
    const sourceId = bundle.sourceRelease.sourceId;
    const fromBp3d = bundle.sourceRelease.format === BP3D_FORMAT;

    const doc = new Document();
    doc.getRoot().getAsset().generator = '3dbody-assets-pipeline';
    const scene = doc.createScene(bundle.assetId);
    const buffer = doc.createBuffer(bundle.assetId);

    const expectedNodes = new Map();
    let trisBefore = 0;
    let trisAfter = 0;
    let simplifiedNodeCount = 0;

    for (const entry of bundle.entries) {
      const fileMap = nodeIndexBySourceKey.get(`${sha}::${entry.source.file}`);
      const bakedParts = [];

      for (let partIndex = 0; partIndex < entry.source.nodes.length; partIndex++) {
        const srcNodeName = entry.source.nodes[partIndex];
        const srcNode = fileMap.get(srcNodeName);
        const rawGeom = bakeNodeGeometry(srcNode);
        const baselineBounds = computeBounds(rawGeom.positions);
        const rawTris = Math.floor(rawGeom.indices.length / 3);
        trisBefore += rawTris;
        bakedParts.push(rawGeom);

        // Conservative per-primitive simplification ONLY for dense bone/muscle meshes
        let outGeom = rawGeom;
        if ((entry.kind === 'bone' || entry.kind === 'muscle') && rawTris > 3000) {
          const ratio = rawTris > 10000 ? 0.40 : 0.55;
          const simp = simplifyBakedGeometry(rawGeom, {
            ratio,
            error: 0.001,
            maxBboxDelta: 0.0003,
          });
          if (simp.simplified) {
            outGeom = simp.geom;
            simplifiedNodeCount++;
          }
        } else if (entry.kind === 'organ' && fromBp3d && rawTris > 3000) {
          const simp = simplifyBakedGeometry(rawGeom, {
            ratio: 0.35,
            error: 0.0002,
            errorInMetres: true,
            maxBboxDelta: 0.0003,
          });
          if (simp.simplified) {
            outGeom = simp.geom;
            simplifiedNodeCount++;
          }
        } else if (isTubular(bundle.system) && entry.kind !== 'organ' && rawTris > 500) {
          // Thin tubes: a limit relative to a long nerve's size would flatten it, so use a fixed one.
          const simp = simplifyBakedGeometry(rawGeom, {
            ratio: 0.3,
            error: 0.0001,
            errorInMetres: true,
            maxBboxDelta: 0.0003,
          });
          if (simp.simplified) {
            outGeom = simp.geom;
            simplifiedNodeCount++;
          }
        }

        const outTris = Math.floor(outGeom.indices.length / 3);
        trisAfter += outTris;

        const outNodeName = `s__${entry.structureId}__${partIndex}`;
        addBakedMeshNode(doc, scene, buffer, {
          nodeName: outNodeName,
          extras: { structureId: entry.structureId },
          geom: outGeom,
        });

        expectedNodes.set(outNodeName, {
          structureId: entry.structureId,
          baselineBounds,
          rawTris,
          outTris,
        });

        meshBindings.push({
          structureId: entry.structureId,
          side: entry.side,
          assetId: bundle.assetId,
          nodeName: outNodeName,
          sourcePart: `${entry.source.file}: ${srcNodeName}`,
          sources: [
            {
              sourceId,
              locator: `${entry.source.file}: ${srcNodeName}`,
            },
          ],
          verification: VERIFICATION_STAMP,
        });
      }

      bakedByStructureId.set(entry.structureId, bakedParts);
    }

    // Apply quantization + meshopt compression (no join/flatten/instance/merge/dedup)
    await doc.transform(
      quantize({ quantizePosition: 14, quantizeNormal: 10, normalizeWeights: false }),
      meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
    );

    const glbBytes = await compressedIo.writeBinary(doc);
    const sha256 = sha256Hex(glbBytes);
    const hash8 = sha256.slice(0, 8);
    const fileName = `${bundle.filePrefix}.${hash8}.glb`;
    const outPath = path.join(MODELS_OUT_DIR, fileName);

    removeStaleBundleFiles(bundle.filePrefix, fileName);
    fs.writeFileSync(outPath, glbBytes);
    totalRegionBytes += glbBytes.byteLength;
    bytesByRegionGroup.set(
      bundle.regionGroup,
      (bytesByRegionGroup.get(bundle.regionGroup) ?? 0) + glbBytes.byteLength,
    );

    // Decode written GLB and strictly assert node inventory + 0.5 mm bbox accuracy
    const decodedNodes = await decodeGlbInventory(outPath, compressedIo);
    if (decodedNodes.length !== expectedNodes.size) {
      throw new Error(
        `Bundle ${bundle.assetId}: decoded node count ${decodedNodes.length} !== expected ${expectedNodes.size}`,
      );
    }

    let maxErrMm = 0;
    const seenDecoded = new Set();
    for (const dn of decodedNodes) {
      const exp = expectedNodes.get(dn.nodeName);
      if (!exp) {
        throw new Error(`Bundle ${bundle.assetId}: unexpected decoded node "${dn.nodeName}"`);
      }
      if (seenDecoded.has(dn.nodeName)) {
        throw new Error(`Bundle ${bundle.assetId}: duplicate decoded node "${dn.nodeName}"`);
      }
      seenDecoded.add(dn.nodeName);

      if (dn.extras?.structureId !== exp.structureId) {
        throw new Error(
          `Bundle ${bundle.assetId}: node "${dn.nodeName}" extras.structureId "${dn.extras?.structureId}" !== "${exp.structureId}"`,
        );
      }

      const deltaM = maxBoundsDiff(dn.bounds, exp.baselineBounds);
      maxErrMm = Math.max(maxErrMm, deltaM * 1000);
      if (deltaM > BBOX_TOLERANCE_M) {
        throw new Error(
          `Bundle ${bundle.assetId}: node "${dn.nodeName}" world bbox error ${(deltaM * 1000).toFixed(3)} mm exceeds 0.500 mm limit`,
        );
      }
    }

    const modifications = [
      fromBp3d
        ? 'Converted OBJ to glTF/GLB; scaled by 0.97475 and shifted to fit the Z-Anatomy skull'
        : 'Converted FBX to glTF/GLB via fbx2gltf (0.9.7-p1)',
      'Baked world transforms into glTF meters (+Y up, +Z anterior, -X anatomical right)',
      'Dropped source materials, UVs, tangents, and vertex colors; retained positions and normals',
      'Renamed nodes to s__<structureId>__<partIndex> with extras.structureId',
    ];
    if (simplifiedNodeCount > 0) {
      modifications.push(
        isTubular(bundle.system)
          ? `Per-primitive MeshoptSimplifier on ${bundle.system} meshes (>500 tris, error<=0.1mm, bbox drift<=0.3mm; ${simplifiedNodeCount} nodes simplified)`
          : `Per-primitive MeshoptSimplifier on dense ${bundle.system} meshes (>3000 tris, error<=0.1%, bbox drift<=0.3mm; ${simplifiedNodeCount} nodes simplified)`,
      );
    }
    modifications.push(
      'Quantized attributes (14-bit position, 10-bit normal) and compressed via EXT_meshopt_compression (level=medium)',
    );

    manifestAssets.push({
      id: bundle.assetId,
      path: `models/${fileName}`,
      sha256,
      bytes: glbBytes.byteLength,
      ...(fromBp3d
        ? {
            source: 'BodyParts3D',
            author: 'BodyParts3D © The Database Center for Life Science',
            url: bundle.sourceRelease.url,
            version: sha,
            license: {
              id: 'CC-BY-4.0',
              url: 'https://creativecommons.org/licenses/by/4.0/',
              noticeUrl: 'models/LICENSE.md',
            },
            attribution: BP3D_ATTRIBUTION_VERBATIM,
          }
        : {
            source: 'Z-Anatomy (derived from BodyParts3D)',
            author: 'Gauthier Kervyn / Z-Anatomy; BodyParts3D © The Database Center for Life Science',
            url: buildZAnatomyRepoUrl(bundle.sourceRelease),
            version: sha,
            license: {
              id: 'CC-BY-SA-4.0',
              url: 'https://creativecommons.org/licenses/by-sa/4.0/',
              noticeUrl: 'models/LICENSE.md',
            },
            attribution: `Z-Anatomy (CC BY-SA 4.0, commit ${sha.slice(0, 7)}), derived from ${BP3D_ATTRIBUTION_VERBATIM}`,
          }),
      modifications,
      structureIds: bundle.entries.map((e) => e.structureId),
      verification: VERIFICATION_STAMP,
    });

    sizeReportBundles.push({
      assetId: bundle.assetId,
      path: `models/${fileName}`,
      bytes: glbBytes.byteLength,
      megabytes: +(glbBytes.byteLength / (1024 * 1024)).toFixed(3),
      structureCount: bundle.entries.length,
      nodeCount: expectedNodes.size,
      trianglesBefore: trisBefore,
      trianglesAfter: trisAfter,
      simplifiedNodeCount,
      maxBboxErrorMm: +maxErrMm.toFixed(4),
    });

    console.log(
      `[bundle] ${fileName}: ${(glbBytes.byteLength / 1024).toFixed(1)} KB | nodes=${expectedNodes.size} | tris ${trisBefore}->${trisAfter} | maxBboxErr=${maxErrMm.toFixed(3)} mm`,
    );
  }

  // 3. Build shared whole-body overview.<hash8>.glb (simplified full skeleton + body surface silhouette)
  {
    const overviewSha = primarySourceRelease.commit;
    const overviewRepoUrl = buildZAnatomyRepoUrl(primarySourceRelease);
    const skelMap = nodeIndexBySourceKey.get(`${overviewSha}::SkeletalSystem100.fbx`);
    const regMap = nodeIndexBySourceKey.get(`${overviewSha}::Regions of human body100.fbx`);

    const skelGeoms = [];
    let skelTrisBefore = 0;
    for (const name of Array.from(skelMap.keys()).sort()) {
      // Exclude Z-Anatomy .j/.i/.t callout leader lines and .o*/.e* muscle attachment paint patches
      if (/\.(j|i|t)$/.test(name) || /\.(o\d*[rl]|e\d*[rl])$/.test(name)) continue;
      const g = bakeNodeGeometry(skelMap.get(name));
      skelTrisBefore += Math.floor(g.indices.length / 3);
      // Simplify individual dense bones before merging so thin ribs/vertebrae keep shape
      const tris = Math.floor(g.indices.length / 3);
      if (tris > 300) {
        const ratio = tris > 4000 ? 0.14 : 0.25;
        const s = simplifyBakedGeometry(g, { ratio, error: 0.008 });
        skelGeoms.push(s.geom);
      } else {
        skelGeoms.push(g);
      }
    }
    const mergedSkel = mergeBakedGeometries(skelGeoms);
    const skelTrisAfter = Math.floor(mergedSkel.indices.length / 3);

    const surfGeoms = [];
    let surfTrisBefore = 0;
    for (const name of Array.from(regMap.keys()).sort()) {
      // Exclude .j callout lines, hair, eyelashes, nails/perionyx for a clean body silhouette
      if (/\.(j|i|t)$/.test(name)) continue;
      if (/hair|eyelash|nail plate|perionyx/i.test(name)) continue;
      const g = bakeNodeGeometry(regMap.get(name));
      surfTrisBefore += Math.floor(g.indices.length / 3);
      const tris = Math.floor(g.indices.length / 3);
      if (tris > 200) {
        const s = simplifyBakedGeometry(g, { ratio: 0.45, error: 0.004 });
        surfGeoms.push(s.geom);
      } else {
        surfGeoms.push(g);
      }
    }
    const mergedSurf = mergeBakedGeometries(surfGeoms);
    const surfTrisAfter = Math.floor(mergedSurf.indices.length / 3);

    const overviewDoc = new Document();
    overviewDoc.getRoot().getAsset().generator = '3dbody-assets-pipeline';
    const overviewScene = overviewDoc.createScene('overview');
    const overviewBuffer = overviewDoc.createBuffer('overview');

    addBakedMeshNode(overviewDoc, overviewScene, overviewBuffer, {
      nodeName: 'context__skeleton',
      extras: { role: 'overview_context' },
      geom: mergedSkel,
    });
    addBakedMeshNode(overviewDoc, overviewScene, overviewBuffer, {
      nodeName: 'context__body_surface',
      extras: { role: 'overview_context' },
      geom: mergedSurf,
    });

    await overviewDoc.transform(
      quantize({ quantizePosition: 14, quantizeNormal: 8, normalizeWeights: false }),
      meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
    );

    const glbBytes = await compressedIo.writeBinary(overviewDoc);
    if (glbBytes.byteLength > OVERVIEW_MAX_BYTES) {
      throw new Error(
        `overview GLB (${glbBytes.byteLength} bytes) exceeds 6 MB budget (${OVERVIEW_MAX_BYTES} bytes)`,
      );
    }

    const sha256 = sha256Hex(glbBytes);
    const hash8 = sha256.slice(0, 8);
    const fileName = `overview.${hash8}.glb`;
    const outPath = path.join(MODELS_OUT_DIR, fileName);

    removeStaleBundleFiles('overview', fileName);
    fs.writeFileSync(outPath, glbBytes);

    const decodedOverview = await decodeGlbInventory(outPath, compressedIo);
    const decodedNames = decodedOverview.map((n) => n.nodeName).sort();
    if (decodedNames.join(',') !== 'context__body_surface,context__skeleton') {
      throw new Error(`Unexpected overview decoded nodes: ${decodedNames.join(', ')}`);
    }

    manifestAssets.push({
      id: 'overview',
      path: `models/${fileName}`,
      sha256,
      bytes: glbBytes.byteLength,
      source: 'Z-Anatomy (derived from BodyParts3D)',
      author: 'Gauthier Kervyn / Z-Anatomy; BodyParts3D © The Database Center for Life Science',
      url: overviewRepoUrl,
      version: overviewSha,
      license: {
        id: 'CC-BY-SA-4.0',
        url: 'https://creativecommons.org/licenses/by-sa/4.0/',
        noticeUrl: 'models/LICENSE.md',
      },
      attribution: `Z-Anatomy (CC BY-SA 4.0, commit ${overviewSha.slice(0, 7)}), derived from ${BP3D_ATTRIBUTION_VERBATIM}`,
      modifications: [
        'Converted SkeletalSystem100.fbx and Regions of human body100.fbx to glTF/GLB via fbx2gltf (0.9.7-p1)',
        'Excluded callout leader lines (.j/.i/.t), bone attachment paint patches (.o*/.e*), hairs, and nails',
        'Baked world transforms into glTF meters (+Y up, +Z anterior, -X anatomical right)',
        'Simplified per-part meshes and combined non-pickable whole-body context into context__skeleton and context__body_surface',
        'Quantized attributes (14-bit position, 8-bit normal) and compressed via EXT_meshopt_compression (level=medium)',
      ],
      structureIds: [],
      verification: VERIFICATION_STAMP,
    });

    sizeReportBundles.push({
      assetId: 'overview',
      path: `models/${fileName}`,
      bytes: glbBytes.byteLength,
      megabytes: +(glbBytes.byteLength / (1024 * 1024)).toFixed(3),
      structureCount: 0,
      nodeCount: 2,
      trianglesBefore: skelTrisBefore + surfTrisBefore,
      trianglesAfter: skelTrisAfter + surfTrisAfter,
      simplifiedNodeCount: 2,
      maxBboxErrorMm: null,
      details: {
        skeletonTrisBefore: skelTrisBefore,
        skeletonTrisAfter: skelTrisAfter,
        bodySurfaceTrisBefore: surfTrisBefore,
        bodySurfaceTrisAfter: surfTrisAfter,
      },
    });

    console.log(
      `[overview] ${fileName}: ${(glbBytes.byteLength / 1024).toFixed(1)} KB | skel ${skelTrisBefore}->${skelTrisAfter} | surf ${surfTrisBefore}->${surfTrisAfter}`,
    );
  }

  // 4. Compute opted-in bone-derived region capsules & membership suggestions
  const regionProxies = computeAllRegionProxies(configs, bakedByStructureId);
  const membershipSuggestions = computeRegionMembershipSuggestions(
    allStructures,
    bakedByStructureId,
    regionProxies,
  );

  // 5. Sort all generated collections deterministically and write JSON outputs
  manifestAssets.sort((a, b) => a.id.localeCompare(b.id));
  meshBindings.sort((a, b) =>
    a.assetId.localeCompare(b.assetId) || a.nodeName.localeCompare(b.nodeName),
  );
  sizeReportBundles.sort((a, b) => a.assetId.localeCompare(b.assetId));

  fs.writeFileSync(
    path.join(DATA_OUT_DIR, 'assets-manifest.json'),
    stableJson({ assets: manifestAssets }),
    'utf8',
  );
  fs.writeFileSync(
    path.join(DATA_OUT_DIR, 'mesh-bindings.json'),
    stableJson({ bindings: meshBindings }),
    'utf8',
  );
  fs.writeFileSync(
    path.join(DATA_OUT_DIR, 'region-proxies.json'),
    stableJson({ regionProxies }),
    'utf8',
  );

  // Coverage report (across all configs)
  const foundConcepts = new Map();
  for (const s of allStructures) {
    if (!foundConcepts.has(s.conceptId)) {
      foundConcepts.set(s.conceptId, {
        conceptId: s.conceptId,
        kind: s.kind,
        systems: s.systems,
        sourceFile: s.source.file,
        sides: {},
      });
    }
    foundConcepts.get(s.conceptId).sides[s.side] = {
      structureId: s.structureId,
      nodes: s.source.nodes,
    };
  }
  const coverageReport = {
    sourceRelease: primarySourceRelease,
    summary: {
      foundConceptCount: foundConcepts.size,
      foundStructureCount: allStructures.length,
      absentConceptCount: allAbsent.length,
      absentStructureCount: allAbsent.reduce((acc, a) => acc + a.sides.length, 0),
    },
    found: Array.from(foundConcepts.values()).sort((a, b) =>
      a.conceptId.localeCompare(b.conceptId),
    ),
    absent: [...allAbsent].sort((a, b) => a.conceptId.localeCompare(b.conceptId)),
  };
  fs.writeFileSync(
    path.join(__dirname, 'coverage-report.json'),
    stableJson(coverageReport),
    'utf8',
  );

  // Size report (preserve exact schema for upper-limb-only builds; generalize for multi-region)
  const overviewBytes = sizeReportBundles.find((b) => b.assetId === 'overview')?.bytes ?? 0;
  const perBundleOk = sizeReportBundles
    .filter((b) => b.assetId !== 'overview')
    .every((b) => b.bytes <= 5 * 1024 * 1024);
  const isUpperLimbOnly = configs.length === 1 && configs[0].regionGroup === 'upper_limb';

  let sizeReport;
  if (isUpperLimbOnly) {
    const totalUpperLimbBytes = bytesByRegionGroup.get('upper_limb') ?? 0;
    sizeReport = {
      sourceRelease: primarySourceRelease,
      totals: {
        upperLimbBytes: totalUpperLimbBytes,
        upperLimbMegabytes: +(totalUpperLimbBytes / (1024 * 1024)).toFixed(3),
        overviewBytes,
        overviewMegabytes: +(overviewBytes / (1024 * 1024)).toFixed(3),
        allModelsBytes: totalUpperLimbBytes + overviewBytes,
        allModelsMegabytes: +((totalUpperLimbBytes + overviewBytes) / (1024 * 1024)).toFixed(3),
      },
      budgets: {
        perUpperLimbBundlePreferredMaxMB: 5,
        allUpperLimbMaxMB: 20,
        overviewMaxMB: 6,
        allBudgetsMet:
          perBundleOk &&
          totalUpperLimbBytes <= 20 * 1024 * 1024 &&
          overviewBytes <= 6 * 1024 * 1024,
      },
      bundles: sizeReportBundles,
    };
  } else {
    const byRegionGroup = {};
    for (const regionGroup of Array.from(bytesByRegionGroup.keys()).sort()) {
      const bytes = bytesByRegionGroup.get(regionGroup) ?? 0;
      byRegionGroup[regionGroup] = {
        bytes,
        megabytes: +(bytes / (1024 * 1024)).toFixed(3),
      };
    }
    sizeReport = {
      sourceRelease: primarySourceRelease,
      totals: {
        regionBundlesBytes: totalRegionBytes,
        regionBundlesMegabytes: +(totalRegionBytes / (1024 * 1024)).toFixed(3),
        overviewBytes,
        overviewMegabytes: +(overviewBytes / (1024 * 1024)).toFixed(3),
        allModelsBytes: totalRegionBytes + overviewBytes,
        allModelsMegabytes: +((totalRegionBytes + overviewBytes) / (1024 * 1024)).toFixed(3),
        byRegionGroup,
      },
      budgets: {
        perBundlePreferredMaxMB: 5,
        overviewMaxMB: 6,
        allBudgetsMet: perBundleOk && overviewBytes <= 6 * 1024 * 1024,
      },
      bundles: sizeReportBundles,
    };
  }
  fs.writeFileSync(
    path.join(__dirname, 'size-report.json'),
    stableJson(sizeReport),
    'utf8',
  );

  fs.writeFileSync(
    path.join(__dirname, 'region-membership-suggestions.json'),
    stableJson(membershipSuggestions),
    'utf8',
  );

  console.log(
    `\n[done] Built ${manifestAssets.length} GLBs across ${configs.length} config(s) | regions=${+(totalRegionBytes / (1024 * 1024)).toFixed(3)} MB | overview=${sizeReport.totals.overviewMegabytes} MB | total=${sizeReport.totals.allModelsMegabytes} MB`,
  );
}

main().catch((err) => {
  console.error('[assets:build] FAILED:', err);
  process.exit(1);
});
