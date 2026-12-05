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
- **Plan:** photo-based 2D and 3D room outlines in one coordinate frame per floor. A floor
  without photo maps still shows a schematic arrangement with typical room sizes.
- **Report:** rule-based risks (why, fix, code reference) kept separate from missing information
  ("Not sure" answers, unscanned rooms), with a score that states its confidence.
- **Demo:** "Try a demo home" loads a two-floor sample.

Homes are kept in localStorage and walkthrough videos in IndexedDB (`homescore-media`). No backend.

## Map a floor with photos

1. Add the rooms in HomeScore. In **Plan**, choose **Map [room] with photos**.
2. Set the camera's landscape horizontal FOV and the measured AprilTag black square
   size. The default 53° and 95.5 mm match the Windows Python demo. Keep each 36h11
   tag fixed and give it a unique ID. Mount the first anchor vertically with the tag upright.
3. Take a photo that shows an anchor tag and the floor corner, then tap the exact corner
   on the frozen photo. Step sideways 0.3–0.6 m and mark the same point in a second photo.
   Repeat in order around the room. A ceiling point is optional.
4. At a doorway, take a photo that shows both an existing mapped tag and the next tag.
   This links the next room into the same floor coordinates. Save the room to retain the
   linked tags and outline. Repeat for the other rooms on the floor.

The browser's OpenCV backend estimates camera poses from tags and triangulates the marked
points. ORB feature matches also create a sparse point cloud where the photos overlap.
Both the 2D plan and 3D view use the saved room geometry. Photo-based dimensions are
estimates. Check wall lengths and a cross-room span against independent measurements
before using them for a ±10 mm requirement.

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
readings, not a position. The photo mapper uses its own per-camera FOV setting and does
not require motion permission.

`npm run e2e:pose` runs calibration and pose in real Chrome with a synthetic fake camera (fx = 1000 px).
