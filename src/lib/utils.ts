import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const MONTH_NAMES_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec'
] as const;

export function parseFlexibleDate(date?: string | Date | null): Date | null {
  if (!date) return null;
  if (date instanceof Date) {
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const raw = String(date).trim();
  if (!raw || raw.toUpperCase() === 'N/A') return null;

  // Match DD-MMM-YYYY (e.g. 09-Dec-2026)
  const ddMmmYyyy = raw.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (ddMmmYyyy) {
    const day = Number(ddMmmYyyy[1]);
    const monthIdx = MONTH_NAMES_SHORT.findIndex(
      (m) => m.toLowerCase() === ddMmmYyyy[2].toLowerCase()
    );
    const year = Number(ddMmmYyyy[3]);
    if (monthIdx >= 0 && day >= 1 && day <= 31) {
      return new Date(year, monthIdx, day);
    }
  }

  // Match date-only YYYY-MM-DD safely in local time (avoid UTC midnight day shift)
  const yyyyMmDd = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (yyyyMmDd) {
    const year = Number(yyyyMmDd[1]);
    const month = Number(yyyyMmDd[2]) - 1;
    const day = Number(yyyyMmDd[3]);
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      return new Date(year, month, day);
    }
  }

  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatDate(date?: string | Date | null) {
  const d = parseFlexibleDate(date);
  if (!d) return 'N/A';
  const day = String(d.getDate()).padStart(2, '0');
  const month = MONTH_NAMES_SHORT[d.getMonth()];
  const year = d.getFullYear();
  return `${day}-${month}-${year}`;
}

export function formatDateTime(date?: string | Date | null) {
  const d = parseFlexibleDate(date);
  if (!d) return 'N/A';
  const day = String(d.getDate()).padStart(2, '0');
  const month = MONTH_NAMES_SHORT[d.getMonth()];
  const year = d.getFullYear();
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${day}-${month}-${year} ${hours}:${minutes}`;
}

export function formatIsoDateOnly(date?: string | Date | null): string {
  const d = parseFlexibleDate(date);
  if (!d) return 'N/A';
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatAuditTimestamp(date?: string | Date | null): string {
  const d = parseFlexibleDate(date);
  if (!d) return 'N/A';
  const day = String(d.getDate()).padStart(2, '0');
  const month = MONTH_NAMES_SHORT[d.getMonth()];
  const year = d.getFullYear();
  const hours24 = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const seconds = String(d.getSeconds()).padStart(2, '0');
  return `${day}-${month}-${year} - ${hours24}:${minutes}:${seconds}`;
}

export function formatSignatureDate(date?: string | Date | null) {
  const d = parseFlexibleDate(date);
  if (!d) return 'N/A';
  const day = String(d.getDate()).padStart(2, '0');
  const month = MONTH_NAMES_SHORT[d.getMonth()].toUpperCase();
  const year = d.getFullYear();
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${day}-${month}-${year} ${hours}:${minutes}`;
}

export function normalizeTimeTo24h(timeStr?: string | null): string {
  if (!timeStr) return '';
  const raw = String(timeStr).trim();
  if (!raw) return '';

  const match12 = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
  if (match12) {
    let hour = Number(match12[1]);
    const minute = Number(match12[2]);
    const meridiem = match12[3].toUpperCase();
    if (meridiem === 'PM' && hour < 12) hour += 12;
    if (meridiem === 'AM' && hour === 12) hour = 0;
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    }
  }

  const match24 = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (match24) {
    const hour = Number(match24[1]);
    const minute = Number(match24[2]);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    }
  }

  return raw.replace(/\s*(AM|PM)\b/gi, '').trim();
}

export function splitTime24h(timeStr?: string | null, fallback = '09:00'): { hour: string; minute: string } {
  const normalized = normalizeTimeTo24h(timeStr) || normalizeTimeTo24h(fallback) || '09:00';
  const match = normalized.match(/^(\d{2}):(\d{2})$/);
  if (match) {
    return { hour: match[1], minute: match[2] };
  }
  const fb = fallback.match(/^(\d{2}):(\d{2})$/);
  return fb ? { hour: fb[1], minute: fb[2] } : { hour: '09', minute: '00' };
}

export function time24hToMinutes(timeStr?: string | null): number | null {
  const normalized = normalizeTimeTo24h(timeStr);
  const match = normalized.match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isEndTimeAfterStart(startTime?: string | null, endTime?: string | null): boolean {
  const startMin = time24hToMinutes(startTime);
  const endMin = time24hToMinutes(endTime);
  if (startMin === null || endMin === null) return false;
  return endMin > startMin;
}

export function getDateDropdownParts(dateStr?: string | Date | null): {
  day: string;
  monthIndex: number;
  year: number;
} {
  const d = parseFlexibleDate(dateStr) || new Date();
  return {
    day: String(d.getDate()).padStart(2, '0'),
    monthIndex: d.getMonth(),
    year: d.getFullYear()
  };
}

export function getDaysInMonth(monthIndex: number, year: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

export function buildDDMMMYYYY(day: number | string, monthIndex: number, year: number): string {
  const maxDay = getDaysInMonth(monthIndex, year);
  const clampedDay = Math.min(Math.max(Number(day) || 1, 1), maxDay);
  const month = MONTH_NAMES_SHORT[monthIndex] || 'Jan';
  return `${String(clampedDay).padStart(2, '0')}-${month}-${year}`;
}

export function formatId(id: string | undefined, prefix: string) {
  if (!id) return 'N/A';
  // Take last 6 characters and uppercase them, prefix with the type
  const shortId = id.slice(-6).toUpperCase();
  return `${prefix}-${shortId}`;
}

export function formatQuestionnaireVersion(version?: string | null): string {
  if (!version) return '';
  const trimmed = String(version).trim();
  if (!trimmed) return '';
  const normalized = trimmed.toLowerCase().replace(/\s+/g, ' ');
  if (
    normalized === 'v1.0' ||
    normalized === 'version 1.0' ||
    normalized === '1.0' ||
    normalized === 'v 1.0'
  ) {
    return '';
  }
  return trimmed;
}

export function normalizeSyMetricText(text?: string | null): string {
  if (!text) return '';
  return String(text).replace(/symetric/gi, 'SyMetric');
}

