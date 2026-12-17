import { useMemo } from 'react';
import { Html } from '@react-three/drei';
import { formatNodeLabel, type AtlasIndex, type Id, type Vec3 } from '@/lib/anatomy/index';
import type { SceneRegistry } from './sceneRegistry';

const MAX_DIRECT_RELATION_LABELS = 12;

export interface LabelsProps {
  readonly visible: boolean;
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
  readonly position: Vec3;
  readonly isSelected: boolean;
}

/**
 * Renders 3D anchored HTML text labels for the selected structure and up to 12
 * direct relations (`depth === 1`), positioned at each structure's bounding-box center.
 * Provides a non-color text signal for selection and relationships.
 */
export function Labels({
  visible,
  selectedId,
  relatedDepthById,
  index,
  registry,
  registryVersion,
  onSelectStructure,
}: LabelsProps) {
  const entries = useMemo<readonly LabelEntry[]>(() => {
    if (!visible || selectedId === null) {
      return [];
    }
    // Reference registryVersion so bounding centers recompute when bundles mount/unmount.
    void registryVersion;

    const list: LabelEntry[] = [];
    const selectedCenter = registry.computeStructureCenter(selectedId);
    if (selectedCenter) {
      list.push({
        structureId: selectedId,
        text: formatNodeLabel(selectedId, index),
        position: selectedCenter,
        isSelected: true,
      });
    }

    let directCount = 0;
    for (const [id, depth] of relatedDepthById.entries()) {
      if (depth !== 1 || id === selectedId) continue;
      if (directCount >= MAX_DIRECT_RELATION_LABELS) break;
      const center = registry.computeStructureCenter(id);
      if (!center) continue;
      list.push({
        structureId: id,
        text: formatNodeLabel(id, index),
        position: center,
        isSelected: false,
      });
      directCount += 1;
    }

    return list;
  }, [visible, selectedId, relatedDepthById, index, registry, registryVersion]);

  if (!visible || entries.length === 0) {
    return null;
  }

  return (
    <group name="structure-labels">
      {entries.map((entry) => (
        <Html
          key={entry.structureId}
          position={[entry.position[0], entry.position[1], entry.position[2]]}
          center
          distanceFactor={2.6}
          zIndexRange={[10, 0]}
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
            {entry.isSelected ? <span className="viewport-label-tag">Selected: </span> : null}
            <span>{entry.text}</span>
          </button>
        </Html>
      ))}
    </group>
  );
}
