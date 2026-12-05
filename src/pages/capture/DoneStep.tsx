import { ArrowRight, CircleCheck, CircleDot } from 'lucide-react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '../../components/status';
import { LinkButton } from '../../components/ui';
import { captureLink } from '../../lib/assessment';
import { roomStatus } from '../../lib/status';
import type { Home, Room } from '../../types';

export function DoneStep({ home, room }: { home: Home; room: Room }) {
  const { status, gaps } = roomStatus(room);
  const sameFloorFirst = [...home.rooms.filter((r) => r.floorId === room.floorId), ...home.rooms.filter((r) => r.floorId !== room.floorId)];
  const next = sameFloorFirst.find((r) => r.id !== room.id && roomStatus(r).status !== 'complete');
  const nextStep = next ? (roomStatus(next).gaps[0]?.step ?? 'tips') : 'tips';
  const hub = `/home/${home.id}`;

  return (
    <div className="flex flex-1 flex-col px-4 py-10">
      <div className="flex flex-col items-center text-center">
        <div className={`mb-4 rounded-full p-4 ${status === 'complete' ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'}`}>
          {status === 'complete' ? <CircleCheck size={40} /> : <CircleDot size={40} />}
        </div>
        <h2 className="text-xl font-semibold">{room.name} saved</h2>
        <StatusBadge status={status} className="mt-2" />
        {gaps.length > 0 && (
          <ul className="mt-4 space-y-1 text-sm text-slate-600">
            {gaps.map((g) => (
              <li key={g.label}>
                <Link to={captureLink(home.id, room.id, g.step)} className="underline underline-offset-2">
                  {g.label}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-auto grid gap-2 pt-8">
        {next && (
          <LinkButton to={captureLink(home.id, next.id, roomStatus(next).status === 'not_scanned' ? 'tips' : nextStep)} block className="justify-between">
            <span>
              {roomStatus(next).status === 'not_scanned' ? 'Scan next room' : 'Finish'}: <span className="font-normal opacity-80">{next.name}</span>
            </span>
            <ArrowRight size={18} />
          </LinkButton>
        )}
        <LinkButton to={`${hub}/report?floor=${room.floorId}`} block variant={next ? 'secondary' : 'primary'}>
          View report
        </LinkButton>
        <LinkButton to={`${hub}/rooms?floor=${room.floorId}`} block variant="ghost">
          Back to rooms
        </LinkButton>
      </div>
    </div>
  );
}
