/**
 * DEMONSTRATION assessment. The ruleset below is an editable example for the
 * hackathon demo. It is NOT a building code, NOT a compliance check and NOT a
 * professional safety assessment. Thresholds are illustrative defaults.
 */
import { roomAreaM2, roomCoverage } from './geometry';
import type { Floor, Room } from './types';

export interface DemoRuleset {
  name: string;
  minCeilingHeightMm: number;
  minBedroomAreaM2: number;
  /** Room types where a recorded window is expected in this demo. */
  windowExpectedIn: Room['type'][];
}

export const DEFAULT_DEMO_RULESET: DemoRuleset = {
  name: 'HomeScore demo ruleset v0 (illustrative, not a building code)',
  minCeilingHeightMm: 2400,
  minBedroomAreaM2: 7,
  windowExpectedIn: ['bedroom', 'living'],
};

export type FindingLevel = 'info-gap' | 'example-finding' | 'ok';

export interface Finding {
  level: FindingLevel;
  roomId: string | null;
  floorId: string | null;
  title: string;
  detail: string;
  rule: string;
}

export function assess(floors: Floor[], rooms: Room[], rules: DemoRuleset): { findings: Finding[]; recorded: string[]; missing: string[] } {
  const findings: Finding[] = [];
  const recorded: string[] = [];
  const missing: string[] = [];
  for (const f of floors) {
    const fr = rooms.filter((r) => r.floorId === f.id);
    if (!fr.length) {
      missing.push(`${f.name}: no rooms recorded`);
      findings.push({ level: 'info-gap', roomId: null, floorId: f.id, title: `${f.name} has no rooms`, detail: 'Add and capture rooms on this floor.', rule: 'data-completeness' });
    }
    for (const r of fr) {
      const where = `${f.name} / ${r.name}`;
      const cov = roomCoverage(r);
      const area = roomAreaM2(r);
      if (cov.dimensionsConfirmed) recorded.push(`${where}: ${r.dims.lengthMm}×${r.dims.widthMm}×${r.dims.heightMm} mm (user-confirmed), ${area!.toFixed(2)} m²`);
      recorded.push(`${where}: ${Math.round(cov.fraction * 100)}% captured (${cov.byKind.wall.captured}/4 walls, ${cov.byKind.corner.captured}/4 corners, ${cov.byKind.door.captured} doors, ${cov.byKind.window.captured} windows)`);
      for (const m of cov.missingItems) missing.push(`${where}: ${m}`);
      if (!cov.dimensionsConfirmed)
        findings.push({ level: 'info-gap', roomId: r.id, floorId: f.id, title: `${where}: dimensions not confirmed`, detail: 'Size-based checks were skipped.', rule: 'data-completeness' });
      if (cov.byKind.wall.captured < 4)
        findings.push({ level: 'info-gap', roomId: r.id, floorId: f.id, title: `${where}: ${4 - cov.byKind.wall.captured} wall(s) not captured`, detail: 'Those surfaces were not inspected.', rule: 'data-completeness' });
      if (cov.dimensionsConfirmed && r.dims.heightMm! < rules.minCeilingHeightMm)
        findings.push({
          level: 'example-finding',
          roomId: r.id,
          floorId: f.id,
          title: `${where}: ceiling ${r.dims.heightMm} mm below demo threshold ${rules.minCeilingHeightMm} mm`,
          detail: 'Example finding from the demo ruleset. Check against your local regulations.',
          rule: 'demo.minCeilingHeightMm',
        });
      if (cov.dimensionsConfirmed && r.type === 'bedroom' && area! < rules.minBedroomAreaM2)
        findings.push({
          level: 'example-finding',
          roomId: r.id,
          floorId: f.id,
          title: `${where}: bedroom area ${area!.toFixed(2)} m² below demo threshold ${rules.minBedroomAreaM2} m²`,
          detail: 'Example finding from the demo ruleset.',
          rule: 'demo.minBedroomAreaM2',
        });
      if (rules.windowExpectedIn.includes(r.type) && cov.byKind.window.captured === 0)
        findings.push({
          level: r.noWindows ? 'example-finding' : 'info-gap',
          roomId: r.id,
          floorId: f.id,
          title: r.noWindows ? `${where}: user confirmed no window` : `${where}: no window captured`,
          detail: 'Demo rule: a window is expected in this room type (natural light / ventilation check).',
          rule: 'demo.windowExpectedIn',
        });
    }
  }
  return { findings, recorded, missing };
}
