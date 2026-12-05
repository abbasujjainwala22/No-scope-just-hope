import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { roomCoverage } from '../../home/geometry';
import { buildFloor3D } from '../../home/geometry3d';
import type { Floor, Room } from '../../home/types';
import { disposeScene, labelSprite, slab, wallMeshes } from '../../tour/threeUtil';

const FLOOR_GAP_M = 1.2;

/**
 * Architectural 3D Floor View (dollhouse). Restores the original FloorPlan3D
 * from the homescore-ui branch (floor slab + semi-transparent walls + orbit
 * controls), now driven by the same geometry as the 2D plan (buildFloor3D →
 * layoutRooms/roomPolygon), with labels, dimensions, openings and stacked floors.
 */
export function FloorView3D({
  floors,
  rooms,
  floorId,
  onSelectRoom,
}: {
  floors: Floor[];
  rooms: Room[];
  floorId: string | null;
  onSelectRoom?: (roomId: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [scope, setScope] = useState<'floor' | 'house'>('floor');
  const [resetKey, setResetKey] = useState(0);
  const selectRef = useRef(onSelectRoom);
  selectRef.current = onSelectRoom;
  // Rebuild only when drawn data changes.
  const signature = JSON.stringify([
    scope,
    floorId,
    resetKey,
    floors.map((f) => [f.id, f.level]),
    rooms.map((r) => [r.id, r.floorId, r.name, r.dims, r.positionMm, r.doorways, r.windows, roomCoverage(r).fraction]),
  ]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const shown = scope === 'house' ? [...floors].sort((a, b) => a.level - b.level) : floors.filter((f) => f.id === floorId);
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
    let baseY = 0;
    let maxX = 0, maxZ = 0, topY = 0;
    for (const f of shown) {
      const r3 = buildFloor3D(rooms.filter((r) => r.floorId === f.id));
      const fh = r3.length ? Math.max(...r3.map((r) => r.heightM)) : 2.4;
      for (const r of r3) {
        const cov = roomCoverage(r.room);
        const floorMat = new THREE.MeshStandardMaterial({ color: !r.verified ? 0xe2e8f0 : cov.complete ? 0x86efac : 0x93c5fd });
        const wallMat = new THREE.MeshStandardMaterial({ color: r.verified ? 0x94a3b8 : 0xcbd5e1, transparent: true, opacity: r.verified ? 0.45 : 0.25 });
        const g = new THREE.Group();
        g.position.y = baseY;
        const s = slab(r, 0.02, floorMat);
        s.userData.roomId = r.room.id;
        pickables.push(s);
        g.add(s);
        for (const e of r.edges) for (const m of wallMeshes(e, r.heightM, wallMat)) g.add(m);
        const lines = [r.room.name, r.verified ? `${(r.room.dims.lengthMm! / 1000).toFixed(2)} × ${(r.room.dims.widthMm! / 1000).toFixed(2)} × ${(r.room.dims.heightMm! / 1000).toFixed(2)} m` : 'UNVERIFIED size'];
        if (scope === 'house') lines.push(f.name);
        const lab = labelSprite(lines, { bg: r.verified ? 'rgba(15,23,42,0.85)' : 'rgba(185,28,28,0.85)', scale: 0.45 });
        lab.position.set(r.centre.x, r.heightM + 0.35, r.centre.y);
        g.add(lab);
        group.add(g);
        for (const p of r.poly) (maxX = Math.max(maxX, p.x)), (maxZ = Math.max(maxZ, p.y));
      }
      topY = baseY + fh;
      baseY += fh + FLOOR_GAP_M;
    }
    group.position.set(-maxX / 2, 0, -maxZ / 2);
    const span = Math.max(maxX, maxZ, 4);
    camera.position.set(span * 0.85, topY + span * 0.9, span * 1.15);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.enablePan = true;
    controls.screenSpacePanning = true;
    controls.maxPolarAngle = Math.PI / 2.05;
    controls.target.set(0, topY / 2, 0);

    // Tap/click a room floor to select it.
    const ray = new THREE.Raycaster();
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
    const onUp = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), camera);
      const hit = ray.intersectObjects(pickables, false)[0];
      if (hit) selectRef.current?.(hit.object.userData.roomId as string);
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
      <div className="seg small-seg">
        <button className={scope === 'floor' ? 'on' : ''} onClick={() => setScope('floor')} data-testid="fv-floor">
          Selected floor
        </button>
        <button className={scope === 'house' ? 'on' : ''} onClick={() => setScope('house')} data-testid="fv-house">
          Entire house
        </button>
        <button onClick={() => setResetKey((k) => k + 1)}>Reset view</button>
      </div>
      <div ref={ref} className="view3d" data-testid="floorview3d" />
      <p className="muted small">Drag to rotate · pinch/scroll to zoom · two-finger / right-drag to pan · tap a room to select it. Geometry from user-confirmed dimensions.</p>
    </div>
  );
}
