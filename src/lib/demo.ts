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
  });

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
        name: 'Kitchen',
        type: 'kitchen',
        floorId: ground.id,
        capture: fullCapture,
        answers: { gfci: 'no', extinguisher: 'yes', stove_clearance: 'yes', smoke_alarm_near: 'yes' },
      }),
      room({
        name: 'Living room',
        type: 'living',
        floorId: ground.id,
        capture: fullCapture,
        answers: { smoke_alarm: 'yes', cords: 'yes', anchored: 'no' },
      }),
      room({
        name: 'Hallway',
        type: 'hallway',
        floorId: ground.id,
        capture: { ...fullCapture, checkpoints: ['Wall 1', 'Wall 2', 'Floor'] },
        answers: {},
      }),
      room({
        name: 'Bedroom',
        type: 'bedroom',
        floorId: first.id,
        capture: fullCapture,
        answers: { smoke_alarm: 'unsure', egress_window: 'yes', co_alarm: 'yes' },
      }),
      room({ name: 'Bathroom', type: 'bathroom', floorId: first.id }),
    ],
  };
}
