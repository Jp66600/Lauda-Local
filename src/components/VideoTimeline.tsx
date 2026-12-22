import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { EditableSubtitle } from '../../electron/contracts';
import { buttonClass } from '../desktop';
import { formatVideoTime, hasReadingWarning, speakerColors } from './videoEditorModel';
import { Magnet, MousePointer2, Scissors, TextSelect, ChevronsRight, Film, AudioLines, Captions, Eye, LockKeyhole, Volume2, VolumeX } from 'lucide-react';
import { TimelineWaveform, type TimelineReferences } from './TimelineWaveform';

export interface TimelineTracks { videoVisible: boolean; subtitlesVisible: boolean; locked: boolean; muted: boolean }
export const DEFAULT_TRACKS: TimelineTracks = { videoVisible: true, subtitlesVisible: true, locked: false, muted: false };

const MIN_LENGTH = 0.025;
const SNAP_SECONDS = 0.12;
export const millisecond = (time: number) => Math.round(time * 1000) / 1000;
const NO_SPEAKER_COLOR = '#DFE4EC';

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
  disabled?: boolean;
  onSplit?(id: number, time: number): void;
  references?: TimelineReferences;
  tracks?: TimelineTracks;
  onTrackChange?(patch: Partial<TimelineTracks>): void;
}

