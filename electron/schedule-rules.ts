import type { QueueSchedule, ScheduleRecurrence, ScheduleWeekday } from './contracts.js';

export const DAY_MS = 86_400_000;
export const DEFAULT_IDLE_MINUTES = 5;
export const MAX_IDLE_MINUTES = 240;

export function parseTimeOfDay(raw: string): { hour: number; minute: number } | null {
  const match = raw.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!match) return null;
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

export function formatLocalTimeOfDay(dateMs: number): string {
  const date = new Date(dateMs);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function normalizeDaysOfWeek(days: unknown): ScheduleWeekday[] {
  if (!Array.isArray(days)) throw new Error('Dias da semana inválidos.');
  const unique = new Set<ScheduleWeekday>();
  for (const entry of days) {
    if (typeof entry !== 'number' || !Number.isInteger(entry) || entry < 0 || entry > 6) {
      throw new Error('Dia da semana inválido (use 0 a 6).');
    }
    unique.add(entry as ScheduleWeekday);
  }
  return [...unique].sort((a, b) => a - b);
}

export function hasScheduleRules(schedule: QueueSchedule | null | undefined): boolean {
  if (!schedule) return false;
  const recurrence = schedule.recurrence ?? 'once';
  return recurrence !== 'once'
    || Boolean(schedule.windowEndTime)
    || Boolean(schedule.requireAcPower)
    || Boolean(schedule.requireIdle);
}

export function computeWindowEndMs(startMs: number, windowEndTime: string): number {
  const parsed = parseTimeOfDay(windowEndTime);
  if (!parsed) throw new Error('Horário de encerramento da janela inválido.');
  const start = new Date(startMs);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate(), parsed.hour, parsed.minute, 0, 0);
  if (end.getTime() <= startMs) {
    end.setDate(end.getDate() + 1);
  }
  return end.getTime();
}

function matchesRecurrenceDay(date: Date, recurrence: ScheduleRecurrence, daysOfWeek?: ScheduleWeekday[]): boolean {
  if (recurrence !== 'weekly') return true;
  if (!daysOfWeek?.length) return false;
  return daysOfWeek.includes(date.getDay() as ScheduleWeekday);
}

export function alignStartToRecurrence(
  startMs: number,
  recurrence: ScheduleRecurrence,
  daysOfWeek?: ScheduleWeekday[],
): number {
  if (recurrence !== 'weekly') return startMs;
  const base = new Date(startMs);
  for (let offset = 0; offset < 8; offset++) {
    const candidate = new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate() + offset,
      base.getHours(),
      base.getMinutes(),
      base.getSeconds(),
      base.getMilliseconds(),
    );
    if (matchesRecurrenceDay(candidate, recurrence, daysOfWeek)) {
      return candidate.getTime();
    }
  }
  throw new Error('Escolha ao menos um dia da semana para o agendamento semanal.');
}

export function nextOccurrenceAfter(schedule: QueueSchedule, afterMs: number): number {
  const recurrence = schedule.recurrence ?? 'once';
  if (recurrence === 'once') return Date.parse(schedule.startsAt);
  const anchorMs = Date.parse(schedule.startsAt);
  const localTime = schedule.localStartTime || formatLocalTimeOfDay(anchorMs);
  const parsed = parseTimeOfDay(localTime) || {
    hour: new Date(anchorMs).getHours(),
    minute: new Date(anchorMs).getMinutes(),
  };
  const base = new Date(afterMs);
  for (let offset = 0; offset <= 14; offset++) {
    const candidate = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset, parsed.hour, parsed.minute, 0, 0);
    const ms = candidate.getTime();
    if (ms > afterMs && matchesRecurrenceDay(candidate, recurrence, schedule.daysOfWeek)) {
      return ms;
    }
  }
  throw new Error('Não foi possível calcular a próxima ocorrência do agendamento.');
}

export type OccurrenceResolution =
  | { phase: 'future'; nextStartMs: number; windowEndMs: number | null }
  | { phase: 'in-window'; startMs: number; windowEndMs: number | null }
  | { phase: 'expired-window'; startMs: number; windowEndMs: number };

export function resolveScheduleOccurrence(schedule: QueueSchedule, now: number): OccurrenceResolution {
  const recurrence = schedule.recurrence ?? 'once';
  const anchorStartMs = Date.parse(schedule.startsAt);
  const windowEndTime = schedule.windowEndTime ?? null;

  if (schedule.activeWindowEndAt) {
    const activeEndMs = Date.parse(schedule.activeWindowEndAt);
    if (Number.isFinite(activeEndMs)) {
      if (now < activeEndMs) {
        return { phase: 'in-window', startMs: anchorStartMs, windowEndMs: activeEndMs };
      }
      if (recurrence === 'once') {
        return { phase: 'expired-window', startMs: anchorStartMs, windowEndMs: activeEndMs };
      }
      // For recurring schedules whose previous active window already ended while offline,
      // scan forward from `activeEndMs` / `now - 2 days` just like a missed window.
    }
  }

  if (recurrence === 'once') {
    const occEnd = windowEndTime ? computeWindowEndMs(anchorStartMs, windowEndTime) : null;
    if (now < anchorStartMs) return { phase: 'future', nextStartMs: anchorStartMs, windowEndMs: occEnd };
    if (occEnd === null || now < occEnd) return { phase: 'in-window', startMs: anchorStartMs, windowEndMs: occEnd };
    return { phase: 'expired-window', startMs: anchorStartMs, windowEndMs: occEnd };
  }

  if (now < anchorStartMs) {
    const occEnd = windowEndTime ? computeWindowEndMs(anchorStartMs, windowEndTime) : null;
    return { phase: 'future', nextStartMs: anchorStartMs, windowEndMs: occEnd };
  }

  if (!windowEndTime) {
    return { phase: 'in-window', startMs: anchorStartMs, windowEndMs: null };
  }

  const anchorEnd = computeWindowEndMs(anchorStartMs, windowEndTime);
  if (now < anchorEnd) {
    return { phase: 'in-window', startMs: anchorStartMs, windowEndMs: anchorEnd };
  }

  const localTime = schedule.localStartTime || formatLocalTimeOfDay(anchorStartMs);
  const parsed = parseTimeOfDay(localTime) || {
    hour: new Date(anchorStartMs).getHours(),
    minute: new Date(anchorStartMs).getMinutes(),
  };

  // Fast-forward far-behind persisted schedules to 2 days before `now` so stepping is O(1).
  const startScanMs = now - anchorStartMs > 3 * DAY_MS ? now - 2 * DAY_MS : anchorStartMs;
  const scanBase = new Date(startScanMs);
  for (let offset = 0; offset <= 30; offset++) {
    const candidate = new Date(scanBase.getFullYear(), scanBase.getMonth(), scanBase.getDate() + offset, parsed.hour, parsed.minute, 0, 0);
    const occStart = candidate.getTime();
    if (occStart < anchorStartMs) continue;
    if (!matchesRecurrenceDay(candidate, recurrence, schedule.daysOfWeek)) continue;
    const occEnd = computeWindowEndMs(occStart, windowEndTime);
    if (occEnd > now) {
      if (occStart <= now) return { phase: 'in-window', startMs: occStart, windowEndMs: occEnd };
      return { phase: 'future', nextStartMs: occStart, windowEndMs: occEnd };
    }
  }
  throw new Error('Não foi possível resolver a próxima janela do agendamento.');
}
