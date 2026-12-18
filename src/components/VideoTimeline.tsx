import React, { useRef, useState } from 'react';
import type { EditableSubtitle } from '../../electron/contracts';
import { buttonClass } from '../desktop';
import { formatMediaClock } from './mediaSyncModel';

const MIN_LENGTH = 0.025;
const SNAP_SECONDS = 0.12;
export const millisecond = (time: number) => Math.round(time * 1000) / 1000;
export const readingRate = (cue: EditableSubtitle) => {
  const label = cue.speaker ? `[${cue.speaker}] ` : '';
  return Array.from(label + cue.text).length / Math.max(0.001, cue.end - cue.start);
};

export function editTiming(cues: EditableSubtitle[], id: number, mode: 'start' | 'end' | 'move', target: number, duration: number, playhead?: number) {
  const index = cues.findIndex(cue => cue.id === id);
  if (index < 0 || !Number.isFinite(target)) return cues;
  const cue = cues[index];
  const left = cues[index - 1]?.end ?? 0;
  const right = cues[index + 1]?.start ?? duration;
  const span = cue.end - cue.start;
  const minimum = mode === 'end' ? cue.start + MIN_LENGTH : left;
  const maximum = mode === 'start' ? cue.end - MIN_LENGTH : mode === 'move' ? right - span : right;
  if (maximum < minimum) return cues;
  const anchors = [left, right, playhead].filter((value): value is number => value !== undefined);
  if (mode === 'move') anchors.push(right - span, ...(playhead === undefined ? [] : [playhead - span]));
  const snap = playhead === undefined ? undefined : anchors.sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0];
  const time = millisecond(Math.min(maximum, Math.max(minimum, snap !== undefined && Math.abs(snap - target) <= SNAP_SECONDS ? snap : target)));
  const start = mode === 'end' ? cue.start : time;
  const end = mode === 'move' ? millisecond(time + span) : mode === 'end' ? time : cue.end;
  if (start === cue.start && end === cue.end) return cues;
  return cues.map(item => item.id === id ? { ...item, start, end } : item);
}

interface Props {
  cues: EditableSubtitle[];
  duration: number;
  time: number;
  selected: Set<number>;
  onSelect(id: number, extend: boolean, range: boolean): void;
  onSelectRange(start: number, end: number): void;
  onChange(cues: EditableSubtitle[]): void;
  onSeek(time: number): void;
}

