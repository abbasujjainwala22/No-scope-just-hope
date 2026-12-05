import type { HomeType, RoomType } from '../types';

export const CHECKPOINTS = ['Wall 1', 'Wall 2', 'Wall 3', 'Wall 4', 'Floor', 'Ceiling'] as const;

export const ROOM_TYPES: { type: RoomType; label: string }[] = [
  { type: 'bedroom', label: 'Bedroom' },
  { type: 'kitchen', label: 'Kitchen' },
  { type: 'bathroom', label: 'Bathroom' },
  { type: 'living', label: 'Living room' },
  { type: 'stairs', label: 'Stairs' },
  { type: 'hallway', label: 'Hallway' },
  { type: 'garage', label: 'Garage' },
  { type: 'other', label: 'Other' },
];

export const roomTypeLabel = (type: RoomType) => ROOM_TYPES.find((t) => t.type === type)?.label ?? 'Room';

export const HOME_TYPES: { type: HomeType; label: string }[] = [
  { type: 'house', label: 'House' },
  { type: 'townhouse', label: 'Townhouse' },
  { type: 'apartment', label: 'Apartment' },
];

export const defaultFloorName = (level: number) =>
  level === 0 ? 'Ground floor' : level === 1 ? 'First floor' : level === 2 ? 'Second floor' : `Floor ${level}`;

/** Typical floor size (length × width, metres) used to draw a room until it has been measured. */
export const TYPICAL_SIZE: Record<RoomType, [number, number]> = {
  bedroom: [3.6, 3.2],
  kitchen: [3.6, 3.0],
  bathroom: [2.4, 2.0],
  living: [5.0, 4.0],
  stairs: [1.2, 3.0],
  hallway: [1.4, 4.0],
  garage: [6.0, 3.4],
  other: [3.0, 3.0],
};
export const DEFAULT_HEIGHT = 2.5;
