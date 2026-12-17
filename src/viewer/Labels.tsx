import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import { formatNodeLabel, type AtlasIndex, type Id } from '@/lib/anatomy/index';
import type { SceneRegistry, WorldBounds } from './sceneRegistry';

const MAX_DIRECT_RELATION_LABELS = 6;
const OFFSCREEN_POS: [number, number] = [-9999, -9999];
const COLLISION_DX = 150;
const COLLISION_DY = 28;
const TOP_MARGIN_PX = 38;
const BOTTOM_MARGIN_PX = 16;

const cornerVec = new THREE.Vector3();
const centerVec = new THREE.Vector3();

export interface LabelsProps {
  readonly visible: boolean;
  readonly isTweening?: boolean;
  readonly selectedId: Id | null;
  readonly relatedDepthById: ReadonlyMap<Id, number>;
  readonly index: AtlasIndex;
  readonly registry: SceneRegistry;
  readonly registryVersion: number;
  readonly onSelectStructure: (structureId: Id) => void;
}

interface LabelEntry {
  readonly structureId: Id;
  readonly text: string;
  readonly bounds: WorldBounds;
  readonly isSelected: boolean;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * Projects a structure's world bounding box to screen space and places its label
 * cleanly above the silhouette so it does not cover the selected structure.
 */
function computeAnchorScreenPos(
  bounds: WorldBounds,
  isSelected: boolean,
  camera: THREE.Camera,
  size: { width: number; height: number },
): [number, number] | null {
  if (size.width <= 0 || size.height <= 0) {
    return null;
  }

  centerVec.set(bounds.center[0], bounds.center[1], bounds.center[2]).project(camera);
  if (centerVec.z < -1 || centerVec.z > 1) {
    return null;
  }

  const centerX = (centerVec.x * 0.5 + 0.5) * size.width;
  const centerY = (-centerVec.y * 0.5 + 0.5) * size.height;

  // Hide related labels whose centers lie outside the viewport to prevent border pile-ups.
  if (
    !isSelected &&
    (centerX < 0 || centerX > size.width || centerY < 0 || centerY > size.height)
  ) {
    return null;
  }

  const [minX3, minY3, minZ3] = bounds.min;
  const [maxX3, maxY3, maxZ3] = bounds.max;
  let minScreenY = centerY;
  let anyCornerInFront = false;

  for (let ix = 0; ix < 2; ix += 1) {
    const wx = ix === 0 ? minX3 : maxX3;
    for (let iy = 0; iy < 2; iy += 1) {
      const wy = iy === 0 ? minY3 : maxY3;
      for (let iz = 0; iz < 2; iz += 1) {
        const wz = iz === 0 ? minZ3 : maxZ3;
        cornerVec.set(wx, wy, wz).project(camera);
        if (cornerVec.z >= -1 && cornerVec.z <= 1) {
          const sy = (-cornerVec.y * 0.5 + 0.5) * size.height;
          if (!anyCornerInFront || sy < minScreenY) {
            minScreenY = sy;
          }
          anyCornerInFront = true;
        }
      }
    }
  }

  const verticalGap = isSelected ? 10 : 8;
  const edgePadX = Math.min(115, size.width * 0.35);
  const x = clamp(centerX, edgePadX, size.width - edgePadX);
  const y = clamp(minScreenY - verticalGap, TOP_MARGIN_PX, size.height - BOTTOM_MARGIN_PX);
  return [x, y];
}

/**
 * Renders screen-space, 3D-anchored compact HTML pills for the selected structure
 * and up to 6 direct relations (`depth === 1`), positioned above each structure's
 * silhouette so the selected anatomy remains unobstructed. Hidden while camera
 * focus tweens are running.
 */
export function Labels({
  visible,
  isTweening = false,
  selectedId,
  relatedDepthById,
  index,
  registry,
  registryVersion,
  onSelectStructure,
}: LabelsProps) {
  const placedRef = useRef<Map<Id, { x: number; y: number }>>(new Map());

  const entries = useMemo<readonly LabelEntry[]>(() => {
    if (!visible || isTweening || selectedId === null) {
      return [];
    }
    // Reference registryVersion so bounds recompute when bundles mount/unmount.
    void registryVersion;

    const list: LabelEntry[] = [];
    const selectedBounds = registry.computeStructureBounds(selectedId);
    if (selectedBounds) {
      list.push({
        structureId: selectedId,
        text: formatNodeLabel(selectedId, index),
        bounds: selectedBounds,
        isSelected: true,
      });
    }

    let directCount = 0;
    for (const [id, depth] of relatedDepthById.entries()) {
      if (depth !== 1 || id === selectedId) continue;
      if (directCount >= MAX_DIRECT_RELATION_LABELS) break;
      const bounds = registry.computeStructureBounds(id);
      if (!bounds) continue;
      list.push({
        structureId: id,
        text: formatNodeLabel(id, index),
        bounds,
        isSelected: false,
      });
      directCount += 1;
    }

    return list;
  }, [visible, isTweening, selectedId, relatedDepthById, index, registry, registryVersion]);

  if (!visible || isTweening || entries.length === 0) {
    return null;
  }

  return (
    <group name="structure-labels">
      {entries.map((entry) => (
        <Html
          key={entry.structureId}
          position={[entry.bounds.center[0], entry.bounds.center[1], entry.bounds.center[2]]}
          zIndexRange={entry.isSelected ? [20, 11] : [10, 1]}
          pointerEvents="none"
          calculatePosition={(_el, camera, size) => {
            const placed = placedRef.current;
            if (placed.has(entry.structureId)) {
              placed.clear();
            }

            const pos = computeAnchorScreenPos(entry.bounds, entry.isSelected, camera, size);
            if (!pos) {
              return OFFSCREEN_POS;
            }

            const x = pos[0];
            let y = pos[1];

            if (!entry.isSelected && placed.size > 0) {
              for (let attempt = 0; attempt < 4; attempt += 1) {
                let overlaps = false;
                for (const other of placed.values()) {
                  if (
                    Math.abs(other.x - x) < COLLISION_DX &&
                    Math.abs(other.y - y) < COLLISION_DY
                  ) {
                    overlaps = true;
                    break;
                  }
                }
                if (!overlaps) break;
                const nextUp = y - COLLISION_DY;
                y =
                  nextUp >= TOP_MARGIN_PX
                    ? nextUp
                    : Math.min(size.height - BOTTOM_MARGIN_PX, y + COLLISION_DY);
              }
            }

            placed.set(entry.structureId, { x, y });
            return [x, y];
          }}
        >
          <button
            type="button"
            className={
              entry.isSelected
                ? 'viewport-label viewport-label--selected'
                : 'viewport-label viewport-label--related'
            }
            onClick={(e) => {
              e.stopPropagation();
              onSelectStructure(entry.structureId);
            }}
          >
            {entry.isSelected ? <span className="viewport-label-tag">Selected:</span> : null}
            <span className="viewport-label-text">{entry.text}</span>
          </button>
        </Html>
      ))}
    </group>
  );
}
