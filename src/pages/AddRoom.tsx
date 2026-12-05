import { Bath, Bed, Car, CookingPot, DoorOpen, Footprints, Shapes, Sofa, type LucideIcon } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button, Chip, Field, inputClass, Screen } from '../components/ui';
import { captureLink } from '../lib/assessment';
import { ROOM_TYPES } from '../lib/constants';
import { questionsFor } from '../lib/rules';
import { cx } from '../lib/util';
import { useHome, useStore } from '../store';
import type { Home, RoomType } from '../types';

const ICONS: Record<RoomType, LucideIcon> = {
  bedroom: Bed,
  kitchen: CookingPot,
  bathroom: Bath,
  living: Sofa,
  stairs: Footprints,
  hallway: DoorOpen,
  garage: Car,
  other: Shapes,
};

/** "Bedroom", then "Bedroom 2", "Bedroom 3"… */
function suggestName(home: Home, type: RoomType) {
  const base = ROOM_TYPES.find((t) => t.type === type)!.label;
  const taken = new Set(home.rooms.map((r) => r.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`.toLowerCase())) n++;
  return `${base} ${n}`;
}

export function AddRoom() {
  const { homeId } = useParams();
  const [params] = useSearchParams();
  const home = useHome(homeId);
  const { addRoom, loading } = useStore();
  const navigate = useNavigate();
  const [type, setType] = useState<RoomType>('bedroom');
  const [name, setName] = useState<string | null>(null);
  const [floorId, setFloorId] = useState(params.get('floor'));

  if (loading) return null;
  if (!home) return <Navigate to="/" replace />;

  const floors = [...home.floors].sort((a, b) => a.level - b.level);
  const floor = floors.find((f) => f.id === floorId) ?? floors[0];
  const roomName = name ?? suggestName(home, type);
  const back = `/home/${home.id}/rooms?floor=${floor.id}`;

  const save = (scanNow: boolean) => {
    const room = addRoom(home.id, { name: roomName.trim() || suggestName(home, type), type, floorId: floor.id });
    navigate(scanNow ? captureLink(home.id, room.id, 'tips') : back, { replace: true });
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    save(true);
  };

  return (
    <Screen
      title="Add room"
      subtitle={home.name}
      back={back}
      footer={
        <div className="grid gap-2">
          <Button block type="submit" form="add-room">
            Add and scan now
          </Button>
          <Button block variant="ghost" onClick={() => save(false)}>
            Add without scanning
          </Button>
        </div>
      }
    >
      <form id="add-room" onSubmit={submit} className="space-y-6">
        <div>
          <span className="mb-1.5 block text-sm font-medium text-slate-700">Room type</span>
          <div className="grid grid-cols-4 gap-2">
            {ROOM_TYPES.map((t) => {
              const Icon = ICONS[t.type];
              return (
                <button
                  key={t.type}
                  type="button"
                  onClick={() => setType(t.type)}
                  aria-pressed={type === t.type}
                  className={cx(
                    'flex flex-col items-center gap-1.5 rounded-xl px-1 py-3 text-xs font-medium transition',
                    type === t.type ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200',
                  )}
                >
                  <Icon size={22} />
                  {t.label}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-slate-500">The type decides which safety questions you'll get ({questionsFor(type).length} for this room).</p>
        </div>

        <Field label="Room name">
          <input className={inputClass} value={roomName} onChange={(e) => setName(e.target.value)} />
        </Field>

        <div>
          <span className="mb-1.5 block text-sm font-medium text-slate-700">Floor</span>
          <div className="flex flex-wrap gap-2">
            {floors.map((f) => (
              <Chip key={f.id} active={f.id === floor.id} onClick={() => setFloorId(f.id)}>
                {f.name}
              </Chip>
            ))}
          </div>
        </div>
      </form>
    </Screen>
  );
}
