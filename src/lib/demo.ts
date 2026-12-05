import type { Capture, Home, Room } from '../types';
import { CHECKPOINTS } from './constants';
import { now, uid } from './util';

/**
 * A two-floor sample home that matches the demo script: two complete rooms on the
 * ground floor, a bedroom with a "Not sure" answer and an unscanned bathroom upstairs.
 */
export function createDemoHome(): Home {
  const t = now();
  const ground = { id: uid(), name: 'Ground floor', level: 0 };
  const first = { id: uid(), name: 'First floor', level: 1 };
  const fullCapture: Capture = {
    source: 'demo',
    recordedAt: t,
    durationSec: 42,
    checkpoints: [...CHECKPOINTS],
    hasVideo: false,
  };
  const room = (r: Partial<Room> & Pick<Room, 'name' | 'type' | 'floorId'>): Room => ({
    id: uid(),
    capture: null,
    dimensions: null,
    answers: {},
    createdAt: t,
    updatedAt: t,
    ...r,
    ...(r.dimensions ? { dimensionsSource: 'demo' as const, dimensionsConfirmedAt: t } : {}),
  });
  const dims = (length: number, width: number, height: number, doors = 1, windows = 1) => ({ length, width, height, doors, windows });
  const ids = { kitchen: uid(), living: uid(), hall: uid(), bedroom: uid(), bath: uid() };
  const door = (wall: 1 | 2 | 3 | 4, offsetMm: number, toRoomId: string) => ({ id: uid(), wall, offsetMm, widthMm: 860, heightMm: 2040, toRoomId });

  return {
    id: uid(),
    name: 'Demo House',
    homeType: 'house',
    units: 'm',
    createdAt: t,
    updatedAt: t,
    floors: [ground, first],
    rooms: [
      room({
        id: ids.kitchen,
        name: 'Kitchen',
        type: 'kitchen',
        floorId: ground.id,
        capture: fullCapture,
        dimensions: dims(3.6, 3.0, 2.6, 1, 1),
        doorways: [door(4, 1500, ids.living)],
        answers: { gfci: 'no', extinguisher: 'yes', stove_clearance: 'yes', smoke_alarm_near: 'yes' },
      }),
      room({
        id: ids.living,
        name: 'Living room',
        type: 'living',
        floorId: ground.id,
        capture: fullCapture,
        dimensions: dims(5.2, 4.1, 2.6, 2, 2),
        doorways: [door(2, 2050, ids.kitchen), door(3, 1200, ids.hall)],
        answers: { smoke_alarm: 'yes', cords: 'yes', anchored: 'no' },
      }),
      room({
        id: ids.hall,
        name: 'Hallway',
        type: 'hallway',
        floorId: ground.id,
        capture: { ...fullCapture, checkpoints: ['Wall 1', 'Wall 2', 'Floor'] },
        doorways: [door(1, 700, ids.living)],
        answers: {},
      }),
      room({
        id: ids.bedroom,
        name: 'Bedroom',
        type: 'bedroom',
        floorId: first.id,
        capture: fullCapture,
        dimensions: dims(3.4, 3.1, 2.4, 1, 1),
        doorways: [door(2, 1500, ids.bath)],
        answers: { smoke_alarm: 'unsure', egress_window: 'yes', co_alarm: 'yes' },
      }),
      room({ id: ids.bath, name: 'Bathroom', type: 'bathroom', floorId: first.id, doorways: [door(4, 1000, ids.bedroom)] }),
    ],
  };
}
