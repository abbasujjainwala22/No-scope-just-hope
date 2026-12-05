import type { Point2 } from '../detection/types';
import { matMul, matVec, norm, rotationAngleBetweenDeg } from '../pose/poseMath';
import type { FrameIntrinsics, MarkerPose, Mat3, Vec3T } from './types';

export interface RigidPose {
  rotationMatrix: Mat3;
  positionMm: Vec3T;
}

export interface FloorAnchors {
  originTagId: number;
  tagSizeMm: number;
  tags: Record<number, RigidPose>;
}

export interface RoomFootprint {
  /** [X,Z] in metres in the floor's fixed, upright AprilTag coordinate frame. */
  corners: [number, number][];
  heightM: number | null;
  maxRayGapMm: number;
  /** Sparse photo matches as [X, height above room floor, Z] in metres. */
  scenePoints?: Vec3T[];
}

type Observation = Pick<MarkerPose, 'tagId' | 'tagSizeMm' | 'rotationMatrix' | 'translationMm' | 'cameraInTag' | 'ambiguous'> & {
  reprojection: Pick<MarkerPose['reprojection'], 'rmsPx'>;
};

const add = (a: Vec3T, b: Vec3T): Vec3T => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3T, b: Vec3T): Vec3T => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (v: Vec3T, s: number): Vec3T => [v[0] * s, v[1] * s, v[2] * s];
const dot = (a: Vec3T, b: Vec3T) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function compose(parent: RigidPose, child: RigidPose): RigidPose {
  return {
    rotationMatrix: matMul(parent.rotationMatrix, child.rotationMatrix),
    positionMm: add(matVec(parent.rotationMatrix, child.positionMm), parent.positionMm),
  };
}

/** Recover the camera pose and register co-visible tags in one persistent floor frame. */
export function registerPhoto(previous: FloorAnchors | null, observations: Observation[]):
  { camera: RigidPose; anchors: FloorAnchors } | { error: string } {
  const stable = observations
    .filter((tag) => !tag.ambiguous && tag.reprojection.rmsPx <= 1.5
      && observations.filter((other) => other.tagId === tag.tagId).length === 1)
    .sort((a, b) => a.reprojection.rmsPx - b.reprojection.rmsPx);
  if (!stable.length) return { error: 'No reliable tag pose. Move closer and view the tag slightly from one side.' } as const;
  const first = stable[0];
  const anchors: FloorAnchors = previous ?? {
    originTagId: first.tagId,
    tagSizeMm: first.tagSizeMm,
    tags: { [first.tagId]: { rotationMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], positionMm: [0, 0, 0] } },
  };
  const matching = stable.filter((tag) => Math.abs(tag.tagSizeMm - anchors.tagSizeMm) < 0.01);
  const known = matching.filter((tag) => anchors.tags[tag.tagId]);
  if (!known.length) return { error: 'Include a mapped tag in this photo. To add a new tag, show it beside a mapped one.' } as const;
  const cameras = known.map((tag) => compose(anchors.tags[tag.tagId], tag.cameraInTag));
  const camera = cameras[0];
  if (cameras.some((c) => norm(sub(c.positionMm, camera.positionMm)) > 150
    || rotationAngleBetweenDeg(c.rotationMatrix, camera.rotationMatrix) > 8)) {
    return { error: 'Mapped tags disagree about the camera position. Check that the tags have stayed fixed and retake.' } as const;
  }
  const tags = { ...anchors.tags };
  for (const tag of matching) {
    tags[tag.tagId] ??= compose(camera, { rotationMatrix: tag.rotationMatrix, positionMm: tag.translationMm });
  }
  return { camera, anchors: { ...anchors, tags } } as const;
}

export interface CameraRay {
  originMm: Vec3T;
  direction: Vec3T;
}

export function cameraRay(camera: RigidPose, k: FrameIntrinsics, point: Point2): CameraRay {
  const vector = matVec(camera.rotationMatrix, [(point.x - k.cx) / k.fx, (point.y - k.cy) / k.fy, 1]);
  return { originMm: camera.positionMm, direction: scale(vector, 1 / norm(vector)) };
}

export interface MeasuredCorner {
  pointMm: Vec3T;
  rayGapMm: number;
}

