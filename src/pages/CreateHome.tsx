import { Minus, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Chip, Field, inputClass, Screen } from '../components/ui';
import { defaultFloorName, HOME_TYPES } from '../lib/constants';
import { useStore } from '../store';
import type { HomeType } from '../types';

export function CreateHome() {
  const { createHome } = useStore();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [homeType, setHomeType] = useState<HomeType>('house');
  const [floorNames, setFloorNames] = useState([defaultFloorName(0), defaultFloorName(1)]);

  const setCount = (n: number) =>
    setFloorNames((prev) =>
      n > prev.length ? [...prev, ...Array.from({ length: n - prev.length }, (_, i) => defaultFloorName(prev.length + i))] : prev.slice(0, n),
    );

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const home = createHome({ name: name.trim() || 'My home', homeType, floorNames });
    navigate(`/home/${home.id}/rooms`, { replace: true });
  };

  return (
    <Screen
      title="New home"
      back="/"
      footer={
        <Button block type="submit" form="create-home">
          Create home
        </Button>
      }
    >
      <form id="create-home" onSubmit={submit} className="space-y-6">
        <Field label="Home name">
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Maple Street" autoFocus />
        </Field>

        <div>
          <span className="mb-1.5 block text-sm font-medium text-slate-700">Home type</span>
          <div className="flex flex-wrap gap-2">
            {HOME_TYPES.map((t) => (
              <Chip key={t.type} active={homeType === t.type} onClick={() => setHomeType(t.type)}>
                {t.label}
              </Chip>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-sm font-medium text-slate-700">Floors</span>
            <div className="flex items-center gap-1 rounded-xl bg-white p-1 ring-1 ring-slate-200">
              <button
                type="button"
                className="rounded-lg p-1.5 hover:bg-slate-100 disabled:opacity-30"
                onClick={() => setCount(floorNames.length - 1)}
                disabled={floorNames.length <= 1}
                aria-label="Remove floor"
              >
                <Minus size={16} />
              </button>
              <span className="w-6 text-center text-sm font-semibold">{floorNames.length}</span>
              <button
                type="button"
                className="rounded-lg p-1.5 hover:bg-slate-100 disabled:opacity-30"
                onClick={() => setCount(floorNames.length + 1)}
                disabled={floorNames.length >= 5}
                aria-label="Add floor"
              >
                <Plus size={16} />
              </button>
            </div>
          </div>
          <div className="space-y-2">
            {floorNames.map((f, i) => (
              <input
                key={i}
                className={inputClass}
                value={f}
                aria-label={`Floor ${i + 1} name`}
                onChange={(e) => setFloorNames((prev) => prev.map((p, j) => (j === i ? e.target.value : p)))}
              />
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-500">You can rename floors here and add more later.</p>
        </div>
      </form>
    </Screen>
  );
}
