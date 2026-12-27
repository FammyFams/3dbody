import { describe, expect, it } from 'vitest';
import {
  computeCameraPresetPose,
  computeFitDistance,
  computeFocusPose,
  FOCUS_PADDING_FACTOR,
  framingZoneIds,
  isFramedByZone,
  mergeSpheres,
  minFocusRadius,
  regionViewEye,
  zoneFocusMargin,
  shouldFocusStructureOnSelect,
} from '@/viewer/focus';
import { MODEL_FRAME } from '@/viewer/frame';

describe('focus distance math and camera presets (src/viewer/focus.ts & frame.ts)', () => {
  it('computes exact fit distance 1.15 * radius / sin(min(v, h)) for landscape and portrait', () => {
    const radius = 0.25;
    const fovDeg = 40;
    const v = (fovDeg * Math.PI) / 360;

    // Landscape (aspect 16/9): vertical FOV is limiting -> min(v, h) === v
    const landscapeDist = computeFitDistance(radius, fovDeg, 16 / 9);
    expect(landscapeDist).toBeCloseTo((FOCUS_PADDING_FACTOR * radius) / Math.sin(v), 6);

    // Portrait (aspect 0.5): horizontal FOV is limiting -> h = atan(tan(v) * 0.5) < v
    const h = Math.atan(Math.tan(v) * 0.5);
    const portraitDist = computeFitDistance(radius, fovDeg, 0.5);
    expect(portraitDist).toBeCloseTo((FOCUS_PADDING_FACTOR * radius) / Math.sin(h), 6);
    expect(portraitDist).toBeGreaterThan(landscapeDist);
  });

  it('frames bounding sphere along existing eye-to-target axis and skips empty bounds', () => {
    expect(
      computeFocusPose([0, 1, 0], 0, [0, 1, 3], [0, 1, 0], 40, 1.5),
    ).toBeNull();
    expect(
      computeFocusPose([0, 1, 0], -0.2, [0, 1, 3], [0, 1, 0], 40, 1.5),
    ).toBeNull();

    // Eye is on the +X / +Z diagonal from current target
    const pose = computeFocusPose(
      [-0.3, 1.1, 0.05],
      0.15,
      [1, 1, 1],
      [0, 1, 0],
      40,
      1.6,
    );
    expect(pose).not.toBeNull();
    if (!pose) return;

    expect(pose.target).toEqual([-0.3, 1.1, 0.05]);
    const dx = pose.position[0] - pose.target[0];
    const dy = pose.position[1] - pose.target[1];
    const dz = pose.position[2] - pose.target[2];
    const actualDist = Math.hypot(dx, dy, dz);

    expect(actualDist).toBeCloseTo(pose.distance, 6);
    // Direction preserved along normalized (1, 0, 1)
    expect(dx / actualDist).toBeCloseTo(Math.SQRT1_2, 5);
    expect(dy / actualDist).toBeCloseTo(0, 5);
    expect(dz / actualDist).toBeCloseTo(Math.SQRT1_2, 5);
    expect(pose.near).toBeGreaterThan(0);
    expect(pose.far).toBeGreaterThan(pose.near);
    expect(pose.minDistance).toBeGreaterThan(0);
    expect(pose.maxDistance).toBeGreaterThan(pose.distance);
  });

  it('shifts camera target downward when mobile bottom sheet occludes bottom of viewport', () => {
    const centered = computeFocusPose([0, 1.0, 0], 0.2, [0, 1.0, 2.0], [0, 1.0, 0], 40, 0.5);
    const shifted = computeFocusPose([0, 1.0, 0], 0.2, [0, 1.0, 2.0], [0, 1.0, 0], 40, 0.5, {
      bottomOcclusionFraction: 0.44,
    });

    expect(centered).not.toBeNull();
    expect(shifted).not.toBeNull();
    if (!centered || !shifted) return;

    // Looking lower places the structure higher in the visible upper portion above the bottom sheet
    expect(shifted.target[1]).toBeLessThan(centered.target[1]);
    expect(shifted.position[1]).toBeLessThan(centered.position[1]);
    // Distance from camera to target remains unchanged
    expect(shifted.distance).toBeCloseTo(centered.distance, 6);
  });

  it('computes Front, Back, Left, and Right preset views relative to MODEL_FRAME', () => {
    const center = MODEL_FRAME.defaultTarget;
    const front = computeCameraPresetPose('front', center, 0.5, 40, 1.5);
    const back = computeCameraPresetPose('back', center, 0.5, 40, 1.5);
    const right = computeCameraPresetPose('right', center, 0.5, 40, 1.5);
    const left = computeCameraPresetPose('left', center, 0.5, 40, 1.5);

    // Model faces +Z -> Front is at +Z, Back is at -Z
    expect(front.position[2]).toBeGreaterThan(center[2]);
    expect(back.position[2]).toBeLessThan(center[2]);
    // Body's right side is at -X, body's left side is at +X
    expect(right.position[0]).toBeLessThan(center[0]);
    expect(left.position[0]).toBeGreaterThan(center[0]);
  });

  it('focuses bound structures on select and skips camera motion for text_only structures', () => {
    expect(shouldFocusStructureOnSelect('bound')).toBe(true);
    expect(shouldFocusStructureOnSelect('text_only')).toBe(false);
    expect(shouldFocusStructureOnSelect(undefined)).toBe(false);
  });

  it('keeps some distance from small structures in the head and trunk, but not in the hands and feet', () => {
    const inside = (...ids: string[]) => minFocusRadius((id) => ids.includes(id));
    expect(inside('head')).toBe(0.05);
    expect(inside('thorax')).toBe(0.045);
    expect(inside('hand_left')).toBe(0);
  });

  it('frames only joints and the neck by their click zone', () => {
    for (const id of ['knee_right', 'knee_left', 'hip_left', 'ankle_right', 'shoulder_left', 'elbow_right', 'wrist_left', 'neck']) {
      expect(isFramedByZone(id), id).toBe(true);
    }
    for (const id of ['thigh_right', 'foot_left', 'lower_limb_right', 'forearm_right', 'knee', 'knee_right_extra', 'neck_left', 'head', 'thorax']) {
      expect(isFramedByZone(id), id).toBe(false);
    }
  });

  it('frames the head and neck by both of their click zones', () => {
    expect(framingZoneIds('head_and_neck')).toEqual(['head', 'neck']);
    expect(framingZoneIds('knee_left')).toEqual(['knee_left']);
    expect(framingZoneIds('thorax')).toEqual([]);

    const merged = mergeSpheres({ center: [0, 0, 0], radius: 1 }, { center: [0, 3, 0], radius: 2 });
    expect(merged.radius).toBeCloseTo(3);
    expect(merged.center[1]).toBeCloseTo(2);
    const big = { center: [0, 0, 0] as const, radius: 5 };
    expect(mergeSpheres(big, { center: [1, 0, 0], radius: 1 })).toBe(big);
  });

  it('turns to the visible side of the back, thorax and abdomen but keeps a usable angle', () => {
    const target = [0, 1, 0] as const;
    const front = [0, 1, 2] as const;
    const behind = [0.5, 1, -2] as const;
    expect(regionViewEye('back', front, target)).toEqual([0, 1, -1]);
    expect(regionViewEye('back', behind, target)).toBe(behind);
    expect(regionViewEye('thorax', behind, target)).toEqual([0, 1, 1]);
    expect(regionViewEye('knee_left', behind, target)).toBe(behind);
  });

  it('leaves more room around the shoulder, so the brachial plexus is in view', () => {
    expect(zoneFocusMargin('shoulder_left')).toBe(2);
    expect(zoneFocusMargin('shoulder_right')).toBe(2);
    for (const id of ['knee_left', 'neck', 'head_and_neck', 'elbow_right', 'shoulder']) expect(zoneFocusMargin(id), id).toBe(1.35);
  });
});
