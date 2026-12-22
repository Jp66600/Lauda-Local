import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { EditableSubtitle, JobOptions, OutputDataSummary, OutputWork, VideoClipRequest, VideoSubtitleStyle } from '../../electron/contracts';
import { DEFAULT_VIDEO_STYLE } from '../../electron/video-style';
import { api, buttonClass, cardClass, defaults, fieldClass, primaryClass, useDesktop } from '../desktop';
import { shouldHandleGlobalPlayShortcut } from '../components/mediaSyncModel';
import { useMediaSyncPlayer } from '../components/MediaSyncPlayer';
import { DEFAULT_TRACKS, editTiming, millisecond, readingRate, VideoTimeline } from '../components/VideoTimeline';
import type { TimelineReferences } from '../components/TimelineWaveform';
import { VideoClipDialog, type VideoClipOptions } from '../components/VideoClipDialog';
import { MediaFileName } from '../components/MediaFileName';
import { VideoDockDivider } from '../components/VideoDockDivider';
import { SpeakerSubtitlePreferences } from '../components/SpeakerSubtitlePreferences';
import { VideoExplorer } from '../components/VideoExplorer';
import { cueStyleFromPreset, formatVideoTime, splitSubtitleForDisplay, hasReadingWarning } from '../components/videoEditorModel';
import { SkipBack, SkipForward, Play, Pause, Square, Undo2, Redo2, Repeat2 } from 'lucide-react';

const STYLE_TEXT = [
  ['font_family', 'Família da fonte'], ['font_size', 'Tamanho da fonte', 12, 140],
  ['text_color', 'Cor do texto'], ['bg_color', 'Cor do fundo'], ['bg_opacity', 'Opacidade do fundo', 0, 100],
  ['outline_color', 'Cor do contorno'], ['outline_width', 'Largura do contorno', 0, 12],
  ['shadow_color', 'Cor da sombra'], ['shadow_depth', 'Profundidade da sombra', 0, 12],
  ['margin_x_pct', 'Margem horizontal', 1, 45], ['margin_y_pct', 'Margem vertical', 1, 45],
] as const;
const STYLE_FLAGS = [['bold', 'Negrito'], ['italic', 'Itálico'], ['show_speaker', 'Exibir falante']] as const;
const VIDEO_EXT = /\.(mp4|mkv|mov|avi|webm|m4v|wmv|mpeg|mpg|ts|mts|3gp|flv)$/i;

function loadDraft(summary: OutputDataSummary): EditableSubtitle[] {
  return summary.segments.filter(c => c.text.trim()).sort((a, b) => a.start - b.start).map((cue, index) => ({
    id: cue.id ?? index, start: millisecond(cue.start), end: millisecond(cue.end), text: cue.text,
    speaker: cue.speaker ?? null, style_override: cue.style_override ?? {},
    ...(cue.subtitle_preferences ? { subtitle_preferences: { ...cue.subtitle_preferences } } : {}),
  }));
}

export function VideoEditorPage({ onDirtyChange }: { onDirtyChange(dirty: boolean): void }) {
  const desktop = useDesktop();
  const initialPath = desktop.requestedResult?.page === 'video' ? desktop.requestedResult.dataPath : undefined;
  const output = (initialPath && desktop.requestedResult?.outputDir) || desktop.outputDir;
  const [works, setWorks] = useState<OutputWork[]>([]);
  const [path, setPath] = useState(initialPath || '');
  const [source, setSource] = useState<OutputDataSummary | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!output) return;
    let cancelled = false;
    void api().getOutputWorks(output, { scanKey: 'video-editor' }).then(result => { if (!cancelled) setWorks(result); }).catch(desktop.error);
    return () => { cancelled = true; void api().cancelOutputFiles?.('video-editor').catch(() => {}); };
  }, [output]);
  useEffect(() => {
    setSource(null); setMessage('');
    if (!path) return;
    let cancelled = false;
    void api().readOutputSummary?.(path, { editor: true, includeWords: true }).then(summary => {
      if (cancelled) return;
      if (!summary?.revision) setMessage('Não foi possível ler os dados deste trabalho.');
      else if (!summary.isVideo && !VIDEO_EXT.test(summary.mediaPath || '')) setMessage('Escolha um trabalho cuja mídia original seja um vídeo.');
      else setSource(summary);
    }).catch(error => { if (!cancelled) setMessage(String(error)); });
    return () => { cancelled = true; };
  }, [path]);
  if (source) return <VideoWorkspace key={path} dataPath={path} output={works.find(work => work.dataPath === path)?.history?.output_dir || output} source={source} onDirtyChange={onDirtyChange} works={works} onOpen={setPath} />;
  return <section className={cardClass}>
    <h3 className="text-sm font-semibold">Selecione um trabalho com vídeo</h3>
    <select aria-label="Trabalho para editar" className={fieldClass} value={path} onChange={event => setPath(event.target.value)}>
      <option value="">Escolher trabalho</option>
      {initialPath && !works.some(work => work.dataPath === initialPath) && <option value={initialPath}>Vídeo selecionado</option>}
      {works.filter(work => work.dataPath).map(work => <option key={work.id} value={work.dataPath}>{work.title}</option>)}
    </select>
    {path && <p role="status" className="text-sm">{message || 'Carregando trabalho...'}</p>}
    <button className={buttonClass} onClick={() => desktop.navigate?.('results')}>Abrir Resultados</button>
  </section>;
}

