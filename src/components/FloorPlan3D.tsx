import { Maximize2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildFloor3D } from '../home/geometry3d';
import type { ExtractedFrame } from '../home/types';
import { alongEdge, wallSurfaces } from '../home/walls';
import { toGeoRooms } from '../lib/geometry';
import { roomStatus } from '../lib/status';
import { STATUS_STYLE } from '../lib/statusStyle';
import { getFrames, referencedImageIds } from '../lib/storage/frames';
import { cx, toDisplay } from '../lib/util';
import { disposeScene, labelSprite, slab, wallMeshes } from '../tour/threeUtil';
import { OBSERVED_WALL, texturesFor, UNOBSERVED_WALL, wallImageMesh } from '../tour/wallImages';
import type { Home } from '../types';

const FLOOR_GAP = 1.2;

/**
 * Architectural 3D view. Each wall is its own mesh with thickness and real
 * door/window openings; floors and (optional) ceilings are separate surfaces.
 * Photos the user picked from the walkthrough video are applied to the inside
 * of the matching walls; walls without evidence stay a neutral grey. Walls
 * facing the camera are cut away so the interior stays visible. Geometry is
 * the same shared model as the 2D plan and the virtual tour.
 */
export default function FloorPlan3D({
  home,
  floorId,
  onSelectRoom,
  onSelectWall,
}: {
  home: Home;
  floorId: string;
  onSelectRoom?: (roomId: string) => void;
  onSelectWall?: (roomId: string, wall: 1 | 2 | 3 | 4) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [scope, setScope] = useState<'floor' | 'house'>('floor');
  const [ceilings, setCeilings] = useState(false);
  const [reset, setReset] = useState(0);
  const [images, setImages] = useState<Map<string, ExtractedFrame> | null>(null);
  const pickRoom = useRef(onSelectRoom);
  const pickWall = useRef(onSelectWall);
  pickRoom.current = onSelectRoom;
  pickWall.current = onSelectWall;
  const shownRooms = scope === 'house' ? home.rooms : home.rooms.filter((r) => r.floorId === floorId);
  const imageKey = referencedImageIds(shownRooms).sort().join(',');

  // Load only the images these rooms display.
  useEffect(() => {
    let alive = true;
    void getFrames(imageKey ? imageKey.split(',') : []).then((fs) => alive && setImages(new Map(fs.map((f) => [f.id, f]))));
    return () => {
      alive = false;
    };
  }, [imageKey]);

  const signature = JSON.stringify([
    scope,
    ceilings,
    floorId,
    reset,
    home.units,
    home.floors,
    imageKey,
    !!images,
    home.rooms.map((r) => [r.id, r.floorId, r.name, r.dimensions, r.shape, r.cutout, r.position, r.doorways, r.windows, r.surfaces, r.capture?.checkpoints, roomStatus(r).status]),
  ]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !images) return;
    const floors = scope === 'house' ? [...home.floors].sort((a, b) => a.level - b.level) : home.floors.filter((f) => f.id === floorId);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf8fafc);
    const camera = new THREE.PerspectiveCamera(45, el.clientWidth / el.clientHeight, 0.1, 500);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.appendChild(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 1.8));
    const sun = new THREE.DirectionalLight(0xffffff, 1.0);
    sun.position.set(8, 14, 6);
    scene.add(sun);
    const textures = texturesFor(images, [...images.keys()]);
    const group = new THREE.Group();
    scene.add(group);
    const pickables: THREE.Object3D[] = [];
    const cutaway: { obj: THREE.Object3D; mid: THREE.Vector3; n: THREE.Vector3 }[] = [];
    const meta = new Map([...images.values()].map((f) => [f.id, { width: f.width, height: f.height }]));
    const observedMat = new THREE.MeshStandardMaterial({ color: OBSERVED_WALL });
    const unobservedMat = new THREE.MeshStandardMaterial({ color: UNOBSERVED_WALL });
    const ceilMat = new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.85 });
    let base = 0, maxX = 0, maxZ = 0, top = 0, photos = 0, walls = 0;
    const unit = home.units === 'ft' ? 'ft' : 'm';
    for (const f of floors) {
      const rooms = home.rooms.filter((r) => r.floorId === f.id);
      const r3 = buildFloor3D(toGeoRooms(home, rooms));
      const fh = r3.length ? Math.max(...r3.map((r) => r.heightM)) : 2.4;
      r3.forEach((r, i) => {
        const room = rooms[i];
        const status = roomStatus(room).status;
        const g = new THREE.Group();
        g.position.y = base;
        const floorMesh = slab(r, 0.02, new THREE.MeshStandardMaterial({ color: STATUS_STYLE[status].fill }));
        floorMesh.userData = { kind: 'floor', roomId: room.id };
        pickables.push(floorMesh);
        g.add(floorMesh);
        if (ceilings) g.add(slab(r, r.heightM, ceilMat, true));
        const surf = wallSurfaces(r, meta);
        for (const e of r.edges) {
          const ws = surf.find((w) => w.edge === e);
          const wg = new THREE.Group();
          for (const m of wallMeshes(e, r.heightM, ws?.status === 'photo' ? observedMat : unobservedMat)) {
            m.userData = { kind: 'wall', roomId: room.id, wall: e.wall };
            pickables.push(m);
            wg.add(m);
          }
          walls++;
          const tex = ws?.imageId ? textures.get(ws.imageId) : undefined;
          if (ws && tex) {
            const img = wallImageMesh(ws, tex);
            if (img) {
              img.traverse((o) => o.userData.kind === 'wall-photo' && pickables.push(o));
              wg.add(img);
              photos++;
            }
          }
          const mid = alongEdge(e, e.length / 2);
          cutaway.push({ obj: wg, mid: new THREE.Vector3(mid.x, base + r.heightM / 2, mid.y), n: new THREE.Vector3(e.inward.x, 0, e.inward.y) });
          g.add(wg);
        }
        const d = room.dimensions;
        const captured = surf.filter((w) => w.status === 'photo').length;
        const lines = [
          room.name,
          d ? `${toDisplay(d.length, home.units).toFixed(1)} × ${toDisplay(d.width, home.units).toFixed(1)} × ${toDisplay(d.height, home.units).toFixed(1)} ${unit}` : 'typical size · not measured',
          `${captured}/4 walls photographed`,
        ];
        if (scope === 'house') lines.push(f.name);
        const lab = labelSprite(lines, { bg: 'rgba(15,23,42,0.85)', scale: 0.4 });
        lab.position.set(r.centre.x, r.heightM + 0.45, r.centre.y);
        g.add(lab);
        group.add(g);
        for (const p of r.poly) (maxX = Math.max(maxX, p.x)), (maxZ = Math.max(maxZ, p.y));
      });
      top = base + fh;
      base += fh + FLOOR_GAP;
    }
    el.dataset.photos = String(photos);
    el.dataset.walls = String(walls);
    group.position.set(-maxX / 2, 0, -maxZ / 2);
    group.updateMatrixWorld(true);
    for (const c of cutaway) c.mid.add(group.position);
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
      const hit = ray.intersectObjects(pickables.filter((p) => isShown(p)), false)[0];
      if (!hit) return;
      const u = hit.object.userData;
      if ((u.kind === 'wall' || u.kind === 'wall-photo') && pickWall.current) pickWall.current(u.roomId, u.wall);
      else if (u.roomId) pickRoom.current?.(u.roomId);
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);
    const v = new THREE.Vector3();
    let frame = 0;
    const tick = () => {
      controls.update();
      // Dollhouse cut-away: hide walls whose outside faces the camera.
      for (const c of cutaway) c.obj.visible = v.copy(camera.position).sub(c.mid).dot(c.n) > -0.05;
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
      textures.dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
    };
  }, [signature]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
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
        <button
          onClick={() => setCeilings(!ceilings)}
          className={cx('rounded-full px-3 py-1.5 text-xs font-semibold transition', ceilings ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200')}
          data-testid="fv-ceilings"
        >
          Ceilings
        </button>
        <button onClick={() => setReset((n) => n + 1)} className="ml-auto flex items-center gap-1 rounded-full px-3 py-1.5 text-xs text-slate-500 hover:bg-slate-200/60">
          <Maximize2 size={13} /> Reset view
        </button>
      </div>
      <div ref={ref} className="aspect-[4/3] w-full touch-none overflow-hidden rounded-2xl ring-1 ring-slate-200" data-testid="floorview3d" />
    </div>
  );
}

function isShown(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}
