import type { BFMatcher, DMatchVectorVector, KeyPointVector, Mat, ORB } from '@techstark/opencv-js';
import type { Point2 } from '../detection/types';
import type { CvModule } from '../pose/opencv';
import { cameraRay, triangulateCorner, type RigidPose } from './photogrammetry';
import type { FrameIntrinsics, Vec3T } from './types';

type FeaturesCv = Omit<CvModule, 'Mat'> & {
  Mat: new (rows?: number, cols?: number, type?: number) => Mat;
  ORB: typeof ORB;
  BFMatcher: typeof BFMatcher;
  KeyPointVector: typeof KeyPointVector;
  DMatchVectorVector: typeof DMatchVectorVector;
  CV_8UC1: number;
  NORM_HAMMING: number;
};

export interface PhotoFeatures {
  points: Point2[];
  descriptors: Uint8Array;
  columns: number;
}

interface FeatureView {
  camera: RigidPose;
  intrinsics: FrameIntrinsics;
  features: PhotoFeatures | null;
}

export function extractFeatures(cvModule: CvModule, gray: Uint8Array, width: number, height: number): PhotoFeatures | null {
  const cv = cvModule as unknown as FeaturesCv;
  if (!cv.ORB || !cv.KeyPointVector || !cv.BFMatcher || !cv.DMatchVectorVector) return null;
  const img = new cv.Mat(height, width, cv.CV_8UC1);
  const mask = new cv.Mat();
  const keypoints = new cv.KeyPointVector();
  const descriptors = new cv.Mat();
  const orb = new cv.ORB(450);
  try {
    img.data.set(gray);
    orb.detectAndCompute(img, mask, keypoints, descriptors);
    if (keypoints.size() < 2 || descriptors.rows !== keypoints.size()) return null;
    return {
      points: Array.from({ length: keypoints.size() }, (_, i) => {
        const { x, y } = keypoints.get(i).pt;
        return { x, y };
      }),
      descriptors: descriptors.data.slice(),
      columns: descriptors.cols,
    };
  } finally {
    [img, mask, keypoints, descriptors, orb].forEach((object) => object.delete());
  }
}

function uniqueMatches(cv: FeaturesCv, matcher: BFMatcher, query: Mat, train: Mat): Map<number, number> {
  const matches = new cv.DMatchVectorVector();
  const selected = new Map<number, number>();
  try {
    matcher.knnMatch(query, train, matches, 2);
    for (let i = 0; i < matches.size(); i++) {
      const neighbors = matches.get(i);
      try {
        if (neighbors.size() < 2) continue;
        const best = neighbors.get(0);
        const other = neighbors.get(1);
        if (best.distance < other.distance * 0.75) selected.set(best.queryIdx, best.trainIdx);
      } finally {
        neighbors.delete();
      }
    }
    return selected;
  } finally {
    matches.delete();
  }
}

/** Turn natural-image feature matches into sparse 3D scene points using tag-anchored camera poses. */
export function reconstructFeatures(cvModule: CvModule, first: FeatureView, second: FeatureView): Vec3T[] {
  const a = first.features;
  const b = second.features;
  if (!a || !b || a.columns !== b.columns) return [];
  const cv = cvModule as unknown as FeaturesCv;
  const da = new cv.Mat(a.points.length, a.columns, cv.CV_8UC1);
  const db = new cv.Mat(b.points.length, b.columns, cv.CV_8UC1);
  const matcher = new cv.BFMatcher(cv.NORM_HAMMING, false);
  try {
    da.data.set(a.descriptors);
    db.data.set(b.descriptors);
    const forward = uniqueMatches(cv, matcher, da, db);
    const reverse = uniqueMatches(cv, matcher, db, da);
    const points: Vec3T[] = [];
    for (const [ai, bi] of forward) {
      if (reverse.get(bi) !== ai) continue;
      const result = triangulateCorner(cameraRay(first.camera, first.intrinsics, a.points[ai]),
        cameraRay(second.camera, second.intrinsics, b.points[bi]));
      if ('pointMm' in result && result.rayGapMm <= 25) points.push(result.pointMm);
    }
    return points;
  } finally {
    [da, db, matcher].forEach((object) => object.delete());
  }
}
