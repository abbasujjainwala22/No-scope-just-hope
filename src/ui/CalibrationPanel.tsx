import { useEffect, useMemo, useState } from 'react';
import {
  CALIBRATION_LIMITS,
  analyseCorners,
  makeSample,
  median,
  qualityFor,
  resolveIntrinsics,
  sampleRejections,
  spreadPct,
  validateInputs,
} from '../calibration/quickCalibration';
import type { DetectionResult } from '../detection/types';
import type { CalibrationSample, CameraCalibration, CameraIdentity } from '../geometry/types';

const f1 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '–' : v.toFixed(1));

interface Props {
  scanning: boolean;
  result: DetectionResult | null;
  resultAt: number | null;
  camera: CameraIdentity | null;
  tagSizeMm: number;
  onTagSizeChange: (mm: number) => void;
  calibration: CameraCalibration | null;
  onSave: (samples: CalibrationSample[]) => Promise<void>;
  onDelete: () => Promise<void>;
  /** Called with true while samples are being collected (fixes processing resolution and camera). */
  onLockChange?: (locked: boolean) => void;
}

const MAX_FRAME_AGE_MS = 1200;

export function CalibrationStatus({ calibration, result, camera }: Pick<Props, 'calibration' | 'result' | 'camera'>) {
  const check = useMemo(() => {
    if (!calibration || !result) return null;
    return resolveIntrinsics(calibration, result.frameWidth, result.frameHeight, camera);
  }, [calibration, result, camera]);
  if (!calibration)
    return (
      <p className="status uncal" data-testid="calibration-status">
        UNCALIBRATED. No metric pose. Run the checkerboard calibration (recommended) or the quick approximate calibration.
      </p>
    );
  const c = calibration;
  const board = c.source === 'checkerboard';
  return (
    <div data-testid="calibration-status">
      <p className={`status ${check && !check.ok ? 'bad' : board ? 'good' : 'approx'}`}>
        {c.label} · quality <strong>{c.consistency.quality}</strong> ·{' '}
        {c.source === 'checkerboard' ? `${c.views.length} views · RMS ${c.rmsPx.toFixed(3)} px` : `${c.samples.length} sample${c.samples.length === 1 ? '' : 's'}`}
      </p>
      <dl className="grid">
        <dt>Source</dt>
        <dd>{board ? 'checkerboard (OpenCV calibrateCameraExtended)' : `${c.source} (not a laboratory calibration)`}</dd>
        <dt>fx, fy</dt>
        <dd data-testid="cal-f">
          {f1(c.fx)}, {f1(c.fy)} px
          {c.source === 'checkerboard' && ` (±${c.stdDev.fx.toFixed(1)}, ±${c.stdDev.fy.toFixed(1)})`}
        </dd>
        <dt>cx, cy</dt>
        <dd>
          {f1(c.cx)}, {f1(c.cy)} px {board ? '(calibrated, OpenCV pixel-centre convention)' : '(assumed image centre)'}
        </dd>
        <dt>Distortion k1 k2 p1 p2 k3</dt>
        <dd className="mono small" data-testid="cal-dist">
          {board ? c.distortion.map((v) => v.toFixed(4)).join(', ') + ' (k3 fixed 0)' : '0, 0, 0, 0, 0 (assumed zero)'}
        </dd>
        <dt>Calibrated at</dt>
        <dd>
          {c.processingWidth}×{c.processingHeight} processing · {c.camera.trackWidth}×{c.camera.trackHeight} capture
          {c.camera.zoom != null ? ` · zoom ${c.camera.zoom}×` : ''}
        </dd>
        <dt>Camera</dt>
        <dd className="wrap">{c.camera.label || c.camera.deviceId || 'unknown'}</dd>
        {c.source === 'checkerboard' ? (
          <>
            <dt>Coverage / max tilt</dt>
            <dd>
              {(c.coverage * 100).toFixed(0)}% of image · {c.maxTiltDeg.toFixed(0)}°
            </dd>
            <dt>Per-view error</dt>
            <dd className="mono small">{c.perViewErrorsPx.map((e) => e.toFixed(2)).join(' ')} px</dd>
          </>
        ) : (
          <>
            <dt>Spread fx / fy</dt>
            <dd>{c.consistency.fxSpreadPct == null ? 'n/a (1 sample)' : `${f1(c.consistency.fxSpreadPct)}% / ${f1(c.consistency.fySpreadPct)}%`}</dd>
          </>
        )}
        <dt>Created</dt>
        <dd>{new Date(c.createdAt).toLocaleString()}</dd>
      </dl>
      {check && !check.ok && <p className="error small">{check.reason}</p>}
      {check && check.ok && check.warnings.map((w) => <p key={w} className="warn small">{w}</p>)}
    </div>
  );
}

