import { useEffect, useRef, useState } from 'react';
import type { CameraCalibration } from '../geometry/types';
import { computeStats, downloadText, sampleFromPose, toCsv, toJson, type MeasurementRecord, type MeasurementSample } from '../measurement/measurementLog';
import type { FramePoses } from '../pose/poseService';

interface Props {
  frame: FramePoses | null;
  calibration: CameraCalibration | null;
  cameraLabel: string;
  records: MeasurementRecord[];
  newId: () => string;
  onSave: (r: MeasurementRecord) => Promise<void>;
  onClear: () => Promise<void>;
}

const n1 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '–' : v.toFixed(1));

export function MeasurementPanel({ frame, calibration, cameraLabel, records, newId, onSave, onClear }: Props) {
  const [label, setLabel] = useState('');
  const [trueMm, setTrueMm] = useState<string>('');
  const [count, setCount] = useState(10);
  const [tagId, setTagId] = useState<string>('');
  const [recording, setRecording] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const buf = useRef<MeasurementSample[]>([]);
  const meta = useRef<{ tagId: number; tagSizeMm: number; w: number; h: number; last: number } | null>(null);

  useEffect(() => {
    if (!recording || !frame || !calibration) return;
    const want = tagId === '' ? null : Number(tagId);
    const pose = frame.outcomes.flatMap((o) => (o.ok ? [o.pose] : [])).find((p) => want === null || p.tagId === want);
    if (!pose || (meta.current && pose.capturedAt <= meta.current.last)) return;
    if (meta.current && (pose.tagId !== meta.current.tagId || pose.frameWidth !== meta.current.w)) return;
    meta.current ??= { tagId: pose.tagId, tagSizeMm: pose.tagSizeMm, w: pose.frameWidth, h: pose.frameHeight, last: 0 };
    meta.current.last = pose.capturedAt;
    buf.current.push(sampleFromPose(pose));
    setMsg(`Recording tag ${pose.tagId}: ${buf.current.length}/${count}`);
    if (buf.current.length >= count) {
      const t = trueMm.trim() === '' ? null : Number(trueMm);
      const m = meta.current;
      const rec: MeasurementRecord = {
        id: newId(),
        createdAt: Date.now(),
        label: label.trim(),
        tagId: m.tagId,
        tagSizeMm: m.tagSizeMm,
        trueDistanceMm: t != null && Number.isFinite(t) && t > 0 ? t : null,
        calibrationId: calibration.id,
        calibrationSource: calibration.source,
        calibrationQuality: calibration.consistency.quality,
        frameWidth: m.w,
        frameHeight: m.h,
        cameraLabel,
        samples: buf.current,
        stats: computeStats(buf.current, t != null && Number.isFinite(t) && t > 0 ? t : null),
      };
      setRecording(false);
      buf.current = [];
      meta.current = null;
      onSave(rec)
        .then(() => setMsg(`Saved ${rec.samples.length} samples: mean ${n1(rec.stats.meanDistanceMm)} mm, σ ${n1(rec.stats.stdDistanceMm)} mm.`))
        .catch((e: Error) => setMsg(`Save failed: ${e.message}`));
    }
  }, [frame, recording, calibration, tagId, count, trueMm, label, cameraLabel, newId, onSave]);

  const start = () => {
    buf.current = [];
    meta.current = null;
    setMsg('Waiting for valid poses…');
    setRecording(true);
  };

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return (
    <section className="card" data-testid="measure">
      <h2>Measurement log</h2>
      <p className="muted small">
        Records N consecutive valid poses of one tag. Enter the tape-measured lens-to-tag-centre distance to log the error. Low reprojection error only shows the
        pose fits the detected corners; it is not proof of physical accuracy.
      </p>
      {!calibration ? (
        <p className="muted">Calibrate first.</p>
      ) : (
        <>
          <div className="row2">
            <label className="field">
              <span>Label</span>
              <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. 1000 mm wall" data-testid="m-label" />
            </label>
            <label className="field">
              <span>True distance (mm)</span>
              <input type="number" inputMode="decimal" value={trueMm} onChange={(e) => setTrueMm(e.target.value)} data-testid="m-true" />
            </label>
            <label className="field">
              <span>Tag ID (blank = any)</span>
              <input type="number" inputMode="numeric" value={tagId} onChange={(e) => setTagId(e.target.value)} data-testid="m-tag" />
            </label>
            <label className="field">
              <span>Samples</span>
              <input type="number" min={1} max={100} value={count} onChange={(e) => setCount(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} data-testid="m-count" />
            </label>
          </div>
          <div className="controls">
            {recording ? (
              <button className="btn stop" onClick={() => (setRecording(false), setMsg('Cancelled.'))}>
                Cancel
              </button>
            ) : (
              <button className="btn start" onClick={start} data-testid="m-record">
                Record {count} samples
              </button>
            )}
          </div>
          {msg && (
            <p className="small muted" data-testid="m-msg">
              {msg}
            </p>
          )}
        </>
      )}
      {records.length > 0 && (
        <>
          <table className="samples small" data-testid="m-table">
            <thead>
              <tr>
                <th>Label</th>
                <th>Tag</th>
                <th>True</th>
                <th>Mean</th>
                <th>σ</th>
                <th>Err</th>
                <th>RMS px</th>
                <th>Cal</th>
              </tr>
            </thead>
            <tbody>
              {records.map((r) => (
                <tr key={r.id}>
                  <td style={{ textAlign: 'left' }}>{r.label || '–'}</td>
                  <td>{r.tagId}</td>
                  <td>{n1(r.trueDistanceMm)}</td>
                  <td>{n1(r.stats.meanDistanceMm)}</td>
                  <td>{n1(r.stats.stdDistanceMm)}</td>
                  <td>{r.stats.errorMm == null ? '–' : `${n1(r.stats.errorMm)} (${n1(r.stats.errorPct)}%)`}</td>
                  <td>{r.stats.meanRmsPx.toFixed(2)}</td>
                  <td>{r.calibrationSource === 'checkerboard' ? 'CB' : 'quick'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="controls">
            <button className="btn secondary small" onClick={() => downloadText(`homescore-measurements-${stamp}.csv`, toCsv(records), 'text/csv')} data-testid="m-csv">
              Export CSV
            </button>
            <button className="btn secondary small" onClick={() => downloadText(`homescore-measurements-${stamp}.json`, toJson(records), 'application/json')} data-testid="m-json">
              Export JSON
            </button>
            <button className="btn secondary small" onClick={() => void onClear()}>
              Clear log
            </button>
          </div>
        </>
      )}
    </section>
  );
}
