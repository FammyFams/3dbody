import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { GizmoHelper, GizmoViewport, OrbitControls, useGLTF, useProgress } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { AssetManifestEntry, AtlasIndex, Id, RegionProxy, Vec3 } from '@/lib/anatomy/index';
import { assetUrl } from '@/lib/paths';
import type { AtlasState } from '@/state/atlas';
import { ManagedAnatomyAsset } from './AnatomyAsset';
import { buildRelatedDepthMap, FOCUS_ONLY_OPACITY } from './appearance';
import {
  createMountedBundleCache,
  getRequestedAssetEntries,
  planStartingView,
  startingByteBudget,
  reconcileMountedBundles,
  shouldRenderSkeletonContext,
  type MountedBundleCache,
} from './bundles';
import {
  computeCameraPresetPose,
  computeFocusPose,
  easeOutCubic,
  FOCUS_TWEEN_DURATION_MS,
  framingZoneIds,
  mergeSpheres,
  MIN_HEAD_FOCUS_RADIUS,
  regionViewEye,
  zoneFocusMargin,
  shouldFocusStructureOnSelect,
  type CameraPose,
  type FocusSphere,
  zoneSphere,
} from './focus';
import { DEFAULT_CAMERA_POSITION, MODEL_FRAME, type CameraViewPreset } from './frame';
import { Labels } from './Labels';
import { AnatomyMaterialLibrary } from './materials';
import { PointerGestureTracker, supportsFinePointerHover } from './picking';
import { RegionProxies } from './RegionProxies';
import { SceneRegistry } from './sceneRegistry';
import './Viewport.css';

export type ViewportTheme = 'light' | 'dark';

export interface CameraPresetCommand {
  readonly preset: CameraViewPreset;
  readonly nonce: number;
}

export interface ViewportProps {
  readonly index: AtlasIndex;
  readonly atlasState: AtlasState;
  readonly regionProxies: readonly RegionProxy[];
  readonly theme: ViewportTheme;
  readonly cameraCommand: CameraPresetCommand | null;
  readonly isMobile: boolean;
  readonly bottomSheetOpen: boolean;
  /** Share of the view that the open sheet covers. */
  readonly bottomSheetFraction: number;
  readonly contextOpacity: number;
  /** Ghost everything except the highlighted structures (Identify mode). */
  readonly focusOnly: boolean;
  readonly showSkeletonContext: boolean;
  readonly showLabels: boolean;
  readonly regionPickMode: boolean;
  readonly onSelectStructure: (structureId: Id | null) => void;
  readonly onSelectRegion: (regionId: Id | null) => void;
}

interface ScenePalette {
  readonly background: string;
  readonly sky: string;
  readonly ground: string;
  readonly gridMajor: string;
  readonly gridMinor: string;
  readonly gizmoLabel: string;
}

const SCENE_PALETTES: Record<ViewportTheme, ScenePalette> = {
  light: {
    background: '#ebeff3',
    sky: '#ffffff',
    ground: '#cdd6df',
    gridMajor: '#aebbc8',
    gridMinor: '#d3dce4',
    gizmoLabel: '#ffffff',
  },
  dark: {
    background: '#121820',
    sky: '#dce5f0',
    ground: '#1d2733',
    gridMajor: '#384a5e',
    gridMinor: '#212c38',
    gizmoLabel: '#ffffff',
  },
};

const ORBIT_TOUCHES = {
  ONE: THREE.TOUCH.ROTATE,
  TWO: THREE.TOUCH.DOLLY_PAN,
};

const STRUCTURE_TARGET_PREFIX = 'struct:';
const REGION_TARGET_PREFIX = 'region:';

function detectWebGLSupport(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  try {
    const hasCtor =
      typeof window.WebGL2RenderingContext !== 'undefined' ||
      typeof window.WebGLRenderingContext !== 'undefined';
    if (!hasCtor) {
      return false;
    }
    const probeCanvas = document.createElement('canvas');
    const context =
      probeCanvas.getContext('webgl2') ??
      probeCanvas.getContext('webgl') ??
      probeCanvas.getContext('experimental-webgl');
    if (!context) {
      return false;
    }
    if ('getExtension' in context && typeof context.getExtension === 'function') {
      const loseExt = context.getExtension('WEBGL_lose_context') as {
        loseContext?: () => void;
      } | null;
      loseExt?.loseContext?.();
    }
    return true;
  } catch {
    return false;
  }
}