export function VideoTimeline({ cues, duration, time, selected, onSelect, onSelectRange, onChange, onSeek }: Props) {
  const [zoom, setZoom] = useState(1);
  const [draft, setDraft] = useState<EditableSubtitle[] | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; mode: 'start' | 'end' | 'move'; x: number; latest: EditableSubtitle[] } | null>(null);
  const rulerDrag = useRef<number | null>(null);
  const total = Math.max(duration, 0.1);
  const secondsAt = (x: number) => {
    const rect = track.current!.getBoundingClientRect();
    return Math.max(0, Math.min(total, (x - rect.left) * total / rect.width));
  };
  const percent = (seconds: number) => `${seconds * 100 / total}%`;
  const begin = (event: React.PointerEvent<HTMLElement>, cue: EditableSubtitle, mode: 'start' | 'end' | 'move') => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: cue.id, mode, x: event.clientX, latest: cues };
  };
  const move = (event: React.PointerEvent<HTMLElement>, cue: EditableSubtitle) => {
    const active = drag.current;
    if (!active || active.id !== cue.id || !track.current || Math.abs(active.x - event.clientX) < 2 && active.latest === cues) return;
    const start = active.mode === 'end' ? cue.end : cue.start;
    const delta = (event.clientX - active.x) * total / track.current.getBoundingClientRect().width;
    active.latest = editTiming(cues, cue.id, active.mode, start + delta, total, time);
    setDraft(active.latest);
  };
  const end = (event: React.PointerEvent<HTMLElement>) => {
    const active = drag.current;
    if (active && active.latest !== cues) {
      event.preventDefault();
      onSelect(active.id, false, false);
      onChange(active.latest);
    }
    drag.current = null;
    setDraft(null);
  };
  const keyboard = (event: React.KeyboardEvent, cue: EditableSubtitle, mode: 'start' | 'end' | 'move') => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const delta = (event.shiftKey ? 0.1 : 0.01) * (event.key === 'ArrowLeft' ? -1 : 1);
    onChange(editTiming(cues, cue.id, mode, (mode === 'end' ? cue.end : cue.start) + delta, total));
  };
  const cancel = () => { drag.current = null; setDraft(null); };
  return <section aria-label="Timeline de legendas" className="space-y-2 rounded-xl border border-lauda-line bg-lauda-paper p-3">
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <button className={buttonClass} aria-label="Diminuir zoom da timeline" onClick={() => setZoom(value => Math.max(1, value / 2))}>−</button>
      <button className={buttonClass} aria-label="Aumentar zoom da timeline" onClick={() => setZoom(value => Math.min(64, value * 2))}>+</button>
      <button className={buttonClass} onClick={() => { setZoom(1); scroll.current?.scrollTo(0, 0); }}>Ajustar ao vídeo</button>
      <span>CPS altos, menos de 0,8 s ou mais de 6 s recebem alertas.</span>
    </div>
    <div ref={scroll} className="overflow-x-auto rounded border border-lauda-line">
      <div ref={track} className="relative min-w-full bg-lauda-surface" style={{ width: `${zoom * 100}%` }}>
        <div className="relative h-9 cursor-ew-resize border-b border-lauda-line text-[10px]" aria-label="Régua temporal"
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            rulerDrag.current = secondsAt(event.clientX);
            if (!event.shiftKey) onSeek(rulerDrag.current);
          }} onPointerMove={event => {
            if (rulerDrag.current !== null && !event.shiftKey) onSeek(secondsAt(event.clientX));
          }} onPointerUp={event => {
            if (event.shiftKey && rulerDrag.current !== null) onSelectRange(rulerDrag.current, secondsAt(event.clientX));
            rulerDrag.current = null;
          }} onPointerCancel={() => { rulerDrag.current = null; }}>
          {Array.from({ length: Math.min(8 * zoom, 256) }, (_, i) => (
            <span key={i} className="pointer-events-none absolute bottom-0 border-l border-lauda-line px-1" style={{ left: `${i * 100 / Math.min(8 * zoom, 256)}%` }}>{formatMediaClock(total * i / Math.min(8 * zoom, 256))}</span>
          ))}
        </div>
        <div className="relative h-20" aria-label="Faixa de legendas">
          {(draft || cues).map((cue, index) => {
            const original = cues[index];
            const rate = readingRate(cue);
            const warning = rate > 20 || cue.end - cue.start < 0.8 || cue.end - cue.start > 6;
            const shade = Array.from(cue.speaker || '').reduce((sum, letter) => sum + letter.codePointAt(0)!, 0) % 360;
            return <div key={cue.id} data-cue-id={cue.id} className={`absolute top-3 flex h-12 min-w-0 touch-none rounded border ${selected.has(cue.id) ? 'z-10 ring-2 ring-lauda-accent' : ''}`} style={{ left: percent(cue.start), width: percent(cue.end - cue.start), background: warning ? rate > 24 ? '#ffd5d5' : '#ffecb6' : `hsl(${shade} 48% 88%)`, color: '#192334' }}>
              <button className="z-10 h-12 w-3 shrink-0 cursor-ew-resize border-r border-black/20" aria-label={`Ajustar início da legenda ${index + 1}`} onPointerDown={e => begin(e, original, 'start')} onPointerMove={e => move(e, original)} onPointerUp={end} onPointerCancel={cancel} onKeyDown={e => keyboard(e, original, 'start')} />
              <button className="min-w-0 flex-1 cursor-grab truncate text-left text-[10px]" aria-label={`Selecionar legenda ${index + 1}, ${cue.speaker || 'Sem falante'}, ${rate.toFixed(1)} CPS`} aria-pressed={selected.has(cue.id)} onPointerDown={e => begin(e, original, 'move')} onPointerMove={e => move(e, original)} onPointerUp={end} onPointerCancel={cancel} onKeyDown={e => keyboard(e, original, 'move')} onClick={e => { onSelect(cue.id, e.ctrlKey || e.metaKey, e.shiftKey); onSeek(cue.start); }} title={cue.text}>
                {cue.speaker || 'Fala'} · {rate.toFixed(1)} CPS{warning ? ' ⚠' : ''}
              </button>
              <button className="z-10 h-12 w-3 shrink-0 cursor-ew-resize border-l border-black/20" aria-label={`Ajustar fim da legenda ${index + 1}`} onPointerDown={e => begin(e, original, 'end')} onPointerMove={e => move(e, original)} onPointerUp={end} onPointerCancel={cancel} onKeyDown={e => keyboard(e, original, 'end')} />
            </div>;
          })}
        </div>
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 z-20 w-px bg-lauda-danger" style={{ left: percent(time) }} />
      </div>
    </div>
    <p className="text-[11px] text-lauda-inkSoft">Arraste a régua para posicionar o vídeo. Shift + arraste seleciona um intervalo. Nas legendas e alças, as setas ajustam o tempo.</p>
  </section>;
}
