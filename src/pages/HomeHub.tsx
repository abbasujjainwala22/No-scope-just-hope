import { FileText, LayoutList, Map as MapIcon, Plus, Trash2 } from 'lucide-react';
import { Navigate, NavLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Screen } from '../components/ui';
import { cx } from '../lib/util';
import { useHome, useStore } from '../store';
import { PlanTab } from './hub/PlanTab';
import { ReportTab } from './hub/ReportTab';
import { RoomsTab } from './hub/RoomsTab';

const TABS = [
  { id: 'rooms', label: 'Rooms', icon: LayoutList },
  { id: 'plan', label: 'Plan', icon: MapIcon },
  { id: 'report', label: 'Report', icon: FileText },
] as const;

export function HomeHub() {
  const { homeId, tab } = useParams();
  const [params, setParams] = useSearchParams();
  const { loading, addFloor, deleteHome, saveState } = useStore();
  const home = useHome(homeId);
  const navigate = useNavigate();

  if (loading) return null;
  if (!home) return <Navigate to="/" replace />;
  if (!TABS.some((t) => t.id === tab)) return <Navigate to={`/home/${home.id}/rooms`} replace />;

  const floors = [...home.floors].sort((a, b) => a.level - b.level);
  const floor = floors.find((f) => f.id === params.get('floor')) ?? floors[0];
  const query = floor ? `?floor=${floor.id}` : '';

  return (
    <Screen
      title={home.name}
      subtitle={saveState === 'saving' ? 'Saving…' : saveState === 'error' ? "Couldn't save on this device" : 'All changes saved'}
      back="/"
      right={
        <button
          className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-red-600"
          aria-label="Delete home"
          onClick={() => {
            if (confirm(`Delete ${home.name} and all its rooms?`)) {
              deleteHome(home.id);
              navigate('/', { replace: true });
            }
          }}
        >
          <Trash2 size={18} />
        </button>
      }
      footer={
        <nav className="-mx-4 -mt-3 grid grid-cols-3">
          {TABS.map(({ id, label, icon: Icon }) => (
            <NavLink
              key={id}
              to={`/home/${home.id}/${id}${query}`}
              replace
              className={({ isActive }) =>
                cx('flex flex-col items-center gap-0.5 pt-2.5 pb-1 text-xs font-medium', isActive ? 'text-slate-900' : 'text-slate-400')
              }
            >
              <Icon size={22} />
              {label}
            </NavLink>
          ))}
        </nav>
      }
    >
      <div className="-mx-4 -mt-4 mb-4 flex gap-1.5 overflow-x-auto border-b border-slate-200 bg-white px-4 py-2.5">
        {floors.map((f) => (
          <button
            key={f.id}
            onClick={() => setParams({ floor: f.id }, { replace: true })}
            className={cx(
              'shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition',
              f.id === floor?.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
            )}
          >
            {f.name}
          </button>
        ))}
        <button
          onClick={() => setParams({ floor: addFloor(home.id).id }, { replace: true })}
          className="flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-sm text-slate-500 hover:bg-slate-100"
        >
          <Plus size={14} /> Floor
        </button>
      </div>

      {floor && (tab === 'rooms' ? <RoomsTab home={home} floor={floor} /> : tab === 'plan' ? <PlanTab home={home} floor={floor} /> : <ReportTab home={home} />)}
    </Screen>
  );
}
