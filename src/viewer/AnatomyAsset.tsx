import { Component, Suspense, useEffect, useMemo, type ReactNode } from 'react';
import * as THREE from 'three';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { AssetManifestEntry, AtlasIndex, Id } from '@/lib/anatomy/index';
import { assetUrl } from '@/lib/paths';
import type { AtlasState } from '@/state/atlas';
import {
  isAppearancePickable,
  resolveAppearance,
  type StructureAppearance,
} from './appearance';
import { OVERVIEW_ASSET_ID, reconcileLoadedAsset } from './bundles';
import { appearanceToMaterialState, type AnatomyMaterialLibrary } from './materials';
import { ORGAN_COLORS } from './organColors';
import { resolveStructureIdFromObject } from './picking';
import type { SceneRegistry } from './sceneRegistry';

const NOOP_RAYCAST: THREE.Mesh['raycast'] = () => {
  // Intentionally disabled for hidden, ghost, skeleton context, or region-pick mode meshes.
};

export interface AnatomyAssetProps {
  readonly entry: AssetManifestEntry;
  readonly index: AtlasIndex;
  readonly atlasState: AtlasState;
  readonly relatedDepthById: ReadonlyMap<Id, number>;
  readonly hoveredId: Id | null;
  readonly contextOpacity: number;
  readonly focusOnly: boolean;
  readonly showSkeletonContext: boolean;
  readonly regionPickMode: boolean;
  readonly requestedAssetIds: ReadonlySet<Id>;
  readonly materialLibrary: AnatomyMaterialLibrary;
  readonly registry: SceneRegistry;
  readonly onPointerDownStructure: (structureId: Id, event: ThreeEvent<PointerEvent>) => void;
  readonly onPointerUpStructure: (structureId: Id, event: ThreeEvent<PointerEvent>) => void;
  readonly onPointerOverStructure: (structureId: Id, event: ThreeEvent<PointerEvent>) => void;
  readonly onPointerOutStructure: (structureId: Id, event: ThreeEvent<PointerEvent>) => void;
  readonly onAssetLoaded?: (assetId: Id) => void;
  readonly onAssetError?: (assetId: Id, error: Error) => void;
}

interface BoundMeshRecord {
  readonly mesh: THREE.Mesh;
  readonly structureId: Id;
  readonly nodeName: string;
  /** Colour of the mesh: its organ's own shade, or its system's ID. */
  readonly colorKey: string;
  readonly originalRaycast: THREE.Mesh['raycast'];
}

interface OverviewFallbackMeshRecord {
  readonly mesh: THREE.Mesh;
  readonly originalRaycast: THREE.Mesh['raycast'];
}

function buildNodeBindingMap(assetId: Id, index: AtlasIndex): Map<string, Id> {
  const map = new Map<string, Id>();
  for (const [structureId, bindings] of index.bindingsByStructureId.entries()) {
    for (const binding of bindings) {
      if (binding.assetId === assetId) {
        map.set(binding.nodeName, structureId);
      }
    }
  }
  return map;
}

