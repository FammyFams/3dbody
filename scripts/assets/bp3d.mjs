/**
 * Reads parts straight from the BodyParts3D 4.0 OBJ release (CC BY 4.0) as a glTF document whose nodes
 * are named by file ID (`FJ1800`), so the rest of the pipeline treats them like any other source file.
 *
 * BodyParts3D is in millimetres with Z up and -Y anterior. Z-Anatomy, which most of the atlas uses, moved
 * and slightly shrank the same skull. `placement` ({ scale, shiftMetres }) puts parts back inside it; it was
 * fitted on five shared skull bones (0.6 mm median distance).
 */
import fs from 'node:fs';
import path from 'node:path';

import { Document } from '@gltf-transform/core';

export const BP3D_FORMAT = 'bp3d-obj';

export function readBp3dParts(objDir, fileIds, { scale, shiftMetres }) {
  const doc = new Document();
  const scene = doc.createScene('bodyparts3d');
  const buffer = doc.createBuffer('bodyparts3d');

  for (const fileId of [...new Set(fileIds)].sort()) {
    const objPath = path.join(objDir, `${fileId}.obj`);
    if (!/^FJ\d+M?$/.test(fileId) || !fs.existsSync(objPath)) {
      throw new Error(`Missing BodyParts3D part in cache: ${objPath}`);
    }
    const positions = [];
    const indices = [];
    for (const line of fs.readFileSync(objPath, 'utf8').split('\n')) {
      if (line.startsWith('v ')) {
        const [x, y, z] = line.trim().split(/\s+/).slice(1).map(Number);
        positions.push(
          (x / 1000) * scale + shiftMetres[0],
          (z / 1000) * scale + shiftMetres[1],
          (-y / 1000) * scale + shiftMetres[2],
        );
      } else if (line.startsWith('f ')) {
        const face = line.trim().split(/\s+/).slice(1).map((v) => parseInt(v, 10) - 1);
        for (let i = 2; i < face.length; i++) indices.push(face[0], face[i - 1], face[i]);
      }
    }
    const primitive = doc
      .createPrimitive()
      .setAttribute(
        'POSITION',
        doc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(buffer),
      )
      .setIndices(
        doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(indices)).setBuffer(buffer),
      );
    scene.addChild(doc.createNode(fileId).setMesh(doc.createMesh(fileId).addPrimitive(primitive)));
  }
  return doc;
}
