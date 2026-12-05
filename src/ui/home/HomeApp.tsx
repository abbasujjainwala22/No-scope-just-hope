import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { assess, DEFAULT_DEMO_RULESET, type DemoRuleset } from '../../home/assessment';
import { defaultCheckpoints, dimsValid, emptyDims, floorCoverage, roomAreaM2, roomCoverage, validateDims } from '../../home/geometry';
import { HomeStore } from '../../home/homeStore';
import type { Checkpoint, CheckpointKind, CheckpointStatus, Floor, Home, RecordingRef, Room, RoomType } from '../../home/types';
import { newSessionId } from '../../storage/db';
import { FloorPlan } from './FloorPlan';
import { FrameStudio } from './FrameStudio';
import { OpeningsEditor } from './OpeningsEditor';
import { RoomCapture } from './RoomCapture';

// Three.js is heavy: load the 3D views only when opened.
const FloorView3D = lazy(() => import('./FloorView3D').then((m) => ({ default: m.FloorView3D })));
const VirtualTour = lazy(() => import('./VirtualTour').then((m) => ({ default: m.VirtualTour })));
import type { ExtractedFrame } from '../../home/types';

type PlanMode = '2d' | '3d' | 'tour';
const MODE_KEY = 'homescore.planMode';

type View =
  | { name: 'dashboard' }
  | { name: 'home'; homeId: string }
  | { name: 'room'; homeId: string; roomId: string }
  | { name: 'assessment'; homeId: string };

const ROOM_TYPES: RoomType[] = ['bedroom', 'living', 'kitchen', 'bathroom', 'hallway', 'laundry', 'other'];
const VIEW_KEY = 'homescore.view';
const RULES_KEY = 'homescore.demoRuleset';
const pct = (f: number) => `${Math.round(f * 100)}%`;

function Steps({ at }: { at: number }) {
  const s = ['Home', 'Floor', 'Capture', 'Dimensions', 'Plan', 'Coverage', 'Assessment'];
  return (
    <ol className="steps-bar">
      {s.map((t, i) => (
        <li key={t} className={i <= at ? 'on' : ''}>
          {t}
        </li>
      ))}
    </ol>
  );
}

