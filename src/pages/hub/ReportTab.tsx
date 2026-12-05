import { ChevronDown, CircleHelp, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CoverageBar } from '../../components/status';
import { Card, SectionTitle } from '../../components/ui';
import { assess, type Finding } from '../../lib/assessment';
import { cx } from '../../lib/util';
import type { Home, Severity } from '../../types';

const SEVERITY_STYLE: Record<Severity, string> = {
  high: 'bg-red-50 text-red-700 ring-red-200',
  medium: 'bg-orange-50 text-orange-700 ring-orange-200',
  low: 'bg-yellow-50 text-yellow-800 ring-yellow-200',
};

const CONFIDENCE_TEXT = {
  low: 'Low confidence: most of the home is still unknown',
  medium: 'Medium confidence: some rooms still need data',
  high: 'High confidence: nearly every room is covered',
};

export function ReportTab({ home }: { home: Home }) {
  const a = assess(home);
  const scoreColor = a.score === null ? 'text-slate-400' : a.score >= 80 ? 'text-emerald-600' : a.score >= 60 ? 'text-amber-500' : 'text-red-600';

  return (
    <>
      <Card className="text-center">
        <div className={cx('text-6xl font-bold tracking-tight', scoreColor)}>{a.score ?? '–'}</div>
        <div className="mt-1 text-sm font-medium">HomeScore</div>
        <div className="mt-1 text-xs text-slate-500">
          {a.score === null ? 'Scan a room to get a score' : `Based on ${a.completeRooms} of ${a.totalRooms} rooms complete`}
        </div>
        {a.score !== null && (
          <div
            className={cx(
              'mx-auto mt-3 inline-block rounded-full px-3 py-1 text-xs font-medium',
              a.confidence === 'high'
                ? 'bg-emerald-50 text-emerald-700'
                : a.confidence === 'medium'
                  ? 'bg-amber-50 text-amber-700'
                  : 'bg-slate-100 text-slate-600',
            )}
          >
            {CONFIDENCE_TEXT[a.confidence]}
          </div>
        )}
        <div className="mt-4 grid grid-cols-2 gap-2 text-left">
          <div className="rounded-xl bg-red-50 p-3">
            <div className="text-2xl font-bold text-red-700">{a.risks.length}</div>
            <div className="text-xs text-red-800">risks found</div>
          </div>
          <div className="rounded-xl bg-slate-100 p-3">
            <div className="text-2xl font-bold text-slate-700">{a.missing.length}</div>
            <div className="text-xs text-slate-600">things we don't know yet</div>
          </div>
        </div>
      </Card>

      <SectionTitle>
        <span className="flex items-center gap-1.5">
          <TriangleAlert size={14} /> Risks found
        </span>
      </SectionTitle>
      {a.risks.length === 0 ? (
        <Card className="flex items-center gap-3 text-sm text-slate-600">
          <ShieldCheck className="shrink-0 text-emerald-500" />
          No risks found in the rooms scanned so far.
        </Card>
      ) : (
        <div className="space-y-2">
          {a.risks.map((r) => (
            <RiskCard key={r.id} risk={r} />
          ))}
        </div>
      )}

      <SectionTitle>
        <span className="flex items-center gap-1.5">
          <CircleHelp size={14} /> Missing information
        </span>
      </SectionTitle>
      {a.missing.length === 0 ? (
        <Card className="text-sm text-slate-600">Nothing missing. Every room is fully covered.</Card>
      ) : (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200">
          {a.missing.map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium first-letter:uppercase">{m.label}</div>
                <div className="text-xs text-slate-500">{m.where}</div>
              </div>
              <Link to={m.action.to} className="shrink-0 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">
                {m.action.label}
              </Link>
            </li>
          ))}
        </ul>
      )}

      <SectionTitle>Coverage by floor</SectionTitle>
      <Card className="space-y-4">
        {a.floors.map((f) => (
          <CoverageBar key={f.floor.id} label={f.floor.name} complete={f.complete} partial={f.partial} total={f.total} />
        ))}
      </Card>

      <p className="mt-6 mb-2 text-xs leading-relaxed text-slate-500">
        HomeScore is a prototype. Findings come from simple rules applied to your answers and to the room sizes you measured and confirmed; nothing is
        measured automatically from the video. References are US model codes and agency guidance for orientation, so check local codes, and don't treat this
        as a professional inspection.
      </p>
    </>
  );
}

function RiskCard({ risk }: { risk: Finding }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200">
      <button onClick={() => setOpen(!open)} className="flex w-full items-start gap-3 p-4 text-left">
        <span className={cx('mt-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ring-1', SEVERITY_STYLE[risk.severity])}>{risk.severity}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{risk.title}</span>
          <span className="block text-xs text-slate-500">{risk.where}</span>
        </span>
        <ChevronDown size={18} className={cx('mt-0.5 text-slate-400 transition', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="space-y-2.5 border-t border-slate-100 bg-slate-50 px-4 py-3 text-sm">
          <p>
            <span className="font-medium">Why it matters: </span>
            {risk.why}
          </p>
          <p>
            <span className="font-medium">What to do: </span>
            {risk.fix}
          </p>
          <p className="text-xs text-slate-500">
            <span className="font-medium">Rule source: </span>
            {risk.reference}
          </p>
        </div>
      )}
    </div>
  );
}
