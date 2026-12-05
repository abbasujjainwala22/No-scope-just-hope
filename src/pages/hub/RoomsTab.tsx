import { ArrowRight, ChevronRight, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { RoomSheet } from '../../components/RoomSheet';
import { CoverageBar, StatusBadge } from '../../components/status';
import { Card, LinkButton, SectionTitle } from '../../components/ui';
import { captureLink } from '../../lib/assessment';
import { roomTypeLabel } from '../../lib/constants';
import { coverage, roomStatus } from '../../lib/status';
import { fmtArea } from '../../lib/util';
import type { Floor, Home } from '../../types';

export function RoomsTab({ home, floor }: { home: Home; floor: Floor }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const rooms = home.rooms.filter((r) => r.floorId === floor.id);
  const floorCov = coverage(rooms);
  const homeCov = coverage(home.rooms);

  // Next action: first unfinished room on this floor, then anywhere in the home.
  const unfinished = (r: (typeof rooms)[number]) => roomStatus(r).status !== 'complete';
  const next = rooms.find(unfinished) ?? home.rooms.find(unfinished);
  const nextStatus = next && roomStatus(next);
  const addRoomLink = `/home/${home.id}/rooms/new?floor=${floor.id}`;

  return (
    <>
      <Card>
        <CoverageBar label={floor.name} {...floorCov} />
        {home.floors.length > 1 && (
          <p className="mt-2 text-xs text-slate-500">
            Whole home: {homeCov.complete}/{homeCov.total} complete
          </p>
        )}
      </Card>

      <div className="mt-3">
        {next && nextStatus ? (
          <LinkButton
            to={captureLink(home.id, next.id, nextStatus.status === 'not_scanned' ? 'tips' : nextStatus.gaps[0].step)}
            block
            className="justify-between py-3.5"
          >
            <span>
              {nextStatus.status === 'not_scanned' ? 'Scan next room' : 'Finish'}: <span className="font-normal opacity-80">{next.name}</span>
            </span>
            <ArrowRight size={18} />
          </LinkButton>
        ) : (
          <LinkButton to={addRoomLink} block>
            <Plus size={18} /> {rooms.length ? 'All done here, add another room' : 'Add your first room'}
          </LinkButton>
        )}
      </div>

      <SectionTitle
        right={
          <Link to={addRoomLink} className="flex items-center gap-1 text-sm font-medium text-slate-700">
            <Plus size={16} /> Add room
          </Link>
        }
      >
        Rooms on {floor.name.toLowerCase()}
      </SectionTitle>

      {rooms.length === 0 ? (
        <p className="rounded-2xl border-2 border-dashed border-slate-200 py-10 text-center text-sm text-slate-400">No rooms yet</p>
      ) : (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200">
          {rooms.map((room) => {
            const { status, gaps } = roomStatus(room);
            return (
              <li key={room.id}>
                <button onClick={() => setOpenId(room.id)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-slate-50">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{room.name}</div>
                    <div className="truncate text-xs text-slate-500">
                      {roomTypeLabel(room.type)}
                      {room.dimensions && ` · ${fmtArea(room.dimensions.length * room.dimensions.width, home.units)}`}
                      {status === 'partial' && gaps[0] && ` · ${gaps[0].label}`}
                    </div>
                  </div>
                  <StatusBadge status={status} />
                  <ChevronRight size={18} className="text-slate-300" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <RoomSheet home={home} room={home.rooms.find((r) => r.id === openId) ?? null} onClose={() => setOpenId(null)} />
    </>
  );
}
