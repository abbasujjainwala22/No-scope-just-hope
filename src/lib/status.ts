import type { CaptureStep, Room, RoomStatus } from '../types';
import { CHECKPOINTS } from './constants';
import { questionsFor } from './rules';

export interface Gap {
  label: string;
  step: CaptureStep;
}

export interface StatusDetail {
  status: RoomStatus;
  gaps: Gap[];
  unanswered: number;
}

/**
 * Complete: a walkthrough that covers every checkpoint and every safety question
 * answered ("Not sure" counts as answered here; it shows up
 * in the report as missing information instead).
 */
export function roomStatus(room: Room): StatusDetail {
  const questions = questionsFor(room.type);
  const unanswered = questions.filter((q) => !room.answers[q.id]).length;
  const touched = room.capture || room.dimensions || Object.keys(room.answers).length > 0;

  const gaps: Gap[] = [];
  if (!room.capture) {
    gaps.push({ label: 'No walkthrough recorded', step: 'tips' });
  } else if (room.capture.source === 'skipped') {
    gaps.push({ label: 'Walkthrough was skipped', step: 'tips' });
  } else {
    const missing = CHECKPOINTS.filter((c) => !room.capture!.checkpoints.includes(c));
    if (missing.length) gaps.push({ label: `Walkthrough misses ${missing.join(', ')}`, step: 'tips' });
  }
  // A room is only complete once its size has been measured and confirmed by the user.
  if (!room.dimensions) gaps.push({ label: 'Room size not measured', step: 'measure' });
  if (unanswered) {
    gaps.push({
      label: `${unanswered} safety question${unanswered > 1 ? 's' : ''} unanswered`,
      step: 'safety',
    });
  }

  const status: RoomStatus = !touched ? 'not_scanned' : gaps.length ? 'partial' : 'complete';
  return { status, gaps, unanswered };
}

export function coverage(rooms: Room[]) {
  let complete = 0;
  let partial = 0;
  let notScanned = 0;
  for (const r of rooms) {
    const s = roomStatus(r).status;
    if (s === 'complete') complete++;
    else if (s === 'partial') partial++;
    else notScanned++;
  }
  return { complete, partial, notScanned, total: rooms.length };
}

export const STATUS_LABEL: Record<RoomStatus, string> = {
  complete: 'Complete',
  partial: 'Partial',
  not_scanned: 'Not scanned',
};
