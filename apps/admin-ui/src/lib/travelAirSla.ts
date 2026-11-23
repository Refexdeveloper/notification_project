import type { AppRecordRow } from '@/services/appRecordsApi';
import { isFlightTravelMode, travelSlaDisplay } from '@/lib/travelRecordDisplay';

export const TRAVEL_AIR_SLA_FILTER_OPTIONS = ['Breached', 'Not breached'] as const;

/**
 * Travel Booking air SLA — same created→departure rule as the MIS SLA column,
 * counted only for Air / Flight modes (hint: "Air mode · days policy").
 */
export function isTravelAirSlaBreached(row: AppRecordRow): boolean {
  if (!isFlightTravelMode(row.travel_mode)) return false;
  return travelSlaDisplay(row).state === 'breached';
}

export function countTravelAirSlaBreached(rows: AppRecordRow[]): number {
  return (rows || []).filter((row) => isTravelAirSlaBreached(row)).length;
}

export function travelAirSlaDisplay(row: AppRecordRow): {
  primary: string;
  sub: string | null;
  state: 'breached' | 'ok' | 'none';
} {
  if (!isFlightTravelMode(row.travel_mode)) {
    return { primary: '—', sub: null, state: 'none' };
  }
  const sla = travelSlaDisplay(row);
  if (sla.state === 'none') return { primary: '—', sub: null, state: 'none' };
  return {
    primary: sla.sub ? `${sla.primary} · ${sla.sub}` : sla.primary,
    sub: null,
    state: sla.state,
  };
}

export function travelAirSlaFilterLabel(row: AppRecordRow): string {
  const sla = travelAirSlaDisplay(row);
  if (sla.state === 'breached') return 'Breached';
  if (sla.state === 'ok') return 'Not breached';
  return '';
}

export function travelAirSlaTone(state: 'breached' | 'ok' | 'none'): string {
  if (state === 'breached') return 'border-rose-200 bg-rose-50 text-rose-700';
  if (state === 'ok') return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  return 'border-slate-200 bg-slate-50 text-slate-500';
}
