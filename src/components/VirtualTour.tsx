import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Play, RotateCcw, RotateCw, X } from 'lucide-react';
import * as THREE from 'three';
import { cx } from '../lib/util';
import { arrivalPoint, buildFloor3D, insideWithMargin, nearDoorway, type P2, type Room3D } from '../home/geometry3d';
import type { ExtractedFrame, Floor, Room, SurfaceAssignment, SurfaceId } from '../home/types';
import { WALL_NAME, WALL_SURFACE, wallSurfaces } from '../home/walls';
import { disposeScene, labelSprite, slab, wallMeshes } from '../tour/threeUtil';
import { texturesFor, wallImageMesh } from '../tour/wallImages';

interface Props {
  floors: Floor[];
  rooms: Room[];
  frames: Map<string, ExtractedFrame>;
  /** Loads a room's original recording on demand (never preloaded). */
  getRoomVideo: (roomId: string) => Promise<{ blob: Blob; startedAt: number } | undefined>;
  /** User selected a wall (tap on the wall or its photo). */
  onSelectWall?: (roomId: string, wall: 1 | 2 | 3 | 4) => void;
  floorId: string;
  roomId: string | null;
  eyeHeightM: number;
  onLocation: (floorId: string, roomId: string) => void;
  onExit: (to: 'plan' | '3d') => void;
}

const SPEED = 1.3; // m/s
const LOOK = 0.005; // rad per px

/** Fit an image of aspect `ar` (w/h) inside a W×H box. */
export function containFit(ar: number, W: number, H: number): { w: number; h: number } {
  return W / H > ar ? { w: H * ar, h: H } : { w: W, h: W / ar };
}

/**
 * First-person tour. Geometry: buildFloor3D (same source as 2D plan and 3D
 * Floor View). Visuals: ONLY frames the user extracted from their own room
 * recording and assigned to a surface. Unassigned walls stay neutral and are
 * labelled NOT CAPTURED.
 */
