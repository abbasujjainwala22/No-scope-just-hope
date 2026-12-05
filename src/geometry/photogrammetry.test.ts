import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { buildFovCalibration } from '../calibration/quickCalibration';
import { layoutFloor } from '../lib/layout';
import { resolveCv } from '../pose/opencv';
import { invertPose, projectPoint, rodrigues } from '../pose/poseMath';
import type { Room } from '../types';
import { extractFeatures, reconstructFeatures } from './photoFeatures';
import { cameraRay, makeFootprint, registerPhoto, triangulateCorner, type RigidPose } from './photogrammetry';
import type { FrameIntrinsics, Mat3, Vec3T } from './types';

const I: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const K: FrameIntrinsics = { fx: 800, fy: 800, cx: 320, cy: 240, width: 640, height: 480,
  distortion: [0, 0, 0, 0, 0], status: 'exact' };
const cameraAt = (x: number): RigidPose => ({ rotationMatrix: I, positionMm: [x, 0, 0] });
const mark = (p: Vec3T) => ({ pointMm: p, rayGapMm: 0 });
function observe(tagId: number, rotationMatrix: Mat3, translationMm: Vec3T, rmsPx = 0.2) {
  return {
    tagId, rotationMatrix, translationMm, tagSizeMm: 95.5,
    cameraInTag: invertPose(rotationMatrix, translationMm), ambiguous: false,
    reprojection: { rmsPx },
  };
}

describe('AprilTag photogrammetry', () => {
  it('uses the Python pinhole setup and the landscape FOV in either orientation', () => {
    const camera = { deviceId: 'test', label: 'test', facingMode: null, trackWidth: 640, trackHeight: 480 };
    const expected = 640 / (2 * Math.tan(53 * Math.PI / 360));
    expect(buildFovCalibration(camera, 640, 480, 53, 95.5).fx).toBeCloseTo(expected, 9);
    expect(buildFovCalibration(camera, 480, 640, 53, 95.5).fy).toBeCloseTo(expected, 9);
  });

  it('links a rotated second tag and relocalizes a new photo without seeing the origin tag', () => {
    const rotation = rodrigues([0, 0.4, 0]);
    const link = registerPhoto(null, [observe(0, I, [0, 0, 1000]), observe(4, rotation, [700, 0, 1100], 0.5)]);
    if ('error' in link) throw new Error(link.error);
    expect(link.anchors.tags[4].positionMm).toEqual([700, 0, 100]);
    const second = registerPhoto(link.anchors, [observe(4, rotation, [200, 0, 1100])]);
    if ('error' in second) throw new Error(second.error);
    second.camera.positionMm.forEach((value, index) => expect(value).toBeCloseTo([500, 0, -1000][index], 6));
    expect(registerPhoto(link.anchors, [observe(5, I, [0, 0, 1000])])).toHaveProperty('error');
    expect(registerPhoto(link.anchors, [observe(0, I, [0, 0, 1000]), observe(4, rotation, [100, 0, 1100])]))
      .toHaveProperty('error');
  });

  it('triangulates one point in millimetres and rejects weak baselines', () => {
    const point: Vec3T = [300, 500, 2300];
    const ray = (x: number) => cameraRay(cameraAt(x), K, projectPoint(point, I, [-x, 0, 0], K));
    const result = triangulateCorner(ray(0), ray(450));
    if ('error' in result) throw new Error(result.error);
    result.pointMm.forEach((value, index) => expect(value).toBeCloseTo(point[index], 6));
    expect(triangulateCorner(ray(0), ray(90))).toHaveProperty('error');
  });

  it('keeps two outlines in their shared floor geometry and rejects crossing walls', () => {
    const room = (id: string, offset: number): Room => {
      const corners = [mark([offset, 1000, 0]), mark([offset + 4000, 1000, 0]),
        mark([offset + 4000, 1000, 3000]), mark([offset, 1000, 3000])];
      const result = makeFootprint(corners, mark([offset, -1600, 0]), [[offset + 50, 500, 150]]);
      if ('error' in result) throw new Error(result.error);
      return { id, floorId: 'floor', name: id, type: 'other', dimensions: null, footprint: result.footprint,
        capture: null, answers: {}, createdAt: '', updatedAt: '' };
    };
    const layout = layoutFloor([room('A', 0), room('B', 4200)]);
    expect(layout.rooms[0].h).toBe(2.6);
    expect(layout.rooms[1].x).toBe(4.2);
    expect(layout.width).toBe(8.2);
    expect(layout.rooms[0].room.footprint?.scenePoints).toEqual([[0.05, 0.5, 0.15]]);
    expect(makeFootprint([mark([0, 0, 0]), mark([4000, 0, 3000]), mark([0, 0, 3000]), mark([4000, 0, 0])], null))
      .toHaveProperty('error');
  });

  it('matches natural features using actual OpenCV and reconstructs their known depth', async () => {
    const cv = await resolveCv(createRequire(import.meta.url)('@techstark/opencv-js'));
    const first = new Uint8Array(K.width * K.height).fill(180);
    let state = 110492;
    const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
    for (let i = 0; i < 350; i++) {
      const x = 100 + (next() % 420);
      const y = 45 + (next() % 365);
      for (let dy = 0; dy < 7; dy++) {
        for (let dx = 0; dx < 7; dx++) first[(y + dy) * K.width + x + dx] = next() >>> 24;
      }
    }
    const second = new Uint8Array(first.length).fill(180);
    for (let y = 0; y < K.height; y++) {
      const row = y * K.width;
      second.set(first.subarray(row + 80, row + K.width), row);
    }
    const before = extractFeatures(cv, first, K.width, K.height);
    const after = extractFeatures(cv, second, K.width, K.height);
    const points = reconstructFeatures(cv, { camera: cameraAt(0), intrinsics: K, features: before },
      { camera: cameraAt(200), intrinsics: K, features: after });
    expect(points.length).toBeGreaterThan(30);
    const matching = points.filter((p) => Math.abs(p[2] - 2000) < 30);
    expect(matching.length / points.length).toBeGreaterThan(0.9);
  });
});
