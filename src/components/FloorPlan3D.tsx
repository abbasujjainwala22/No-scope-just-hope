import { Maximize2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildFloor3D } from '../home/geometry3d';
import { toGeoRooms } from '../lib/geometry';
import { roomStatus } from '../lib/status';
import { STATUS_STYLE } from '../lib/statusStyle';
import { cx, toDisplay } from '../lib/util';
import { disposeScene, labelSprite, slab, wallMeshes } from '../tour/threeUtil';
import type { Home } from '../types';

const FLOOR_GAP = 1.2;

/**
 * 3D Floor View (dollhouse): each room is a floor slab coloured by status plus
 * semi-transparent walls with door/window openings, labelled with name and
 * size. Built from the same geometry as the 2D plan and the virtual tour.
 */
export default function FloorPlan3D({ home, floorId, onSelectRoom }: { home: Home; floorId: string; onSelectRoom?: (roomId: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scope, setScope] = useState<'floor' | 'house'>('floor');
  const [reset, setReset] = useState(0);
  const pick = useRef(onSelectRoom);
  pick.current = onSelectRoom;
  const signature = JSON.stringify([
    scope,
    floorId,
    reset,
    home.units,
    home.floors,
    home.rooms.map((r) => [r.id, r.floorId, r.name, r.dimensions, r.shape, r.cutout, r.position, r.doorways, r.windows, roomStatus(r).status]),
  ]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const floors = scope === 'house' ? [...home.floors].sort((a, b) => a.level - b.level) : home.floors.filter((f) => f.id === floorId);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf8fafc);
    const camera = new THREE.PerspectiveCamera(45, el.clientWidth / el.clientHeight, 0.1, 500);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.appendChild(renderer.domElement);
    scene.add(new THREE.AmbientLight(0xffffff, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(8, 14, 6);
    scene.add(sun);
    const group = new THREE.Group();
    scene.add(group);
    const pickables: THREE.Object3D[] = [];
    let base = 0, maxX = 0, maxZ = 0, top = 0;
    const unit = home.units === 'ft' ? 'ft' : 'm';
    for (const f of floors) {
      const rooms = home.rooms.filter((r) => r.floorId === f.id);
      const r3 = buildFloor3D(toGeoRooms(home, rooms));
      const fh = r3.length ? Math.max(...r3.map((r) => r.heightM)) : 2.4;
      r3.forEach((r, i) => {
        const room = rooms[i];
        const status = roomStatus(room).status;
        const floorMat = new THREE.MeshStandardMaterial({ color: STATUS_STYLE[status].hex });
        const wallMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, transparent: true, opacity: r.verified ? 0.4 : 0.2 });
        const g = new THREE.Group();
        g.position.y = base;
        const s = slab(r, 0.03, floorMat);
        s.userData.roomId = room.id;
        pickables.push(s);
        g.add(s);
        for (const e of r.edges) for (const m of wallMeshes(e, r.heightM, wallMat)) g.add(m);
        const d = room.dimensions;
        const lines = [room.name, d ? `${toDisplay(d.length, home.units).toFixed(1)} × ${toDisplay(d.width, home.units).toFixed(1)} × ${toDisplay(d.height, home.units).toFixed(1)} ${unit}` : 'typical size'];
        if (scope === 'house') lines.push(f.name);
        const lab = labelSprite(lines, { bg: 'rgba(15,23,42,0.85)', scale: 0.42 });
        lab.position.set(r.centre.x, r.heightM + 0.35, r.centre.y);
        g.add(lab);
        group.add(g);
        for (const p of r.poly) (maxX = Math.max(maxX, p.x)), (maxZ = Math.max(maxZ, p.y));
      });
      top = base + fh;
      base += fh + FLOOR_GAP;
    }
    group.position.set(-maxX / 2, 0, -maxZ / 2);
    const span = Math.max(maxX, maxZ, 4);
    camera.position.set(span * 0.85, top + span * 0.9, span * 1.15);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.screenSpacePanning = true;
    controls.maxPolarAngle = Math.PI / 2.05;
    controls.target.set(0, top / 2, 0);

    const ray = new THREE.Raycaster();
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
    const onUp = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), camera);
      const hit = ray.intersectObjects(pickables, false)[0];
      if (hit) pick.current?.(hit.object.userData.roomId as string);
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);
    let frame = 0;
    const tick = () => {
      controls.update();
      renderer.render(scene, camera);
      frame = requestAnimationFrame(tick);
    };
    tick();
    const ro = new ResizeObserver(() => {
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(el.clientWidth, el.clientHeight);
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      controls.dispose();
      disposeScene(scene);
      renderer.dispose();
      el.removeChild(renderer.domElement);
    };
  }, [signature]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <div className="mb-2 flex items-center gap-1.5">
        {(['floor', 'house'] as const).map((s) => (
          <button
            key={s}
            onClick={() => setScope(s)}
            className={cx('rounded-full px-3 py-1.5 text-xs font-semibold transition', scope === s ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200')}
            data-testid={s === 'floor' ? 'fv-floor' : 'fv-house'}
          >
            {s === 'floor' ? 'This floor' : 'Whole house'}
          </button>
        ))}
        <button onClick={() => setReset((n) => n + 1)} className="ml-auto flex items-center gap-1 rounded-full px-3 py-1.5 text-xs text-slate-500 hover:bg-slate-200/60">
          <Maximize2 size={13} /> Reset view
        </button>
      </div>
      <div ref={ref} className="aspect-[4/3] w-full touch-none overflow-hidden rounded-2xl ring-1 ring-slate-200" data-testid="floorview3d" />
    </div>
  );
}