export function CalibrationPanel(props: Props) {
  const { scanning, result, resultAt, camera, tagSizeMm, onTagSizeChange, calibration } = props;
  const [open, setOpen] = useState(false);
  const [distanceMm, setDistanceMm] = useState<number>(500);
  const [samples, setSamples] = useState<CalibrationSample[]>([]);
  const [messages, setMessages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const { onLockChange } = props;
  useEffect(() => onLockChange?.(open && samples.length > 0), [open, samples.length, onLockChange]);

  const fresh = !!result && resultAt !== null && Date.now() - resultAt < MAX_FRAME_AGE_MS;
  const live = useMemo(() => {
    if (!scanning || !result) return { ready: false, reasons: ['Start Scan first.'] };
    if (result.detections.length !== 1) return { ready: false, reasons: [`Need exactly one tag in view (seeing ${result.detections.length}).`] };
    const a = analyseCorners(result.detections[0], result.frameWidth, result.frameHeight);
    const reasons = [...validateInputs(tagSizeMm, distanceMm), ...sampleRejections(a.metrics)];
    return { ready: reasons.length === 0, reasons, a };
  }, [scanning, result, tagSizeMm, distanceMm]);

  const fxs = samples.map((s) => s.fx);
  const fys = samples.map((s) => s.fy);
  const fxSpread = spreadPct(fxs);
  const fySpread = spreadPct(fys);

  const capture = () => {
    if (!result || !fresh) return setMessages(['No recent frame. Keep the tag in view.']);
    if (result.detections.length !== 1) return setMessages([`Need exactly one tag in view (seeing ${result.detections.length}).`]);
    const r = makeSample(result.detections[0], result.frameWidth, result.frameHeight, tagSizeMm, distanceMm, resultAt!, samples);
    if (!r.ok) return setMessages(r.reasons);
    setSamples([...samples, r.sample]);
    setMessages([`Sample ${samples.length + 1} accepted: fx ${f1(r.sample.fx)}, fy ${f1(r.sample.fy)} px.`]);
  };

  const save = async () => {
    setBusy(true);
    try {
      await props.onSave(samples);
      setSamples([]);
      setMessages(['Calibration saved and active.']);
    } catch (e) {
      setMessages([(e as Error).message]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card" data-testid="calibration">
      <h2>
        Camera calibration status / quick fallback <span className="badge">QUICK APPROXIMATE</span>
      </h2>
      <CalibrationStatus calibration={calibration} result={result} camera={camera} />

      <label className="field">
        <span>Printed tag size (mm): outer edge of the black square, i.e. the detection edge</span>
        <input
          type="number"
          inputMode="decimal"
          min={CALIBRATION_LIMITS.minTagSizeMm}
          max={CALIBRATION_LIMITS.maxTagSizeMm}
          step="0.5"
          value={Number.isFinite(tagSizeMm) ? tagSizeMm : ''}
          onChange={(e) => onTagSizeChange(parseFloat(e.target.value))}
          data-testid="tag-size"
          disabled={samples.length > 0}
        />
      </label>
      <dl className="grid">
        <dt>Camera stream</dt>
        <dd>{camera ? `${camera.trackWidth}×${camera.trackHeight}` : '–'}</dd>
        <dt>Processing frame</dt>
        <dd data-testid="processing-res">{result ? `${result.frameWidth}×${result.frameHeight}` : '–'}</dd>
      </dl>

      <button className="btn secondary small" onClick={() => setOpen(!open)} data-testid="cal-toggle">
        {open ? 'Hide quick calibration wizard' : 'Start quick approximate calibration'}
      </button>

      {open && (
        <div className="wizard">
          <p className="warn small">
            QUICK APPROXIMATE CALIBRATION. Focal length is estimated from your tape measurement; principal point is assumed at the image centre and lens
            distortion assumed zero. This is not a laboratory (checkerboard) calibration and its accuracy is not verified.
          </p>
          <ol className="small steps">
            <li>Tape the printed tag to a flat wall or hold it on a flat board.</li>
            <li>Hold the phone so the tag is centred, its edges parallel to the screen edges, and the phone parallel to the tag (perpendicular view).</li>
            <li>Measure from the camera lens to the tag surface along the line of sight, in millimetres.</li>
            <li>Capture up to 3 samples at clearly different distances (e.g. 300, 500, 800 mm).</li>
          </ol>
          <label className="field">
            <span>Measured lens-to-tag distance (mm)</span>
            <input
              type="number"
              inputMode="decimal"
              min={CALIBRATION_LIMITS.minDistanceMm}
              max={CALIBRATION_LIMITS.maxDistanceMm}
              step="1"
              value={Number.isFinite(distanceMm) ? distanceMm : ''}
              onChange={(e) => setDistanceMm(parseFloat(e.target.value))}
              data-testid="cal-distance"
            />
          </label>
          <div className={`live ${live.ready ? 'ok' : 'no'}`} data-testid="cal-live">
            {live.ready && live.a ? (
              <>
                Ready: edge {f1(live.a.horizontalEdgePx)}×{f1(live.a.verticalEdgePx)} px, tilt mismatch{' '}
                {(Math.max(live.a.metrics.horizontalEdgeMismatch, live.a.metrics.verticalEdgeMismatch) * 100).toFixed(1)}%
              </>
            ) : (
              live.reasons.map((r) => <div key={r}>{r}</div>)
            )}
          </div>
          <div className="controls">
            <button className="btn start" onClick={capture} disabled={!scanning || samples.length >= CALIBRATION_LIMITS.maxSamples} data-testid="cal-capture">
              Capture sample ({samples.length}/{CALIBRATION_LIMITS.maxSamples})
            </button>
          </div>
          {messages.length > 0 && (
            <div className="small" data-testid="cal-messages">
              {messages.map((m) => (
                <p key={m} className="muted">
                  {m}
                </p>
              ))}
            </div>
          )}
          {samples.length > 0 && (
            <>
              <table className="samples small">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Dist mm</th>
                    <th>Edge px (h×v)</th>
                    <th>fx</th>
                    <th>fy</th>
                  </tr>
                </thead>
                <tbody>
                  {samples.map((s, i) => (
                    <tr key={s.capturedAt}>
                      <td>{i + 1}</td>
                      <td>{s.distanceMm}</td>
                      <td>
                        {f1(s.horizontalEdgePx)}×{f1(s.verticalEdgePx)}
                      </td>
                      <td>{f1(s.fx)}</td>
                      <td>{f1(s.fy)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="small" data-testid="cal-summary">
                Median fx {f1(median(fxs))}, fy {f1(median(fys))} px · spread {fxSpread == null ? 'n/a' : `${f1(fxSpread)}% / ${f1(fySpread)}%`} · consistency{' '}
                <strong>{qualityFor(fxSpread, fySpread)}</strong>
              </p>
              {samples.length < 3 && <p className="warn small">Fewer than 3 samples: consistency cannot be judged well.</p>}
              <div className="controls">
                <button className="btn secondary" onClick={() => setSamples([])} disabled={busy}>
                  Reset samples
                </button>
                <button className="btn start" onClick={() => void save()} disabled={busy || !camera} data-testid="cal-save">
                  Save calibration
                </button>
              </div>
            </>
          )}
          {calibration && (
            <button className="btn secondary small" onClick={() => void props.onDelete()} disabled={busy}>
              Delete active calibration
            </button>
          )}
        </div>
      )}
    </section>
  );
}
