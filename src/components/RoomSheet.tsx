import { ChevronRight, DoorOpen, Footprints, Images, Ruler, ShieldCheck, Trash2, Video } from 'lucide-react';
import { fmtLen } from '../lib/util';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { captureLink } from '../lib/assessment';
import { roomTypeLabel } from '../lib/constants';
import { questionsFor } from '../lib/rules';
import { roomStatus } from '../lib/status';
import { ensureRecording } from '../lib/storage/recordings';
import { useStore } from '../store';
import type { Home, Room } from '../types';
import { StatusBadge } from './status';
import { Button, LinkButton, Sheet } from './ui';

export function RoomSheet({ home, room, onClose }: { home: Home; room: Room | null; onClose: () => void }) {
  const { deleteRoom } = useStore();
  const [videoUrl, setVideoUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!room?.capture?.hasVideo) return;
    let url: string | null = null;
    let alive = true;
    ensureRecording(home.id, room)
      .then((rec) => {
        if (rec?.blob && alive) {
          url = URL.createObjectURL(rec.blob);
          setVideoUrl(url);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
      setVideoUrl(null);
    };
  }, [room?.id, room?.capture?.recordingId, room?.capture?.recordedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!room) return null;
  const { status, gaps } = roomStatus(room);
  const floor = home.floors.find((f) => f.id === room.floorId);
  const questions = questionsFor(room.type);
  const answered = questions.filter((q) => room.answers[q.id]).length;

  return (
    <Sheet open onClose={onClose}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{room.name}</h2>
          <p className="text-sm text-slate-500">
            {roomTypeLabel(room.type)} · {floor?.name}
          </p>
        </div>
        <StatusBadge status={status} />
      </div>

      {videoUrl && <video src={videoUrl} controls playsInline className="mb-4 aspect-video w-full rounded-xl bg-black" />}

      {gaps.length > 0 && status !== 'not_scanned' && (
        <div className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <p className="mb-1 font-medium">Still needed</p>
          <ul className="list-inside list-disc space-y-0.5">
            {gaps.map((g) => (
              <li key={g.label}>{g.label}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
        <Row
          icon={<Video size={18} />}
          title="Walkthrough"
          value={!room.capture ? 'Not recorded' : room.capture.source === 'skipped' ? 'Skipped' : `${room.capture.checkpoints.length}/6 checkpoints`}
          to={captureLink(home.id, room.id, 'tips')}
        />
        <Row
          icon={<Ruler size={18} />}
          title="Room size"
          value={
            room.dimensions
              ? `${fmtLen(room.dimensions.length, home.units, 2)} × ${fmtLen(room.dimensions.width, home.units, 2)} × ${fmtLen(room.dimensions.height, home.units, 2)}${room.dimensionsSource === 'demo' ? ' · demo' : ' · user-confirmed'}`
              : 'Not measured'
          }
          to={captureLink(home.id, room.id, 'measure')}
        />
        <Row
          icon={<ShieldCheck size={18} />}
          title="Safety check"
          value={`${answered}/${questions.length} answered`}
          to={captureLink(home.id, room.id, 'safety')}
        />
        <Row
          icon={<DoorOpen size={18} />}
          title="Doors, windows & position"
          value={`${room.doorways?.length ?? 0} doorway${room.doorways?.length === 1 ? '' : 's'} placed · ${room.windows?.length ?? 0} window${room.windows?.length === 1 ? '' : 's'} placed`}
          to={`/home/${home.id}/room/${room.id}/layout`}
        />
        <Row
          icon={<Images size={18} />}
          title="Tour photos"
          value={!room.capture?.hasVideo ? 'Record a walkthrough first' : `${Object.keys(room.surfaces ?? {}).length}/7 surfaces have a photo`}
          to={`/home/${home.id}/room/${room.id}/photos`}
        />
      </div>

      <div className="mt-4 grid gap-2">
        <LinkButton to={captureLink(home.id, room.id, status === 'not_scanned' ? 'tips' : (gaps[0]?.step ?? 'tips'))} block>
          {status === 'not_scanned' ? 'Scan this room' : status === 'partial' ? 'Finish this room' : 'Rescan room'}
        </LinkButton>
        <LinkButton to={`/home/${home.id}/tour?floor=${room.floorId}&room=${room.id}`} block variant="secondary" data-testid="sheet-tour">
          <Footprints size={16} /> Enter in virtual tour
        </LinkButton>
        <Button
          variant="ghost"
          className="text-red-600"
          onClick={() => {
            if (confirm(`Delete ${room.name}? This can't be undone.`)) {
              deleteRoom(home.id, room.id);
              onClose();
            }
          }}
        >
          <Trash2 size={16} /> Delete room
        </Button>
      </div>
    </Sheet>
  );
}

function Row({ icon, title, value, to }: { icon: ReactNode; title: string; value: string; to: string }) {
  return (
    <Link to={to} className="flex items-center gap-3 px-3.5 py-3 hover:bg-slate-50">
      <span className="text-slate-400">{icon}</span>
      <span className="flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-slate-500">{value}</span>
      </span>
      <ChevronRight size={18} className="text-slate-300" />
    </Link>
  );
}
