import { RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, Chip } from '../../components/ui';
import { CHECKPOINTS } from '../../lib/constants';
import type { Draft } from './Capture';

export function ReviewStep({ draft, onKeep, onRetake }: { draft: Draft; onKeep: (d: Draft) => void; onRetake: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [checkpoints, setCheckpoints] = useState(draft.checkpoints);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!draft.blob) return;
    const u = URL.createObjectURL(draft.blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [draft.blob]);

  const toggle = (c: string) => setCheckpoints((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));
  const missing = CHECKPOINTS.length - checkpoints.length;

  return (
    <div className="flex flex-1 flex-col px-4 py-5">
      <h2 className="text-xl font-semibold">Review walkthrough</h2>
      {url && <video src={url} controls playsInline className="mt-4 aspect-video w-full rounded-2xl bg-black" />}

      <p className="mt-5 mb-2 text-sm font-medium">Which areas does the video cover?</p>
      <div className="flex flex-wrap gap-2">
        {CHECKPOINTS.map((c) => (
          <Chip key={c} active={checkpoints.includes(c)} onClick={() => toggle(c)}>
            {c}
          </Chip>
        ))}
      </div>
      {missing > 0 && (
        <p className="mt-2 text-xs text-amber-700">
          {missing} area{missing > 1 ? 's' : ''} not covered; the room will show as partial until you rescan.
        </p>
      )}

      <div className="mt-auto grid grid-cols-[auto_1fr] gap-2 pt-6">
        <Button variant="secondary" onClick={onRetake} disabled={saving}>
          <RotateCcw size={16} /> Retake
        </Button>
        <Button
          disabled={saving}
          onClick={() => {
            setSaving(true);
            onKeep({ ...draft, checkpoints });
          }}
        >
          Keep and continue
        </Button>
      </div>
    </div>
  );
}
