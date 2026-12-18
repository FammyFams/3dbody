import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import type { CapsuleRegionProxy, Id, RegionProxy } from '@/lib/anatomy/schema';
import { supportsFinePointerHover } from './picking';

export interface RegionProxiesProps {
  readonly proxies: readonly RegionProxy[];
  readonly activeRegionId: Id | null;
  readonly regionPickMode: boolean;
  readonly onPointerDownRegion: (regionId: Id, event: ThreeEvent<PointerEvent>) => void;
  readonly onPointerUpRegion: (regionId: Id, event: ThreeEvent<PointerEvent>) => void;
}

interface ZoneTransform {
  readonly position: [number, number, number];
  readonly quaternion: THREE.Quaternion;
  /** Ellipsoids are a unit sphere stretched to their radii. */
  readonly scale: [number, number, number];
}

const UP_VEC = new THREE.Vector3(0, 1, 0);

function capsuleLength(proxy: CapsuleRegionProxy): number {
  return Math.hypot(proxy.b[0] - proxy.a[0], proxy.b[1] - proxy.a[1], proxy.b[2] - proxy.a[2]);
}

function computeZoneTransform(proxy: RegionProxy): ZoneTransform {
  if (proxy.kind === 'ellipsoid') {
    return { position: [...proxy.center], quaternion: new THREE.Quaternion(), scale: [...proxy.radii] };
  }
  const a = new THREE.Vector3(proxy.a[0], proxy.a[1], proxy.a[2]);
  const b = new THREE.Vector3(proxy.b[0], proxy.b[1], proxy.b[2]);
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const delta = b.clone().sub(a);
  const quaternion = new THREE.Quaternion();
  if (delta.length() > 1e-5) {
    quaternion.setFromUnitVectors(UP_VEC, delta.normalize());
  }
  return {
    position: [mid.x, mid.y, mid.z],
    quaternion,
    scale: [1, 1, 1],
  };
}

/** Click shape, or the slightly larger and coarser outline drawn around it on hover. */
function ZoneGeometry({ proxy, outline = false }: { readonly proxy: RegionProxy; readonly outline?: boolean }) {
  if (proxy.kind === 'ellipsoid') {
    return <sphereGeometry args={outline ? [1.03, 16, 12] : [1, 32, 24]} />;
  }
  const length = capsuleLength(proxy);
  return <capsuleGeometry args={outline ? [proxy.radius * 1.03, length, 6, 12] : [proxy.radius, length, 8, 16]} />;
}

/**
 * Returns true if any raycast intersection hit a pickable anatomical structure mesh.
 * Used when `regionPickMode` is OFF so proxies only respond when no structure is under the pointer.
 */
function hasStructureIntersection(event: ThreeEvent<PointerEvent>): boolean {
  for (const hit of event.intersections) {
    const resolved = hit.object.userData['resolvedStructureId'];
    if (typeof resolved === 'string' && resolved.length > 0) {
      return true;
    }
  }
  return false;
}

export function RegionProxies({
  proxies,
  activeRegionId,
  regionPickMode,
  onPointerDownRegion,
  onPointerUpRegion,
}: RegionProxiesProps) {
  const [hoveredRegionId, setHoveredRegionId] = useState<Id | null>(null);
  const { invalidate } = useThree();

  const transforms = useMemo(
    () =>
      proxies.map((proxy) => ({
        proxy,
        transform: computeZoneTransform(proxy),
      })),
    [proxies],
  );

  // Shared materials for invisible pick mode vs visible hovered/selected region pick mode.
  const materials = useMemo(() => {
    const invisible = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });
    const idlePickable = new THREE.MeshBasicMaterial({
      color: '#0891b2',
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
    });
    const hoveredFill = new THREE.MeshBasicMaterial({
      color: '#0891b2',
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    const hoveredOutline = new THREE.MeshBasicMaterial({
      color: '#0891b2',
      wireframe: true,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    const activeFill = new THREE.MeshBasicMaterial({
      color: '#0d9488',
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
    return { invisible, idlePickable, hoveredFill, hoveredOutline, activeFill };
  }, []);

  useEffect(() => {
    return () => {
      materials.invisible.dispose();
      materials.idlePickable.dispose();
      materials.hoveredFill.dispose();
      materials.hoveredOutline.dispose();
      materials.activeFill.dispose();
    };
  }, [materials]);

  useEffect(() => {
    if (!regionPickMode) {
      setHoveredRegionId(null);
    }
    invalidate();
  }, [regionPickMode, hoveredRegionId, activeRegionId, invalidate]);

  if (proxies.length === 0) {
    return null;
  }

  return (
    <group name="region-proxies">
      {transforms.map(({ proxy, transform }) => {
        const isHovered = regionPickMode && hoveredRegionId === proxy.regionId;
        const isSelectedRegion = regionPickMode && activeRegionId === proxy.regionId;
        const mat = !regionPickMode
          ? materials.invisible
          : isHovered
            ? materials.hoveredFill
            : isSelectedRegion
              ? materials.activeFill
              : materials.idlePickable;

        return (
          <group
            key={`${proxy.regionId}__${proxy.side}`}
            position={transform.position}
            quaternion={transform.quaternion}
            scale={transform.scale}
          >
            <mesh
              name={`region__${proxy.regionId}`}
              userData={{ regionProxyId: proxy.regionId }}
              material={mat}
              onPointerDown={(event: ThreeEvent<PointerEvent>) => {
                if (!regionPickMode && hasStructureIntersection(event)) {
                  return;
                }
                event.stopPropagation();
                onPointerDownRegion(proxy.regionId, event);
              }}
              onPointerUp={(event: ThreeEvent<PointerEvent>) => {
                if (!regionPickMode && hasStructureIntersection(event)) {
                  return;
                }
                event.stopPropagation();
                onPointerUpRegion(proxy.regionId, event);
              }}
              onPointerOver={(event: ThreeEvent<PointerEvent>) => {
                if (!regionPickMode || !supportsFinePointerHover()) return;
                event.stopPropagation();
                setHoveredRegionId(proxy.regionId);
              }}
              onPointerOut={(event: ThreeEvent<PointerEvent>) => {
                if (!regionPickMode) return;
                event.stopPropagation();
                setHoveredRegionId((current) => (current === proxy.regionId ? null : current));
              }}
            >
              <ZoneGeometry proxy={proxy} />
            </mesh>

            {isHovered ? (
              <mesh material={materials.hoveredOutline} raycast={() => {}}>
                <ZoneGeometry proxy={proxy} outline />
              </mesh>
            ) : null}
          </group>
        );
      })}
    </group>
  );
}
