import * as THREE from 'three';
import type { Id, Vec3 } from '@/lib/anatomy/schema';

export interface WorldSphere {
  readonly center: Vec3;
  readonly radius: number;
}

export interface WorldBounds {
  readonly min: Vec3;
  readonly max: Vec3;
  readonly center: Vec3;
  readonly radius: number;
}

/**
 * Runtime registry mapping `(assetId, nodeName) -> structureId` and `structureId -> Set<Mesh>`.
 * Managed exclusively by `AnatomyAsset` mount/unmount lifecycles.
 */
export class SceneRegistry {
  private readonly assetNodeToStructure = new Map<string, Id>();
  private readonly structureMeshes = new Map<Id, Set<THREE.Mesh>>();
  private readonly assetMeshes = new Map<Id, Map<THREE.Mesh, Id>>();
  private readonly overviewMeshes = new Set<THREE.Mesh>();
  private version = 0;
  private readonly listeners = new Set<() => void>();

  private key(assetId: Id, nodeName: string): string {
    return `${assetId}::${nodeName}`;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    this.version += 1;
    for (const listener of this.listeners) {
      listener();
    }
  }

  getVersion(): number {
    return this.version;
  }

  registerAsset(
    assetId: Id,
    entries: readonly { readonly nodeName: string; readonly structureId: Id; readonly mesh: THREE.Mesh }[],
    unmappedOverviewMeshes: readonly THREE.Mesh[] = [],
  ): void {
    // Clean any prior registration for this asset first.
    this.unregisterAssetInternal(assetId);

    const meshMap = new Map<THREE.Mesh, Id>();
    for (const entry of entries) {
      this.assetNodeToStructure.set(this.key(assetId, entry.nodeName), entry.structureId);
      meshMap.set(entry.mesh, entry.structureId);

      let set = this.structureMeshes.get(entry.structureId);
      if (!set) {
        set = new Set<THREE.Mesh>();
        this.structureMeshes.set(entry.structureId, set);
      }
      set.add(entry.mesh);
    }

    if (unmappedOverviewMeshes.length > 0) {
      for (const mesh of unmappedOverviewMeshes) {
        this.overviewMeshes.add(mesh);
      }
    }

    this.assetMeshes.set(assetId, meshMap);
    this.notify();
  }

  unregisterAsset(assetId: Id): void {
    if (this.unregisterAssetInternal(assetId)) {
      this.notify();
    }
  }

  private unregisterAssetInternal(assetId: Id): boolean {
    const meshMap = this.assetMeshes.get(assetId);
    let changed = false;

    if (meshMap) {
      for (const [mesh, structureId] of meshMap.entries()) {
        const set = this.structureMeshes.get(structureId);
        if (set) {
          set.delete(mesh);
          if (set.size === 0) {
            this.structureMeshes.delete(structureId);
          }
        }
      }
      this.assetMeshes.delete(assetId);
      changed = true;
    }

    const prefix = `${assetId}::`;
    for (const k of Array.from(this.assetNodeToStructure.keys())) {
      if (k.startsWith(prefix)) {
        this.assetNodeToStructure.delete(k);
        changed = true;
      }
    }

    if (assetId === 'overview' && this.overviewMeshes.size > 0) {
      this.overviewMeshes.clear();
      changed = true;
    }

    return changed;
  }

  getStructureIdForNode(assetId: Id, nodeName: string): Id | undefined {
    return this.assetNodeToStructure.get(this.key(assetId, nodeName));
  }

  getMeshes(structureId: Id): readonly THREE.Mesh[] {
    const set = this.structureMeshes.get(structureId);
    return set ? Array.from(set) : [];
  }

  hasMeshes(structureId: Id): boolean {
    const set = this.structureMeshes.get(structureId);
    return set !== undefined && set.size > 0;
  }

  computeUnionSphereForStructures(structureIds: Iterable<Id>): WorldSphere | null {
    const box = new THREE.Box3();
    let hasAny = false;

    for (const structureId of structureIds) {
      const set = this.structureMeshes.get(structureId);
      if (!set) continue;
      for (const mesh of set) {
        if (!mesh.visible) continue;
        mesh.updateWorldMatrix(true, false);
        box.expandByObject(mesh);
        hasAny = true;
      }
    }

    if (!hasAny || box.isEmpty()) {
      return null;
    }

    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);
    if (!Number.isFinite(sphere.radius) || sphere.radius <= 0) {
      return null;
    }
    return {
      center: [sphere.center.x, sphere.center.y, sphere.center.z],
      radius: sphere.radius,
    };
  }

  computeVisibleSceneSphere(): WorldSphere | null {
    const box = new THREE.Box3();
    let hasAny = false;

    for (const set of this.structureMeshes.values()) {
      for (const mesh of set) {
        if (!mesh.visible) continue;
        mesh.updateWorldMatrix(true, false);
        box.expandByObject(mesh);
        hasAny = true;
      }
    }

    for (const mesh of this.overviewMeshes) {
      if (!mesh.visible) continue;
      mesh.updateWorldMatrix(true, false);
      box.expandByObject(mesh);
      hasAny = true;
    }

    if (!hasAny || box.isEmpty()) {
      return null;
    }

    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);
    if (!Number.isFinite(sphere.radius) || sphere.radius <= 0) {
      return null;
    }
    return {
      center: [sphere.center.x, sphere.center.y, sphere.center.z],
      radius: sphere.radius,
    };
  }

  computeStructureBounds(structureId: Id): WorldBounds | null {
    const set = this.structureMeshes.get(structureId);
    if (!set) return null;

    const box = new THREE.Box3();
    let hasAny = false;
    for (const mesh of set) {
      if (!mesh.visible) continue;
      mesh.updateWorldMatrix(true, false);
      box.expandByObject(mesh);
      hasAny = true;
    }

    if (!hasAny || box.isEmpty()) {
      return null;
    }

    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);
    if (!Number.isFinite(sphere.radius) || sphere.radius <= 0) {
      return null;
    }

    return {
      min: [box.min.x, box.min.y, box.min.z],
      max: [box.max.x, box.max.y, box.max.z],
      center: [sphere.center.x, sphere.center.y, sphere.center.z],
      radius: sphere.radius,
    };
  }

  computeStructureCenter(structureId: Id): Vec3 | null {
    const sphere = this.computeUnionSphereForStructures([structureId]);
    return sphere ? sphere.center : null;
  }
}
