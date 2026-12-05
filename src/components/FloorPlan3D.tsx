import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { layoutFloor } from '../lib/layout';
import { roomStatus } from '../lib/status';
import type { Room } from '../types';
import { STATUS_STYLE } from '../lib/statusStyle';

const WALL = 0.1;

/** Basic 3D view: each room is a floor slab plus four semi-transparent walls. */
export default function FloorPlan3D({ rooms }: { rooms: Room[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const roomsRef = useRef(rooms);
  useEffect(() => {
    roomsRef.current = rooms;
  });
  // Rebuild the scene only when something that is drawn changes, not on every render.
  const signature = JSON.stringify(rooms.map((r) => [r.id, r.dimensions, r.footprint, roomStatus(r).status]));

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const layout = layoutFloor(roomsRef.current);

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
    group.position.set(-layout.width / 2, 0, -layout.depth / 2);
    scene.add(group);

    const disposables: { dispose(): void }[] = [];
    const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      disposables.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      group.add(mesh);
    };

    for (const p of layout.rooms) {
      const status = roomStatus(p.room).status;
      const floorMat = new THREE.MeshStandardMaterial({ color: STATUS_STYLE[status].hex });
      const wallMat = new THREE.MeshStandardMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.4,
      });
      disposables.push(floorMat, wallMat);
      const outline = p.outline;
      if (outline) {
        const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z)));
        const slab = new THREE.ShapeGeometry(shape);
        disposables.push(slab);
        const floor = new THREE.Mesh(slab, floorMat);
        floor.rotation.x = -Math.PI / 2;
        group.add(floor);
        outline.forEach(([x, z], i) => {
          const [nx, nz] = outline[(i + 1) % outline.length];
          const wall = new THREE.BoxGeometry(Math.hypot(nx - x, nz - z), p.h, WALL);
          disposables.push(wall);
          const mesh = new THREE.Mesh(wall, wallMat);
          mesh.position.set((x + nx) / 2, p.h / 2, (z + nz) / 2);
          mesh.rotation.y = -Math.atan2(nz - z, nx - x);
          group.add(mesh);
        });
        const footprint = p.room.footprint;
        if (footprint?.scenePoints?.length) {
          const dx = outline[0][0] - footprint.corners[0][0];
          const dz = outline[0][1] - footprint.corners[0][1];
          const cloud = new THREE.BufferGeometry();
          cloud.setAttribute('position', new THREE.Float32BufferAttribute(
            footprint.scenePoints.flatMap(([x, y, z]) => [x + dx, y, z + dz]), 3,
          ));
          const dots = new THREE.PointsMaterial({ color: 0x0e7490, size: 0.045, opacity: 0.65, transparent: true });
          disposables.push(cloud, dots);
          group.add(new THREE.Points(cloud, dots));
        }
        continue;
      }
      const cx = p.x + p.w / 2;
      const cz = p.y + p.d / 2;
      box(p.w - 0.02, 0.06, p.d - 0.02, floorMat, cx, 0.03, cz);
      box(p.w, p.h, WALL, wallMat, cx, p.h / 2, p.y);
      box(p.w, p.h, WALL, wallMat, cx, p.h / 2, p.y + p.d);
      box(WALL, p.h, p.d, wallMat, p.x, p.h / 2, cz);
      box(WALL, p.h, p.d, wallMat, p.x + p.w, p.h / 2, cz);
    }

    const span = Math.max(layout.width, layout.depth, 4);
    camera.position.set(span * 0.85, span * 1.05, span * 1.2);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2.1;
    controls.target.set(0, 0.8, 0);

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
      controls.dispose();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      el.removeChild(renderer.domElement);
    };
  }, [signature]);

  return <div ref={ref} className="aspect-[4/3] w-full touch-none overflow-hidden rounded-2xl ring-1 ring-slate-200" />;
}
