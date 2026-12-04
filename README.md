# HomeScore scanner (prototype)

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