function AnatomyAssetContent({
  entry,
  index,
  atlasState,
  relatedDepthById,
  hoveredId,
  contextOpacity,
  focusOnly,
  showSkeletonContext,
  regionPickMode,
  requestedAssetIds,
  materialLibrary,
  registry,
  onPointerDownStructure,
  onPointerUpStructure,
  onPointerOverStructure,
  onPointerOutStructure,
  onAssetLoaded,
}: AnatomyAssetProps) {
  const url = useMemo(() => assetUrl(entry.path), [entry.path]);
  const { invalidate } = useThree();

  // Disable external Draco CDN and attach bundled Three.js MeshoptDecoder directly.
  const gltf = useGLTF(url, false, false, (loader) => {
    loader.setMeshoptDecoder(MeshoptDecoder);
  });

  // Clone scene hierarchy while sharing cached BufferGeometry instances.
  const { clonedScene, boundMeshes, overviewMeshes } = useMemo(() => {
    const cloned = gltf.scene.clone(true);
    const nodeMap = buildNodeBindingMap(entry.id, index);
    const bound: BoundMeshRecord[] = [];
    const overviewFallback: OverviewFallbackMeshRecord[] = [];

    cloned.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const originalRaycast = obj.raycast.bind(obj);
      const structureId = resolveStructureIdFromObject(obj, nodeMap);

      // Start hidden and non-pickable so late loads of unrequested bundles never flash.
      obj.visible = false;
      obj.raycast = NOOP_RAYCAST;

      if (structureId !== null && index.structuresById.has(structureId)) {
        const structure = index.structuresById.get(structureId);
        const colorKey = ORGAN_COLORS[structure?.conceptId ?? ''] ?? structure?.systems[0] ?? 'skeletal';
        obj.userData['resolvedStructureId'] = structureId;
        bound.push({
          mesh: obj,
          structureId,
          nodeName: obj.name || obj.parent?.name || `s__${structureId}__0`,
          colorKey,
          originalRaycast,
        });
      } else if (entry.id === OVERVIEW_ASSET_ID) {
        overviewFallback.push({ mesh: obj, originalRaycast });
      }
    });

    return {
      clonedScene: cloned,
      boundMeshes: bound,
      overviewMeshes: overviewFallback,
    };
  }, [gltf.scene, entry.id, index]);

  const isRequested = reconcileLoadedAsset(entry.id, requestedAssetIds);

  // Register meshes into the scene registry while requested; unregister when unrequested or unmounted.
  useEffect(() => {
    if (!isRequested) {
      return;
    }

    registry.registerAsset(
      entry.id,
      boundMeshes.map((rec) => ({
        nodeName: rec.nodeName,
        structureId: rec.structureId,
        mesh: rec.mesh,
      })),
      overviewMeshes.map((rec) => rec.mesh),
    );
    onAssetLoaded?.(entry.id);
    invalidate();

    return () => {
      registry.unregisterAsset(entry.id);
      invalidate();
    };
  }, [entry.id, isRequested, boundMeshes, overviewMeshes, registry, onAssetLoaded, invalidate]);

  // Resolve and apply cached materials, visibility, and raycastability whenever state changes.
  useEffect(() => {
    const isOverview = entry.id === OVERVIEW_ASSET_ID;

    for (const rec of boundMeshes) {
      if (!isRequested) {
        rec.mesh.visible = false;
        rec.mesh.raycast = NOOP_RAYCAST;
        continue;
      }

      const appearance: StructureAppearance = resolveAppearance(
        rec.structureId,
        atlasState,
        index,
        {
          hoveredId,
          contextOpacity,
          focusOnly,
          relatedDepthById,
        },
      );

      if (appearance === 'hidden') {
        // Overview skeleton bones may still show as faint non-pickable context when skeletal is off.
        if (isOverview && showSkeletonContext) {
          rec.mesh.visible = true;
          rec.mesh.material = materialLibrary.getMaterial(rec.colorKey, 'skeleton_context');
          rec.mesh.raycast = NOOP_RAYCAST;
        } else {
          rec.mesh.visible = false;
          rec.mesh.raycast = NOOP_RAYCAST;
        }
        continue;
      }

      const matState = appearanceToMaterialState(appearance);
      if (matState === null) {
        rec.mesh.visible = false;
        rec.mesh.raycast = NOOP_RAYCAST;
        continue;
      }

      rec.mesh.visible = true;
      rec.mesh.material = materialLibrary.getMaterial(rec.colorKey, matState);
      rec.mesh.raycast =
        !regionPickMode && isAppearancePickable(appearance)
          ? rec.originalRaycast
          : NOOP_RAYCAST;
    }

    for (const rec of overviewMeshes) {
      if (isRequested && showSkeletonContext) {
        rec.mesh.visible = true;
        rec.mesh.material = materialLibrary.getMaterial('skeletal', 'skeleton_context');
      } else {
        rec.mesh.visible = false;
      }
      rec.mesh.raycast = NOOP_RAYCAST;
    }

    invalidate();
  }, [
    entry.id,
    isRequested,
    boundMeshes,
    overviewMeshes,
    atlasState,
    index,
    hoveredId,
    contextOpacity,
    focusOnly,
    relatedDepthById,
    showSkeletonContext,
    regionPickMode,
    materialLibrary,
    invalidate,
  ]);

  const extractHitStructureId = (event: ThreeEvent<PointerEvent>): Id | null => {
    const id = event.object.userData['resolvedStructureId'];
    return typeof id === 'string' && id.length > 0 ? id : null;
  };

  return (
    <primitive
      object={clonedScene}
      onPointerDown={(event: ThreeEvent<PointerEvent>) => {
        if (regionPickMode) return;
        const id = extractHitStructureId(event);
        if (!id) return;
        event.stopPropagation();
        onPointerDownStructure(id, event);
      }}
      onPointerUp={(event: ThreeEvent<PointerEvent>) => {
        if (regionPickMode) return;
        const id = extractHitStructureId(event);
        if (!id) return;
        event.stopPropagation();
        onPointerUpStructure(id, event);
      }}
      onPointerOver={(event: ThreeEvent<PointerEvent>) => {
        if (regionPickMode) return;
        const id = extractHitStructureId(event);
        if (!id) return;
        event.stopPropagation();
        onPointerOverStructure(id, event);
      }}
      onPointerOut={(event: ThreeEvent<PointerEvent>) => {
        if (regionPickMode) return;
        const id = extractHitStructureId(event);
        if (!id) return;
        event.stopPropagation();
        onPointerOutStructure(id, event);
      }}
    />
  );
}

interface AssetErrorBoundaryProps {
  readonly assetId: Id;
  readonly retryNonce: number;
  readonly onError?: (assetId: Id, error: Error) => void;
  readonly children: ReactNode;
}

interface AssetErrorBoundaryState {
  readonly hasError: boolean;
}

class AssetErrorBoundary extends Component<AssetErrorBoundaryProps, AssetErrorBoundaryState> {
  override state: AssetErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AssetErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error): void {
    this.props.onError?.(this.props.assetId, error);
  }

  override componentDidUpdate(prevProps: AssetErrorBoundaryProps): void {
    if (prevProps.retryNonce !== this.props.retryNonce && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

export interface ManagedAnatomyAssetProps extends AnatomyAssetProps {
  readonly retryNonce: number;
}

/**
 * Per-bundle Suspense + ErrorBoundary wrapper so one bundle loading or failing
 * never blocks or crashes sibling anatomy bundles.
 */
export function ManagedAnatomyAsset({ retryNonce, ...props }: ManagedAnatomyAssetProps) {
  return (
    <AssetErrorBoundary
      assetId={props.entry.id}
      retryNonce={retryNonce}
      onError={(id, err) => props.onAssetError?.(id, err)}
    >
      <Suspense fallback={null}>
        <AnatomyAssetContent {...props} />
      </Suspense>
    </AssetErrorBoundary>
  );
}
