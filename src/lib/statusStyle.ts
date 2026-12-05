import type { RoomStatus } from '../types';

export const STATUS_STYLE: Record<RoomStatus, { badge: string; fill: string; stroke: string; hex: number }> = {
  complete: {
    badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    fill: '#d1fae5',
    stroke: '#059669',
    hex: 0x34d399,
  },
  partial: { badge: 'bg-amber-50 text-amber-700 ring-amber-200', fill: '#fef3c7', stroke: '#d97706', hex: 0xfbbf24 },
  not_scanned: {
    badge: 'bg-slate-100 text-slate-600 ring-slate-200',
    fill: '#f8fafc',
    stroke: '#94a3b8',
    hex: 0xcbd5e1,
  },
};