interface CameraTween {
  readonly startPosition: THREE.Vector3;
  readonly startTarget: THREE.Vector3;
  readonly endPosition: THREE.Vector3;
  readonly endTarget: THREE.Vector3;
  readonly endPose: CameraPose;
  readonly startTimeMs: number;
  readonly durationMs: number;
}

interface StampRecord {
  readonly targetKey: string;
  readonly timeStamp: number;
}

interface AtlasSceneProps {
  readonly index: AtlasIndex;
  readonly atlasState: AtlasState;
  readonly regionProxies: readonly RegionProxy[];
  readonly theme: ViewportTheme;
  readonly palette: ScenePalette;
  readonly cameraCommand: CameraPresetCommand | null;
  readonly isMobile: boolean;
  readonly bottomSheetOpen: boolean;
  /** Share of the view that the open sheet covers. */
  readonly bottomSheetFraction: number;
  readonly prefersReducedMotion: boolean;
  readonly contextOpacity: number;
  /** Ghost everything except the highlighted structures (Identify mode). */
  readonly focusOnly: boolean;
  readonly showSkeletonContext: boolean;
  readonly showLabels: boolean;
  readonly regionPickMode: boolean;
  readonly retryNonce: number;
  readonly onSelectStructure: (structureId: Id | null) => void;
  readonly onSelectRegion: (regionId: Id | null) => void;
  readonly onAssetLoaded: (assetId: Id) => void;
  readonly onAssetError: (assetId: Id, error: Error) => void;
}