function VideoWorkspace({ dataPath, output, source, onDirtyChange, works, onOpen }: { dataPath: string; output: string; source: OutputDataSummary; onDirtyChange(dirty: boolean): void; works: OutputWork[]; onOpen(path: string): void }) {
  const desktop = useDesktop();
  const [saved, setSaved] = useState(source);
  const [baseline, setBaseline] = useState(() => loadDraft(source));
  const [history, setHistory] = useState<{ past: EditableSubtitle[][]; cues: EditableSubtitle[]; future: EditableSubtitle[][] }>(() => ({ past: [], cues: loadDraft(source), future: [] }));
  const [selection, setSelection] = useState(new Set<number>());
  const [speaker, setSpeaker] = useState('');
  const [speakerFilter, setSpeakerFilter] = useState('*');
  const [status, setStatus] = useState('');
  const [clipPath, setClipPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [size, setSize] = useState({ width: 16, height: 9 });
  const [preview, setPreview] = useState('');
  const [format, setFormat] = useState<'mp4' | 'mkv'>('mp4');
  const [dock, setDock] = useState({ left: 21, right: 27, bottom: 30 });
  const [loop, setLoop] = useState(false);
  const [tracks, setTracks] = useState(DEFAULT_TRACKS);
  const [references, setReferences] = useState<TimelineReferences>({});
  useEffect(() => {
    let cancelled = false;
    const ids = ['waveform', 'thumbnails'].map(kind => `${kind}-${crypto.randomUUID()}`);
    setReferences({ waveformStatus: 'Preparando forma de onda…', thumbnailStatus: 'Preparando miniaturas…' });
    for (const [index, kind] of ['waveform', 'thumbnails'].entries()) {
      void api().videoAction({ op: 'timeline-data', request_id: ids[index], data_path: dataPath, kind }).then(result => {
        if (cancelled) return;
        if (!result.ok) throw new Error('Referência indisponível.');
        setReferences(old => ({ ...old, ...result }));
      }).catch(() => {
        if (!cancelled) setReferences(old => ({ ...old, [kind === 'waveform' ? 'waveformStatus' : 'thumbnailStatus']: kind === 'waveform' ? 'Forma de onda indisponível. Reabra o trabalho para tentar novamente.' : 'Vídeo original · miniaturas indisponíveis' }));
      });
    }
    return () => { cancelled = true; ids.forEach(request_id => { void api().videoAction({ op: 'cancel-timeline', request_id }).catch(() => {}); }); };
  }, [dataPath]);
  const pendingPath = useRef('');
  const discard = useRef<HTMLDialogElement>(null);
  const anchor = useRef<number | undefined>();
  const nextId = useRef(source.segments.reduce((id, cue) => Math.max(id, (cue.id ?? -1) + 1), source.segments.length));
  const player = useMediaSyncPlayer({ dataPath, mediaAvailable: saved.mediaAvailable });
  const { cues } = history;
  const dirty = useMemo(() => JSON.stringify(cues) !== JSON.stringify(baseline), [cues, baseline]);
  const active = cues.find(cue => cue.start <= player.currentTime && player.currentTime < cue.end);
  const originalSegments = useMemo(() => new Map(saved.segments.map((cue, index) => [cue.id ?? index, cue])), [saved]);
  const displayCues = useMemo(() => cues.flatMap(cue => {
    const original = originalSegments.get(cue.id);
    const words = original && original.start === cue.start && original.end === cue.end && original.text === cue.text ? original.words : [];
    return splitSubtitleForDisplay(cue, words);
  }), [cues, originalSegments]);
  const displayCue = displayCues.find(cue => cue.start <= player.currentTime && player.currentTime < cue.end);
  const selected = cues.filter(cue => selection.has(cue.id));
  const first = selected[0];
  const last = selected.at(-1);
  const contiguous = first && last && cues.indexOf(last) - cues.indexOf(first) + 1 === selected.length;
  const base = saved.videoStyle || DEFAULT_VIDEO_STYLE;
  const style = { ...base, ...active?.style_override };
  const duration = player.duration || saved.duration || cues.at(-1)?.end || 0;
  const disabled = tracks.locked || busy || !!desktop.task || desktop.queue.running || !!desktop.queue.activeId;
  const speakers = [...new Set(cues.map(cue => cue.speaker || ''))];
  useEffect(() => { setSpeaker(first?.speaker || ''); }, [first?.id, first?.speaker]);
  function reportVideoTime(media: HTMLVideoElement) {
    if (loop && !media.paused && first && last && (media.currentTime >= last.end || media.currentTime < first.start - 0.1)) media.currentTime = first.start;
    player.reportTime(media.currentTime);
  }
  useEffect(() => {
    if (!player.playing) return;
    let frame = 0;
    const tick = () => {
      const media = player.mediaRef.current;
      if (media) player.reportTime(media.currentTime);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [player.playing, player.reportTime]);
  function openWork(path: string) {
    if (path === dataPath) return;
    pendingPath.current = path;
    if (dirty) discard.current?.showModal(); else onOpen(path);
  }
  function removeSelection() { commit(cues.filter(c => !selection.has(c.id))); setSelection(new Set()); }
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  function commit(cues: EditableSubtitle[]) {
    setHistory(old => cues === old.cues ? old : { cues, past: [...old.past.slice(-49), old.cues], future: [] });
    setPreview('');
  }
  function undo() {
    setHistory(old => old.past.length ? { cues: old.past.at(-1)!, past: old.past.slice(0, -1), future: [old.cues, ...old.future] } : old);
    setPreview('');
  }
  function redo() {
    setHistory(old => old.future.length ? { cues: old.future[0], past: [...old.past, old.cues], future: old.future.slice(1) } : old);
    setPreview('');
  }
  const seek = (seconds: number) => { setPreview(''); player.seekTo(seconds, { autoplay: false }); };
  function jumpCue(direction: number) {
    const cue = direction < 0 ? [...cues].reverse().find(c => c.start < player.currentTime - 0.02) : cues.find(c => c.start > player.currentTime + 0.02);
    if (cue) seek(cue.start);
  }
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.defaultPrevented || document.querySelector('dialog[open]') || target?.closest('textarea,input:not([type=range]),select,[contenteditable=true]')) return;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === 'z') { event.preventDefault(); if (!disabled) event.shiftKey ? redo() : undo(); return; }
      if ((event.ctrlKey || event.metaKey) && key === 'y') { event.preventDefault(); if (!disabled) redo(); return; }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (key === 's' && !disabled && selected.length === 1) { split(); event.preventDefault(); return; }
      if (key === 'delete' && !disabled && selected.length) { removeSelection(); event.preventDefault(); return; }
      if (!shouldHandleGlobalPlayShortcut(target, false)) return;
      if (key === ' ' || key === 'k') player.togglePlay();
      else if (key === 'j' || key === 'arrowleft') player.skipBy(-1);
      else if (key === 'l' || key === 'arrowright') player.skipBy(1);
      else if (key === 'arrowup') jumpCue(-1);
      else if (key === 'arrowdown') jumpCue(1);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [cues, player.currentTime, player.togglePlay, player.skipBy, disabled, selection]);

  function select(id: number, extend: boolean, range: boolean) {
    const previous = cues.findIndex(c => c.id === anchor.current);
    if (range && previous >= 0) {
      const index = cues.findIndex(c => c.id === id);
      setSelection(new Set(cues.slice(Math.min(previous, index), Math.max(previous, index) + 1).map(c => c.id)));
    } else {
      setSelection(old => {
        const next = new Set(extend ? old : []);
        if (extend && next.has(id)) next.delete(id); else next.add(id);
        return next;
      });
      anchor.current = id;
    }
  }
  function apply(patch: Partial<EditableSubtitle>) {
    commit(cues.map(cue => selection.has(cue.id) ? { ...cue, ...patch } : cue));
  }
  function setStyle<K extends keyof VideoSubtitleStyle>(key: K, value: VideoSubtitleStyle[K]) {
    commit(cues.map(cue => selection.has(cue.id) ? { ...cue, style_override: { ...cue.style_override, [key]: value } } : cue));
  }
  function split(cue = first, at = player.currentTime) {
    if (!cue) return;
    const first = cue;
    const time = millisecond(at);
    const words = first.text.trim().split(/\s+/);
    if (time - first.start < 0.025 || first.end - time < 0.025 || words.length < 2) { setStatus('Posicione a agulha dentro de uma legenda com pelo menos duas palavras.'); return; }
    const cut = Math.max(1, Math.min(words.length - 1, Math.round(words.length * (time - first.start) / (first.end - first.start))));
    const right = { ...first, id: nextId.current++, start: time, text: words.slice(cut).join(' ') };
    commit(cues.flatMap(c => c.id === first.id ? [{ ...first, end: time, text: words.slice(0, cut).join(' ') }, right] : [c]));
    setSelection(new Set([first.id, right.id]));
  }
  function join() {
    const [left, right] = selected;
    if (!left || !right || selected.length !== 2 || cues.indexOf(right) - cues.indexOf(left) !== 1) { setStatus('Selecione duas legendas adjacentes para unir.'); return; }
    commit(cues.filter(c => c.id !== right.id).map(c => c.id === left.id ? { ...left, end: right.end, text: `${left.text} ${right.text}` } : c));
    setSelection(new Set([left.id]));
  }
  function insert() {
    const start = millisecond(player.currentTime);
    const right = cues.find(cue => cue.start > start)?.start ?? duration;
    const end = millisecond(Math.min(right, start + 2));
    if (end - start < 0.025 || active) { setStatus('Posicione a agulha em um espaço livre da timeline.'); return; }
    const id = nextId.current++;
    commit([...cues, { id, start, end, text: '', speaker: null, style_override: {} }].sort((a, b) => a.start - b.start));
    setSelection(new Set([id])); anchor.current = id;
  }
  async function save() {
    const result = await desktop.runTask('edit-transcript', { data_path: dataPath, subtitle_cues: cues, expected_revision: saved.revision, include_vtt: true });
    if (!result.ok) throw new Error(String(result.error || result.message || 'Falha ao salvar.'));
    const refreshed = await api().readOutputSummary?.(dataPath, { editor: true, includeWords: true });
    if (!refreshed?.revision) throw new Error('Salvo no disco. Reabra o trabalho para continuar editando.');
    const clean = loadDraft(refreshed);
    setSaved(refreshed); setBaseline(clean);
    setHistory(old => ({ ...old, cues: clean }));
    desktop.notify('Legendas salvas e saídas regeneradas.');
    return refreshed;
  }
  async function exportVideo() {
    const summary = dirty ? await save() : saved;
    const previous = summary.videoPlanEntries?.find(entry => entry.format === format);
    await api().enqueueJobs([{ ...defaults.options, ...desktop.prefs.options, input_path: dataPath, output_dir: output, postprocess_from: dataPath, retry_video: true, retry_outputs: false, auto_title: false, move_original: false, video_style: summary.videoStyle, output_plan: [previous ?? { content: 'video', format, options: { density: summary.subtitleDensity || 'equilibrada', profile: 'auto' } }] } as JobOptions]);
    await api().startQueue();
    desktop.notify('Exportação de vídeo iniciada na fila.');
  }
  async function exportClip(options: VideoClipOptions) {
    setClipPath('');
    const request: VideoClipRequest = {
      ...options,
      data_path: dataPath,
      subtitle_cues: selected,
      video_style: base,
      density: saved.subtitleDensity,
    };
    const result = await desktop.runTask('export-video-clip', { ...request });
    if (result.cancelled) {
      desktop.notify('Exportação do clipe cancelada.');
      return;
    }
    if (!result.ok || typeof result.path !== 'string') throw new Error(result.error || 'Falha ao exportar o clipe.');
    setClipPath(result.path);
    desktop.notify('Clipe exportado.');
  }
  async function exactPreview() {
    if (!displayCue || !tracks.subtitlesVisible) return;
    player.pause();
    const response = await api().videoAction({ op: 'editor-frame', data_path: dataPath, frame_seconds: player.currentTime, cue_start: displayCue.start, cue_end: displayCue.end, sample_text: displayCue.text, sample_speaker: displayCue.speaker, style: { ...style, min_font_size: Math.min(style.font_size, style.min_font_size) }, output_format: format });
    if (!response.preview_png) throw new Error(response.error || 'O FFmpeg não gerou a prévia deste quadro.');
    setPreview(String(response.preview_png));
  }
  const attempt = (action: () => Promise<unknown>) => {
    setBusy(true); setStatus('');
    void action().catch(error => setStatus(error instanceof Error ? error.message : String(error))).finally(() => setBusy(false));
  };

  const overlay: React.CSSProperties = {
    color: style.text_color, fontFamily: style.font_family, fontWeight: style.bold ? 700 : 400,
    fontStyle: style.italic ? 'italic' : 'normal', textAlign: style.alignment,
    fontSize: `${style.font_size * Math.min(1, size.height / size.width) / 10.8}cqw`,
    backgroundColor: `${style.bg_color}${Math.round(style.bg_opacity * 2.55).toString(16).padStart(2, '0')}`,
    WebkitTextStroke: `${style.outline_width / 10}cqw ${style.outline_color}`,
    textShadow: `${style.shadow_depth / 10}cqw ${style.shadow_depth / 10}cqw ${style.shadow_depth / 10}cqw ${style.shadow_color}`,
    paintOrder: 'stroke fill', overflowWrap: 'anywhere',
  };
  const effective = { ...base, ...first?.style_override };
  const inherited = (key: keyof VideoSubtitleStyle) => selected.every(c => c.style_override[key] === undefined) ? ' · herdado' : selected.every(c => c.style_override[key] === first?.style_override[key]) ? ' · personalizado' : ' · misto';
  const transport = (label: string, action: () => void, icon: React.ReactNode) => <button type="button" className={buttonClass} aria-label={label} title={label} onClick={action}>{icon}<span className="sr-only">{label}</span></button>;
  const clipEligible = contiguous && saved.mediaAvailable && selected.every(cue => cue.text.trim());
  return <div className="video-workspace" data-testid="video-workspace" style={{ '--video-left': `${dock.left}%`, '--video-right': `${dock.right}%`, '--video-bottom': `${dock.bottom}%` } as React.CSSProperties}>
    <div className="video-session-bar">
      <div className="video-session-title"><span className="font-semibold"><MediaFileName name={saved.title || dataPath.split(/[\\/]/).at(-1)?.replace(/\.data\.json$/i, '') || ''} /></span><span className={dirty ? 'text-lauda-accentWarm' : 'text-lauda-inkSoft'}>{dirty ? '● alterações não salvas' : 'Salvo'}</span></div>
      <div className="video-session-actions">
        <button className={buttonClass} onClick={() => openWork('')}>Escolher outro trabalho</button>
        <button className={buttonClass} aria-label="Desfazer" title="Desfazer (Ctrl+Z)" disabled={!history.past.length || disabled} onClick={undo}><Undo2 size={14} aria-hidden="true" /><span>Desfazer</span></button>
        <button className={buttonClass} aria-label="Refazer" title="Refazer (Ctrl+Shift+Z)" disabled={!history.future.length || disabled} onClick={redo}><Redo2 size={14} aria-hidden="true" /><span>Refazer</span></button>
        {clipEligible && <fieldset disabled={disabled}><VideoClipDialog start={first.start} end={Math.max(...selected.map(c => c.end))} duration={duration} onExport={options => attempt(() => exportClip(options))} /></fieldset>}
        <button className={primaryClass} disabled={disabled || !dirty} onClick={() => attempt(save)}>Salvar e regerar saídas</button>
        <select aria-label="Formato de exportação" className={`${fieldClass} !w-auto`} value={format} onChange={e => setFormat(e.target.value as typeof format)}><option value="mp4">MP4</option><option value="mkv">MKV</option></select>
        <button className={buttonClass} disabled={disabled || !saved.mediaAvailable || cues.length === 0} onClick={() => attempt(exportVideo)}>Exportar vídeo legendado</button>
      </div>
    </div>
    {(status || clipPath) && <div className="video-status">{status && <p role="status">{status}</p>}{clipPath && <button className={buttonClass} onClick={() => { void api().revealPath(clipPath).catch(desktop.error); }}>Mostrar clipe na pasta</button>}</div>}
    <div className="video-docks">
      <VideoExplorer works={works} dataPath={dataPath} cues={cues} selected={selection} activeId={active?.id} disabled={disabled}
        onOpen={openWork} onSelect={(id, extend, range) => { select(id, extend, range); const cue = cues.find(c => c.id === id); if (cue) seek(cue.start); }}
        onSelectSpeaker={name => setSelection(new Set(cues.filter(c => (c.speaker || '') === name).map(c => c.id)))} onPreset={preset => apply({ style_override: cueStyleFromPreset(preset) })} />
      <VideoDockDivider label="Largura do explorador" value={dock.left} min={15} max={30} onChange={left => setDock(old => ({ ...old, left }))} />
      <section aria-label="Player do editor de vídeo" className="video-monitor video-panel">
        <div className="video-panel-heading"><h3>Prévia do vídeo</h3><button className={buttonClass} disabled={!active || busy || !saved.mediaAvailable || !tracks.subtitlesVisible} onClick={() => preview ? setPreview('') : attempt(exactPreview)}>{preview ? 'Voltar ao vídeo' : 'Prévia exata do quadro'}</button></div>
        <div className="video-monitor-stage">
          {player.streamInfo?.url && !player.streamError && <div className="video-monitor-frame" style={{ aspectRatio: `${size.width}/${size.height}`, width: `min(100cqw, ${100 * size.width / size.height}cqh)`, containerType: 'inline-size' }}>
            <video muted={tracks.muted} style={{ visibility: tracks.videoVisible ? "visible" : "hidden" }} ref={node => { player.mediaRef.current = node; }} className="absolute inset-0 h-full w-full" src={player.streamInfo.url} preload="metadata" aria-label="Vídeo original" onLoadedMetadata={event => {
              const { videoWidth, videoHeight } = event.currentTarget;
              if (videoWidth && videoHeight) setSize({ width: videoWidth, height: videoHeight });
              player.handleLoadedMetadata();
            }} onTimeUpdate={e => reportVideoTime(e.currentTarget)} onSeeked={e => player.reportTime(e.currentTarget.currentTime, true)} onPlay={() => { setPreview(''); player.setPlaying(true); }} onPause={() => player.setPlaying(false)} onEnded={() => { if (loop && first) player.seekTo(first.start, { autoplay: true }); else player.setPlaying(false); }} onError={player.handleMediaError} />
            {tracks.subtitlesVisible && !preview && displayCue && <div data-testid="video-editor-overlay" className="pointer-events-none absolute flex overflow-hidden" style={{ inset: `${style.margin_y_pct}% ${style.margin_x_pct}%`, alignItems: style.position === 'middle' ? 'center' : style.position === 'top' ? 'flex-start' : 'flex-end', justifyContent: style.alignment === 'center' ? 'center' : style.alignment === 'left' ? 'flex-start' : 'flex-end' }}><div className="max-w-full whitespace-pre-wrap rounded px-2 leading-tight" style={overlay}>{style.show_speaker && displayCue.speaker ? `[${displayCue.speaker}] ` : ''}{displayCue.text}</div></div>}
            {preview && <img className="absolute inset-0 h-full w-full object-contain" src={preview} alt="Prévia exata do quadro com libass" />}
          </div>}
          {(!player.streamInfo?.url || player.streamError) && <p role="status" className="p-3 text-sm text-white">{player.streamError || (saved.mediaAvailable ? 'Carregando vídeo…' : 'Mídia original indisponível.')}</p>}
        </div>
        <div className="video-transport" aria-label="Transporte do vídeo">
          <div className="video-transport-buttons">
            {transport('Início do vídeo', () => seek(0), <SkipBack size={15} aria-hidden="true" />)}
            {transport('Legenda anterior', () => jumpCue(-1), <SkipBack size={13} aria-hidden="true" />)}
            {transport('Voltar 1 segundo', () => player.skipBy(-1), '−1s')}
            {transport(player.playing ? 'Pausar' : 'Reproduzir', player.togglePlay, player.playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />)}
            {transport('Parar', () => { player.pause(); seek(0); }, <Square size={14} aria-hidden="true" />)}
            {transport('Avançar 1 segundo', () => player.skipBy(1), '+1s')}
            {transport('Próxima legenda', () => jumpCue(1), <SkipForward size={14} aria-hidden="true" />)}
            <button className={buttonClass} aria-label="Repetir seleção" aria-pressed={loop} disabled={!first} onClick={() => setLoop(value => !value)}><Repeat2 size={15} aria-hidden="true" /></button>
            <select aria-label="Velocidade do vídeo" className={`${fieldClass} !w-auto`} value={player.playbackRate} onChange={e => player.setPlaybackRate(Number(e.target.value))}>{[0.5, 1, 1.5, 2].map(rate => <option key={rate} value={rate}>{rate}×</option>)}</select>
          </div>
          <output className="video-timecode" aria-label="Timecode do vídeo">{formatVideoTime(player.currentTime)} / {formatVideoTime(duration)}</output>
          <input className="w-full" type="range" aria-label="Posição no vídeo" min={0} max={duration || 1} step={0.001} value={player.currentTime} onChange={e => { setPreview(''); seek(Number(e.target.value)); }} />
        </div>
      </section>
      <VideoDockDivider label="Largura do inspetor" value={dock.right} min={23} max={35} reverse onChange={right => setDock(old => ({ ...old, right }))} />
      <aside aria-label="Inspetor de legendas" className="video-inspector video-panel">
        <h3 className="video-panel-heading">{selected.length} selecionada(s)</h3>
        <label className="block">Selecionar falante<select className={fieldClass} value={speakerFilter} onChange={e => { setSpeakerFilter(e.target.value); setSelection(new Set(cues.filter(c => (c.speaker || '') === e.target.value).map(c => c.id))); }}><option value="*">Escolher falante</option>{speakers.map(name => <option key={name} value={name}>{name || 'Sem falante'}</option>)}</select></label>
        {first && selected.every(cue => cue.speaker === first.speaker) && <button type="button" className={`${buttonClass} mt-1`} disabled={disabled} onClick={() => document.getElementById('editor-person-words')?.focus()}>Tamanho de legenda por pessoa</button>}
        <div className="video-edit-actions">
          <button className={buttonClass} disabled={disabled} onClick={insert}>Inserir legenda</button><button className={buttonClass} disabled={selected.length !== 1 || disabled} onClick={() => split()}>Dividir na agulha</button><button className={buttonClass} disabled={selected.length !== 2 || disabled} onClick={join}>Unir legendas</button><button className={buttonClass} disabled={!selected.length || disabled} onClick={removeSelection}>Excluir seleção</button>
        </div>
        <fieldset disabled={disabled || !first} className="space-y-2">
          {selected.length > 1 && !contiguous && <p>Selecione legendas consecutivas para exportar um clipe.</p>}
          {first && selected.length === 1 && <>
            <label className="block">Texto<textarea className={fieldClass} rows={3} value={first.text} onChange={e => apply({ text: e.target.value })} /></label>
            {(['start','end'] as const).map(key => <label key={key} className="block">{key === 'start' ? 'Início (ms)' : 'Fim (ms)'}<input key={`${first.id}-${first[key]}`} type="number" min={0} step={1} className={fieldClass} defaultValue={Math.round(first[key] * 1000)} onBlur={e => { if (e.target.value !== '') { const next = editTiming(cues, first.id, key, Number(e.target.value) / 1000, duration); commit(next); e.target.value = String(Math.round((next.find(c => c.id === first.id) || first)[key] * 1000)); } }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>)}
            <label className="block">Duração (ms)<input key={`duration-${first.id}-${first.start}-${first.end}`} type="number" min={25} step={1} className={fieldClass} defaultValue={Math.round((first.end - first.start) * 1000)} onBlur={e => { if (e.target.value !== '') commit(editTiming(cues, first.id, 'end', first.start + Number(e.target.value) / 1000, duration)); }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>
            <p className={hasReadingWarning(first) ? 'text-lauda-accentWarm' : 'text-lauda-inkSoft'}>{readingRate(first).toFixed(1)} CPS · {(first.end - first.start).toFixed(3)} s</p>
          </>}
          <label className="block">Nome do falante<input className={fieldClass} value={speaker} onChange={e => setSpeaker(e.target.value)} maxLength={128} /></label>
          <div className="flex flex-wrap gap-2"><button className={buttonClass} onClick={() => apply({ speaker: speaker.trim() || null })}>Aplicar à seleção</button><button className={buttonClass} disabled={!first || !selected.every(c => c.speaker === first.speaker)} onClick={() => commit(cues.map(c => c.speaker === first?.speaker ? { ...c, speaker: speaker.trim() || null } : c))}>Renomear no vídeo</button></div>
          {first && selected.every(cue => cue.speaker === first.speaker) && <SpeakerSubtitlePreferences speaker={first.speaker} preferences={first.subtitle_preferences || {}} disabled={disabled} onApply={preferences => commit(cues.map(cue => cue.speaker === first.speaker ? { ...cue, subtitle_preferences: { ...preferences } } : cue))} />}
          <details open><summary className="cursor-pointer font-semibold">Estilo das legendas</summary><div className="space-y-2 pt-2">
            {STYLE_TEXT.map(([key,label,min,max]) => <div key={key} className="video-style-field"><label className="block" htmlFor={`inspector-${key}`}>{label}<span className="text-lauda-inkSoft">{inherited(key)}</span></label><div className="flex min-w-0 items-center gap-2">
              {min !== undefined && <input type="range" className="min-w-0 flex-1" aria-label={`${label} (controle deslizante)`} min={min} max={max} step={key === 'font_size' || key === 'bg_opacity' ? 1 : 0.5} value={effective[key]} onChange={e => setStyle(key, Number(e.target.value))} />}
              <input id={`inspector-${key}`} className={`${fieldClass} ${min !== undefined ? '!w-20' : ''}`} type={key.endsWith('_color') ? 'color' : min !== undefined ? 'number' : 'text'} min={min} max={max} step={min === undefined ? undefined : key === 'bg_opacity' ? 1 : 0.5} value={effective[key]} onChange={e => { if (min === undefined) setStyle(key, e.target.value); else if (e.target.value !== '' && Number(e.target.value) >= min && Number(e.target.value) <= max! && (key !== 'bg_opacity' || Number.isInteger(Number(e.target.value)))) setStyle(key, Number(e.target.value)); }} />
            </div></div>)}
            {STYLE_FLAGS.map(([key,label]) => <label key={key} className="flex items-center gap-2"><input type="checkbox" checked={effective[key]} onChange={e => setStyle(key, e.target.checked)} />{label}{inherited(key)}</label>)}
            <label className="block">Posição{inherited('position')}<select className={fieldClass} value={effective.position} onChange={e => setStyle('position', e.target.value as VideoSubtitleStyle['position'])}><option value="bottom">Inferior</option><option value="middle">Central</option><option value="top">Superior</option></select></label>
            <label className="block">Alinhamento{inherited('alignment')}<select className={fieldClass} value={effective.alignment} onChange={e => setStyle('alignment', e.target.value as VideoSubtitleStyle['alignment'])}><option value="left">Esquerda</option><option value="center">Centro</option><option value="right">Direita</option></select></label>
            <button className={buttonClass} onClick={() => apply({ style_override: {} })}>Restaurar estilo padrão do vídeo</button>
          </div></details>
        </fieldset>
      </aside>
    </div>
    <VideoDockDivider label="Altura da timeline" horizontal value={dock.bottom} min={23} max={45} reverse onChange={bottom => setDock(old => ({ ...old, bottom }))} />
    <VideoTimeline references={references} tracks={tracks} onTrackChange={patch => { setTracks(old => ({ ...old, ...patch })); setPreview(''); }} cues={cues} duration={duration} time={player.currentTime} selected={selection} disabled={disabled} onSplit={(id, time) => { const cue = cues.find(c => c.id === id); if (cue) { seek(time); split(cue, time); } }} onSelect={select} onSelectRange={(a,b) => setSelection(new Set(cues.filter(c => c.end > Math.min(a,b) && c.start < Math.max(a,b)).map(c => c.id)))} onChange={next => { if (!disabled) commit(next); }} onSeek={time => { setPreview(''); seek(time); }} />
    <dialog ref={discard} aria-label="Alterações não salvas" className={`${cardClass} text-lauda-ink`}><p>Descartar as alterações e escolher outro trabalho?</p><div className="flex gap-2"><button autoFocus className={buttonClass} onClick={() => discard.current?.close()}>Continuar editando</button><button className={primaryClass} onClick={() => { discard.current?.close(); onOpen(pendingPath.current); }}>Descartar e continuar</button></div></dialog>
  </div>;
}
