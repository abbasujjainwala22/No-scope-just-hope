/**
 * Three.js helpers shared by the 3D floor view and the virtual tour: load only
 * the images a floor displays, and attach them to wall meshes using the shared
 * wall placement. Callers dispose via the returned cleanup.
 */
import * as THREE from 'three';
import { alongEdge, type WallSurface } from '../home/walls';
import type { ExtractedFrame } from '../home/types';
import { WALL_T, labelSprite } from './threeUtil';

export interface TextureSet {
  get(id: string): THREE.Texture | undefined;
  dispose(): void;
}

export function texturesFor(frames: Map<string, ExtractedFrame>, ids: string[]): TextureSet {
  const loader = new THREE.TextureLoader();
  const urls: string[] = [];
  const tex = new Map<string, THREE.Texture>();
  for (const id of ids) {
    const f = frames.get(id);
    if (!f || tex.has(id)) continue;
    const url = URL.createObjectURL(f.blob);
    urls.push(url);
    const t = loader.load(url);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    tex.set(id, t);
  }
  return {
    get: (id) => tex.get(id),
    dispose() {
      tex.forEach((t) => t.dispose());
      urls.forEach((u) => URL.revokeObjectURL(u));
    },
  };
}

/** Mesh carrying a wall image at its saved placement, facing into the room. userData.wallId links back to the wall. */
export function wallImageMesh(ws: WallSurface, tex: THREE.Texture, opts: { caption?: string } = {}): THREE.Object3D | null {
  const p = ws.placement;
  if (!p) return null;
  const w = p.u1 - p.u0, h = p.v1 - p.v0;
  if (w <= 0.01 || h <= 0.01) return null;
  const g = new THREE.Group();
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, side: THREE.FrontSide }));
  plane.userData = { kind: 'wall-photo', wallId: ws.wallId, roomId: ws.roomId, wall: ws.wall };
  g.add(plane);
  if (p.style === 'panel') {
    const border = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.06, h + 0.06), new THREE.MeshBasicMaterial({ color: 0x0f172a }));
    border.position.z = -0.005;
    g.add(border);
    if (opts.caption) {
      const cap = labelSprite([opts.caption], { scale: 0.2 });
      cap.position.set(0, -h / 2 - 0.1, 0.01);
      g.add(cap);
    }
  }
  const c = alongEdge(ws.edge, (p.u0 + p.u1) / 2, WALL_T / 2 + (p.style === 'flush' ? 0.006 : 0.07));
  g.position.set(c.x, (p.v0 + p.v1) / 2, c.y);
  g.rotation.y = Math.atan2(ws.edge.inward.x, ws.edge.inward.y);
  return g;
}

export const UNOBSERVED_WALL = 0xd4d8dd;
export const OBSERVED_WALL = 0xf1f3f5;
