# HomeScore (prototype)

## App UI

The app opens on the HomeScore flow; the AprilTag scanner below is at `#/scanner`
("Marker scanner (beta)" on the homes screen).

```
Homes → Create home (floors) → Home hub: floor tabs + Rooms | Plan | Report
                                  └─ Add room → Walkthrough (record, tap Wall 1–4 / Floor / Ceiling, review)
                                                → Safety check (Yes / No / Not sure) → Done
```

- **Rooms:** coverage per floor, a "Scan next room" button, and Complete / Partial / Not scanned states.
- **Plan:** schematic 2D (SVG) and 3D (Three.js, lazy-loaded) plans per floor. Rooms are drawn at a
  typical size for their type until they can be measured; `Room.dimensions` is the slot the scanner
  fills once metric measurement exists, and nothing asks the user to type sizes in.
- **Report:** rule-based risks (why, fix, code reference) kept separate from missing information
  ("Not sure" answers, unscanned rooms), with a score that states its confidence.
- **Demo:** "Try a demo home" loads a two-floor sample.

Homes are kept in localStorage and walkthrough videos in IndexedDB (`homescore-media`). No backend.

| Folder | Responsibility |
| --- | --- |
| `src/pages/` | Screens: homes, create home, add room, hub tabs, capture wizard |
| `src/components/` | UI primitives, status badges, 2D/3D floor plans, room sheet |
| `src/lib/` | Safety rules, room status, assessment, plan layout, local storage, demo data |
| `src/scanner/` | The scanner screen (previously `src/App.tsx`), styles scoped to `.scanner` |

# HomeScore scanner

Mobile-first web app: rear camera → genuine AprilTag 3 (WASM, tag36h11) detection in a
Web Worker at ~2.5 fps with drop-on-busy, plus DeviceMotion/DeviceOrientation capture.
Everything is stored locally in IndexedDB. Nothing is uploaded.

## Commands

```
npm install
npm run dev:https      # HTTPS dev server on the LAN (self-signed cert)
npm run typecheck
npm test               # vitest unit tests
npm run build          # tsc + vite build -> dist/
npm run preview:https  # serve dist/ over HTTPS on the LAN
npm run e2e            # real Chrome + fake camera fed with tests/fixtures/apriltags_test.png (run build first)
```

`dist/` is static and uses relative paths, so it can be deployed to any HTTPS static host.
Serve `.wasm` as `application/wasm`.

## Layout

| Module | Responsibility |
| --- | --- |
| `src/camera/camera.ts` | getUserMedia rear camera, error mapping, track cleanup |
| `src/detection/aprilTagClient.ts` | Client for the vendored upstream worker protocol, one request in flight |
| `src/detection/frameSampler.ts` | Video → canvas → grayscale every 400 ms, still-image decoding |
| `src/detection/grayscale.ts` | RGBA → 8-bit luminance (stride == width, as the C detector expects) |
| `src/motion/motion.ts` | Capability checks, iOS permission, timestamped samples |
| `src/storage/db.ts` | IndexedDB: sessions, detection events, motion samples, calibrations |
| `src/geometry/types.ts` | Interfaces only: calibration, marker pose, room reconstruction |
| `public/apriltag/` | Unmodified upstream AprilTag WASM build (see `VENDOR.md`) |
| `src/calibration/quickCalibration.ts` | QUICK APPROXIMATE calibration: sample checks, fx/fy, intrinsics scaling |
| `src/pose/opencv.ts` | Lazy local OpenCV.js (5.0.0, @techstark/opencv-js) loader + capability checks |
| `src/pose/poseEstimator.ts` | solvePnP (IPPE_SQUARE), planar-flip candidate, reprojection, rejection |
| `src/pose/poseMath.ts` | Corner→object point order, rotations, inverse pose, projection |

## Pose (Sprint 2)

Tag pose relative to the camera comes from OpenCV `solvePnP(SOLVEPNP_IPPE_SQUARE)` on the
detector's corners in the processing frame (longest side 1280 px). The intrinsics come
from a **quick approximate calibration**: focal length from a tape-measured distance,
principal point assumed at the image centre, zero distortion assumed. This is not a
laboratory calibration and accuracy is not verified. Motion values are raw sensor
readings, not a position. Room reconstruction is Sprint 3.

`npm run e2e:pose` runs calibration and pose in real Chrome with a synthetic fake camera (fx = 1000 px).

## Scanner quality, checkerboard calibration (scanner at `#/scanner`)

- Camera requests 1920x1080 @ 30 fps (ideal), upgrades with `applyConstraints`, locks zoom, reports the actual resolution, and offers camera selection.
- AprilTag runs at `quadDecimate` 1 on frames up to 1920 px (never upscaled), with adaptive sampling and tag-size / frame-quality guidance.
- Checkerboard calibration: printable 10x7 / 25 mm target, in-app corner detection + subpixel refinement (this OpenCV.js build has no `findChessboardCorners` / `cornerSubPix`), OpenCV `calibrateCameraExtended`. Calibrated distortion is used in `solvePnP`.
- Measurement log with CSV / JSON export. Low reprojection error is not proof of physical accuracy.

## Assisted floor plan, 3D Floor View and virtual tour (`#/assisted`)

- Homes, floors and rooms with **user-confirmed** dimensions (typed in, not measured from video), guided capture checkpoints, local walkthrough recording, coverage and a clearly labelled demo assessment.
- Three views from one geometry source (`src/home/geometry.ts`, `src/home/geometry3d.ts`): 2D Floor Plan, 3D Floor View (dollhouse, same approach as `FloorPlan3D`), 3D Virtual Tour.
- Virtual tour: frames are extracted locally from the room's own recording, the user assigns them to walls / entrance / floor / ceiling, and they appear as photo panels or flat images. Unassigned walls are marked NOT CAPTURED. Doorway navigation, floor switching and original-video replay. This is not a 3D reconstruction.
- Data: IndexedDB `homescore` v5 (homes, floors, rooms, recordings, frames). Nothing is uploaded.

```
npm run e2e:calib   # 720p/1080p reporting + checkerboard calibration (fake camera)
npm run e2e:plan    # two-floor home, dimensions, plans, coverage, reload
npm run e2e:tour    # 2D plan, 3D Floor View, frame extraction, tour navigation, replay, reload
```