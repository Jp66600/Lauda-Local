import type React from 'react';

/** Reveal a target vertically in one intended scroll area, without moving ancestors.
 * Native focus elsewhere remains safe because the outer shell uses overflow: clip.
 */
export function scrollWithin(
  target: HTMLElement | null,
  container: HTMLElement | null,
  block: 'start' | 'nearest' = 'nearest',
): void {
  if (!target || !container || !container.contains(target)) return;
  const bounds = container.getBoundingClientRect();
  const rect = target.getBoundingClientRect();
  const top = bounds.top + container.clientTop;
  const bottom = top + container.clientHeight;
  let delta = 0;
  if (block === 'start') delta = rect.top - top;
  else if (rect.top < top && rect.bottom > bottom) return;
  else if (rect.top < top) delta = rect.height > container.clientHeight ? rect.bottom - bottom : rect.top - top;
  else if (rect.bottom > bottom) delta = rect.height > container.clientHeight ? rect.top - top : rect.bottom - bottom;
  if (delta) container.scrollTop += delta;
}

function plural(value: number, singular: string, pluralWord: string): string {
  return `${value} ${value === 1 ? singular : pluralWord}`;
}

export function parseClockTimestamp(raw: string): number | null {
  const cleaned = raw.trim().split(/\s+/)[0] || '';
  const match = cleaned.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/);
  if (!match) return null;
  const hours = match[1] ? Number(match[1]) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = match[4] ? Number(match[4].padEnd(3, '0')) : 0;
  if (![hours, minutes, seconds, millis].every(Number.isFinite)) return null;
  return hours * 3600 + minutes * 60 + seconds + millis / 1000;
}

export function formatSpokenDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '0 segundos';
  const rounded = Math.round(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(plural(hours, 'hora', 'horas'));
  if (minutes > 0) parts.push(plural(minutes, 'minuto', 'minutos'));
  if (seconds > 0 || parts.length === 0) parts.push(plural(seconds, 'segundo', 'segundos'));
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return `${parts[0]} e ${parts[1]}`;
  return `${parts[0]}, ${parts[1]} e ${parts[2]}`;
}

export function formatSpokenClockRange(startSeconds: number, endSeconds: number): string {
  return `De ${formatSpokenDuration(startSeconds)} até ${formatSpokenDuration(endSeconds)}`;
}

export function formatSpokenSubtitleRange(cueTime: string): string {
  const parts = cueTime.split('-->');
  if (parts.length !== 2) return cueTime;
  const start = parseClockTimestamp(parts[0]);
  const end = parseClockTimestamp(parts[1]);
  if (start === null || end === null) return cueTime;
  return formatSpokenClockRange(start, end);
}

export function formatDisplayDateTime(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}

export function formatSpokenDateTime(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return 'data não informada';
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long', timeStyle: 'short' }).format(date);
}

export function handleLinearKeyNavigation(
  event: React.KeyboardEvent<HTMLElement>,
  container: HTMLElement | null,
  selector: string,
  orientation: 'vertical' | 'horizontal' | 'both' = 'vertical',
): boolean {
  if (!container || event.altKey || event.ctrlKey || event.metaKey) return false;
  const prevKeys = orientation === 'vertical' ? ['ArrowUp'] : orientation === 'horizontal' ? ['ArrowLeft'] : ['ArrowUp', 'ArrowLeft'];
  const nextKeys = orientation === 'vertical' ? ['ArrowDown'] : orientation === 'horizontal' ? ['ArrowRight'] : ['ArrowDown', 'ArrowRight'];
  const isPrev = prevKeys.includes(event.key);
  const isNext = nextKeys.includes(event.key);
  const isHome = event.key === 'Home';
  const isEnd = event.key === 'End';
  if (!isPrev && !isNext && !isHome && !isEnd) return false;

  const items = Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(el => {
    if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false;
    return el.tabIndex >= 0;
  });
  if (items.length === 0) return false;

  const currentIndex = items.indexOf(event.currentTarget);
  let nextIndex = -1;
  if (isHome) nextIndex = 0;
  else if (isEnd) nextIndex = items.length - 1;
  else if (isNext) nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length;
  else if (isPrev) nextIndex = currentIndex < 0 ? items.length - 1 : (currentIndex - 1 + items.length) % items.length;

  const target = items[nextIndex];
  if (!target) return false;
  event.preventDefault();
  target.focus();
  return true;
}

export function syncModalDialog(dialog: HTMLDialogElement | null, open: boolean): void {
  if (!dialog) return;
  if (open && !dialog.open) {
    dialog.showModal();
    const preferred = dialog.querySelector<HTMLElement>('[data-dialog-initial-focus]');
    preferred?.focus();
  } else if (!open && dialog.open) {
    dialog.returnValue = '';
    dialog.close();
  }
}
