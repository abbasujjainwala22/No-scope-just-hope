import { CircleCheck, CircleDashed, CircleDot } from 'lucide-react';
import { STATUS_LABEL } from '../lib/status';
import { STATUS_STYLE } from '../lib/statusStyle';
import { cx } from '../lib/util';
import type { RoomStatus } from '../types';

const ICONS = { complete: CircleCheck, partial: CircleDot, not_scanned: CircleDashed };

export function StatusBadge({ status, className }: { status: RoomStatus; className?: string }) {
  const Icon = ICONS[status];
  return (
    <span className={cx('inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1', STATUS_STYLE[status].badge, className)}>
      <Icon size={13} strokeWidth={2.5} />
      {STATUS_LABEL[status]}
    </span>
  );
}

export function CoverageBar({ complete, partial, total, label }: { complete: number; partial: number; total: number; label?: string }) {
  const pct = (n: number) => (total ? (n / total) * 100 : 0);
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between text-sm">
        <span className="font-medium">{label ?? 'Coverage'}</span>
        <span className="text-slate-500">
          <span className="font-semibold text-slate-900">{complete}</span>/{total} rooms complete
          {partial > 0 && ` · ${partial} partial`}
        </span>
      </div>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={complete}>
        <div className="bg-emerald-500 transition-all" style={{ width: `${pct(complete)}%` }} />
        <div className="bg-amber-400 transition-all" style={{ width: `${pct(partial)}%` }} />
      </div>
    </div>
  );
}

export function Legend() {
  return (
    <div className="flex flex-wrap gap-2">
      {(['complete', 'partial', 'not_scanned'] as RoomStatus[]).map((s) => (
        <StatusBadge key={s} status={s} />
      ))}
    </div>
  );
}
