import { useCallback, useEffect, useRef, useState } from 'react';
import { BoardClient } from '../calibration/boardClient';
import { isRedundant, viewDescriptor, type BoardResult } from '../calibration/checkerboard';
import { BOARD, CHECKERBOARD_LIMITS, calibrateCheckerboard, checkerboardSvg, innerCount, viewRejections, type CalibrateResult } from '../calibration/checkerboardCalibration';
import type { CameraIdentity, CheckerboardCalibration, CheckerboardView } from '../geometry/types';
import type { CvModule } from '../pose/opencv';

interface Props {
  scanning: boolean;
  camera: CameraIdentity | null;
  /** Grabs a grayscale frame at the detector's processing size. */
  grab: () => { gray: Uint8Array; width: number; height: number; capturedAt: number } | null;
  loadCv: () => Promise<CvModule>;
  newId: () => string;
  onSave: (cal: CheckerboardCalibration) => Promise<void>;
  onLockChange: (locked: boolean) => void;
  onPreview: (corners: { x: number; y: number }[] | null, width: number, height: number) => void;
}

const { innerX, innerY } = innerCount(BOARD);

function downloadTarget() {
  const blob = new Blob([checkerboardSvg(BOARD)], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'homescore-checkerboard-10x7-25mm-A4.svg';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function CheckerboardPanel(props: Props) {
  const { scanning, camera, grab, loadCv, onSave, onLockChange, onPreview } = props;
  const [open, setOpen] = useState(false);
  const [views, setViews] = useState<CheckerboardView[]>([]);
  const [live, setLive] = useState<{ result: BoardResult; ms: number; at: number; width: number; height: number } | null>(null);
  const [messages, setMessages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<CalibrateResult | null>(null);
  const client = useRef<BoardClient | null>(null);
  const liveRef = useRef(live);
  liveRef.current = live;

  useEffect(() => onLockChange(open && views.length > 0), [open, views.length, onLockChange]);

  // Live preview: detect the board every ~600 ms in a worker (drop-on-busy).
  useEffect(() => {
    if (!open || !scanning) {
      onPreview(null, 0, 0);
      return;
    }
    client.current ??= new BoardClient();
    const c = client.current;
    const timer = setInterval(() => {
      if (c.busy) return;
      const f = grab();
      if (!f) return;
      const p = c.detect(f.gray, f.width, f.height, innerX, innerY);
      if (!p) return;
      p.then(({ result, ms }) => {
        setLive({ result, ms, at: f.capturedAt, width: f.width, height: f.height });
        onPreview(result.found ? result.corners : null, f.width, f.height);
      }).catch(() => undefined);
    }, 600);
    return () => clearInterval(timer);
  }, [open, scanning, grab, onPreview]);

  useEffect(() => () => client.current?.dispose(), []);

  const capture = useCallback(() => {
    const l = liveRef.current;
    if (!l || Date.now() - l.at > 1500) return setMessages(['No recent board detection. Hold the board in view.']);
    if (!l.result.found) return setMessages([l.result.reason]);
    const r = l.result;
    if (views.length >= CHECKERBOARD_LIMITS.maxViews) return setMessages([`Already ${CHECKERBOARD_LIMITS.maxViews} views. Calibrate or reset.`]);
    if (views[0] && (views[0].frameWidth !== l.width || views[0].frameHeight !== l.height))
      return setMessages([`Processing resolution changed (${views[0].frameWidth}×${views[0].frameHeight} → ${l.width}×${l.height}). Reset views.`]);
    const reasons = viewRejections({ blurPx: r.blurPx, squarePx: r.squarePx, contrast: r.contrast, maxRefineShiftPx: r.maxRefineShiftPx });
    const descriptor = viewDescriptor(r.corners, innerX, innerY, l.width, l.height);
    if (isRedundant(descriptor, views.map((v) => v.descriptor))) reasons.push('Too similar to an earlier view. Change position, distance or tilt.');
    if (reasons.length) return setMessages(reasons);
    const v: CheckerboardView = {
      capturedAt: l.at,
      frameWidth: l.width,
      frameHeight: l.height,
      corners: r.corners,
      innerX,
      innerY,
      blurPx: r.blurPx,
      squarePx: r.squarePx,
      descriptor,
    };
    setViews([...views, v]);
    setOutcome(null);
    setMessages([`View ${views.length + 1} accepted (edge width ${r.blurPx.toFixed(2)} px, squares ${r.squarePx.toFixed(0)} px).`]);
  }, [views]);

  const calibrate = useCallback(async () => {
    if (!camera) return setMessages(['Camera not running.']);
    setBusy(true);
    setMessages(['Loading OpenCV and calibrating…']);
    try {
      const cv = await loadCv();
      const res = calibrateCheckerboard(cv, props.newId(), views, camera, views[0].frameWidth, views[0].frameHeight, Date.now());
      setOutcome(res);
      setMessages(res.excludedViews.length ? [`Excluded outlier views: ${res.excludedViews.map((i) => i + 1).join(', ')}.`] : []);
    } catch (e) {
      setMessages([`Calibration failed: ${(e as Error).message}`]);
    } finally {
      setBusy(false);
    }
  }, [camera, loadCv, props, views]);

  const save = useCallback(async () => {
    if (!outcome) return;
    setBusy(true);
    try {
      await onSave(outcome.calibration);
      setMessages(['Checkerboard calibration saved and active.']);
      setViews([]);
      setOutcome(null);
    } catch (e) {
      setMessages([(e as Error).message]);
    } finally {
      setBusy(false);
    }
  }, [outcome, onSave]);

  const r = live?.result;
  const c = outcome?.calibration;
  return (
    <section className="card" data-testid="checkerboard">
      <h2>
        Checkerboard calibration <span className="badge good">MEASURED</span>
      </h2>
      <p className="muted small">
        Estimates fx, fy, cx, cy and lens distortion (k1, k2, p1, p2) from 10–15 views of a printed 10×7 checkerboard with 25 mm squares (9×6 inner corners).
        Corners: in-app detector + subpixel refinement. Solver: OpenCV calibrateCameraExtended.
      </p>
      <div className="controls">
        <button className="btn secondary small" onClick={downloadTarget} data-testid="cb-download">
          Download printable target (SVG, A4)
        </button>
        <button className="btn secondary small" onClick={() => setOpen(!open)} data-testid="cb-toggle">
          {open ? 'Hide checkerboard wizard' : 'Start checkerboard calibration'}
        </button>
      </div>
      {open && (
        <div className="wizard">
          <ol className="small steps">
            <li>
              Print the target at <strong>100% / Actual size</strong>. Turn off "Fit to page". Check with a ruler: squares must be exactly 25.0 mm and the bar
              100 mm.
            </li>
            <li>Glue or tape it flat to rigid card or board. Curled paper ruins calibration.</li>
            <li>Keep the same camera, resolution and zoom you will measure with. Do not change them during or after calibration.</li>
            <li>
              Capture {CHECKERBOARD_LIMITS.minViews}–{CHECKERBOARD_LIMITS.maxViews} sharp views: near and far, board in the centre and near each image corner,
              and tilted 20–45° left/right/up/down. The whole board and its white margin must be visible.
            </li>
          </ol>
          <div className={`live ${r?.found ? 'ok' : 'no'}`} data-testid="cb-live">
            {!scanning
              ? 'Start Scan first.'
              : !r
                ? 'Looking for the board…'
                : r.found
                  ? `Board found: 54/54 corners · squares ${r.squarePx.toFixed(0)} px · edge width ${r.blurPx.toFixed(2)} px · ${live!.ms.toFixed(0)} ms`
                  : r.reason}
          </div>
          <div className="controls">
            <button className="btn start" onClick={capture} disabled={!scanning || busy || views.length >= CHECKERBOARD_LIMITS.maxViews} data-testid="cb-capture">
              Capture view ({views.length}/{CHECKERBOARD_LIMITS.maxViews})
            </button>
          </div>
          {messages.length > 0 && (
            <div className="small" data-testid="cb-messages">
              {messages.map((m) => (
                <p key={m} className="muted">
                  {m}
                </p>
              ))}
            </div>
          )}
          {views.length > 0 && (
            <p className="small muted">
              Views: {views.map((v, i) => `#${i + 1} ${v.squarePx.toFixed(0)}px`).join(' · ')}. Processing {views[0].frameWidth}×{views[0].frameHeight} (locked
              while capturing).
            </p>
          )}
          <div className="controls">
            <button className="btn secondary" onClick={() => (setViews([]), setOutcome(null), setMessages([]))} disabled={busy || !views.length}>
              Reset views
            </button>
            <button className="btn start" onClick={() => void calibrate()} disabled={busy || views.length < CHECKERBOARD_LIMITS.minViews} data-testid="cb-calibrate">
              Calibrate ({views.length}/{CHECKERBOARD_LIMITS.minViews} min)
            </button>
          </div>
          {c && (
            <div data-testid="cb-result">
              <p className={`status ${c.consistency.quality === 'poor' ? 'bad' : 'good'}`}>
                RMS reprojection {c.rmsPx.toFixed(3)} px · quality <strong>{c.consistency.quality}</strong> · {c.views.length} views
              </p>
              <dl className="grid small">
                <dt>fx, fy</dt>
                <dd data-testid="cb-f">
                  {c.fx.toFixed(2)}, {c.fy.toFixed(2)} (±{c.stdDev.fx.toFixed(2)}, ±{c.stdDev.fy.toFixed(2)})
                </dd>
                <dt>cx, cy</dt>
                <dd>
                  {c.cx.toFixed(2)}, {c.cy.toFixed(2)} (±{c.stdDev.cx.toFixed(2)}, ±{c.stdDev.cy.toFixed(2)})
                </dd>
                <dt>k1 k2 p1 p2 k3</dt>
                <dd className="mono">{c.distortion.map((v) => v.toFixed(4)).join(' ')}</dd>
                <dt>Coverage / tilt</dt>
                <dd>
                  {(c.coverage * 100).toFixed(0)}% · max {c.maxTiltDeg.toFixed(0)}°
                </dd>
              </dl>
              {outcome!.warnings.map((w) => (
                <p key={w} className="warn small">
                  {w}
                </p>
              ))}
              <p className="muted small">
                Low reprojection error means the model fits these images. It does not by itself prove that measurements are accurate; validate with a tape measure.
              </p>
              <button className="btn start" onClick={() => void save()} disabled={busy} data-testid="cb-save">
                Save and use this calibration
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
