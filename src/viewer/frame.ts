import type { Vec3 } from '@/lib/anatomy/schema';

/**
 * Authoritative anatomical coordinate frame for all 3D Body GLB assets and region proxies.
 *
 * Units: glTF meters.
 * Up axis: +Y.
 * Anterior (direction the model faces): +Z.
 * Body's right side: -X (body's left side: +X).
 *
 * Keep all frame-dependent math referencing these constants so any future frame
 * adjustment happens in one place.
 */
export const MODEL_FRAME = {
  units: 'meters' as const,
  up: [0, 1, 0] as Vec3,
  anterior: [0, 0, 1] as Vec3,
  posterior: [0, 0, -1] as Vec3,
  bodyRight: [-1, 0, 0] as Vec3,
  bodyLeft: [1, 0, 0] as Vec3,
  /** Approximate standing human torso/shoulder center in meters when no meshes are loaded. */
  defaultTarget: [0, 0.95, 0] as Vec3,
  /** Approximate default bounding radius (meters) for a full-body overview view. */
  defaultRadius: 0.95,
  /** Default camera distance for empty/overview reset view (meters). */
  defaultDistance: 2.8,
} as const;

export type CameraViewPreset = 'front' | 'back' | 'left' | 'right' | 'reset';

/**
 * Unit direction vector pointing FROM the target TOWARD the camera for each preset view.
 * - `front` / `reset`: camera stands on the anterior side (+Z) looking toward the model.
 * - `back`: camera stands on the posterior side (-Z).
 * - `right`: camera stands on the body's right side (-X) looking medially.
 * - `left`: camera stands on the body's left side (+X) looking medially.
 */
export const VIEW_PRESET_DIRECTIONS: Readonly<Record<CameraViewPreset, Vec3>> = {
  front: MODEL_FRAME.anterior,
  back: MODEL_FRAME.posterior,
  right: MODEL_FRAME.bodyRight,
  left: MODEL_FRAME.bodyLeft,
  reset: MODEL_FRAME.anterior,
};

export const DEFAULT_CAMERA_POSITION: readonly [number, number, number] = [
  MODEL_FRAME.defaultTarget[0] + MODEL_FRAME.anterior[0] * MODEL_FRAME.defaultDistance,
  MODEL_FRAME.defaultTarget[1] + MODEL_FRAME.anterior[1] * MODEL_FRAME.defaultDistance + 0.12,
  MODEL_FRAME.defaultTarget[2] + MODEL_FRAME.anterior[2] * MODEL_FRAME.defaultDistance,
];
