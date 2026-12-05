# HomeScore scanner (prototype)

Mobile-first web app: rear camera → genuine AprilTag 3 (WASM, tag36h11) detection in a
Web Worker with drop-on-busy, OpenCV.js tag pose, checkerboard camera calibration, plus
DeviceMotion/DeviceOrientation capture. Everything is stored locally in IndexedDB. Nothing is uploaded.

## Commands

```
npm install
npm run dev:https       # HTTPS dev server on the LAN (self-signed cert)
npm run typecheck
npm test                # vitest unit tests (includes real OpenCV.js calibration/pose tests)
npm run build           # tsc + vite build -> dist/
npm run preview:https   # serve dist/ over HTTPS on the LAN
npm run e2e             # Chrome + fake camera: tag detection, still image, IndexedDB
npm run e2e:pose        # Chrome + fake camera: quick calibration -> solvePnP pose
npm run e2e:calib       # Chrome + fake 720p / 1080p cameras: resolution reporting + checkerboard calibration
npm run bench:detector  # AprilTag parameter comparison (decimate, decodeSharpening) on synthetic small tags
```

`dist/` is static and uses relative paths, so it can be deployed to any HTTPS static host.
Serve `.wasm` as `application/wasm`.

## Layout

| Module | Responsibility |
| --- | --- |
| `src/camera/camera.ts` | getUserMedia (ideal 1920×1080 @ 30 fps, fallback 1280×720), capability inspection, applyConstraints upgrade, zoom lock, camera list |
| `src/detection/aprilTagClient.ts` | Client for the vendored upstream worker protocol; quadDecimate 1, refineEdges, sharpening 0.25 |
| `src/detection/frameSampler.ts` | Video → grayscale at ≤ 1920 px (never upscaled), adaptive interval/resolution, drop-on-busy |
| `src/detection/tagQuality.ts` | Tag edge-size categories and frame quality advice (heuristics) |
| `src/calibration/quickCalibration.ts` | QUICK APPROXIMATE calibration + intrinsics resolution/scaling for any calibration |
| `src/calibration/checkerboard.ts` | Checkerboard inner-corner detection + subpixel refinement (TypeScript) |
| `src/calibration/checkerboardCalibration.ts` | OpenCV `calibrateCameraExtended`, quality grading, printable SVG target |
| `src/pose/poseEstimator.ts` | solvePnP (IPPE_SQUARE) with calibrated distortion, planar-flip candidate, reprojection |
| `src/measurement/measurementLog.ts` | Repeated measurement stats, CSV/JSON export |
| `src/storage/db.ts` | IndexedDB v3: sessions, detections, motion, calibrations, poses, settings, measurements |
| `public/apriltag/` | Unmodified upstream AprilTag WASM build (see `VENDOR.md`) |

## Calibration

- **Checkerboard (recommended):** print the in-app SVG at 100 % (10×7 squares of 25 mm,
  9×6 inner corners), capture 10–15 views, calibrate. Estimates fx, fy, cx, cy, k1, k2, p1, p2
  (k3 fixed to 0). The installed OpenCV.js 5.0.0 build (and the 4.10/4.12/4.13 builds checked)
  does **not** export `findChessboardCorners`, `cornerSubPix` or `calibrateCamera`; it does export
  `calibrateCameraExtended`. Corner detection and subpixel refinement are therefore implemented in
  TypeScript; the calibration solver is OpenCV's.
- **Quick approximate (fallback):** focal length from a tape-measured distance; principal point
  assumed at the image centre; zero distortion. Labelled APPROXIMATE everywhere.
- A calibration is tied to the camera label, capture resolution, zoom and processing aspect ratio.
  Checkerboard calibrations are blocked (not just warned) when any of these change.
- Pixel conventions: OpenCV puts pixel centres at integers, AprilTag at i + 0.5. Checkerboard
  intrinsics get cx, cy + 0.5 before use with AprilTag corners, then are scaled to the processing frame.

Low reprojection error shows the model fits the observed corners. It is not proof of physical
measurement accuracy; validate with the measurement log against a tape measure.
