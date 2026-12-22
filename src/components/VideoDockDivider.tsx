import { useRef } from 'react';

export function VideoDockDivider({ label, horizontal = false, value, min, max, reverse = false, onChange }: {
  label: string; horizontal?: boolean; value: number; min: number; max: number; reverse?: boolean; onChange(value: number): void;
}) {
  const drag = useRef<{ origin: number; value: number; length: number } | null>(null);
  const change = (next: number) => onChange(Math.max(min, Math.min(max, next)));
  return <div role="separator" tabIndex={0} aria-label={label} aria-orientation={horizontal ? 'horizontal' : 'vertical'}
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={Math.round(value)} aria-valuetext={`${Math.round(value)}%`}
    className={`video-dock-divider ${horizontal ? 'is-horizontal' : ''}`}
    onPointerDown={e => {
      if (e.button !== 0) return;
      e.preventDefault(); e.currentTarget.focus({ preventScroll: true }); e.currentTarget.setPointerCapture(e.pointerId);
      const rect = e.currentTarget.parentElement!.getBoundingClientRect();
      drag.current = { origin: horizontal ? e.clientY : e.clientX, value, length: horizontal ? rect.height : rect.width };
    }}
    onPointerMove={e => {
      const d = drag.current;
      if (d) change(d.value + ((horizontal ? e.clientY : e.clientX) - d.origin) / d.length * 100 * (reverse ? -1 : 1));
    }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { if (drag.current) change(drag.current.value); drag.current = null; }}
    onKeyDown={e => {
      const negative = horizontal ? 'ArrowUp' : 'ArrowLeft'; const positive = horizontal ? 'ArrowDown' : 'ArrowRight';
      if (![negative, positive, 'Home', 'End'].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      change(e.key === 'Home' ? min : e.key === 'End' ? max : value + (e.key === negative ? -1 : 1) * (reverse ? -1 : 1) * (e.shiftKey ? 5 : 1));
    }} />;
}
