import type { Units } from '../types';

/** crypto.randomUUID only exists in secure contexts; phones on a LAN IP over http are not. */
export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto && window.isSecureContext) {
    return crypto.randomUUID();
  }
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const now = () => new Date().toISOString();

const M_TO_FT = 3.28084;

export const toDisplay = (metres: number, units: Units) => (units === 'ft' ? metres * M_TO_FT : metres);

export const fromDisplay = (value: number, units: Units) => (units === 'ft' ? value / M_TO_FT : value);

export function fmtLen(metres: number, units: Units, digits = 1) {
  return `${toDisplay(metres, units).toFixed(digits)} ${units}`;
}

export function fmtArea(m2: number, units: Units) {
  return units === 'ft' ? `${Math.round(m2 * M_TO_FT * M_TO_FT)} sq ft` : `${m2.toFixed(1)} m²`;
}

export function cx(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(' ');
}