export function VideoTimeline({ cues, duration, time, selected, onSelect, onSelectRange, onChange, onSeek, disabled = false, onSplit, references = {}, tracks = DEFAULT_TRACKS, onTrackChange }: Props) {
  const [zoom, setZoom] = useState(1);
  const [snap, setSnap] = useState(true);
  const [follow, setFollow] = useState(true);
  const [cursor, setCursor] = useState<'select' | 'cut' | 'range'>('select');
  const suppressClick = useRef(false);
  const zoomAnchor = useRef<{ seconds: number; x: number } | null>(null);
  const [draft, setDraft] = useState<EditableSubtitle[] | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; mode: 'start' | 'end' | 'move'; x: number; latest: EditableSubtitle[] } | null>(null);
  const rulerDrag = useRef<number | null>(null);
  const [visibleRange, setVisibleRange] = useState({ start: 0, end: 1 });
  const total = Math.max(duration, 0.1);
  useEffect(() => {
    const host = scroll.current;
    if (!host) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const width = track.current?.clientWidth || 1;
        const visible = Math.max(1, host.clientWidth - 156);
        setVisibleRange({ start: Math.max(0, (host.scrollLeft - visible) / width), end: Math.min(1, (host.scrollLeft + visible * 2) / width) });
      });
    };
    const observer = new ResizeObserver(update);
    observer.observe(host);
    host.addEventListener('scroll', update, { passive: true });
    update();
    return () => { cancelAnimationFrame(frame); observer.disconnect(); host.removeEventListener('scroll', update); };
  }, [zoom]);
  const colors = useMemo(() => speakerColors(cues), [cues]);
  const visibleCues = useMemo(() => (draft || cues).map((cue, index) => ({ cue, index }))
    .filter(({ cue }) => cue.end >= visibleRange.start * total && cue.start <= visibleRange.end * total), [draft, cues, visibleRange, total]);
  const changeZoom = (next: number) => {
    const host = scroll.current; const content = track.current;
    if (host && content) zoomAnchor.current = { seconds: time, x: Math.max(0, Math.min(host.clientWidth - 156, time / total * content.clientWidth - host.scrollLeft)) };
    setZoom(next);
  };
  useEffect(() => {
    const host = scroll.current; const content = track.current;
    if (!host || !content) return;
    const anchor = zoomAnchor.current;
    if (anchor) { host.scrollLeft = anchor.seconds / total * content.clientWidth - anchor.x; zoomAnchor.current = null; return; }
    const x = time / total * content.clientWidth;
    if (follow && !drag.current && (x < host.scrollLeft || x > host.scrollLeft + host.clientWidth - 16)) host.scrollLeft = x - host.clientWidth / 3;
  }, [time, zoom, follow, total]);
  useEffect(() => {
    const host = scroll.current;
    if (!host) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const next = Math.max(1, Math.min(64, zoom * (e.deltaY < 0 ? 2 : 0.5)));
      if (next === zoom) return;
      const x = e.clientX - host.getBoundingClientRect().left - 156;
      if (x < 0) return;
      zoomAnchor.current = { seconds: (host.scrollLeft + x) / (track.current?.clientWidth || 1) * total, x };
      setZoom(next);
    };
    host.addEventListener('wheel', wheel, { passive: false });
    return () => host.removeEventListener('wheel', wheel);
  }, [total, zoom]);
  const secondsAt = (x: number) => {
    const rect = track.current!.getBoundingClientRect();
    return Math.max(0, Math.min(total, (x - rect.left) * total / rect.width));
  };
  const percent = (seconds: number) => `${seconds * 100 / total}%`;
  const begin = (event: React.PointerEvent<HTMLElement>, cue: EditableSubtitle, mode: 'start' | 'end' | 'move') => {
    if (disabled || tracks.locked || cursor !== 'select' || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.stopPropagation();
    suppressClick.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: cue.id, mode, x: event.clientX, latest: cues };
  };
  const move = (event: React.PointerEvent<HTMLElement>, cue: EditableSubtitle) => {
    const active = drag.current;
    if (!active || active.id !== cue.id || !track.current || Math.abs(active.x - event.clientX) < 2 && active.latest === cues) return;
    const start = active.mode === 'end' ? cue.end : cue.start;
    const delta = (event.clientX - active.x) * total / track.current.getBoundingClientRect().width;
    active.latest = editTiming(cues, cue.id, active.mode, start + delta, total, snap ? time : undefined);
    setDraft(active.latest);
  };
  const end = (event: React.PointerEvent<HTMLElement>) => {
    const active = drag.current;
    if (active && active.latest !== cues) {
      event.preventDefault();
      suppressClick.current = active.mode === 'move';
      onSelect(active.id, false, false);
      onChange(active.latest);
    }
    drag.current = null;
    setDraft(null);
  };
  const keyboard = (event: React.KeyboardEvent, cue: EditableSubtitle, mode: 'start' | 'end' | 'move') => {
    if (disabled || tracks.locked || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const delta = (event.shiftKey ? 0.1 : 0.01) * (event.key === 'ArrowLeft' ? -1 : 1);
    onChange(editTiming(cues, cue.id, mode, (mode === 'end' ? cue.end : cue.start) + delta, total));
  };
  const cancel = () => { drag.current = null; setDraft(null); };
  const scrub = {
    role: 'slider', tabIndex: 0, 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': time,
    'aria-valuetext': formatVideoTime(time),
    onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const target = event.key === 'Home' ? 0 : event.key === 'End' ? total : time + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1 : .04);
      onSeek(Math.max(0, Math.min(total, target)));
    },
    onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      rulerDrag.current = secondsAt(event.clientX);
      onSeek(rulerDrag.current);
    },
    onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => { if (rulerDrag.current !== null) onSeek(secondsAt(event.clientX)); },
    onPointerUp: () => { rulerDrag.current = null; },
    onPointerCancel: () => { rulerDrag.current = null; },
  };
  const toggle = (label: string, active: boolean, patch: Partial<TimelineTracks>, Icon: typeof Eye) => <button type="button" className="timeline-track-toggle" aria-label={label} title={label} aria-pressed={active} onClick={() => onTrackChange?.(patch)}><Icon size={13} aria-hidden="true" /></button>;
  return <section aria-label="Timeline de legendas" className="video-timeline video-panel">
    <div className="video-panel-heading"><h3>Timeline · Vídeo, áudio e legendas</h3><span className="text-lauda-inkSoft">{cues.length} legendas · Alertas CPS e duração</span></div>
    <div ref={scroll} className="video-timeline-scroll">
      <div className="timeline-grid" style={{ width: `calc((100% - 156px) * ${zoom} + 156px)` }}>
      <div className="timeline-headers" aria-label="Cabeçalhos de faixa">
        <div className="timeline-ruler-header">Faixas</div>
        <div className="timeline-track-header is-video"><span><Film size={13} aria-hidden="true" />1 · Vídeo</span>{toggle('Exibir vídeo na prévia', tracks.videoVisible, { videoVisible: !tracks.videoVisible }, Eye)}</div>
        <div className="timeline-track-header is-audio"><span><AudioLines size={13} aria-hidden="true" />2 · Áudio</span>{toggle('Silenciar áudio da prévia', tracks.muted, { muted: !tracks.muted }, tracks.muted ? VolumeX : Volume2)}</div>
        <div className="timeline-track-header is-subtitles"><span><Captions size={13} aria-hidden="true" />3 · Legendas</span><div>{toggle('Exibir legendas na prévia', tracks.subtitlesVisible, { subtitlesVisible: !tracks.subtitlesVisible }, Eye)}{toggle('Bloquear edição de legendas', tracks.locked, { locked: !tracks.locked }, LockKeyhole)}</div></div>
      </div>
      <div ref={track} className="relative min-w-0 bg-lauda-surface">
        <div className="relative h-9 cursor-ew-resize border-b border-lauda-line text-[10px]" aria-label="Régua temporal"
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            rulerDrag.current = secondsAt(event.clientX);
            if (!event.shiftKey && cursor !== 'range') onSeek(rulerDrag.current);
          }} onPointerMove={event => {
            if (rulerDrag.current !== null && !event.shiftKey && cursor !== 'range') onSeek(secondsAt(event.clientX));
          }} onPointerUp={event => {
            if ((event.shiftKey || cursor === 'range') && rulerDrag.current !== null) onSelectRange(rulerDrag.current, secondsAt(event.clientX));
            rulerDrag.current = null;
          }} onPointerCancel={() => { rulerDrag.current = null; }}>
          {Array.from({ length: Math.min(8 * zoom, 256) }, (_, i) => (
            <span key={i} className="pointer-events-none absolute bottom-0 border-l border-lauda-line px-1" style={{ left: `${i * 100 / Math.min(8 * zoom, 256)}%` }}>{formatVideoTime(total * i / Math.min(8 * zoom, 256))}</span>
          ))}
        </div>
        <div className="timeline-media-track timeline-video-track" aria-label="Faixa de vídeo" {...scrub}>
          {references.thumbnails?.map(frame => <img key={frame.time} src={frame.url} alt={`Quadro em ${formatVideoTime(frame.time)}`} loading="lazy" draggable={false} style={{ left: percent(frame.time), width: percent((references.duration || total) / 12) }} />)}
          {!references.thumbnails?.length && <span role="status">{references.thumbnailStatus || 'Vídeo original'}</span>}
        </div>
        <div className="timeline-media-track timeline-audio-track" aria-label="Faixa de áudio" {...scrub}>
          {references.peaks?.length ? <TimelineWaveform peaks={references.peaks} zoom={zoom} host={scroll} track={track} duration={total} mediaDuration={references.duration || total} /> : <span role="status">{references.hasAudio === false ? 'Vídeo sem áudio' : references.waveformStatus || 'Forma de onda indisponível'}</span>}
        </div>
        <div className="relative h-20" aria-label="Faixa de legendas">
          {visibleCues.map(({ cue, index }) => {
            const original = cues[index];
            const rate = readingRate(cue);
            const warning = hasReadingWarning(cue);
            const alert = !warning ? undefined : rate > (cue.subtitle_preferences?.target_cps ?? 20) * 1.2 ? '#B3261E' : '#B26A00';
            return <div key={cue.id} data-cue-id={cue.id} className={`absolute top-3 flex h-12 min-w-0 touch-none rounded border ${selected.has(cue.id) ? 'z-10 ring-2 ring-lauda-accent' : ''}`} style={{ left: percent(cue.start), width: percent(cue.end - cue.start), background: colors.get(cue.speaker || '') || NO_SPEAKER_COLOR, borderBottom: alert ? `5px solid ${alert}` : undefined, color: '#192334' }}>
              <button disabled={disabled || tracks.locked} className="z-10 h-12 w-3 shrink-0 cursor-ew-resize border-r border-black/20" aria-label={`Ajustar início da legenda ${index + 1}`} onPointerDown={e => begin(e, original, 'start')} onPointerMove={e => move(e, original)} onPointerUp={end} onPointerCancel={cancel} onKeyDown={e => keyboard(e, original, 'start')} />
              <button className="min-w-0 flex-1 cursor-grab truncate text-left text-[10px]" aria-label={`Selecionar legenda ${index + 1}, ${cue.speaker || 'Sem falante'}, ${rate.toFixed(1)} CPS`} aria-pressed={selected.has(cue.id)} onPointerDown={e => begin(e, original, 'move')} onPointerMove={e => move(e, original)} onPointerUp={end} onPointerCancel={cancel} onKeyDown={e => keyboard(e, original, 'move')} onClick={e => { if (suppressClick.current) { suppressClick.current = false; return; } if (cursor === 'cut') { if (!disabled && !tracks.locked) onSplit?.(cue.id, e.detail === 0 ? time : secondsAt(e.clientX)); return; } onSelect(cue.id, e.ctrlKey || e.metaKey, e.shiftKey); onSeek(cue.start); }} title={cue.text}>
                {cue.speaker || 'Fala'} · {rate.toFixed(1)} CPS{warning ? ' ⚠' : ''}
              </button>
              <button disabled={disabled || tracks.locked} className="z-10 h-12 w-3 shrink-0 cursor-ew-resize border-l border-black/20" aria-label={`Ajustar fim da legenda ${index + 1}`} onPointerDown={e => begin(e, original, 'end')} onPointerMove={e => move(e, original)} onPointerUp={end} onPointerCancel={cancel} onKeyDown={e => keyboard(e, original, 'end')} />
            </div>;
          })}
        </div>
        <div data-testid="timeline-playhead" aria-hidden="true" className="pointer-events-none absolute inset-y-0 z-20 w-px bg-lauda-danger" style={{ left: percent(time) }} />
      </div>
      </div>
    </div>
    <div className="video-timeline-toolbar" aria-label="Ferramentas da timeline">
      <div className="flex items-center gap-1" role="group" aria-label="Modo do cursor">
        {([['select', 'Seleção normal', MousePointer2], ['cut', 'Corte na agulha', Scissors], ['range', 'Seleção de intervalo', TextSelect]] as const).map(([mode, label, Icon]) => <button key={mode} className={buttonClass} aria-label={label} title={label} aria-pressed={cursor === mode} onClick={() => setCursor(mode)}><Icon size={14} aria-hidden="true" /></button>)}
      </div>
      <button className={buttonClass} aria-label="Snap magnético" title="Snap magnético" aria-pressed={snap} onClick={() => setSnap(value => !value)}><Magnet size={14} aria-hidden="true" /></button>
      <button className={buttonClass} aria-label="Auto-scroll da timeline" title="Auto-scroll acompanha a agulha" aria-pressed={follow} onClick={() => setFollow(value => !value)}><ChevronsRight size={14} aria-hidden="true" /></button>
      <button className={buttonClass} aria-label="Diminuir zoom da timeline" onClick={() => changeZoom(Math.max(1, zoom / 2))}>−</button>
      <input type="range" aria-label="Zoom da timeline" min={1} max={64} step={1} value={zoom} onChange={e => changeZoom(Number(e.target.value))} />
      <button className={buttonClass} aria-label="Aumentar zoom da timeline" onClick={() => changeZoom(Math.min(64, zoom * 2))}>+</button>
      <button className={buttonClass} onClick={() => { zoomAnchor.current = { seconds: 0, x: 0 }; setZoom(1); scroll.current?.scrollTo(0, 0); }}>Ajustar ao vídeo</button>
      <span className="text-lauda-inkSoft">{zoom}× · Ctrl + roda: zoom</span>
      <output aria-label="Timecode da timeline" className="video-timecode ml-auto">{formatVideoTime(time)}</output>
    </div>
    <p className="video-timeline-help">Régua: posicionar · Shift + arraste: intervalo · Setas: ajustar timing · S: dividir · Delete: excluir</p>
  </section>;
}
