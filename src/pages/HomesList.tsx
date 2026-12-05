import { ChevronRight, Download, House, Plus, ScanLine, Smartphone, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Home as LHome } from '../home/types';
import { importLegacyHomes, pendingLegacyHomes } from '../lib/legacyImport';
import { putVideo } from '../lib/storage/videos';
import { Link, useNavigate } from 'react-router-dom';
import { CoverageBar } from '../components/status';
import { Button, LinkButton, Card, Screen } from '../components/ui';
import { assess } from '../lib/assessment';
import { HOME_TYPES } from '../lib/constants';
import { coverage } from '../lib/status';
import { useStore } from '../store';

export function HomesList() {
  const { homes, loading, loadDemo, addHomes } = useStore();
  const navigate = useNavigate();
  const [legacy, setLegacy] = useState<LHome[]>([]);
  const [importing, setImporting] = useState(false);
  useEffect(() => {
    if (loading) return;
    pendingLegacyHomes(new Set(homes.map((h) => h.id)))
      .then(setLegacy)
      .catch(() => setLegacy([]));
  }, [loading]); // eslint-disable-line react-hooks/exhaustive-deps
  const runImport = async () => {
    setImporting(true);
    try {
      addHomes(await importLegacyHomes(legacy, putVideo));
      setLegacy([]);
    } finally {
      setImporting(false);
    }
  };
  const importCard = legacy.length > 0 && (
    <Card className="mb-3 flex items-center gap-3">
      <Download size={20} className="shrink-0 text-slate-500" />
      <div className="min-w-0 flex-1 text-sm">
        <div className="font-medium">
          {legacy.length} home{legacy.length === 1 ? '' : 's'} from the earlier floor-plan screen
        </div>
        <div className="text-xs text-slate-500">Bring rooms, measurements, videos and tour photos into this app.</div>
      </div>
      <Button className="px-3 py-2" onClick={() => void runImport()} disabled={importing} data-testid="import-legacy">
        {importing ? 'Importing…' : 'Import'}
      </Button>
    </Card>
  );

  return (
    <Screen
      title={
        <span className="flex items-center gap-2">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="size-6" /> HomeScore
        </span>
      }
      right={
        <span className="flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">
          <Smartphone size={12} />
          On this device
        </span>
      }
      footer={
        <LinkButton to="/new" block>
          <Plus size={18} /> New home
        </LinkButton>
      }
    >
      {importCard}
      {loading ? (
        <p className="py-12 text-center text-sm text-slate-500">Loading…</p>
      ) : homes.length === 0 ? (
        <div className="flex flex-col items-center px-4 py-14 text-center">
          <div className="mb-4 rounded-2xl bg-emerald-50 p-4 text-emerald-600">
            <House size={36} />
          </div>
          <h2 className="text-lg font-semibold">Know your home's risks</h2>
          <p className="mt-1 max-w-xs text-sm text-slate-500">
            Walk through each room, confirm its size and answer a few safety questions. HomeScore builds a floor plan and an explainable risk summary.
          </p>
          <Button variant="secondary" className="mt-6" onClick={() => navigate(`/home/${loadDemo().id}/rooms`)}>
            <Sparkles size={16} /> Try a demo home
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {homes.map((home) => {
            const cov = coverage(home.rooms);
            const a = assess(home);
            return (
              <Link key={home.id} to={`/home/${home.id}/rooms`} className="block">
                <Card className="transition hover:ring-slate-300">
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="truncate font-semibold">{home.name}</h2>
                      <p className="text-xs text-slate-500">
                        {HOME_TYPES.find((t) => t.type === home.homeType)?.label} · {home.floors.length} floor
                        {home.floors.length === 1 ? '' : 's'} · {home.rooms.length} room
                        {home.rooms.length === 1 ? '' : 's'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <div className="text-right">
                        <div className="text-xl leading-none font-bold">{a.score ?? '–'}</div>
                        <div className="text-[10px] text-slate-500 uppercase">score</div>
                      </div>
                      <ChevronRight size={18} className="text-slate-300" />
                    </div>
                  </div>
                  <CoverageBar complete={cov.complete} partial={cov.partial} total={cov.total} />
                </Card>
              </Link>
            );
          })}
          <button onClick={() => navigate(`/home/${loadDemo().id}/rooms`)} className="w-full py-3 text-center text-sm text-slate-500 hover:text-slate-800">
            + Add another demo home
          </button>
        </div>
      )}
      <div className="mt-8 text-center">
        <Link to="/scanner" className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-600">
          <ScanLine size={14} /> Marker scanner &amp; camera calibration (beta)
        </Link>
      </div>
    </Screen>
  );
}
