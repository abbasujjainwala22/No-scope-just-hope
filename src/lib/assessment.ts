import type { CaptureStep, Floor, Home, Room, Severity } from '../types';
import { dimensionFindings, questionsFor, SEVERITY_PENALTY, SMOKE_ALARM_IDS } from './rules';
import { coverage, roomStatus } from './status';

export interface Finding {
  id: string;
  severity: Severity;
  title: string;
  where: string;
  why: string;
  fix: string;
  reference: string;
  roomId?: string;
}

export interface MissingItem {
  id: string;
  label: string;
  where: string;
  action: { label: string; to: string };
}

export interface FloorCoverage {
  floor: Floor;
  complete: number;
  partial: number;
  notScanned: number;
  total: number;
}

export interface Assessment {
  /** null until at least one room has data to score. */
  score: number | null;
  confidence: 'low' | 'medium' | 'high';
  completeRooms: number;
  totalRooms: number;
  risks: Finding[];
  missing: MissingItem[];
  floors: FloorCoverage[];
}

export const captureLink = (homeId: string, roomId: string, step: CaptureStep) => `/home/${homeId}/room/${roomId}/capture?step=${step}`;

const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

export function assess(home: Home): Assessment {
  const risks: Finding[] = [];
  const missing: MissingItem[] = [];
  const floorName = (id: string) => home.floors.find((f) => f.id === id)?.name ?? 'Unknown floor';
  const where = (r: Room) => `${r.name} · ${floorName(r.floorId)}`;

  for (const room of home.rooms) {
    const { status, gaps } = roomStatus(room);

    if (status === 'not_scanned') {
      missing.push({
        id: `${room.id}:not_scanned`,
        label: `${room.name} hasn't been scanned`,
        where: floorName(room.floorId),
        action: { label: 'Scan now', to: captureLink(home.id, room.id, 'tips') },
      });
      continue;
    }

    for (const gap of gaps) {
      missing.push({
        id: `${room.id}:${gap.step}:${gap.label}`,
        label: gap.label,
        where: where(room),
        action: {
          label: gap.step === 'safety' ? 'Answer' : 'Rescan',
          to: captureLink(home.id, room.id, gap.step),
        },
      });
    }

    for (const q of questionsFor(room.type)) {
      const a = room.answers[q.id];
      if (a === 'unsure') {
        missing.push({
          id: `${room.id}:${q.id}:unsure`,
          label: `Not sure: ${q.text.replace(/\?$/, '').toLowerCase()}`,
          where: where(room),
          action: { label: 'Answer', to: captureLink(home.id, room.id, 'safety') },
        });
      } else if (a === q.riskWhen && !q.floorRuleOnly) {
        risks.push({
          id: `${room.id}:${q.id}`,
          severity: q.severity,
          title: q.risk,
          where: where(room),
          why: q.why,
          fix: q.fix,
          reference: q.reference,
          roomId: room.id,
        });
      }
    }

    if (room.dimensions) {
      for (const f of dimensionFindings(room.type, room.dimensions, room.answers)) {
        risks.push({
          id: `${room.id}:${f.id}`,
          severity: f.severity,
          title: f.risk,
          where: where(room),
          why: f.why,
          fix: f.fix,
          reference: f.reference,
          roomId: room.id,
        });
      }
    }
  }

  // Floor-level rule: every level needs at least one smoke alarm.
  for (const floor of home.floors) {
    const rooms = home.rooms.filter((r) => r.floorId === floor.id);
    if (rooms.length === 0) {
      missing.push({
        id: `${floor.id}:empty`,
        label: `${floor.name} has no rooms yet`,
        where: floor.name,
        action: { label: 'Add room', to: `/home/${home.id}/rooms/new?floor=${floor.id}` },
      });
      continue;
    }
    const smokeAnswers = rooms.flatMap((r) =>
      questionsFor(r.type)
        .filter((q) => SMOKE_ALARM_IDS.includes(q.id))
        .map((q) => r.answers[q.id]),
    );
    if (smokeAnswers.includes('yes')) continue;
    const allNo = smokeAnswers.length > 0 && smokeAnswers.every((a) => a === 'no');
    const everyRoomDone = rooms.every((r) => roomStatus(r).status === 'complete');
    if (allNo && everyRoomDone) {
      risks.push({
        id: `${floor.id}:smoke_level`,
        severity: 'high',
        title: `No smoke alarm anywhere on the ${floor.name.toLowerCase()}`,
        where: floor.name,
        why: 'Smoke rises and spreads fast; every level needs its own early warning.',
        fix: 'Fit at least one smoke alarm on this level, near stairs or outside bedrooms.',
        reference: 'NFPA 72: smoke alarms on every level of the home.',
      });
    } else if (smokeAnswers.length > 0 || !everyRoomDone) {
      missing.push({
        id: `${floor.id}:smoke_level`,
        label: `No smoke alarm confirmed on the ${floor.name.toLowerCase()} yet`,
        where: floor.name,
        action: { label: 'Review rooms', to: `/home/${home.id}/rooms?floor=${floor.id}` },
      });
    }
  }

  risks.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);

  const cov = coverage(home.rooms);
  const scored = cov.complete + cov.partial;
  const score = scored === 0 ? null : Math.max(0, 100 - risks.reduce((sum, r) => sum + SEVERITY_PENALTY[r.severity], 0));
  const completeness = cov.total === 0 ? 0 : (cov.complete + cov.partial * 0.5) / cov.total;
  const confidence = completeness >= 0.85 ? 'high' : completeness >= 0.5 ? 'medium' : 'low';

  return {
    score,
    confidence,
    completeRooms: cov.complete,
    totalRooms: cov.total,
    risks,
    missing,
    floors: home.floors.map((floor) => ({
      floor,
      ...coverage(home.rooms.filter((r) => r.floorId === floor.id)),
    })),
  };
}
