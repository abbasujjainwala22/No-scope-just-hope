import { X } from 'lucide-react';
import { useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { probeVideoSize, saveRecording } from '../../lib/storage/recordings';
import { now, uid } from '../../lib/util';
import { useHome, useStore } from '../../store';
import type { CaptureSource, CaptureStep } from '../../types';
import { DoneStep } from './DoneStep';
import { MeasureStep } from './MeasureStep';
import { RecordStep } from './RecordStep';
import { ReviewStep } from './ReviewStep';
import { SafetyStep } from './SafetyStep';
import { TipsStep } from './TipsStep';

type Step = CaptureStep | 'done';
const STEPS: Step[] = ['tips', 'record', 'review', 'measure', 'safety', 'done'];

const PHASES = [
  { label: 'Walkthrough', steps: ['tips', 'record', 'review'] },
  { label: 'Measure', steps: ['measure'] },
  { label: 'Safety check', steps: ['safety'] },
];

export interface Draft {
  blob: Blob | null;
  source: CaptureSource;
  durationSec: number;
  checkpoints: string[];
  checkpointTimes?: Record<string, number>;
}

export function Capture() {
  const { homeId, roomId } = useParams();
  const [params, setParams] = useSearchParams();
  const home = useHome(homeId);
  const { loading, updateRoom } = useStore();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const raw = params.get('step') as Step | null;
  // Review needs a fresh recording in memory; after a refresh fall back to the start.
  const step: Step = raw && STEPS.includes(raw) && !(raw === 'review' && !draft) ? raw : 'tips';
  const go = (s: Step) => setParams({ step: s }, { replace: true });

  if (loading) return null;
  const room = home?.rooms.find((r) => r.id === roomId);
  if (!home || !room) return <Navigate to={home ? `/home/${home.id}/rooms` : '/'} replace />;

  const exit = `/home/${home.id}/rooms?floor=${room.floorId}`;
  const phase = PHASES.findIndex((p) => p.steps.includes(step));

  const keepCapture = async (d: Draft) => {
    setSaveError(null);
    let hasVideo = false;
    const recordedAt = now();
    // One recording record per capture: home, floor, room and scan session are kept with the Blob.
    const recordingId = uid();
    const sessionId = uid();
    if (d.blob) {
      try {
        const size = await probeVideoSize(d.blob);
        await saveRecording({
          id: recordingId,
          homeId: home.id,
          floorId: room.floorId,
          roomId: room.id,
          sessionId,
          source: d.source === 'upload' ? 'upload' : 'camera',
          checkpointTimes: d.checkpointTimes,
          startedAt: Date.parse(recordedAt),
          durationMs: d.durationSec * 1000,
          mimeType: d.blob.type,
          sizeBytes: d.blob.size,
          blob: d.blob,
          width: size.width,
          height: size.height,
        });
        hasVideo = true;
      } catch (e) {
        setSaveError(`Couldn't store the video on this device; the room data is still saved. ${(e as Error).message ?? ''}`);
      }
    }
    updateRoom(home.id, room.id, {
      capture: {
        source: d.source,
        recordedAt,
        durationSec: d.durationSec,
        checkpoints: d.checkpoints,
        hasVideo,
        checkpointTimes: d.checkpointTimes,
        recordingId: hasVideo ? recordingId : undefined,
        sessionId,
      },
    });
    setDraft(null);
    go('measure');
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col bg-slate-50">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 px-4 pt-3 pb-3 backdrop-blur">
        <div className="flex items-center justify-between">
          <div className="min-w-0">
            <h1 className="truncate font-semibold">{room.name}</h1>
            <p className="text-xs text-slate-500">{home.floors.find((f) => f.id === room.floorId)?.name}</p>
          </div>
          <Link to={exit} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Close">
            <X size={20} />
          </Link>
        </div>
        {step !== 'done' && (
          <ol className="mt-3 grid grid-cols-3 gap-2">
            {PHASES.map((p, i) => (
              <li key={p.label}>
                <button
                  // Phases can be jumped between; nothing forces a linear order.
                  onClick={() => go(p.steps[0] as Step)}
                  className="w-full text-left"
                >
                  <div className={`h-1 rounded-full ${i <= phase ? 'bg-slate-900' : 'bg-slate-200'}`} />
                  <span className={`mt-1 block text-[11px] font-medium ${i === phase ? 'text-slate-900' : 'text-slate-400'}`}>{p.label}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </header>

      {saveError && <p className="mx-4 mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">{saveError}</p>}

      <div className="flex flex-1 flex-col">
        {step === 'tips' && <TipsStep room={room} onStart={() => go('record')} onKeepExisting={() => go('measure')} />}
        {step === 'measure' && <MeasureStep home={home} room={room} onDone={() => go('safety')} />}
        {step === 'record' && (
          <RecordStep
            onRecorded={(d) => {
              setDraft(d);
              go('review');
            }}
            onSkip={() => keepCapture({ blob: null, source: 'skipped', durationSec: 0, checkpoints: [] })}
          />
        )}
        {step === 'review' && draft && <ReviewStep draft={draft} onKeep={keepCapture} onRetake={() => go('record')} />}
        {step === 'safety' && <SafetyStep home={home} room={room} onSaved={() => go('done')} />}
        {step === 'done' && <DoneStep home={home} room={room} />}
      </div>
    </div>
  );
}
