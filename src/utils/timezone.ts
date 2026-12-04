import type { RepeatType, RepeatUnit, RecoveryPolicy } from '../types/mytime.js';

export const DEFAULT_TIMEZONE = 'Asia/Dhaka';

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = p.value;
    }
  }
  const hourNum = Number(map.hour);
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: hourNum === 24 ? 0 : hourNum,
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Converts a wall-clock date (YYYY-MM-DD) and time (HH:mm or HH:mm:ss)
 * in a specific IANA timezone (default: Asia/Dhaka) into an exact UTC ISO string.
 * Uses iterative refinement to remain DST-safe across all IANA zones.
 */
export function localDateTimeToUtcIso(
  dateStr: string,
  timeStr: string,
  timeZone: string = DEFAULT_TIMEZONE
): string {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  const timeMatch = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(timeStr.trim());

  if (!dateMatch || !timeMatch) {
    throw new Error(`Invalid date or time format: ${dateStr} ${timeStr}`);
  }
  if (!isValidTimeZone(timeZone)) {
    throw new Error(`Invalid timezone: ${timeZone}`);
  }

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const second = Number(timeMatch[3] ?? '0');

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    throw new Error(`Out-of-range date or time: ${dateStr} ${timeStr}`);
  }

  // Validate calendar day (e.g., reject Feb 30)
  const calendarCheck = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    throw new Error(`Non-existent calendar date: ${dateStr}`);
  }

  const targetWallMs = Date.UTC(year, month - 1, day, hour, minute, second);
  let guessMs = targetWallMs;

  for (let i = 0; i < 4; i++) {
    const zoned = getZonedParts(new Date(guessMs), timeZone);
    const zonedWallMs = Date.UTC(
      zoned.year,
      zoned.month - 1,
      zoned.day,
      zoned.hour,
      zoned.minute,
      zoned.second
    );
    const diff = targetWallMs - zonedWallMs;
    if (diff === 0) break;
    guessMs += diff;
  }

  return new Date(guessMs).toISOString();
}

/**
 * Formats a UTC Date or ISO string into local YYYY-MM-DD and HH:mm in the given timezone.
 */