export function HomeApp() {
  const storeRef = useRef<HomeStore | null>(null);
  const [ready, setReady] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [homes, setHomes] = useState<Home[]>([]);
  const [floors, setFloors] = useState<Floor[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [recordings, setRecordings] = useState<RecordingRef[]>([]);
  const [floorId, setFloorId] = useState<string | null>(null);
  const [view, setView] = useState<View>(() => {
    try {
      return JSON.parse(localStorage.getItem(VIEW_KEY) ?? '') as View;
    } catch {
      return { name: 'dashboard' };
    }
  });
  const [rules, setRules] = useState<DemoRuleset>(() => {
    try {
      return { ...DEFAULT_DEMO_RULESET, ...JSON.parse(localStorage.getItem(RULES_KEY) ?? '{}') };
    } catch {
      return DEFAULT_DEMO_RULESET;
    }
  });
  const activeRec = useRef<string | null>(null);
  const [planMode, setPlanMode] = useState<PlanMode>(() => (['2d', '3d', 'tour'].includes(localStorage.getItem(MODE_KEY) ?? '') ? (localStorage.getItem(MODE_KEY) as PlanMode) : '2d'));
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [tourFrames, setTourFrames] = useState<Map<string, ExtractedFrame>>(new Map());
  const [tourRecs, setTourRecs] = useState<RecordingRef[]>([]);
  useEffect(() => localStorage.setItem(MODE_KEY, planMode), [planMode]);

  useEffect(() => localStorage.setItem(VIEW_KEY, JSON.stringify(view)), [view]);
  useEffect(() => localStorage.setItem(RULES_KEY, JSON.stringify(rules)), [rules]);

  useEffect(() => {
    let closed = false;
    HomeStore.open()
      .then(async (s) => {
        if (closed) return s.close();
        storeRef.current = s;
        setHomes(await s.listHomes());
        setReady(true);
      })
      .catch((e: Error) => setErr(`Local storage unavailable: ${e.message}`));
    return () => {
      closed = true;
      storeRef.current?.close();
    };
  }, []);

  const homeId = view.name === 'dashboard' ? null : view.homeId;
  const loadHome = useCallback(async (id: string) => {
    const s = storeRef.current!;
    const fs = await s.listFloors(id);
    setFloors(fs);
    setRooms(await s.listRooms(id));
    setFloorId((cur) => (cur && fs.some((f) => f.id === cur) ? cur : (fs[0]?.id ?? null)));
  }, []);

  useEffect(() => {
    if (ready && homeId) {
      if (!homes.some((h) => h.id === homeId)) setView({ name: 'dashboard' });
      else void loadHome(homeId);
    }
  }, [ready, homeId, homes, loadHome]);

  const roomId = view.name === 'room' ? view.roomId : null;
  useEffect(() => {
    // Clear first so a room never briefly shows another room's recordings.
    setRecordings([]);
    if (ready && roomId) void storeRef.current!.listRecordings(roomId).then((rs) => setRecordings(rs.filter((r) => r.roomId === roomId)));
  }, [ready, roomId]);

  const home = homes.find((h) => h.id === homeId) ?? null;
  const floorRooms = useMemo(() => rooms.filter((r) => r.floorId === floorId), [rooms, floorId]);
  const room = rooms.find((r) => r.id === roomId) ?? null;
  const selectedRoom = rooms.find((r) => r.id === selectedRoomId) ?? null;

  const saveRoom = useCallback(async (r: Room) => {
    const next = { ...r, updatedAt: Date.now() };
    setRooms((rs) => rs.map((x) => (x.id === r.id ? next : x)));
    await storeRef.current!.putRoom(next);
  }, []);

  const createHome = async (name: string, address: string) => {
    const now = Date.now();
    const h: Home = { id: newSessionId(), name: name.trim() || 'My home', address: address.trim(), createdAt: now, updatedAt: now };
    await storeRef.current!.putHome(h);
    await storeRef.current!.putFloor({ id: newSessionId(), homeId: h.id, name: 'Ground floor', level: 0, createdAt: now });
    setHomes(await storeRef.current!.listHomes());
    setView({ name: 'home', homeId: h.id });
  };

  // After a reload in tour mode, reload the tour's frames and recordings from IndexedDB.
  const tourLoadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || !homeId || planMode !== 'tour' || tourLoadedFor.current === homeId) return;
    tourLoadedFor.current = homeId;
    const s = storeRef.current!;
    void Promise.all([s.listHomeFrames(homeId), s.listHomeRecordings(homeId)]).then(([fs, recs]) => {
      setTourFrames(new Map(fs.map((f) => [f.id, f])));
      setTourRecs(recs);
    });
  }, [ready, homeId, planMode]);

  /** Load this home's extracted frames + recordings from IndexedDB and open the tour. */
  const openTour = async (startRoomId?: string) => {
    if (!home) return;
    const s = storeRef.current!;
    const [fs, recs] = await Promise.all([s.listHomeFrames(home.id), s.listHomeRecordings(home.id)]);
    setTourFrames(new Map(fs.map((f) => [f.id, f])));
    setTourRecs(recs);
    tourLoadedFor.current = home.id;
    if (startRoomId) {
      setSelectedRoomId(startRoomId);
      const r = rooms.find((x) => x.id === startRoomId);
      if (r) setFloorId(r.floorId);
    }
    setPlanMode('tour');
  };

  const saveTour = async (patch: Partial<NonNullable<Home['tour']>>) => {
    if (!home) return;
    const next: Home = { ...home, tour: { startRoomId: null, eyeHeightMm: 1600, ...home.tour, ...patch, updatedAt: Date.now() }, updatedAt: Date.now() };
    setHomes((hs) => hs.map((h) => (h.id === next.id ? next : h)));
    await storeRef.current!.putHome(next);
  };

  /** Save a room plus, optionally, a second room changed by the same edit (reciprocal doorway). */
  const saveRooms = async (r: Room, linked?: Room) => {
    await saveRoom(r);
    if (linked) await saveRoom(linked);
  };

  const addFloor = async () => {
    if (!home) return;
    const level = floors.length ? Math.max(...floors.map((f) => f.level)) + 1 : 0;
    const name = level === 0 ? 'Ground floor' : level === 1 ? 'First floor' : `Floor ${level}`;
    const f: Floor = { id: newSessionId(), homeId: home.id, name, level, createdAt: Date.now() };
    await storeRef.current!.putFloor(f);
    await loadHome(home.id);
    setFloorId(f.id);
  };

  const addRoom = async (name: string, type: RoomType) => {
    if (!home || !floorId) return;
    const now = Date.now();
    const r: Room = {
      id: newSessionId(),
      homeId: home.id,
      floorId,
      name: name.trim() || `Room ${floorRooms.length + 1}`,
      type,
      dims: emptyDims(),
      positionMm: null,
      checkpoints: defaultCheckpoints(now),
      noDoors: false,
      noWindows: false,
      createdAt: now,
      updatedAt: now,
    };
    await storeRef.current!.putRoom(r);
    setRooms((rs) => [...rs, r]);
    setView({ name: 'room', homeId: home.id, roomId: r.id });
  };

  if (err) return <p className="error">{err}</p>;
  if (!ready) return <p className="muted">Loading local data…</p>;

  // ---------------- Dashboard ----------------
  if (view.name === 'dashboard' || !home)
    return (
      <div className="flow" data-testid="dashboard">
        <Steps at={0} />
        <section className="card">
          <h2>Your homes</h2>
          {homes.length === 0 && <p className="muted">No homes yet. Create one to start an assisted scan.</p>}
          <ul className="list">
            {homes.map((h) => (
              <li key={h.id}>
                <button className="row-btn" onClick={() => setView({ name: 'home', homeId: h.id })} data-testid="home-item">
                  <strong>{h.name}</strong>
                  <span className="muted small">{h.address || new Date(h.createdAt).toLocaleDateString()}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <CreateHome onCreate={createHome} />
      </div>
    );

  const floor = floors.find((f) => f.id === floorId) ?? null;

  // ---------------- Room ----------------
  if (view.name === 'room' && room)
    return (
      <div className="flow" data-testid="room-view">
        <Steps at={3} />
        <button className="link" onClick={() => setView({ name: 'home', homeId: home.id })}>
          ← {home.name} / {floors.find((f) => f.id === room.floorId)?.name}
        </button>
        <section className="card">
          <h2>
            Capture: {room.name} <span className="badge uncal">{room.type}</span>
          </h2>
          <RoomCapture
            room={room}
            recordings={recordings}
            newId={newSessionId}
            onActiveRecording={(id) => (activeRec.current = id)}
            onRecording={async (r) => {
              await storeRef.current!.putRecording(r);
              setRecordings(await storeRef.current!.listRecordings(room.id));
            }}
          />
        </section>
        <CheckpointList room={room} activeRecording={() => activeRec.current} onChange={saveRoom} />
        <DimensionsForm room={room} onSave={saveRoom} />
        <OpeningsEditor room={room} rooms={rooms} floors={floors} newId={newSessionId} onSave={saveRooms} />
        <FrameStudio room={room} recordings={recordings} store={storeRef.current!} newId={newSessionId} onSaveRoom={saveRoom} />
        <div className="controls">
          <button
            className="btn start"
            onClick={() => {
              setView({ name: 'home', homeId: home.id });
              void openTour(room.id);
            }}
            data-testid="room-open-tour"
          >
            Enter {room.name} in 3D virtual tour
          </button>
        </div>
        <RoomCoverageCard room={room} />
        <PositionForm room={room} onSave={saveRoom} />
        <div className="controls">
          <button className="btn secondary" onClick={() => setView({ name: 'home', homeId: home.id })} data-testid="room-done">
            Back to floor plan
          </button>
          <button
            className="btn secondary"
            onClick={async () => {
              if (!window.confirm(`Delete ${room.name} and its local recordings?`)) return;
              await storeRef.current!.deleteRoom(room.id);
              setRooms((rs) => rs.filter((x) => x.id !== room.id));
              setView({ name: 'home', homeId: home.id });
            }}
          >
            Delete room
          </button>
        </div>
      </div>
    );

  // ---------------- Assessment ----------------
  if (view.name === 'assessment') {
    const a = assess(floors, rooms, rules);
    return (
      <div className="flow" data-testid="assessment">
        <Steps at={6} />
        <button className="link" onClick={() => setView({ name: 'home', homeId: home.id })}>
          ← {home.name}
        </button>
        <section className="card">
          <h2>
            Home assessment <span className="badge">DEMO</span>
          </h2>
          <p className="warn small">
            Demonstration only. Findings come from the configurable example ruleset below ("{rules.name}"). This is not a building-code compliance check and
            not a professional safety assessment. Dimensions are user-confirmed, not measured by the app.
          </p>
          <h3>Findings ({a.findings.length})</h3>
          <ul className="list small" data-testid="findings">
            {a.findings.map((f, i) => (
              <li key={i} className={`finding ${f.level}`}>
                <strong>{f.level === 'info-gap' ? 'Missing information' : 'Example finding'}:</strong> {f.title}
                <div className="muted">
                  {f.detail} <span className="mono">[{f.rule}]</span>
                </div>
              </li>
            ))}
            {!a.findings.length && <li>No findings from the demo ruleset.</li>}
          </ul>
          <h3>Recorded information</h3>
          <ul className="list small">
            {a.recorded.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
          <h3>Missing information ({a.missing.length})</h3>
          <ul className="list small" data-testid="missing">
            {a.missing.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </section>
        <section className="card">
          <h2>Demo ruleset (editable)</h2>
          <div className="row2">
            <label className="field">
              <span>Min ceiling height (mm)</span>
              <input type="number" value={rules.minCeilingHeightMm} onChange={(e) => setRules({ ...rules, minCeilingHeightMm: Number(e.target.value) || 0 })} />
            </label>
            <label className="field">
              <span>Min bedroom area (m²)</span>
              <input type="number" step="0.1" value={rules.minBedroomAreaM2} onChange={(e) => setRules({ ...rules, minBedroomAreaM2: Number(e.target.value) || 0 })} />
            </label>
          </div>
          <button className="btn secondary small" onClick={() => setRules(DEFAULT_DEMO_RULESET)}>
            Reset demo defaults
          </button>
        </section>
      </div>
    );
  }

  // ---------------- Home / floor ----------------
  const fc = floorCoverage(floorRooms);
  const hc = floorCoverage(rooms);
  return (
    <div className="flow" data-testid="home-view">
      <Steps at={floorRooms.length ? 4 : 1} />
      <button className="link" onClick={() => setView({ name: 'dashboard' })}>
        ← All homes
      </button>
      <section className="card">
        <h2>{home.name}</h2>
        <p className="muted small">
          {home.address} · {floors.length} floor(s) · {rooms.length} room(s) · home coverage {pct(hc.fraction)} · {hc.complete}/{hc.total} rooms complete
        </p>
        <div className="tabs" data-testid="floor-tabs">
          {floors.map((f) => (
            <button key={f.id} className={f.id === floorId ? 'tab on' : 'tab'} onClick={() => setFloorId(f.id)}>
              {f.name}
            </button>
          ))}
          <button className="tab add" onClick={() => void addFloor()} data-testid="add-floor">
            + Floor
          </button>
        </div>
      </section>
      {floor && (
        <>
          <section className="card">
            <h2>
              {floor.name} <span className="badge">USER-CONFIRMED DIMENSIONS</span>
            </h2>
            <div className="seg" data-testid="plan-mode">
              <button className={planMode === '2d' ? 'on' : ''} onClick={() => setPlanMode('2d')} data-testid="mode-2d">
                2D Floor Plan
              </button>
              <button className={planMode === '3d' ? 'on' : ''} onClick={() => setPlanMode('3d')} data-testid="mode-3d">
                3D Floor View
              </button>
              <button className={planMode === 'tour' ? 'on' : ''} onClick={() => void openTour()} disabled={!rooms.length} data-testid="mode-tour">
                3D Virtual Tour
              </button>
            </div>
            {selectedRoom && planMode !== 'tour' && (
              <p className="small" data-testid="selected-room">
                Selected: <strong>{selectedRoom.name}</strong>{' '}
                <button className="link" onClick={() => setView({ name: 'room', homeId: home.id, roomId: selectedRoom.id })}>
                  open room
                </button>{' '}
                ·{' '}
                <button className="link" onClick={() => void openTour(selectedRoom.id)} data-testid="enter-room-tour">
                  enter in virtual tour
                </button>
              </p>
            )}
            {planMode === '2d' && (
              <>
                <FloorPlan rooms={floorRooms} title={floor.name} onSelect={(id) => (selectedRoomId === id ? setView({ name: 'room', homeId: home.id, roomId: id }) : setSelectedRoomId(id))} />
                <p className="muted small legend">
                  <span className="sw solid" /> wall captured <span className="sw dash" /> not captured <span className="sw miss" /> marked missing{' '}
                  <span className="sw hatch" /> unverified (no confirmed dimensions, 3 m placeholder) · tap a room to select, tap again to open
                </p>
              </>
            )}
            <Suspense fallback={<div className="view3d" />}>
            {planMode === '3d' && (
              <FloorView3D
                floors={floors}
                rooms={rooms}
                floorId={floorId}
                onSelectRoom={(id) => {
                  setSelectedRoomId(id);
                  const r = rooms.find((x) => x.id === id);
                  if (r && r.floorId !== floorId) setFloorId(r.floorId);
                }}
              />
            )}
            {planMode === 'tour' && (
              <VirtualTour
                key={home.id}
                floors={floors}
                rooms={rooms}
                frames={tourFrames}
                recordings={tourRecs}
                floorId={floorId!}
                roomId={selectedRoomId ?? home.tour?.startRoomId ?? null}
                eyeHeightM={(home.tour?.eyeHeightMm ?? 1600) / 1000}
                onLocation={(fid, rid) => {
                  setFloorId(fid);
                  setSelectedRoomId(rid);
                  void saveTour({ startRoomId: rid });
                }}
                onExit={(to) => setPlanMode(to === 'plan' ? '2d' : '3d')}
              />
            )}
            </Suspense>
          </section>
          <section className="card" data-testid="coverage">
            <h2>Coverage: {floor.name}</h2>
            <p>
              Floor coverage <strong data-testid="floor-coverage">{pct(fc.fraction)}</strong> · {fc.complete}/{fc.total} rooms complete · confirmed area{' '}
              {fc.areaConfirmedM2.toFixed(2)} m²
            </p>
            <ul className="list">
              {floorRooms.map((r) => {
                const c = roomCoverage(r);
                return (
                  <li key={r.id}>
                    <button className="row-btn" onClick={() => setView({ name: 'room', homeId: home.id, roomId: r.id })} data-testid="room-item">
                      <strong>
                        {r.name} {c.complete ? '✓ complete' : ''}
                      </strong>
                      <span className="small">
                        {pct(c.fraction)} · walls {c.byKind.wall.captured}/4 · corners {c.byKind.corner.captured}/4 · doors {c.byKind.door.captured}/{c.byKind.door.total}
                        {r.noDoors ? ' (none)' : ''} · windows {c.byKind.window.captured}/{c.byKind.window.total}
                        {r.noWindows ? ' (none)' : ''} · {dimsValid(r.dims) && r.dims.confirmed ? `${roomAreaM2(r)!.toFixed(2)} m²` : 'dimensions unconfirmed'}
                      </span>
                      <div className="bar">
                        <div style={{ width: pct(c.fraction) }} />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
          <AddRoom onAdd={addRoom} />
        </>
      )}
      <div className="controls">
        <button className="btn start" onClick={() => setView({ name: 'assessment', homeId: home.id })} data-testid="open-assessment">
          Home assessment
        </button>
      </div>
      <button
        className="btn secondary small"
        onClick={async () => {
          if (!window.confirm(`Delete ${home.name} and all its floors, rooms and local recordings?`)) return;
          await storeRef.current!.deleteHome(home.id);
          setHomes(await storeRef.current!.listHomes());
          setView({ name: 'dashboard' });
        }}
      >
        Delete home
      </button>
    </div>
  );
}

function CreateHome({ onCreate }: { onCreate: (name: string, address: string) => Promise<void> }) {
  const [name, setName] = useState('');
  const [addr, setAddr] = useState('');
  return (
    <section className="card">
      <h2>Create home</h2>
      <label className="field">
        <span>Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. 12 Smith St" data-testid="home-name" />
      </label>
      <label className="field">
        <span>Address / note (optional)</span>
        <input value={addr} onChange={(e) => setAddr(e.target.value)} />
      </label>
      <button className="btn start" onClick={() => void onCreate(name, addr)} data-testid="create-home">
        Create home
      </button>
    </section>
  );
}

function AddRoom({ onAdd }: { onAdd: (name: string, type: RoomType) => Promise<void> }) {
  const [name, setName] = useState('');
  const [type, setType] = useState<RoomType>('bedroom');
  return (
    <section className="card">
      <h2>Add room to this floor</h2>
      <div className="row2">
        <label className="field">
          <span>Room name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Bedroom 1" data-testid="room-name" />
        </label>
        <label className="field">
          <span>Type</span>
          <select value={type} onChange={(e) => setType(e.target.value as RoomType)} data-testid="room-type">
            {ROOM_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
      </div>
      <button className="btn start" onClick={() => void onAdd(name, type).then(() => setName(''))} data-testid="add-room">
        Add room and capture
      </button>
    </section>
  );
}

function CheckpointList({ room, onChange, activeRecording }: { room: Room; onChange: (r: Room) => Promise<void>; activeRecording: () => string | null }) {
  const set = (id: string, status: CheckpointStatus) =>
    void onChange({
      ...room,
      checkpoints: room.checkpoints.map((c) => (c.id === id ? { ...c, status, recordingId: status === 'captured' ? activeRecording() : c.recordingId, updatedAt: Date.now() } : c)),
    });
  const add = (kind: CheckpointKind) => {
    const n = room.checkpoints.filter((c) => c.kind === kind).length + 1;
    const c: Checkpoint = { id: `${kind}-${n}-${Date.now()}`, kind, label: `${kind === 'door' ? 'Door' : 'Window'} ${n}`, status: 'pending', recordingId: null, updatedAt: Date.now() };
    void onChange({ ...room, checkpoints: [...room.checkpoints, c], ...(kind === 'door' ? { noDoors: false } : { noWindows: false }) });
  };
  const remove = (id: string) => void onChange({ ...room, checkpoints: room.checkpoints.filter((c) => c.id !== id) });
  const groups: { kind: CheckpointKind; title: string }[] = [
    { kind: 'wall', title: 'Walls' },
    { kind: 'corner', title: 'Corners' },
    { kind: 'door', title: 'Doors' },
    { kind: 'window', title: 'Windows' },
  ];
  return (
    <section className="card" data-testid="checkpoints">
      <h2>Guided checkpoints</h2>
      <p className="muted small">Film each item, then mark it captured. Mark it missing if it could not be recorded. Recording alone does not complete anything.</p>
      {groups.map((g) => {
        const items = room.checkpoints.filter((c) => c.kind === g.kind);
        return (
          <div key={g.kind} className="cp-group">
            <h3>{g.title}</h3>
            {items.map((c) => (
              <div key={c.id} className={`cp ${c.status}`} data-testid="checkpoint" data-status={c.status}>
                <span>{c.label}</span>
                <div className="cp-btns">
                  <button className={c.status === 'captured' ? 'on' : ''} onClick={() => set(c.id, c.status === 'captured' ? 'pending' : 'captured')} data-testid="cp-captured">
                    ✓ Captured
                  </button>
                  <button className={c.status === 'missing' ? 'on miss' : ''} onClick={() => set(c.id, c.status === 'missing' ? 'pending' : 'missing')} data-testid="cp-missing">
                    Missing
                  </button>
                  {(g.kind === 'door' || g.kind === 'window') && <button onClick={() => remove(c.id)}>✕</button>}
                </div>
              </div>
            ))}
            {(g.kind === 'door' || g.kind === 'window') && (
              <div className="controls">
                <button className="btn secondary small" onClick={() => add(g.kind)} data-testid={`add-${g.kind}`}>
                  + {g.kind === 'door' ? 'Door' : 'Window'}
                </button>
                {items.length === 0 && (
                  <label className="check small">
                    <input
                      type="checkbox"
                      checked={g.kind === 'door' ? room.noDoors : room.noWindows}
                      onChange={(e) => void onChange({ ...room, ...(g.kind === 'door' ? { noDoors: e.target.checked } : { noWindows: e.target.checked }) })}
                      data-testid={`none-${g.kind}`}
                    />
                    Room has no {g.kind}s
                  </label>
                )}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

function DimensionsForm({ room, onSave }: { room: Room; onSave: (r: Room) => Promise<void> }) {
  const d = room.dims;
  const [draft, setDraft] = useState(d);
  useEffect(() => setDraft(room.dims), [room.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const errors = validateDims(draft);
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const field = (k: 'lengthMm' | 'widthMm' | 'heightMm' | 'cutLengthMm' | 'cutWidthMm', label: string) => (
    <label className="field">
      <span>{label} (mm)</span>
      <input
        type="number"
        inputMode="numeric"
        min={1}
        value={draft[k] ?? ''}
        onChange={(e) => setDraft({ ...draft, [k]: num(e.target.value), confirmed: false })}
        data-testid={`dim-${k}`}
      />
    </label>
  );
  const changed = JSON.stringify({ ...draft, confirmed: false, confirmedAt: null }) !== JSON.stringify({ ...d, confirmed: false, confirmedAt: null });
  return (
    <section className="card" data-testid="dimensions">
      <h2>
        Room dimensions <span className="badge">USER-CONFIRMED</span>
      </h2>
      <p className="muted small">
        Measure with a tape or laser measure and type the values. The app does not measure rooms from video or markers; the floor plan is drawn from these
        numbers only.
      </p>
      <label className="field">
        <span>Shape</span>
        <select value={draft.shape} onChange={(e) => setDraft({ ...draft, shape: e.target.value as Room['dims']['shape'], confirmed: false })} data-testid="dim-shape">
          <option value="rectangle">Rectangle</option>
          <option value="l-shape">L-shape (rectangle minus top-right cut-out)</option>
        </select>
      </label>
      <div className="row2">
        {field('lengthMm', 'Length (along wall 1)')}
        {field('widthMm', 'Width (along wall 2)')}
        {field('heightMm', 'Ceiling height')}
        {draft.shape === 'l-shape' && field('cutLengthMm', 'Cut-out length')}
        {draft.shape === 'l-shape' && field('cutWidthMm', 'Cut-out width')}
      </div>
      {errors.length > 0 && (
        <ul className="error small" data-testid="dim-errors">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      <p className="small">
        Status:{' '}
        <strong data-testid="dim-status">
          {d.confirmed && !changed ? `USER-CONFIRMED ${new Date(d.confirmedAt!).toLocaleString()}` : changed ? 'unsaved changes' : 'not confirmed'}
        </strong>
      </p>
      <button
        className="btn start"
        disabled={errors.length > 0}
        onClick={() => void onSave({ ...room, dims: { ...draft, confirmed: true, confirmedAt: Date.now(), source: 'user-confirmed' } })}
        data-testid="dim-confirm"
      >
        I confirm these measured dimensions
      </button>
    </section>
  );
}

function PositionForm({ room, onSave }: { room: Room; onSave: (r: Room) => Promise<void> }) {
  const [x, setX] = useState(room.positionMm ? String(room.positionMm.x) : '');
  const [y, setY] = useState(room.positionMm ? String(room.positionMm.y) : '');
  useEffect(() => {
    setX(room.positionMm ? String(room.positionMm.x) : '');
    setY(room.positionMm ? String(room.positionMm.y) : '');
  }, [room.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const bad = (x !== '' && !Number.isFinite(Number(x))) || (y !== '' && !Number.isFinite(Number(y)));
  return (
    <section className="card">
      <h2>Position on floor plan</h2>
      <p className="muted small">Top-left corner offset in mm from the plan origin. Leave both blank for automatic arrangement.</p>
      <div className="row2">
        <label className="field">
          <span>X (mm)</span>
          <input type="number" value={x} onChange={(e) => setX(e.target.value)} data-testid="pos-x" />
        </label>
        <label className="field">
          <span>Y (mm)</span>
          <input type="number" value={y} onChange={(e) => setY(e.target.value)} data-testid="pos-y" />
        </label>
      </div>
      <button
        className="btn secondary small"
        disabled={bad}
        onClick={() => void onSave({ ...room, positionMm: x === '' && y === '' ? null : { x: Number(x) || 0, y: Number(y) || 0 } })}
        data-testid="pos-save"
      >
        Save position
      </button>
    </section>
  );
}

function RoomCoverageCard({ room }: { room: Room }) {
  const c = roomCoverage(room);
  return (
    <section className="card" data-testid="room-coverage">
      <h2>
        Room coverage {pct(c.fraction)} {c.complete ? '✓ complete' : ''}
      </h2>
      <div className="bar">
        <div style={{ width: pct(c.fraction) }} />
      </div>
      <p className="small">
        Walls {c.byKind.wall.captured}/4 · corners {c.byKind.corner.captured}/4 · doors {c.byKind.door.captured}/{c.byKind.door.total} · windows{' '}
        {c.byKind.window.captured}/{c.byKind.window.total} · dimensions {c.dimensionsConfirmed ? 'confirmed' : 'not confirmed'}
      </p>
      {c.missingItems.length > 0 && (
        <>
          <h3>Missing ({c.missingItems.length})</h3>
          <ul className="list small" data-testid="room-missing">
            {c.missingItems.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
