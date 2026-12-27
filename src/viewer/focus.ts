import type { GeometryMode, RegionProxy, Vec3 } from '@/lib/anatomy/schema';
import { MODEL_FRAME, VIEW_PRESET_DIRECTIONS, type CameraViewPreset } from './frame';

/**
 * Joints contain whole long bones (the knee lists the femur and tibia) and the neck contains long back
 * muscles, so framing all their members would show the entire limb or back. They are framed by their
 * click zone instead.
 */
export function isFramedByZone(regionId: string): boolean {
  return /^(?:neck|(?:shoulder|elbow|wrist|hip|knee|ankle)_(?:left|right))$/.test(regionId);
}

export interface FocusSphere {
  readonly center: Vec3;
  readonly radius: number;
}

/** Sphere that encloses a region's click zone. */
export function zoneSphere(zone: RegionProxy): FocusSphere {
  if (zone.kind === 'ellipsoid') {
    return { center: zone.center, radius: Math.max(...zone.radii) };
  }
  const { a, b } = zone;
  return {
    center: [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5],
    radius: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * 0.5 + zone.radius,
  };
}

/** Click zones that frame a region instead of its members; empty when its members frame it. */
export function framingZoneIds(regionId: string): readonly string[] {
  if (regionId === 'head_and_neck') return ['head', 'neck'];
  return isFramedByZone(regionId) ? [regionId] : [];
}

/** Smallest sphere around both spheres. */
export function mergeSpheres(a: FocusSphere, b: FocusSphere): FocusSphere {
  const offset = sub(b.center, a.center);
  const gap = length(offset);
  if (gap + b.radius <= a.radius) return a;
  if (gap + a.radius <= b.radius) return b;
  const radius = (gap + a.radius + b.radius) / 2;
  return { center: add(a.center, scale(offset, (radius - a.radius) / gap)), radius };
}

/** Sides that some regions have to be seen from: elsewhere, the trunk hides them. */
const REGION_VIEW_DIRECTIONS: Readonly<Record<string, Vec3>> = {
  back: MODEL_FRAME.posterior,
  thorax: MODEL_FRAME.anterior,
  abdomen: MODEL_FRAME.anterior,
};

/** Keeps the current viewing angle unless it shows the region from the wrong side. */
export function regionViewEye(regionId: string, eye: Vec3, target: Vec3): Vec3 {
  const wanted = REGION_VIEW_DIRECTIONS[regionId];
  if (!wanted) return eye;
  const axis = normalize(sub(eye, target), MODEL_FRAME.anterior);
  const facing = axis[0] * wanted[0] + axis[1] * wanted[1] + axis[2] * wanted[2];
  return facing > 0.3 ? eye : add(target, wanted);
}

/**
 * Smallest sphere to frame around a structure in the head. Fitting the view to a tiny nerve there would
 * put the camera inside the skull.
 */
export const MIN_HEAD_FOCUS_RADIUS = 0.05;

/** The same for the trunk and neck, where a close view of a short vessel ends up inside its neighbours. */
export const MIN_TRUNK_FOCUS_RADIUS = 0.045;

/** Smallest radius to frame around a structure, given a test for the regions it is in. */
export function minFocusRadius(isInRegion: (regionId: string) => boolean): number {
  if (isInRegion('head')) return MIN_HEAD_FOCUS_RADIUS;
  return ['neck', 'thorax', 'abdomen', 'pelvis'].some(isInRegion) ? MIN_TRUNK_FOCUS_RADIUS : 0;
}

/**
 * Extra room around the click zone so the neighbouring structures stay in view,
 * and more around the shoulder so the brachial plexus is in view.
 */
export function zoneFocusMargin(regionId: string): number {
  if (regionId === 'shoulder_left' || regionId === 'shoulder_right') {
    return 2;
  }
  return 1.35;
}

/**
 * Returns true when selecting a structure should animate the camera to frame its mesh.
 * Text-only structures open details without camera motion.
 */
export function shouldFocusStructureOnSelect(geometry: GeometryMode | undefined): boolean {
  return geometry === 'bound';
}

/** Margin multiplier from architecture §5: `1.15 * radius / sin(min(v, h))`. */
export const FOCUS_PADDING_FACTOR = 1.15;
/** Maximum camera focus tween duration in milliseconds (per brief: <= 600 ms). */
export const FOCUS_TWEEN_DURATION_MS = 450;

export interface CameraPose {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly distance: number;
  readonly minDistance: number;
  readonly maxDistance: number;
  readonly near: number;
  readonly far: number;
}

