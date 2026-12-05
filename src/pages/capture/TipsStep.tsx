import { DoorOpen, Lightbulb, MoveHorizontal, ScanLine } from 'lucide-react';
import { Button } from '../../components/ui';
import type { Room } from '../../types';

const TIPS = [
  { icon: Lightbulb, title: 'Turn the lights on', text: 'A bright room makes walls and fittings easy to see.' },
  { icon: DoorOpen, title: 'Start at the door', text: 'Stand in the doorway so the whole room is in view.' },
  {
    icon: MoveHorizontal,
    title: 'Pan slowly',
    text: 'Sweep each wall left to right, then tilt to the floor and ceiling.',
  },
  { icon: ScanLine, title: 'Tap the checkpoints', text: 'Tap Wall 1–4, Floor and Ceiling as you cover each one.' },
];

export function TipsStep({ room, onStart, onKeepExisting }: { room: Room; onStart: () => void; onKeepExisting: () => void }) {
  const existing = room.capture && room.capture.source !== 'skipped' ? room.capture : null;
  return (
    <div className="flex flex-1 flex-col px-4 py-5">
      <h2 className="text-xl font-semibold">Record a walkthrough</h2>
      <p className="mt-1 text-sm text-slate-500">About 30 seconds is enough. The video is a visual record of the room; the safety check comes next.</p>
      <ul className="mt-5 space-y-3">
        {TIPS.map(({ icon: Icon, title, text }) => (
          <li key={title} className="flex gap-3 rounded-2xl bg-white p-3.5 ring-1 ring-slate-200">
            <span className="rounded-xl bg-slate-100 p-2 text-slate-700">
              <Icon size={20} />
            </span>
            <span>
              <span className="block text-sm font-medium">{title}</span>
              <span className="block text-xs text-slate-500">{text}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-auto grid gap-2 pt-6">
        <Button block onClick={onStart}>
          Open camera
        </Button>
        {existing && (
          <Button block variant="secondary" onClick={onKeepExisting}>
            Keep current walkthrough ({existing.checkpoints.length}/6 checkpoints)
          </Button>
        )}
      </div>
    </div>
  );
}
