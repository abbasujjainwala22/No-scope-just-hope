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

## Limits

Output is 2D: tag ID, pixel corners, decision margin and hamming. There is no 3D pose and
no metric measurement. Pose needs camera calibration, the printed tag size, and a pose
solver that the vendored WASM build does not export. Motion values are raw sensor
readings, not a position.