export interface FocusOptions {
  /**
   * Fraction of viewport height occluded at the bottom (e.g. mobile bottom sheet ~0.44).
   * When > 0, shifts camera target and position downward along the camera's up vector
   * so the focused structure appears centered in the visible upper portion of the screen.
   */
  readonly bottomOcclusionFraction?: number;
  /** Optional scene-wide bounding radius (meters) so far plane always encompasses visible context. */
  readonly sceneRadius?: number;
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function scale(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function length(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function normalize(v: Vec3, fallback: Vec3): Vec3 {
  const len = length(v);
  if (!Number.isFinite(len) || len < 1e-6) {
    return fallback;
  }
  return [v[0] / len, v[1] / len, v[2] / len];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

/**
 * Computes the perspective fit distance for a bounding sphere of `radius` meters:
 * `v = (fovDeg * PI / 180) / 2`
 * `h = atan(tan(v) * aspect)`
 * `distance = 1.15 * radius / sin(min(v, h))`
 */
export function computeFitDistance(
  radius: number,
  fovDeg: number,
  aspect: number,
): number {
  if (!Number.isFinite(radius) || radius <= 0) {
    return 0;
  }
  const safeFovDeg = Math.min(Math.max(fovDeg, 5), 160);
  const safeAspect = Number.isFinite(aspect) && aspect > 0.05 ? aspect : 1;

  const v = (safeFovDeg * Math.PI) / 360;
  const h = Math.atan(Math.tan(v) * safeAspect);
  const limitingHalfAngle = Math.min(v, h);
  const sinAngle = Math.sin(limitingHalfAngle);

  return (FOCUS_PADDING_FACTOR * radius) / Math.max(sinAngle, 1e-4);
}

/**
 * Computes camera position, controls target, distance limits, and near/far planes
 * to frame a bounding sphere along the existing eye-to-target axis (or a fallback axis).
 *
 * Returns `null` if the bounding sphere is empty (`radius <= 0` or non-finite).
 */
export function computeFocusPose(
  sphereCenter: Vec3,
  sphereRadius: number,
  currentEye: Vec3,
  currentTarget: Vec3,
  fovDeg: number,
  aspect: number,
  options?: FocusOptions,
): CameraPose | null {
  if (
    !Number.isFinite(sphereRadius) ||
    sphereRadius <= 0 ||
    !sphereCenter.every(Number.isFinite)
  ) {
    return null;
  }

  const distance = computeFitDistance(sphereRadius, fovDeg, aspect);
  const eyeAxis = normalize(sub(currentEye, currentTarget), MODEL_FRAME.anterior);

  let target: Vec3 = sphereCenter;
  let position: Vec3 = add(sphereCenter, scale(eyeAxis, distance));

  // If a mobile bottom sheet occludes the bottom portion of the screen, pan camera & target
  // downward along the camera's local up axis so the object sits in the unobstructed upper region.
  const occlusion = options?.bottomOcclusionFraction ?? 0;
  if (occlusion > 0 && occlusion < 0.85) {
    const v = (Math.min(Math.max(fovDeg, 5), 160) * Math.PI) / 360;
    const halfFrustumHeight = distance * Math.tan(v);
    const shiftWorld = occlusion * halfFrustumHeight;

    // Camera forward points from position -> target (-eyeAxis).
    const worldUp = MODEL_FRAME.up;
    const rightVec = normalize(cross(worldUp, eyeAxis), MODEL_FRAME.bodyLeft);
    const cameraUp = normalize(cross(eyeAxis, rightVec), worldUp);

    const panDelta = scale(cameraUp, -shiftWorld);
    target = add(target, panDelta);
    position = add(position, panDelta);
  }

  const contextRadius = Math.max(sphereRadius, options?.sceneRadius ?? MODEL_FRAME.defaultRadius);
  const minDistance = Math.max(0.05, Math.min(sphereRadius * 0.4, distance * 0.15));
  const maxDistance = Math.max(distance * 4, contextRadius * 10, 6);
  const near = Math.max(0.005, Math.min(0.05, distance * 0.02));
  const far = Math.max(distance + contextRadius * 6, 40);

  return {
    position,
    target,
    distance,
    minDistance,
    maxDistance,
    near,
    far,
  };
}

/**
 * Computes a camera pose for a toolbar preset view (Front / Back / Left / Right / Reset),
 * defined strictly relative to `MODEL_FRAME`.
 */
export function computeCameraPresetPose(
  preset: CameraViewPreset,
  boundsCenter: Vec3,
  boundsRadius: number,
  fovDeg: number,
  aspect: number,
  options?: FocusOptions,
): CameraPose {
  const effectiveRadius =
    Number.isFinite(boundsRadius) && boundsRadius > 0
      ? boundsRadius
      : MODEL_FRAME.defaultRadius;
  const effectiveCenter = boundsCenter.every(Number.isFinite)
    ? boundsCenter
    : MODEL_FRAME.defaultTarget;

  const dir = VIEW_PRESET_DIRECTIONS[preset];
  const syntheticEye = add(effectiveCenter, scale(dir, 1));
  const pose = computeFocusPose(
    effectiveCenter,
    effectiveRadius,
    syntheticEye,
    effectiveCenter,
    fovDeg,
    aspect,
    options,
  );

  if (pose) {
    return pose;
  }

  return {
    position: add(MODEL_FRAME.defaultTarget, scale(dir, MODEL_FRAME.defaultDistance)),
    target: MODEL_FRAME.defaultTarget,
    distance: MODEL_FRAME.defaultDistance,
    minDistance: 0.15,
    maxDistance: 12,
    near: 0.02,
    far: 100,
  };
}

/** Cubic ease-out curve for camera focus transitions. */
export function easeOutCubic(t: number): number {
  const clamped = Math.min(Math.max(t, 0), 1);
  return 1 - (1 - clamped) ** 3;
}