function AtlasScene({
  index,
  atlasState,
  regionProxies,
  theme,
  palette,
  cameraCommand,
  isMobile,
  bottomSheetOpen,
  bottomSheetFraction,
  prefersReducedMotion,
  contextOpacity,
  focusOnly,
  showSkeletonContext,
  showLabels,
  regionPickMode,
  retryNonce,
  onSelectStructure,
  onSelectRegion,
  onAssetLoaded,
  onAssetError,
}: AtlasSceneProps) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const tweenRef = useRef<CameraTween | null>(null);
  const gestureTrackerRef = useRef<PointerGestureTracker>(new PointerGestureTracker());
  const downStampRef = useRef<StampRecord | null>(null);
  const upStampRef = useRef<StampRecord | null>(null);
  const pendingFocusRef = useRef<{ readonly kind: 'structure' | 'region'; readonly id: Id } | null>(
    null,
  );
  const lastFocusedSelectionRef = useRef<Id | null>(null);
  const lastFocusedRegionRef = useRef<Id | null>(null);

  const [hoveredId, setHoveredId] = useState<Id | null>(null);
  const [registryVersion, setRegistryVersion] = useState(0);
  const [isCameraTweening, setIsCameraTweening] = useState(false);

  const { camera, gl, size, events, invalidate } = useThree();

  const registry = useMemo(() => new SceneRegistry(), []);
  useEffect(() => {
    return registry.subscribe(() => {
      setRegistryVersion(registry.getVersion());
    });
  }, [registry]);

  const materialLibrary = useMemo(
    () => new AnatomyMaterialLibrary(index.systems, contextOpacity, theme === 'dark'),
    // Recreate only if index.systems identity changes; theme & opacity update in place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [index.systems],
  );

  useEffect(() => {
    return () => {
      materialLibrary.dispose();
    };
  }, [materialLibrary]);

  useEffect(() => {
    materialLibrary.refreshTheme(theme === 'dark');
    invalidate();
  }, [theme, materialLibrary, invalidate]);

  useEffect(() => {
    materialLibrary.setGhostOpacity(focusOnly ? FOCUS_ONLY_OPACITY : contextOpacity);
    invalidate();
  }, [contextOpacity, focusOnly, materialLibrary, invalidate]);

  useEffect(() => {
    if (regionPickMode) {
      setHoveredId(null);
    }
  }, [regionPickMode]);

  const relatedDepthById = useMemo(
    () => buildRelatedDepthMap(atlasState, index),
    [atlasState, index],
  );

  const requestedEntries = useMemo(
    () => getRequestedAssetEntries(atlasState, index, { startingByteBudget: startingByteBudget(isMobile) }),
    [atlasState, index, isMobile],
  );

  const requestedAssetIds = useMemo(
    () => new Set<Id>(requestedEntries.map((e) => e.id)),
    [requestedEntries],
  );

  const requestedKey = useMemo(
    () => requestedEntries.map((e) => e.id).join('\0'),
    [requestedEntries],
  );

  const [mountedCacheState, setMountedCacheState] = useState<{
    readonly index: AtlasIndex;
    readonly requestedKey: string;
    readonly cache: MountedBundleCache;
    readonly mountedEntries: readonly AssetManifestEntry[];
    readonly evictedEntries: readonly AssetManifestEntry[];
  }>(() => {
    const initial = reconcileMountedBundles(createMountedBundleCache(), requestedEntries);
    return {
      index,
      requestedKey,
      cache: initial.cache,
      mountedEntries: initial.mountedEntries,
      evictedEntries: initial.evictedEntries,
    };
  });

  if (mountedCacheState.index !== index || mountedCacheState.requestedKey !== requestedKey) {
    const baseCache =
      mountedCacheState.index === index ? mountedCacheState.cache : createMountedBundleCache();
    const next = reconcileMountedBundles(baseCache, requestedEntries);
    setMountedCacheState({
      index,
      requestedKey,
      cache: next.cache,
      mountedEntries: next.mountedEntries,
      evictedEntries: next.evictedEntries,
    });
  }

  useEffect(() => {
    if (mountedCacheState.evictedEntries.length === 0) return;
    const mountedPaths = new Set(mountedCacheState.mountedEntries.map((entry) => entry.path));
    for (const evicted of mountedCacheState.evictedEntries) {
      if (!mountedPaths.has(evicted.path)) {
        useGLTF.clear(assetUrl(evicted.path));
      }
    }
  }, [mountedCacheState]);

  const renderSkeletonContext = useMemo(
    () => shouldRenderSkeletonContext(atlasState.activeSystemIds, showSkeletonContext, index),
    [atlasState.activeSystemIds, showSkeletonContext, index],
  );

  // Apply camera pose either immediately (reduced motion) or with <= 600 ms cubic tween.
  const applyCameraPose = useCallback(
    (pose: CameraPose) => {
      const controls = controlsRef.current;
      const persp = camera instanceof THREE.PerspectiveCamera ? camera : null;

      if (persp) {
        persp.near = pose.near;
        persp.far = pose.far;
        persp.updateProjectionMatrix();
      }
      if (controls) {
        controls.minDistance = pose.minDistance;
        controls.maxDistance = pose.maxDistance;
      }

      if (prefersReducedMotion || !controls) {
        tweenRef.current = null;
        setIsCameraTweening(false);
        camera.position.set(pose.position[0], pose.position[1], pose.position[2]);
        if (controls) {
          controls.target.set(pose.target[0], pose.target[1], pose.target[2]);
          controls.update();
        } else {
          camera.lookAt(pose.target[0], pose.target[1], pose.target[2]);
        }
        invalidate();
        return;
      }

      tweenRef.current = {
        startPosition: camera.position.clone(),
        startTarget: controls.target.clone(),
        endPosition: new THREE.Vector3(pose.position[0], pose.position[1], pose.position[2]),
        endTarget: new THREE.Vector3(pose.target[0], pose.target[1], pose.target[2]),
        endPose: pose,
        startTimeMs: performance.now(),
        durationMs: FOCUS_TWEEN_DURATION_MS,
      };
      setIsCameraTweening(true);
      invalidate();
    },
    [camera, prefersReducedMotion, invalidate],
  );

  // Advance active focus tween on demand frames.
  useFrame(() => {
    const tween = tweenRef.current;
    const controls = controlsRef.current;
    if (!tween || !controls) return;

    const elapsed = performance.now() - tween.startTimeMs;
    const t = tween.durationMs <= 0 ? 1 : Math.min(elapsed / tween.durationMs, 1);
    const eased = easeOutCubic(t);

    camera.position.lerpVectors(tween.startPosition, tween.endPosition, eased);
    controls.target.lerpVectors(tween.startTarget, tween.endTarget, eased);
    controls.update();

    if (t >= 1) {
      tweenRef.current = null;
      camera.updateMatrixWorld();
      setIsCameraTweening(false);
      invalidate();
    } else {
      invalidate();
    }
  });

  // Cancel any active camera focus animation immediately on user OrbitControls interaction.
  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const handleStart = () => {
      tweenRef.current = null;
      pendingFocusRef.current = null;
      setIsCameraTweening(false);
    };
    controls.addEventListener('start', handleStart);
    return () => {
      controls.removeEventListener('start', handleStart);
    };
  }, []);

  const getFocusMetrics = useCallback(() => {
    const persp = camera instanceof THREE.PerspectiveCamera ? camera : null;
    const fov = persp?.fov ?? 40;
    const aspect = size.height > 0 ? size.width / size.height : 1;
    const controls = controlsRef.current;
    const eye: Vec3 = [camera.position.x, camera.position.y, camera.position.z];
    const target: Vec3 = controls
      ? [controls.target.x, controls.target.y, controls.target.z]
      : MODEL_FRAME.defaultTarget;
    const sceneSphere = registry.computeVisibleSceneSphere();
    const bottomOcclusionFraction = isMobile && bottomSheetOpen ? bottomSheetFraction : 0;
    return {
      fov,
      aspect,
      eye,
      target,
      sceneRadius: sceneSphere?.radius ?? MODEL_FRAME.defaultRadius,
      bottomOcclusionFraction,
    };
  }, [camera, size.width, size.height, registry, isMobile, bottomSheetOpen, bottomSheetFraction]);

  const focusStructureNow = useCallback(
    (structureId: Id): boolean => {
      const structure = index.structuresById.get(structureId);
      // Text-only records open without camera motion (architecture §5).
      if (!shouldFocusStructureOnSelect(structure?.geometry)) {
        return true;
      }

      const expectedBindings = index.bindingsByStructureId.get(structureId);
      const mountedMeshes = registry.getMeshes(structureId);
      if (mountedMeshes.length === 0) {
        return false;
      }
      if (expectedBindings && mountedMeshes.length < expectedBindings.length) {
        return false;
      }

      const sphere = registry.computeUnionSphereForStructures([structureId]);
      if (!sphere) {
        return false;
      }

      const inHead = index.regions.getExpandedMembers('head').has(structureId);
      const m = getFocusMetrics();
      const pose = computeFocusPose(
        sphere.center,
        inHead ? Math.max(sphere.radius, MIN_HEAD_FOCUS_RADIUS) : sphere.radius,
        m.eye,
        m.target,
        m.fov,
        m.aspect,
        {
          bottomOcclusionFraction: m.bottomOcclusionFraction,
          sceneRadius: m.sceneRadius,
        },
      );
      if (pose) {
        applyCameraPose(pose);
      }
      return true;
    },
    [index, registry, getFocusMetrics, applyCameraPose],
  );

  const focusRegionNow = useCallback(
    (regionId: Id): boolean => {
      const members = index.regions.getExpandedMembers(regionId);
      const zonesOf = (ids: readonly string[]) =>
        regionProxies.filter((p) => ids.includes(p.regionId)).map(zoneSphere);
      const framing = zonesOf(framingZoneIds(regionId));

      // Joints, the head and the neck frame click zones; other regions only when no member is loaded.
      let sphere: FocusSphere | null;
      if (framing.length > 0) {
        const zone = framing.reduce(mergeSpheres);
        sphere = { center: zone.center, radius: zone.radius * zoneFocusMargin(regionId) };
      } else {
        sphere = registry.computeUnionSphereForStructures(members) ?? zonesOf([regionId])[0] ?? null;
      }

      if (!sphere) {
        return false;
      }

      const m = getFocusMetrics();
      const pose = computeFocusPose(
        sphere.center,
        sphere.radius,
        regionViewEye(regionId, m.eye, m.target),
        m.target,
        m.fov,
        m.aspect,
        {
          bottomOcclusionFraction: m.bottomOcclusionFraction,
          sceneRadius: m.sceneRadius,
        },
      );
      if (pose) {
        applyCameraPose(pose);
      }
      return true;
    },
    [index, registry, regionProxies, getFocusMetrics, applyCameraPose],
  );

  // Trigger focus when selectedId changes.
  useEffect(() => {
    const selectedId = atlasState.selectedId;
    if (selectedId === lastFocusedSelectionRef.current) {
      return;
    }
    lastFocusedSelectionRef.current = selectedId;

    if (selectedId === null) {
      pendingFocusRef.current = null;
      return;
    }

    if (!focusStructureNow(selectedId)) {
      pendingFocusRef.current = { kind: 'structure', id: selectedId };
    } else {
      pendingFocusRef.current = null;
    }
  }, [atlasState.selectedId, focusStructureNow]);

  // Trigger focus when regionId changes (and no specific structure is selected).
  useEffect(() => {
    const regionId = atlasState.regionId;
    if (regionId === lastFocusedRegionRef.current) {
      return;
    }
    lastFocusedRegionRef.current = regionId;

    if (regionId === null || atlasState.selectedId !== null) {
      return;
    }

    if (!focusRegionNow(regionId)) {
      pendingFocusRef.current = { kind: 'region', id: regionId };
    } else {
      pendingFocusRef.current = null;
    }
  }, [atlasState.regionId, atlasState.selectedId, focusRegionNow]);

  // Complete any pending focus once the newly requested bundle mounts its meshes.
  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;

    if (pending.kind === 'structure') {
      if (atlasState.selectedId !== pending.id) {
        pendingFocusRef.current = null;
        return;
      }
      if (focusStructureNow(pending.id)) {
        pendingFocusRef.current = null;
      }
    } else {
      if (atlasState.regionId !== pending.id || atlasState.selectedId !== null) {
        pendingFocusRef.current = null;
        return;
      }
      if (focusRegionNow(pending.id)) {
        pendingFocusRef.current = null;
      }
    }
  }, [registryVersion, atlasState.selectedId, atlasState.regionId, focusStructureNow, focusRegionNow]);

  // Re-frame gently when the mobile bottom sheet opens over an active selection.
  useEffect(() => {
    if (!isMobile || !bottomSheetOpen || atlasState.selectedId === null) {
      return;
    }
    focusStructureNow(atlasState.selectedId);
  }, [isMobile, bottomSheetOpen, atlasState.selectedId, focusStructureNow]);

  // Handle toolbar view preset commands (Front / Back / Left / Right / Reset).
  useEffect(() => {
    if (!cameraCommand) return;
    pendingFocusRef.current = null;

    const m = getFocusMetrics();
    const visibleSphere =
      cameraCommand.preset === 'reset'
        ? registry.computeVisibleSceneSphere()
        : atlasState.selectedId !== null
          ? registry.computeUnionSphereForStructures([atlasState.selectedId]) ??
            registry.computeVisibleSceneSphere()
          : atlasState.regionId !== null
            ? registry.computeUnionSphereForStructures(
                index.regions.getExpandedMembers(atlasState.regionId),
              ) ?? registry.computeVisibleSceneSphere()
            : registry.computeVisibleSceneSphere();

    const pose = computeCameraPresetPose(
      cameraCommand.preset,
      visibleSphere?.center ?? MODEL_FRAME.defaultTarget,
      visibleSphere?.radius ?? MODEL_FRAME.defaultRadius,
      m.fov,
      m.aspect,
      {
        bottomOcclusionFraction: m.bottomOcclusionFraction,
        sceneRadius: m.sceneRadius,
      },
    );
    applyCameraPose(pose);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraCommand]);

  useEffect(() => {
    invalidate();
  }, [palette, isMobile, invalidate]);

  // Wire pointer gesture tracker onto R3F's connected event container so our bubble listeners
  // run AFTER R3F raycast handlers stamp `downStampRef` / `upStampRef` for the same event.
  useEffect(() => {
    const domElement = gl.domElement;
    const eventTarget: HTMLElement =
      events.connected instanceof HTMLElement ? events.connected : domElement;
    const tracker = gestureTrackerRef.current;

    const handleDomPointerDown = (event: PointerEvent) => {
      if (event.target !== domElement) {
        return;
      }
      const stamped =
        downStampRef.current && downStampRef.current.timeStamp === event.timeStamp
          ? downStampRef.current.targetKey
          : null;
      tracker.begin(event.pointerId, event.clientX, event.clientY, stamped, event.isPrimary);
    };

    const handleDomPointerMove = (event: PointerEvent) => {
      tracker.move(event.pointerId, event.clientX, event.clientY);
    };

    const handleDomPointerUp = (event: PointerEvent) => {
      const stamped =
        upStampRef.current && upStampRef.current.timeStamp === event.timeStamp
          ? upStampRef.current.targetKey
          : null;
      const result = tracker.end(event.pointerId, event.clientX, event.clientY, stamped);

      if (result.kind === 'select') {
        if (result.id.startsWith(STRUCTURE_TARGET_PREFIX)) {
          onSelectStructure(result.id.slice(STRUCTURE_TARGET_PREFIX.length));
        } else if (result.id.startsWith(REGION_TARGET_PREFIX)) {
          onSelectRegion(result.id.slice(REGION_TARGET_PREFIX.length));
        }
      } else if (result.kind === 'deselect') {
        if (!regionPickMode) {
          onSelectStructure(null);
        }
      }
    };

    const handleDomPointerCancel = (event: PointerEvent) => {
      tracker.cancel(event.pointerId);
    };

    const handleDomPointerLeave = (event: PointerEvent) => {
      tracker.cancel(event.pointerId);
      setHoveredId(null);
    };

    eventTarget.addEventListener('pointerdown', handleDomPointerDown);
    eventTarget.addEventListener('pointermove', handleDomPointerMove);
    eventTarget.addEventListener('pointerup', handleDomPointerUp);
    eventTarget.addEventListener('pointercancel', handleDomPointerCancel);
    domElement.addEventListener('lostpointercapture', handleDomPointerCancel);
    eventTarget.addEventListener('pointerleave', handleDomPointerLeave);

    return () => {
      eventTarget.removeEventListener('pointerdown', handleDomPointerDown);
      eventTarget.removeEventListener('pointermove', handleDomPointerMove);
      eventTarget.removeEventListener('pointerup', handleDomPointerUp);
      eventTarget.removeEventListener('pointercancel', handleDomPointerCancel);
      domElement.removeEventListener('lostpointercapture', handleDomPointerCancel);
      eventTarget.removeEventListener('pointerleave', handleDomPointerLeave);
    };
  }, [gl.domElement, events.connected, regionPickMode, onSelectStructure, onSelectRegion]);

  const handlePointerDownStructure = useCallback(
    (structureId: Id, event: ThreeEvent<PointerEvent>) => {
      downStampRef.current = {
        targetKey: `${STRUCTURE_TARGET_PREFIX}${structureId}`,
        timeStamp: event.nativeEvent.timeStamp,
      };
    },
    [],
  );

  const handlePointerUpStructure = useCallback(
    (structureId: Id, event: ThreeEvent<PointerEvent>) => {
      upStampRef.current = {
        targetKey: `${STRUCTURE_TARGET_PREFIX}${structureId}`,
        timeStamp: event.nativeEvent.timeStamp,
      };
    },
    [],
  );

  const handlePointerOverStructure = useCallback((structureId: Id) => {
    if (!supportsFinePointerHover()) return;
    setHoveredId(structureId);
  }, []);

  const handlePointerOutStructure = useCallback((structureId: Id) => {
    setHoveredId((current) => (current === structureId ? null : current));
  }, []);

  const handlePointerDownRegion = useCallback(
    (regionId: Id, event: ThreeEvent<PointerEvent>) => {
      downStampRef.current = {
        targetKey: `${REGION_TARGET_PREFIX}${regionId}`,
        timeStamp: event.nativeEvent.timeStamp,
      };
    },
    [],
  );

  const handlePointerUpRegion = useCallback(
    (regionId: Id, event: ThreeEvent<PointerEvent>) => {
      upStampRef.current = {
        targetKey: `${REGION_TARGET_PREFIX}${regionId}`,
        timeStamp: event.nativeEvent.timeStamp,
      };
    },
    [],
  );

  const gizmoMargin: [number, number] = isMobile ? [56, 112] : [64, 64];

  return (
    <>
      <color attach="background" args={[palette.background]} />
      <hemisphereLight args={[palette.sky, palette.ground, 0.9]} />
      <directionalLight position={[4, 6, 5]} intensity={1.05} />
      <directionalLight position={[-4, 4, -5]} intensity={0.9} />
      <gridHelper args={[6, 12, palette.gridMajor, palette.gridMinor]} position={[0, 0, 0]} />

      {mountedCacheState.mountedEntries.map((entry) => (
        <ManagedAnatomyAsset
          key={entry.id}
          entry={entry}
          index={index}
          atlasState={atlasState}
          relatedDepthById={relatedDepthById}
          hoveredId={hoveredId}
          contextOpacity={contextOpacity}
          focusOnly={focusOnly}
          showSkeletonContext={renderSkeletonContext}
          regionPickMode={regionPickMode}
          requestedAssetIds={requestedAssetIds}
          materialLibrary={materialLibrary}
          registry={registry}
          retryNonce={retryNonce}
          onPointerDownStructure={handlePointerDownStructure}
          onPointerUpStructure={handlePointerUpStructure}
          onPointerOverStructure={handlePointerOverStructure}
          onPointerOutStructure={handlePointerOutStructure}
          onAssetLoaded={onAssetLoaded}
          onAssetError={onAssetError}
        />
      ))}

      <RegionProxies
        proxies={regionProxies}
        activeRegionId={atlasState.regionId}
        regionPickMode={regionPickMode}
        onPointerDownRegion={handlePointerDownRegion}
        onPointerUpRegion={handlePointerUpRegion}
      />

      <Labels
        visible={showLabels}
        isTweening={isCameraTweening}
        selectedId={atlasState.selectedId}
        relatedDepthById={relatedDepthById}
        index={index}
        registry={registry}
        registryVersion={registryVersion}
        onSelectStructure={(id) => onSelectStructure(id)}
      />

      <OrbitControls
        ref={controlsRef}
        makeDefault
        target={[
          MODEL_FRAME.defaultTarget[0],
          MODEL_FRAME.defaultTarget[1],
          MODEL_FRAME.defaultTarget[2],
        ]}
        enableDamping={!prefersReducedMotion}
        dampingFactor={0.08}
        enablePan
        touches={ORBIT_TOUCHES}
        minDistance={0.15}
        maxDistance={12}
      />

      <GizmoHelper alignment="bottom-right" margin={gizmoMargin}>
        <GizmoViewport
          axisColors={['#c42b2b', '#3d7d52', '#2b5fa8']}
          labelColor={palette.gizmoLabel}
        />
      </GizmoHelper>
    </>
  );
}

