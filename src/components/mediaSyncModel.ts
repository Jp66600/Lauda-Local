import type { OutputSpeechWord } from '../types';

export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

export function clampSeekTime(seconds: number, duration = 0): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  if (Number.isFinite(duration) && duration > 0) {
    return Math.min(duration, seconds);
  }
  return seconds;
}

export function formatMediaClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '00:00:00';
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function findActiveSegmentIndex(
  segments: ReadonlyArray<{ start: number; end: number }>,
  time: number,
): number {
  if (!segments.length || !Number.isFinite(time) || time < 0) return -1;
  let exactMatch = -1;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (time >= seg.start && time < seg.end) {
      exactMatch = i;
    }
  }
  if (exactMatch >= 0) return exactMatch;

  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i];
    if (time >= seg.start - 0.025 && time <= seg.end + 0.025) {
      return i;
    }
  }
  return -1;
}

export function findActiveWordIndex(
  words: ReadonlyArray<OutputSpeechWord> | undefined,
  time: number,
): number {
  if (!words || words.length === 0 || !Number.isFinite(time) || time < 0) return -1;
  let exactMatch = -1;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (time >= w.start && time < w.end) {
      exactMatch = i;
    }
  }
  if (exactMatch >= 0) return exactMatch;

  for (let i = words.length - 1; i >= 0; i--) {
    const w = words[i];
    if (time >= w.start - 0.025 && time <= w.end + 0.025) {
      return i;
    }
  }
  return -1;
}

export function shouldHandleGlobalPlayShortcut(target: unknown, hasOpenModal: boolean): boolean {
  if (hasOpenModal) return false;
  if (!target || typeof target !== 'object') return true;
  const el = target as { tagName?: string; isContentEditable?: boolean; closest?: (sel: string) => unknown };
  if (el.isContentEditable) return false;
  const interactiveSelector =
    'input, textarea, select, button, a[href], summary, dialog, [contenteditable="true"], [role="slider"], [role="button"], [role="tab"], [role="checkbox"], [role="menuitem"]';
  if (typeof el.closest === 'function' && el.closest(interactiveSelector)) {
    return false;
  }
  const tag = (el.tagName || '').toUpperCase();
  if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A', 'SUMMARY'].includes(tag)) {
    return false;
  }
  return true;
}

export function computeAutoScrollTop(params: {
  containerScrollTop: number;
  containerClientHeight: number;
  elementOffsetTop: number;
  elementOffsetHeight: number;
}): number | null {
  const { containerScrollTop, containerClientHeight, elementOffsetTop, elementOffsetHeight } = params;
  if (containerClientHeight <= 0) return null;
  const padding = Math.min(32, Math.floor(containerClientHeight * 0.12));
  const topVisible = containerScrollTop + padding;
  const bottomVisible = containerScrollTop + containerClientHeight - padding;
  if (elementOffsetTop >= topVisible && elementOffsetTop + elementOffsetHeight <= bottomVisible) {
    return null;
  }
  return Math.max(0, Math.round(elementOffsetTop - containerClientHeight * 0.28));
}
