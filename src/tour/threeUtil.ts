import * as THREE from 'three';
import type { Edge, Room3D } from '../home/geometry3d';
import { wallPieces } from '../home/geometry3d';

export const WALL_T = 0.08;

/** Canvas-text sprite (labels never come from video). */
export function labelSprite(lines: string[], opts: { color?: string; bg?: string; scale?: number } = {}): THREE.Sprite {
  const c = document.createElement('canvas');
  const pad = 16, lh = 44;
  const ctx = c.getContext('2d')!;
  ctx.font = '600 36px system-ui, sans-serif';
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + pad * 2;
  c.width = Math.ceil(w);
  c.height = lines.length * lh + pad;
  const g = c.getContext('2d')!;
  g.fillStyle = opts.bg ?? 'rgba(15,23,42,0.85)';
  g.beginPath();
  g.roundRect(0, 0, c.width, c.height, 14);
  g.fill();
  g.fillStyle = opts.color ?? '#fff';
  g.textBaseline = 'top';
  lines.forEach((l, i) => {
    g.font = i === 0 ? '700 36px system-ui, sans-serif' : '500 30px system-ui, sans-serif';
    g.fillText(l, pad, pad / 2 + i * lh + 4);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  const k = (opts.scale ?? 0.5) / 100;
  s.scale.set(c.width * k, c.height * k, 1);
  s.renderOrder = 10;
  return s;
}

/** Place a box spanning [u0,u1]×[v0,v1] on an edge, centred on the wall line. */
export function edgeBox(e: Edge, u0: number, u1: number, v0: number, v1: number, mat: THREE.Material, thickness = WALL_T): THREE.Mesh {
  const len = u1 - u0;
  const geo = new THREE.BoxGeometry(len, v1 - v0, thickness);
  const m = new THREE.Mesh(geo, mat);
  const tx = (e.b.x - e.a.x) / e.length, ty = (e.b.y - e.a.y) / e.length;
  const uc = (u0 + u1) / 2;
  m.position.set(e.a.x + tx * uc, (v0 + v1) / 2, e.a.y + ty * uc);
  m.rotation.y = -Math.atan2(ty, tx);
  return m;
}

export function wallMeshes(e: Edge, H: number, mat: THREE.Material): THREE.Mesh[] {
  return wallPieces(e.length, H, e.openings).map(([u0, u1, v0, v1]) => edgeBox(e, u0, u1, v0, v1, mat));
}

export function floorShape(r: Room3D): THREE.Shape {
  // Shape is in the XY plane; we rotate it so plan y becomes world +z.
  const s = new THREE.Shape();
  r.poly.forEach((p, i) => (i ? s.lineTo(p.x, p.y) : s.moveTo(p.x, p.y)));
  s.closePath();
  return s;
}

/** Flat polygon at height y facing up (floor) or down (ceiling). */
export function slab(r: Room3D, y: number, mat: THREE.Material, facingDown = false): THREE.Mesh {
  const geo = new THREE.ShapeGeometry(floorShape(r));
  // ShapeGeometry lies in XY; rotate +90° about X maps (x, y, 0) → (x, 0, y).
  geo.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(geo, mat);
  m.position.y = y;
  if (!facingDown) (mat as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  return m;
}

export function disposeScene(scene: THREE.Object3D): void {
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose?.();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) {
      (mat as THREE.MeshStandardMaterial).map?.dispose();
      mat.dispose();
    }
  });
}