/** Intersect sight lines by taking the midpoint of their shortest connecting segment. */
export function triangulateCorner(a: CameraRay, b: CameraRay): MeasuredCorner | { error: string } {
  const delta = sub(a.originMm, b.originMm);
  const cosine = dot(a.direction, b.direction);
  const denominator = 1 - cosine * cosine;
  if (norm(delta) < 150 || denominator < Math.sin(3 * Math.PI / 180) ** 2) {
    return { error: 'Move sideways farther before taking the second photo. Turning in place gives no useful depth.' } as const;
  }
  const d = dot(a.direction, delta);
  const e = dot(b.direction, delta);
  const da = (cosine * e - d) / denominator;
  const db = (e - cosine * d) / denominator;
  if (!(da > 0 && db > 0)) return { error: 'The two marks do not point at the same visible corner.' } as const;
  const pa = add(a.originMm, scale(a.direction, da));
  const pb = add(b.originMm, scale(b.direction, db));
  const rayGapMm = norm(sub(pa, pb));
  if (!(rayGapMm <= 60)) return { error: `The marked rays miss by ${Math.round(rayGapMm)} mm. Retake or mark the same exact corner.` } as const;
  return { pointMm: scale(add(pa, pb), 0.5), rayGapMm } as const;
}

function crossing(a: Vec3T, b: Vec3T, c: Vec3T, d: Vec3T): boolean {
  const turn = (p: Vec3T, q: Vec3T, r: Vec3T) =>
    (q[0] - p[0]) * (r[2] - p[2]) - (q[2] - p[2]) * (r[0] - p[0]);
  if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0])
    || Math.max(a[2], b[2]) < Math.min(c[2], d[2]) || Math.max(c[2], d[2]) < Math.min(a[2], b[2])) return false;
  return turn(a, b, c) * turn(a, b, d) <= 0 && turn(c, d, a) * turn(c, d, b) <= 0;
}

export function makeFootprint(corners: MeasuredCorner[], ceiling: MeasuredCorner | null, scene: Vec3T[] = []):
  { footprint: RoomFootprint } | { error: string } {
  const points = corners.map((corner) => corner.pointMm);
  if (points.length < 3) return { error: 'Mark at least three floor corners.' } as const;
  const y = points.map((p) => p[1]).sort((a, b) => a - b);
  if (y.at(-1)! - y[0] > 150) {
    return { error: 'The corner heights disagree. Check that the first tag is upright and all marks touch the same floor.' } as const;
  }
  let twiceArea = 0;
  for (const [i, a] of points.entries()) {
    const b = points[(i + 1) % points.length];
    if (Math.hypot(b[0] - a[0], b[2] - a[2]) < 100) return { error: 'Two adjacent corners are too close.' } as const;
    twiceArea += a[0] * b[2] - b[0] * a[2];
    for (let j = i + 2; j < points.length; j++) {
      if (i === 0 && j === points.length - 1) continue;
      if (crossing(a, b, points[j], points[(j + 1) % points.length])) {
        return { error: 'The walls cross. Mark the corners in order around the room.' } as const;
      }
    }
  }
  if (Math.abs(twiceArea) < 200_000) return { error: 'The marked points do not enclose a room.' } as const;
  const heightM = ceiling ? (y[y.length >> 1] - ceiling.pointMm[1]) / 1000 : null;
  if (heightM !== null && (heightM < 1.2 || heightM > 10)) {
    return { error: 'The ceiling height is implausible. Remove the ceiling mark or retake it.' } as const;
  }
  const footprint: RoomFootprint = {
    corners: points.map(([x, , z]) => [x / 1000, z / 1000]),
    heightM,
    maxRayGapMm: Math.max(...corners.map((p) => p.rayGapMm), ceiling?.rayGapMm ?? 0),
  };
  const minX = Math.min(...points.map((p) => p[0])) - 300;
  const maxX = Math.max(...points.map((p) => p[0])) + 300;
  const minZ = Math.min(...points.map((p) => p[2])) - 300;
  const maxZ = Math.max(...points.map((p) => p[2])) + 300;
  const floorY = y[y.length >> 1];
  const voxels = new Map<string, Vec3T>();
  for (const [x, vertical, z] of scene) {
    const aboveFloor = floorY - vertical;
    if (x < minX || x > maxX || z < minZ || z > maxZ || aboveFloor < -100 || aboveFloor > (heightM ?? 4) * 1000 + 100) continue;
    const key = [x, aboveFloor, z].map((value) => Math.round(value / 50)).join(',');
    if (!voxels.has(key)) voxels.set(key, [x / 1000, aboveFloor / 1000, z / 1000]);
    if (voxels.size >= 900) break;
  }
  if (voxels.size) footprint.scenePoints = [...voxels.values()];
  return { footprint } as const;
}