export function utcIsoToLocalDateTime(
  utcIso: string | Date,
  timeZone: string = DEFAULT_TIMEZONE
): { date: string; time: string } {
  const d = typeof utcIso === 'string' ? new Date(utcIso) : utcIso;
  if (Number.isNaN(d.getTime())) {
    throw new Error('Invalid UTC date');
  }
  const p = getZonedParts(d, timeZone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${p.year}-${pad(p.month)}-${pad(p.day)}`,
    time: `${pad(p.hour)}:${pad(p.minute)}`,
  };
}

export function getTodayDateInTimezone(timeZone: string = DEFAULT_TIMEZONE, now: Date = new Date()): string {
  return utcIsoToLocalDateTime(now, timeZone).date;
}

export function addDaysToDateString(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function addMonthsToDateString(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
  const maxDayInMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, maxDayInMonth);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${targetYear}-${pad(targetMonthIndex + 1)}-${pad(clampedDay)}`;
}

/**
 * Computes the next local occurrence (YYYY-MM-DD, HH:mm) for a recurring reminder.
 * Returns null for 'none' (one-time).
 */
export function computeNextOccurrence(params: {
  due_date: string;
  due_time: string;
  timezone: string;
  repeat_type: RepeatType;
  repeat_interval?: number;
  repeat_unit?: RepeatUnit;
  repeat_weekdays?: number[];
  afterUtc?: Date;
}): { due_date: string; due_time: string; due_at_utc: string } | null {
  const {
    due_date,
    due_time,
    timezone,
    repeat_type,
    repeat_interval = 1,
    repeat_unit = 'days',
    repeat_weekdays = [],
    afterUtc,
  } = params;

  if (repeat_type === 'none') return null;

  const interval = Math.max(1, Math.floor(repeat_interval));
  let candidateDate = due_date;

  const stepOnce = (currentDate: string): string => {
    switch (repeat_type) {
      case 'daily':
        return addDaysToDateString(currentDate, 1);
      case 'weekly':
        return addDaysToDateString(currentDate, 7);
      case 'monthly':
        return addMonthsToDateString(currentDate, 1);
      case 'yearly':
        return addMonthsToDateString(currentDate, 12);
      case 'custom': {
        if (repeat_weekdays.length > 0 && repeat_unit === 'weeks') {
          const validDays = new Set(repeat_weekdays);
          for (let offset = 1; offset <= 7 * interval + 7; offset++) {
            const nextD = addDaysToDateString(currentDate, offset);
            const [yy, mm, dd] = nextD.split('-').map(Number);
            const weekday = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0)).getUTCDay();
            if (validDays.has(weekday)) {
              return nextD;
            }
          }
        }
        if (repeat_unit === 'days') return addDaysToDateString(currentDate, interval);
        if (repeat_unit === 'weeks') return addDaysToDateString(currentDate, interval * 7);
        if (repeat_unit === 'months') return addMonthsToDateString(currentDate, interval);
        if (repeat_unit === 'years') return addMonthsToDateString(currentDate, interval * 12);
        return addDaysToDateString(currentDate, interval);
      }
      default:
        return currentDate;
    }
  };

  let guard = 0;
  do {
    candidateDate = stepOnce(candidateDate);
    guard += 1;
    const utcIso = localDateTimeToUtcIso(candidateDate, due_time, timezone);
    if (!afterUtc || new Date(utcIso).getTime() > afterUtc.getTime()) {
      return {
        due_date: candidateDate,
        due_time,
        due_at_utc: utcIso,
      };
    }
  } while (guard < 500);

  const fallbackUtc = localDateTimeToUtcIso(candidateDate, due_time, timezone);
  return { due_date: candidateDate, due_time, due_at_utc: fallbackUtc };
}

/**
 * Generates deterministic advance notification schedule slots in UTC.
 */
export function buildScheduleSlots(params: {
  reminderId: string;
  dueAtUtc: string;
  advanceMinutes: number[];
}): Array<{
  offset_minutes: number;
  scheduled_at_utc: string;
  idempotency_key: string;
}> {
  const uniqueOffsets = Array.from(
    new Set(
      (params.advanceMinutes.length > 0 ? params.advanceMinutes : [0])
        .map((n) => Math.max(0, Math.floor(n)))
    )
  ).sort((a, b) => b - a);

  const dueMs = new Date(params.dueAtUtc).getTime();

  return uniqueOffsets.map((offset) => {
    const scheduledIso = new Date(dueMs - offset * 60_000).toISOString();
    return {
      offset_minutes: offset,
      scheduled_at_utc: scheduledIso,
      idempotency_key: `${params.reminderId}:${params.dueAtUtc}:${offset}`,
    };
  });
}

/**
 * Evaluates Missed Reminder Recovery Policy when a scheduler wakes up after downtime.
 * Prevents indiscriminate flooding of ancient past reminders.
 */
export function evaluateMissedRecovery(params: {
  scheduledAtUtc: string;
  now: Date;
  policy: RecoveryPolicy;
  windowMinutes: number;
}): 'deliver' | 'expire' | 'reschedule' {
  const scheduledMs = new Date(params.scheduledAtUtc).getTime();
  const ageMinutes = (params.now.getTime() - scheduledMs) / 60_000;

  // Due right now or within normal 2-minute cron jitter
  if (ageMinutes <= 2) {
    return 'deliver';
  }

  if (params.policy === 'send_within_window') {
    return ageMinutes <= Math.max(5, params.windowMinutes) ? 'deliver' : 'expire';
  }

  if (params.policy === 'reschedule_next') {
    return ageMinutes <= 15 ? 'deliver' : 'reschedule';
  }

  // skip_if_stale (default safe policy: deliver up to 15m late, expire older)
  return ageMinutes <= 15 ? 'deliver' : 'expire';
}