function LoadingOverlay() {
  const { active, progress, item, loaded } = useProgress();
  const rounded = Math.round(progress);

  // The welcome screen (Welcome.astro) is outside the app and reads this to say the models are ready.
  useEffect(() => {
    if (!active && loaded > 0) document.documentElement.dataset['modelsReady'] = '';
  }, [active, loaded]);

  return (
    <div
      className={active ? 'viewport-overlay viewport-overlay--loading' : 'sr-only'}
      role="status"
      aria-live="polite"
    >
      {active ? (
        <div className="viewport-message">
          <h2>Loading 3D assets</h2>
          <p>{item ? `Loading ${item} (${rounded}%)` : `Preparing viewport (${rounded}%)`}</p>
          <div className="viewport-progress-track" aria-hidden="true">
            <div className="viewport-progress-fill" style={{ width: `${rounded}%` }} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function Viewport({
  index,
  atlasState,
  regionProxies,
  theme,
  cameraCommand,
  isMobile,
  bottomSheetOpen,
  bottomSheetFraction,
  contextOpacity,
  focusOnly,
  showSkeletonContext,
  showLabels,
  regionPickMode,
  onSelectStructure,
  onSelectRegion,
}: ViewportProps) {
  const [webglSupported] = useState<boolean>(() => detectWebGLSupport());
  const [contextLost, setContextLost] = useState(false);
  const [canvasKey, setCanvasKey] = useState(0);
  const [retryNonce, setRetryNonce] = useState(0);
  const [failedAssets, setFailedAssets] = useState<readonly Id[]>([]);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  const cleanupContextListenersRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = (event: MediaQueryListEvent) => {
      setPrefersReducedMotion(event.matches);
    };
    mediaQuery.addEventListener('change', handleChange);
    return () => {
      mediaQuery.removeEventListener('change', handleChange);
    };
  }, []);

  useEffect(() => {
    return () => {
      cleanupContextListenersRef.current?.();
      cleanupContextListenersRef.current = null;
    };
  }, []);

  const palette = useMemo(() => SCENE_PALETTES[theme], [theme]);

  const { omittedParts } = useMemo(
    () => planStartingView(atlasState, index, { startingByteBudget: startingByteBudget(isMobile) }),
    [atlasState, index, isMobile],
  );

  const handleManualRestore = useCallback(() => {
    cleanupContextListenersRef.current?.();
    cleanupContextListenersRef.current = null;
    setContextLost(false);
    setCanvasKey((current) => current + 1);
  }, []);

  const handleAssetLoaded = useCallback((assetId: Id) => {
    setFailedAssets((prev) => (prev.includes(assetId) ? prev.filter((id) => id !== assetId) : prev));
  }, []);

  const handleAssetError = useCallback((assetId: Id) => {
    setFailedAssets((prev) => (prev.includes(assetId) ? prev : [...prev, assetId]));
  }, []);

  const handleRetryFailedAssets = useCallback(() => {
    for (const assetId of failedAssets) {
      const entry = index.manifest.assets.find((a) => a.id === assetId);
      if (entry) {
        useGLTF.clear(assetUrl(entry.path));
      }
    }
    setFailedAssets([]);
    setRetryNonce((n) => n + 1);
  }, [failedAssets, index.manifest.assets]);

  const browseHref = assetUrl('browse');

  if (!webglSupported) {
    return (
      <div className="viewport-root" role="region" aria-label="3D anatomy viewport unavailable">
        <div className="viewport-overlay">
          <div className="viewport-message" role="status">
            <h2>WebGL is unavailable</h2>
            <p>
              This browser or device does not currently expose a WebGL rendering context for the 3D
              atlas viewport.
            </p>
            <p>
              You can still browse all published anatomical structures, relationships, and
              references using the sidebar lists or the static text browser.
            </p>
            <div className="viewport-message-actions">
              <a href={browseHref}>Open text anatomy browser</a>
              <a href={assetUrl('about')}>About 3D Body</a>
              <a href={assetUrl('credits')}>Credits &amp; Licenses</a>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="viewport-root" role="region" aria-label="Interactive 3D anatomy viewport">
      <div className="viewport-canvas-wrap">
        <Canvas
          key={canvasKey}
          frameloop="demand"
          dpr={[1, 2]}
          camera={{
            position: [
              DEFAULT_CAMERA_POSITION[0],
              DEFAULT_CAMERA_POSITION[1],
              DEFAULT_CAMERA_POSITION[2],
            ],
            fov: 40,
            near: 0.02,
            far: 100,
          }}
          gl={{ antialias: true, powerPreference: 'high-performance' }}
          onCreated={({ gl, invalidate }) => {
            cleanupContextListenersRef.current?.();
            const domElement = gl.domElement;

            const handleContextLost = (event: Event) => {
              event.preventDefault();
              setContextLost(true);
            };

            const handleContextRestored = () => {
              setContextLost(false);
              invalidate();
            };

            domElement.addEventListener('webglcontextlost', handleContextLost, false);
            domElement.addEventListener('webglcontextrestored', handleContextRestored, false);

            cleanupContextListenersRef.current = () => {
              domElement.removeEventListener('webglcontextlost', handleContextLost, false);
              domElement.removeEventListener('webglcontextrestored', handleContextRestored, false);
            };
          }}
        >
          <Suspense fallback={null}>
            <AtlasScene
              index={index}
              atlasState={atlasState}
              regionProxies={regionProxies}
              theme={theme}
              palette={palette}
              cameraCommand={cameraCommand}
              isMobile={isMobile}
              bottomSheetOpen={bottomSheetOpen}
              bottomSheetFraction={bottomSheetFraction}
              prefersReducedMotion={prefersReducedMotion}
              contextOpacity={contextOpacity}
              focusOnly={focusOnly}
              showSkeletonContext={showSkeletonContext}
              showLabels={showLabels}
              regionPickMode={regionPickMode}
              retryNonce={retryNonce}
              onSelectStructure={onSelectStructure}
              onSelectRegion={onSelectRegion}
              onAssetLoaded={handleAssetLoaded}
              onAssetError={handleAssetError}
            />
          </Suspense>
        </Canvas>
      </div>

      <LoadingOverlay />

      {failedAssets.length > 0 ? (
        <div className="viewport-banner" role="alert">
          <span>
            Failed to load {failedAssets.length}{' '}
            {failedAssets.length === 1 ? '3D bundle' : '3D bundles'}: {failedAssets.join(', ')}.
          </span>
          <button
            type="button"
            className="viewport-action-btn"
            onClick={handleRetryFailedAssets}
          >
            Retry
          </button>
        </div>
      ) : null}

      {regionPickMode ? (
        <div className="viewport-mode-banner" role="status">
          Region pick mode active — select a highlighted region volume
        </div>
      ) : omittedParts.length > 0 ? (
        <div className="viewport-mode-banner viewport-mode-banner--note" role="status">
          Not fully loaded: {omittedParts.join(', ')}. Choose a region to see more.
        </div>
      ) : null}

      {contextLost ? (
        <div className="viewport-overlay" role="alert">
          <div className="viewport-message">
            <h2>3D viewport context lost</h2>
            <p>
              The browser paused or reset the WebGL context. Automatic restoration has been
              requested.
            </p>
            <div className="viewport-message-actions">
              <button
                type="button"
                className="viewport-action-btn"
                onClick={handleManualRestore}
              >
                Restore viewport
              </button>
              <a href={browseHref}>Open text browser</a>
            </div>
          </div>
        </div>
      ) : null}

      <div className="viewport-hint" aria-hidden="true">
        {isMobile
          ? '1-finger orbit · 2-finger pan & pinch'
          : 'Drag to orbit · Scroll to zoom · Right-drag to pan'}
      </div>
    </div>
  );
}