export function VirtualTour(props: Props) {
  const { floors, rooms, frames, getRoomVideo, eyeHeightM, onLocation, onExit } = props;
  const selectWall = useRef(props.onSelectWall);
  selectWall.current = props.onSelectWall;
  const mount = useRef<HTMLDivElement>(null);
  const [floorId, setFloorId] = useState(props.floorId);
  const [roomId, setRoomId] = useState<string | null>(props.roomId);
  const [photo, setPhoto] = useState<{ frame: ExtractedFrame; label: string } | null>(null);
  const [video, setVideo] = useState<{ url: string; label: string } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const floorRooms = useMemo(() => rooms.filter((r) => r.floorId === floorId), [rooms, floorId]);
  const r3 = useMemo(() => buildFloor3D(floorRooms), [floorRooms]);
  const cam = useRef({ x: 0, z: 0, yaw: 0, pitch: 0 });
  const pendingArrival = useRef<{ roomId: string; from: string | null } | null>({ roomId: props.roomId ?? '', from: null });
  const keys = useRef(new Set<string>());
  const currentRoom = useRef<Room3D | null>(null);
  const goRef = useRef<(roomId: string, from: string | null) => void>(() => undefined);

  const placeIn = useCallback((target: Room3D, from: string | null) => {
    // Without a doorway to arrive through, face the first wall that has a video photo.
    const photoEdge = target.edges.find((e) => target.room.surfaces?.[`wall-${e.wall}` as SurfaceId]);
    const defaultFacing: P2 = photoEdge ? { x: -photoEdge.inward.x, y: -photoEdge.inward.y } : { x: 0, y: 1 };
    const a = from ? arrivalPoint(target, from) : { p: target.centre, facing: defaultFacing };
    let p = a.p;
    if (!insideWithMargin(p, target, 0.25)) p = target.centre;
    cam.current.x = p.x;
    cam.current.z = p.y;
    cam.current.yaw = Math.atan2(-a.facing.x, -a.facing.y);
    cam.current.pitch = 0;
    currentRoom.current = target;
  }, []);

  const go = useCallback(
    (targetId: string, from: string | null) => {
      const target = rooms.find((r) => r.id === targetId);
      if (!target) return;
      if (target.floorId !== floorId) {
        pendingArrival.current = { roomId: targetId, from };
        setFloorId(target.floorId);
      } else {
        const t3 = r3.find((r) => r.room.id === targetId);
        if (t3) placeIn(t3, from);
      }
      setRoomId(targetId);
      onLocation(target.floorId, targetId);
      setHint(`Entered ${target.name}`);
      setTimeout(() => setHint(null), 1500);
    },
    [rooms, floorId, r3, placeIn, onLocation],
  );
  goRef.current = go;

  // Build scene for the current floor.
  useEffect(() => {
    const el = mount.current;
    if (!el || !r3.length) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xe2e8f0);
    const camera = new THREE.PerspectiveCamera(70, el.clientWidth / el.clientHeight, 0.05, 200);
    camera.rotation.order = 'YXZ';
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.appendChild(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff, 0xb0b8c0, 2.2));
    const loader = new THREE.TextureLoader();
    const urls: string[] = [];
    const pickables: THREE.Object3D[] = [];
    const tex = (f: ExtractedFrame) => {
      const url = URL.createObjectURL(f.blob);
      urls.push(url);
      const t = loader.load(url);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const textures = texturesFor(frames, [...frames.keys()]);
    const neutralWall = new THREE.MeshStandardMaterial({ color: 0xf1f3f5 });
    const uncapturedWall = new THREE.MeshStandardMaterial({ color: 0xd4d8dd });
    const floorMat = new THREE.MeshStandardMaterial({ color: 0xc9b9a3, side: THREE.DoubleSide });
    const ceilMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, side: THREE.DoubleSide });
    const doorMat = new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.25, side: THREE.DoubleSide });
    const deadDoorMat = new THREE.MeshBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.2, side: THREE.DoubleSide });
    const glassMat = new THREE.MeshBasicMaterial({ color: 0x93c5fd, transparent: true, opacity: 0.35, side: THREE.DoubleSide });

    const photoPlane = (f: ExtractedFrame, w: number, h: number, mode: SurfaceAssignment['mode'], label: string) => {
      const g = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ map: tex(f), side: THREE.FrontSide });
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      plane.userData = { kind: 'photo', frameId: f.id, label };
      pickables.push(plane);
      g.add(plane);
      if (mode === 'panel') {
        const border = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.06, h + 0.06), new THREE.MeshBasicMaterial({ color: 0x0f172a }));
        border.position.z = -0.005;
        g.add(border);
        const cap = labelSprite([`${label}`, `video frame @ ${f.timeSec.toFixed(1)} s · tap to enlarge`], { scale: 0.22 });
        cap.position.set(0, -h / 2 - 0.12, 0.01);
        g.add(cap);
      }
      return g;
    };

    for (const r of r3) {
      const s = r.room.surfaces ?? {};
      scene.add(slab(r, 0, floorMat));
      scene.add(slab(r, r.heightM, ceilMat, true));
      // Walls from the shared wall model: same geometry and photo placement as the 3D floor view.
      const meta = new Map([...frames.values()].map((f) => [f.id, { width: f.width, height: f.height }]));
      const surf = wallSurfaces(r, meta);
      r.edges.forEach((e) => {
        const ws = surf.find((w) => w.edge === e);
        for (const m of wallMeshes(e, r.heightM, ws?.status === 'photo' ? neutralWall : uncapturedWall)) {
          m.userData = { kind: 'wall', roomId: r.room.id, wall: e.wall };
          pickables.push(m);
          scene.add(m);
        }
        const n = e.inward, tx = (e.b.x - e.a.x) / e.length, ty = (e.b.y - e.a.y) / e.length;
        const along = (u: number, off: number, y: number) => new THREE.Vector3(e.a.x + tx * u + n.x * off, y, e.a.y + ty * u + n.y * off);
        const face = Math.atan2(n.x, n.y);
        const t = ws?.imageId ? textures.get(ws.imageId) : undefined;
        const img = ws && t ? wallImageMesh(ws, t, { caption: `${ws.name} · video ${frames.get(ws.assignment!.frameId)?.timeSec.toFixed(1) ?? '?'} s · tap` }) : null;
        if (img) {
          img.traverse((o) => o.userData.kind === 'wall-photo' && pickables.push(o));
          scene.add(img);
        } else if (ws) {
          const lab = labelSprite([ws.name, ws.status === 'covered' ? 'FILMED · NO PHOTO CHOSEN' : 'NOT CAPTURED'], { bg: 'rgba(100,116,139,0.85)', scale: 0.3 });
          lab.position.copy(along(e.length / 2, 0.3, Math.min(2, r.heightM - 0.3)));
          scene.add(lab);
        }
        for (const o of e.openings) {
          const uc = (o.u0 + o.u1) / 2;
          const plane = new THREE.Mesh(new THREE.PlaneGeometry(o.u1 - o.u0, o.v1 - o.v0), o.kind === 'window' ? glassMat : o.toRoomId ? doorMat : deadDoorMat);
          plane.position.copy(along(uc, 0, (o.v0 + o.v1) / 2));
          plane.rotation.y = face;
          scene.add(plane);
          if (o.kind === 'door') {
            const target = rooms.find((x) => x.id === o.toRoomId);
            plane.userData = { kind: 'door', toRoomId: o.toRoomId, from: r.room.id };
            pickables.push(plane);
            const lab = labelSprite([target ? `→ ${target.name}` : 'Doorway', target ? (target.floorId !== r.room.floorId ? 'other floor · tap' : 'tap or walk through') : 'not linked'], {
              bg: target ? 'rgba(21,128,61,0.9)' : 'rgba(71,85,105,0.85)',
              scale: 0.25,
            });
            lab.position.copy(along(uc, 0.15, o.v1 + 0.2));
            scene.add(lab);
          }
        }
      });
      const entrance = s.entrance && frames.get(s.entrance.frameId);
      if (entrance) {
        // Shown beside the first door (or on wall 1) as a reference panel.
        const door = r.edges.flatMap((e) => e.openings.filter((o) => o.kind === 'door').map((o) => ({ e, o })))[0];
        const e = door?.e ?? r.edges[0];
        const u = door ? Math.min(e.length - 0.5, door.o.u1 + 0.6) : e.length * 0.25;
        const fit = containFit(entrance.width / entrance.height, 0.9, 0.7);
        const g = photoPlane(entrance, fit.w, fit.h, 'panel', `${r.room.name} · Entrance`);
        const tx = (e.b.x - e.a.x) / e.length, ty = (e.b.y - e.a.y) / e.length;
        g.position.set(e.a.x + tx * u + e.inward.x * 0.1, 1.5, e.a.y + ty * u + e.inward.y * 0.1);
        g.rotation.y = Math.atan2(e.inward.x, e.inward.y);
        scene.add(g);
      }
      for (const [sid, y, up] of [
        ['floor', 0.01, true],
        ['ceiling', r.heightM - 0.01, false],
      ] as const) {
        const a = s[sid];
        const f = a && frames.get(a.frameId);
        if (!f) continue;
        const xs = r.poly.map((p) => p.x), ys = r.poly.map((p) => p.y);
        const fit = containFit(f.width / f.height, (Math.max(...xs) - Math.min(...xs)) * 0.8, (Math.max(...ys) - Math.min(...ys)) * 0.8);
        const g = photoPlane(f, fit.w, fit.h, 'texture', `${r.room.name} · ${sid}`);
        g.position.set(r.centre.x, y, r.centre.y);
        g.rotation.x = up ? -Math.PI / 2 : Math.PI / 2;
        scene.add(g);
      }
      const lab = labelSprite([r.room.name, r.verified ? `${(r.room.dims.lengthMm! / 1000).toFixed(2)} × ${(r.room.dims.widthMm! / 1000).toFixed(2)} m` : 'UNVERIFIED size'], {
        scale: 0.3,
      });
      lab.position.set(r.centre.x, r.heightM - 0.25, r.centre.y);
      scene.add(lab);
    }

    // Expose what was built (photo planes from real frames) for diagnostics/e2e.
    el.dataset.photos = String(pickables.filter((p) => p.userData.kind === 'photo' || p.userData.kind === 'wall-photo').length);
    el.dataset.wallPhotos = String(pickables.filter((p) => p.userData.kind === 'wall-photo').length);
    el.dataset.doors = String(pickables.filter((p) => p.userData.kind === 'door').length);

    // Initial / pending placement.
    const pend = pendingArrival.current;
    const target = (pend && r3.find((r) => r.room.id === pend.roomId)) || r3.find((r) => r.room.id === roomId) || r3[0];
    if (pend || !currentRoom.current || !r3.some((r) => r.room.id === currentRoom.current!.room.id)) placeIn(target, pend?.from ?? null);
    else currentRoom.current = r3.find((r) => r.room.id === currentRoom.current!.room.id)!;
    pendingArrival.current = null;
    if (target.room.id !== roomId) setRoomId(target.room.id);

    // Look: drag; tap: raycast pickables.
    const ray = new THREE.Raycaster();
    let drag: { id: number; x: number; y: number; sx: number; sy: number } | null = null;
    const onDown = (e: PointerEvent) => {
      if (drag) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY };
      renderer.domElement.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      cam.current.yaw -= (e.clientX - drag.x) * LOOK;
      cam.current.pitch = Math.max(-1.2, Math.min(1.2, cam.current.pitch - (e.clientY - drag.y) * LOOK));
      drag.x = e.clientX;
      drag.y = e.clientY;
    };
    const onUp = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const tap = Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6;
      drag = null;
      if (!tap) return;
      const rect = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), camera);
      const hit = ray.intersectObjects(pickables, false)[0];
      if (!hit) return;
      const u = hit.object.userData;
      if (u.kind === 'wall' || u.kind === 'wall-photo') {
        selectWall.current?.(u.roomId, u.wall);
      } else if (u.kind === 'photo') {
        const f = frames.get(u.frameId);
        if (f) setPhoto({ frame: f, label: u.label });
      } else if (u.kind === 'door') {
        if (u.toRoomId) goRef.current(u.toRoomId, u.from);
        else {
          setHint('This doorway is not linked to a room. Link it in the room editor.');
          setTimeout(() => setHint(null), 2000);
        }
      }
    };
    const el2 = renderer.domElement;
    el2.style.touchAction = 'none';
    el2.addEventListener('pointerdown', onDown);
    el2.addEventListener('pointermove', onMove);
    el2.addEventListener('pointerup', onUp);
    el2.addEventListener('pointercancel', onUp);

    let last = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const k = keys.current;
      const fwd = (k.has('f') ? 1 : 0) - (k.has('b') ? 1 : 0);
      const side = (k.has('r') ? 1 : 0) - (k.has('l') ? 1 : 0);
      const turn = (k.has('tl') ? 1 : 0) - (k.has('tr') ? 1 : 0);
      cam.current.yaw += turn * 1.6 * dt;
      if (fwd || side) {
        const c = cam.current;
        const dirX = -Math.sin(c.yaw), dirZ = -Math.cos(c.yaw);
        const rx = Math.cos(c.yaw), rz = -Math.sin(c.yaw);
        const mx = (dirX * fwd + rx * side) * SPEED * dt, mz = (dirZ * fwd + rz * side) * SPEED * dt;
        const room = currentRoom.current;
        if (room) {
          const p = { x: c.x + mx, y: c.z + mz };
          if (insideWithMargin(p, room)) (c.x = p.x), (c.z = p.y);
          else {
            const door = nearDoorway({ x: c.x, y: c.z }, room);
            const outward = door && mx * -door.edge.inward.x + mz * -door.edge.inward.y > 0;
            if (door && outward && door.opening.toRoomId) goRef.current(door.opening.toRoomId, room.room.id);
            else if (insideWithMargin({ x: c.x + mx, y: c.z }, room)) c.x += mx; // slide along walls
            else if (insideWithMargin({ x: c.x, y: c.z + mz }, room)) c.z += mz;
          }
        }
      }
      camera.position.set(cam.current.x, eyeHeightM, cam.current.z);
      camera.rotation.set(cam.current.pitch, cam.current.yaw, 0);
      renderer.render(scene, camera);
      if ((frame & 7) === 0) el.dataset.pos = `${cam.current.x.toFixed(2)},${cam.current.z.toFixed(2)},${cam.current.yaw.toFixed(3)}`;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    const ro = new ResizeObserver(() => {
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(el.clientWidth, el.clientHeight);
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      el2.removeEventListener('pointerdown', onDown);
      el2.removeEventListener('pointermove', onMove);
      el2.removeEventListener('pointerup', onUp);
      el2.removeEventListener('pointercancel', onUp);
      disposeScene(scene);
      renderer.dispose();
      el.removeChild(el2);
      urls.forEach((u) => URL.revokeObjectURL(u));
      textures.dispose();
    };
  }, [r3, frames, eyeHeightM]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard (desktop).
  useEffect(() => {
    const map: Record<string, string> = { w: 'f', arrowup: 'f', s: 'b', arrowdown: 'b', a: 'l', d: 'r', q: 'tl', arrowleft: 'tl', e: 'tr', arrowright: 'tr' };
    const dn = (e: KeyboardEvent) => {
      const k = map[e.key.toLowerCase()];
      if (k && !(e.target instanceof HTMLInputElement)) keys.current.add(k);
    };
    const up = (e: KeyboardEvent) => {
      const k = map[e.key.toLowerCase()];
      if (k) keys.current.delete(k);
    };
    window.addEventListener('keydown', dn);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', dn);
      window.removeEventListener('keyup', up);
    };
  }, []);

  useEffect(
    () => () => {
      if (video) URL.revokeObjectURL(video.url);
    },
    [video],
  );

  const room = rooms.find((r) => r.id === roomId) ?? null;
  const photoWalls = room ? (['wall-1', 'wall-2', 'wall-3', 'wall-4'] as SurfaceId[]).filter((s) => room.surfaces?.[s] && frames.has(room.surfaces[s]!.frameId)).length : 0;
  const hold = (k: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      keys.current.add(k);
      try {
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      } catch {
        /* capture is optional; holding still works */
      }
    },
    onPointerUp: () => keys.current.delete(k),
    onPointerCancel: () => keys.current.delete(k),
    onPointerLeave: () => keys.current.delete(k),
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="tour">
      <div className="flex gap-1.5 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2">
        {[...floors]
          .sort((a, b) => a.level - b.level)
          .map((f) => (
            <button
              key={f.id}
              onClick={() => {
                const first = rooms.find((r) => r.floorId === f.id);
                if (first) go(first.id, null);
              }}
              disabled={!rooms.some((r) => r.floorId === f.id)}
              className={cx(
                'shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition disabled:opacity-40',
                f.id === floorId ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
              )}
              data-testid="tour-floor"
            >
              {f.name}
            </button>
          ))}
      </div>
      <div className="flex gap-1.5 overflow-x-auto bg-white px-3 pb-2">
        {floorRooms.map((r) => (
          <button
            key={r.id}
            onClick={() => go(r.id, null)}
            className={cx('shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold ring-1 transition', r.id === roomId ? 'bg-blue-600 text-white ring-blue-600' : 'bg-white text-slate-700 ring-slate-200')}
            data-testid="tour-room"
          >
            {r.name}
          </button>
        ))}
      </div>

      {props.onSelectWall && room && (
        <div className="flex items-center gap-1.5 overflow-x-auto bg-white px-3 pb-2">
          <span className="shrink-0 text-[11px] text-slate-500">Walls:</span>
          {([1, 2, 3, 4] as const).map((w) => {
            const has = !!room.surfaces?.[WALL_SURFACE[w]] && frames.has(room.surfaces[WALL_SURFACE[w]]!.frameId);
            return (
              <button
                key={w}
                onClick={() => props.onSelectWall?.(room.id, w)}
                className={cx('shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium ring-1', has ? 'bg-emerald-50 text-emerald-800 ring-emerald-300' : 'bg-white text-slate-500 ring-slate-200')}
                data-testid="tour-wall"
                data-wall={w}
                data-has-photo={has ? '1' : '0'}
              >
                {WALL_NAME[w]}
              </button>
            );
          })}
        </div>
      )}

      <div className="relative min-h-[60dvh] flex-1 bg-slate-200">
        <div ref={mount} className="absolute inset-0" data-testid="tour-canvas" />
        <div className="pointer-events-none absolute top-3 left-3 rounded-xl bg-white/90 px-3 py-2 shadow-sm ring-1 ring-slate-200 backdrop-blur" data-testid="tour-hud">
          <div className="text-sm font-semibold" data-testid="tour-current">
            {room?.name ?? '–'}
          </div>
          <div className="text-[11px] text-slate-500">
            {photoWalls}/4 walls with photos · {room?.dims.confirmed ? 'measured size' : 'typical size'}
          </div>
        </div>
        {hint && <div className="absolute top-3 right-3 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white shadow">{hint}</div>}

        <div className="absolute bottom-3 left-3 grid grid-cols-3 gap-1.5">
          {(
            [
              ['tl', 'Turn left', <RotateCcw key="a" size={18} />],
              ['f', 'Forward', <ChevronUp key="b" size={22} />],
              ['tr', 'Turn right', <RotateCw key="c" size={18} />],
              ['l', 'Step left', <ChevronLeft key="d" size={22} />],
              ['b', 'Back', <ChevronDown key="e" size={22} />],
              ['r', 'Step right', <ChevronRight key="f" size={22} />],
            ] as const
          ).map(([k, label, icon]) => (
            <button
              key={k}
              {...hold(k)}
              aria-label={label}
              className="flex size-12 touch-none items-center justify-center rounded-2xl bg-white/90 text-slate-800 shadow-sm ring-1 ring-slate-200 select-none active:bg-slate-100"
              data-testid={k === 'f' ? 'mv-fwd' : undefined}
            >
              {icon}
            </button>
          ))}
        </div>

        <button
          onClick={() => {
            if (!roomId) return;
            void getRoomVideo(roomId).then((r) => {
              if (r) setVideo({ url: URL.createObjectURL(r.blob), label: `${room?.name} · recorded ${new Date(r.startedAt).toLocaleString()}` });
              else {
                setHint('No recording is stored for this room.');
                setTimeout(() => setHint(null), 2000);
              }
            });
          }}
          className="absolute right-3 bottom-3 flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-3 text-sm font-semibold text-white shadow disabled:bg-slate-400"
          data-testid="tour-video"
        >
          <Play size={16} /> Original video
        </button>
        {video && (
          <div className="absolute right-3 bottom-18 w-[62%] max-w-xs overflow-hidden rounded-2xl bg-slate-900 shadow-lg" data-testid="tour-video-panel">
            <div className="flex items-center justify-between px-3 py-1.5 text-[11px] text-white/80">
              <span className="truncate">{video.label}</span>
              <button onClick={() => setVideo(null)} aria-label="Close video" className="p-1">
                <X size={14} />
              </button>
            </div>
            <video src={video.url} controls autoPlay playsInline muted className="block w-full" data-testid="tour-video-el" />
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 border-t border-slate-200 bg-white px-3 py-2">
        <button onClick={() => onExit('plan')} className="rounded-xl bg-white px-3 py-2.5 text-sm font-semibold ring-1 ring-slate-200" data-testid="tour-exit-plan">
          2D plan
        </button>
        <button onClick={() => onExit('3d')} className="rounded-xl bg-white px-3 py-2.5 text-sm font-semibold ring-1 ring-slate-200" data-testid="tour-exit-3d">
          3D view
        </button>
      </div>
      <p className="bg-white px-3 pb-3 text-[11px] leading-relaxed text-slate-500">
        Drag to look around, hold the arrows (or W A S D, Q E) to move, walk or tap through green doorways, tap a wall or pick it above to see its photo and play the recording from that moment. Room shapes come from
        your measurements; pictures are stills from your own walkthrough video, not a 3D scan.
      </p>
      {photo && <PhotoViewer frame={photo.frame} label={photo.label} onClose={() => setPhoto(null)} />}
    </div>
  );
}

function PhotoViewer({ frame, label, onClose }: { frame: ExtractedFrame; label: string; onClose: () => void }) {
  const [url] = useState(() => URL.createObjectURL(frame.blob));
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-slate-950/90 p-4" onClick={onClose} data-testid="photo-viewer">
      <img src={url} alt={label} className="max-h-[80dvh] max-w-full rounded-xl object-contain" />
      <p className="mt-3 text-center text-sm text-white/80">
        {label} · frame at {frame.timeSec.toFixed(1)} s of the walkthrough video · {frame.width}×{frame.height}
      </p>
    </div>
  );
}
