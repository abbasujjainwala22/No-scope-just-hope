import type { CameraCalibration } from '../geometry/types';
import type { FramePoses, PoseEngineState } from '../pose/poseService';

const n1 = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : '–');
const n3 = (v: number) => (Number.isFinite(v) ? v.toFixed(3) : '–');

interface Props {
  scanning: boolean;
  calibration: CameraCalibration | null;
  engine: PoseEngineState;
  engineError: string | null;
  frame: FramePoses | null;
}

export function PosePanel({ scanning, calibration, engine, engineError, frame }: Props) {
  return (
    <section className="card" data-testid="pose">
      <h2>
        Tag pose (relative to camera)
        <span className={`badge ${!calibration ? 'uncal' : calibration.source === 'checkerboard' ? 'good' : 'approx'}`} data-testid="pose-badge">
          {!calibration ? 'UNCALIBRATED' : calibration.source === 'checkerboard' ? 'CHECKERBOARD-CALIBRATED' : 'APPROXIMATE'}
        </span>
      </h2>
      {!calibration ? (
        <p className="muted">No calibration, so no metric pose is computed. 2D tag detection above is unaffected.</p>
      ) : engine === 'error' ? (
        <p className="error">OpenCV failed to load: {engineError}</p>
      ) : engine !== 'ready' ? (
        <p className="muted">Loading OpenCV.js (local)…</p>
      ) : !scanning ? (
        <p className="muted">Start a scan to estimate pose.</p>
      ) : !frame ? (
        <p className="muted">No tag in view.</p>
      ) : frame.blocked ? (
        <p className="error" data-testid="pose-blocked">
          {frame.blocked}
        </p>
      ) : (
        <>
          {frame.warnings.map((w) => (
            <p key={w} className="warn small">
              {w}
            </p>
          ))}
          {frame.outcomes.length === 0 && <p className="muted">No tag in the current frame.</p>}
          {frame.outcomes.map((o, i) =>
            !o.ok ? (
              <div key={`r${o.tagId}-${i}`} className="tag rejected" data-testid="pose-rejected">
                <strong>ID {o.tagId}</strong> pose rejected: {o.reason}
              </div>
            ) : (
              <div key={`p${o.pose.tagId}-${i}`} className="tag" data-testid="pose-item" data-tag-id={o.pose.tagId}>
                <div className="tag-head">
                  <strong>ID {o.pose.tagId}</strong>
                  <span data-testid="pose-distance">distance {n1(o.pose.distanceMm)} mm</span>
                </div>
                <dl className="grid">
                  <dt>X, Y, Z (mm)</dt>
                  <dd data-testid="pose-xyz">
                    {n1(o.pose.translationMm[0])}, {n1(o.pose.translationMm[1])}, {n1(o.pose.translationMm[2])}
                  </dd>
                  <dt>Rotation Rz·Ry·Rx (°)</dt>
                  <dd>
                    x {n1(o.pose.euler.rxDeg)}, y {n1(o.pose.euler.ryDeg)}, z {n1(o.pose.euler.rzDeg)}
                    {o.pose.euler.gimbalLock ? ' (gimbal lock: x/z coupled)' : ''}
                  </dd>
                  <dt>Quaternion w,x,y,z</dt>
                  <dd className="mono small">{o.pose.quaternion.map(n3).join(', ')}</dd>
                  <dt>Rotation vector (rad)</dt>
                  <dd className="mono small">{o.pose.rvec.map(n3).join(', ')}</dd>
                  <dt>Reprojection</dt>
                  <dd data-testid="pose-reproj">
                    RMS {o.pose.reprojection.rmsPx.toFixed(2)} px, max {o.pose.reprojection.maxPx.toFixed(2)} px
                  </dd>
                  <dt>Solver</dt>
                  <dd>
                    solvePnP {o.pose.method}
                    {o.pose.ambiguous ? ` · AMBIGUOUS planar flip (alt RMS ${o.pose.alternativeRmsPx?.toFixed(2)} px), rotation may be unreliable` : ''}
                  </dd>
                  <dt>Camera in tag frame (mm)</dt>
                  <dd>
                    {o.pose.cameraInTag.positionMm.map(n1).join(', ')} <span className="muted small">(inverse pose)</span>
                  </dd>
                  <dt>Calibration</dt>
                  <dd>
                    {o.pose.calibrationSource} · {o.pose.calibrationQuality} · intrinsics {o.pose.intrinsicsStatus}
                  </dd>
                  <dt>Time</dt>
                  <dd>{new Date(o.pose.capturedAt).toISOString().slice(11, 23)}</dd>
                </dl>
                <details>
                  <summary className="small">Rotation matrix R (tag → camera)</summary>
                  <pre className="mono small">
                    {[0, 1, 2].map((r) => o.pose.rotationMatrix.slice(r * 3, r * 3 + 3).map((v) => v.toFixed(4).padStart(8)).join(' ')).join('\n')}
                  </pre>
                </details>
              </div>
            ),
          )}
          <p className="muted small">
            Camera frame: X right, Y down, Z forward. Translation is the tag centre in that frame.{' '}
            {calibration?.source === 'checkerboard'
              ? 'Uses checkerboard-calibrated intrinsics and distortion in solvePnP.'
              : 'Uses a quick approximate calibration (assumed principal point, zero distortion).'}{' '}
            Low reprojection error shows the pose fits the detected corners; it does not prove physical accuracy. Validate with the measurement log.
          </p>
        </>
      )}
    </section>
  );
}
