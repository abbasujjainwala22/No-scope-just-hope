import { Ruler } from 'lucide-react';
import { useState } from 'react';
import { Button, Chip, Field, inputClass } from '../../components/ui';
import { fromDisplay, now, toDisplay } from '../../lib/util';
import { useStore } from '../../store';
import type { Home, Room, RoomShape } from '../../types';

type Key = 'length' | 'width' | 'height' | 'cutLength' | 'cutWidth';

/** Limits in metres. */
const LIMITS = { min: 0.3, max: 50, minH: 1.5, maxH: 10 };

export function validateMeasure(v: Record<Key, number | null>, shape: RoomShape, doors: number | null, windows: number | null): string[] {
  const e: string[] = [];
  const chk = (x: number | null, name: string, min: number, max: number) => {
    if (x === null || !Number.isFinite(x)) e.push(`${name} is required.`);
    else if (x <= 0) e.push(`${name} must be positive.`);
    else if (x < min || x > max) e.push(`${name} must be between ${min} and ${max} m.`);
  };
  chk(v.length, 'Length', LIMITS.min, LIMITS.max);
  chk(v.width, 'Width', LIMITS.min, LIMITS.max);
  chk(v.height, 'Ceiling height', LIMITS.minH, LIMITS.maxH);
  if (shape === 'l-shape') {
    chk(v.cutLength, 'Cut-out length', LIMITS.min, LIMITS.max);
    chk(v.cutWidth, 'Cut-out width', LIMITS.min, LIMITS.max);
    if (v.cutLength && v.length && v.cutLength >= v.length) e.push('Cut-out length must be smaller than the length.');
    if (v.cutWidth && v.width && v.cutWidth >= v.width) e.push('Cut-out width must be smaller than the width.');
  }
  for (const [n, name] of [
    [doors, 'Doors'],
    [windows, 'Windows'],
  ] as const)
    if (n === null || !Number.isInteger(n) || n < 0 || n > 20) e.push(`${name} must be a whole number from 0 to 20.`);
  return e;
}

/**
 * Room size is typed in by the user from a tape or laser measure and
 * explicitly confirmed. The app does not measure rooms from the video.
 */
export function MeasureStep({ home, room, onDone }: { home: Home; room: Room; onDone: () => void }) {
  const { updateRoom } = useStore();
  const u = home.units;
  const d = room.dimensions;
  const show = (m: number | undefined | null) => (m == null ? '' : String(+toDisplay(m, u).toFixed(3)));
  const [shape, setShape] = useState<RoomShape>(room.shape ?? 'rectangle');
  const [text, setText] = useState<Record<Key, string>>({
    length: show(d?.length),
    width: show(d?.width),
    height: show(d?.height),
    cutLength: show(room.cutout?.length),
    cutWidth: show(room.cutout?.width),
  });
  const [doors, setDoors] = useState(d ? String(d.doors) : '1');
  const [windows, setWindows] = useState(d ? String(d.windows) : '1');
  const [touched, setTouched] = useState(false);

  const num = (s: string) => (s.trim() === '' ? null : fromDisplay(Number(s), u));
  const values = Object.fromEntries((Object.keys(text) as Key[]).map((k) => [k, num(text[k])])) as Record<Key, number | null>;
  const intOrNull = (s: string) => (s.trim() === '' ? null : Number(s));
  const errors = validateMeasure(values, shape, intOrNull(doors), intOrNull(windows));
  const unit = u === 'ft' ? 'ft' : 'm';

  const confirm = () => {
    setTouched(true);
    if (errors.length) return;
    updateRoom(home.id, room.id, {
      dimensions: { length: values.length!, width: values.width!, height: values.height!, doors: Number(doors), windows: Number(windows) },
      dimensionsSource: 'user-confirmed',
      dimensionsConfirmedAt: now(),
      shape,
      cutout: shape === 'l-shape' ? { length: values.cutLength!, width: values.cutWidth! } : null,
    });
    onDone();
  };

  const field = (k: Key, label: string) => (
    <Field label={`${label} (${unit})`}>
      <input
        className={inputClass}
        type="number"
        inputMode="decimal"
        step="0.01"
        min="0"
        value={text[k]}
        onChange={(e) => setText({ ...text, [k]: e.target.value })}
        data-testid={`dim-${k}`}
      />
    </Field>
  );

  return (
    <div className="flex flex-1 flex-col px-4 py-5">
      <h2 className="flex items-center gap-2 text-xl font-semibold">
        <Ruler size={20} /> Measure the room
      </h2>
      <p className="mt-1 text-sm text-slate-500">
        Use a tape or laser measure. These numbers draw the floor plan, the 3D view and the virtual tour; the app doesn't measure from the video.
      </p>
      <span className="mt-3 inline-flex w-fit rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
        User-confirmed measurements
      </span>

      <div className="mt-5 space-y-4">
        <div className="flex gap-2">
          <Chip active={shape === 'rectangle'} onClick={() => setShape('rectangle')}>
            Rectangle
          </Chip>
          <Chip active={shape === 'l-shape'} onClick={() => setShape('l-shape')}>
            L-shape
          </Chip>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {field('length', 'Length · Wall 1')}
          {field('width', 'Width · Wall 2')}
          {field('height', 'Ceiling height')}
          {shape === 'l-shape' && field('cutLength', 'Cut-out length')}
          {shape === 'l-shape' && field('cutWidth', 'Cut-out width')}
        </div>
        {shape === 'l-shape' && <p className="text-xs text-slate-500">The cut-out is the missing corner at the end of Wall 1 (top-right on the plan).</p>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Doors">
            <input className={inputClass} type="number" inputMode="numeric" min="0" value={doors} onChange={(e) => setDoors(e.target.value)} data-testid="dim-doors" />
          </Field>
          <Field label="Windows">
            <input className={inputClass} type="number" inputMode="numeric" min="0" value={windows} onChange={(e) => setWindows(e.target.value)} data-testid="dim-windows" />
          </Field>
        </div>
        {touched && errors.length > 0 && (
          <ul className="list-inside list-disc rounded-xl bg-red-50 p-3 text-sm text-red-800" data-testid="dim-errors">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        {d && (
          <p className="text-xs text-slate-500" data-testid="dim-status">
            {room.dimensionsSource === 'demo' ? 'Demo values' : `Confirmed ${room.dimensionsConfirmedAt ? new Date(room.dimensionsConfirmedAt).toLocaleString() : ''}`}
          </p>
        )}
      </div>

      <div className="mt-auto grid gap-2 pt-6">
        <Button block onClick={confirm} data-testid="dim-confirm">
          I measured these, confirm
        </Button>
        <Button block variant="ghost" onClick={onDone}>
          Measure later
        </Button>
      </div>
    </div>
  );
}
