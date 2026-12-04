# Vendored AprilTag WebAssembly build

Files in this folder are copied **unmodified** from
https://github.com/AliAlimohamad/apriltag-js (`js/` folder), commit
`4359086c430e44342098a464c359aacf00cf6bc8`.

| File | Role |
| --- | --- |
| `detector-worker.js` | Classic Web Worker. `importScripts`es the three files below. |
| `tag-families.js` | Family name/index table (tag36h11 = index 0). |
| `apriltag_wasm.js` | Emscripten glue, exports `AprilTagWasm()` factory. |
| `apriltag-wasm-wrapper.js` | `AprilTagDetector` class around the C exports. |
| `apriltag_wasm.wasm` | AprilTag 3.4.3 (AprilRobotics) compiled to WASM. |

They are served as static assets (not bundled) because the worker uses
`importScripts` and the glue locates `apriltag_wasm.wasm` relative to the
worker URL. HomeScore talks to the worker with the upstream message protocol
only (`setup`, `setParameters`, `detect`, `cleanup` →
`initialized`, `setup-complete`, `parameters-set`, `detection-result`,
`busy`, `error`, `cleanup-complete`). See `src/detection/aprilTagClient.ts`.

Licence: BSD 2-Clause, see `LICENSE` and `NOTICE`.
