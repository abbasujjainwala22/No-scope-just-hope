import { ChevronLeft, Images } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { VirtualTour } from '../components/VirtualTour';
import { WallEvidenceSheet } from '../components/WallEvidence';
import type { ExtractedFrame } from '../home/types';
import { toGeoFloors, toGeoRooms } from '../lib/geometry';
import { getFrames, referencedImageIds } from '../lib/storage/frames';
import { ensureRecording } from '../lib/storage/recordings';
import { useHome, useStore } from '../store';

/** Full-screen first-person tour built from measured rooms + photos from the user's own walkthrough videos. */
export function Tour() {
  const { homeId } = useParams();
  const [params, setParams] = useSearchParams();
  const home = useHome(homeId);
  const { loading, updateHome } = useStore();
  const navigate = useNavigate();
  const [frames, setFrames] = useState<Map<string, ExtractedFrame> | null>(null);
  const [wallSel, setWallSel] = useState<{ roomId: string; wall: 1 | 2 | 3 | 4 } | null>(null);

  const roomsKey = home?.rooms;
  const geoRooms = useMemo(() => (home ? toGeoRooms(home) : []), [roomsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const geoFloors = useMemo(() => (home ? toGeoFloors(home) : []), [home?.floors]); // eslint-disable-line react-hooks/exhaustive-deps
  // Only the images actually assigned to a surface are loaded (not every extracted frame).
  const imageKey = home ? referencedImageIds(home.rooms).sort().join('|') : '';

  useEffect(() => {
    if (!home) return;
    let alive = true;
    void getFrames(imageKey ? imageKey.split('|') : [])
      .catch(() => [] as ExtractedFrame[])
      .then((fs) => {
        if (alive) setFrames(new Map(fs.map((f) => [f.id, f])));
      });
    return () => {
      alive = false;
    };
  }, [home?.id, imageKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return null;
  if (!home) return <Navigate to="/" replace />;
  const floors = [...home.floors].sort((a, b) => a.level - b.level);
  const wantRoom = home.rooms.find((r) => r.id === params.get('room')) ?? home.rooms.find((r) => r.id === home.tour?.startRoomId);
  const floorId = wantRoom?.floorId ?? floors.find((f) => f.id === params.get('floor') && home.rooms.some((r) => r.floorId === f.id))?.id ?? home.rooms[0]?.floorId;
  const back = `/home/${home.id}/plan?floor=${floorId ?? floors[0]?.id ?? ''}`;

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col bg-slate-50 shadow-sm">
      <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-slate-200 bg-white/90 px-3 py-3 backdrop-blur">
        <Link to={back} className="-ml-1 rounded-lg p-1.5 text-slate-600 hover:bg-slate-100" aria-label="Back">
          <ChevronLeft size={22} />
        </Link>
        <div className="min-w-0 flex-1 px-1">
          <h1 className="truncate text-base font-semibold">Virtual tour</h1>
          <p className="truncate text-xs text-slate-500">{home.name}</p>
        </div>
        {wantRoom && (
          <Link to={`/home/${home.id}/room/${wantRoom.id}/photos`} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100">
            <Images size={15} /> Photos
          </Link>
        )}
      </header>
      {!floorId ? (
        <p className="m-4 rounded-2xl border-2 border-dashed border-slate-200 py-10 text-center text-sm text-slate-400">Add a room to start the tour.</p>
      ) : !frames ? (
        <div className="m-4 aspect-[3/4] animate-pulse rounded-2xl bg-slate-200" />
      ) : (
        <VirtualTour
          floors={geoFloors}
          rooms={geoRooms}
          frames={frames}
          getRoomVideo={async (rid) => {
            const room = home.rooms.find((r) => r.id === rid);
            const rec = room ? await ensureRecording(home.id, room).catch(() => undefined) : undefined;
            return rec?.blob ? { blob: rec.blob, startedAt: rec.startedAt } : undefined;
          }}
          onSelectWall={(roomId, wall) => setWallSel({ roomId, wall })}
          floorId={floorId}
          roomId={wantRoom?.id ?? null}
          eyeHeightM={(home.tour?.eyeHeightMm ?? 1600) / 1000}
          onLocation={(fid, rid) => {
            setParams({ floor: fid, room: rid }, { replace: true });
            updateHome(home.id, (h) => ({ ...h, tour: { eyeHeightMm: 1600, ...h.tour, startRoomId: rid, updatedAt: Date.now() } }));
          }}
          onExit={(to) => navigate(`/home/${home.id}/plan?floor=${params.get('floor') ?? floorId}&view=${to === 'plan' ? '2d' : '3d'}`)}
        />
      )}
      <WallEvidenceSheet home={home} room={home.rooms.find((r) => r.id === wallSel?.roomId) ?? null} wall={wallSel?.wall ?? null} onClose={() => setWallSel(null)} />
    </div>
  );
}
