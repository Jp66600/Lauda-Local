import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { EditableSubtitle, JobOptions, OutputDataSummary, OutputWork, VideoClipRequest, VideoSubtitleStyle } from '../../electron/contracts';
import { DEFAULT_VIDEO_STYLE } from '../../electron/video-style';
import { api, buttonClass, cardClass, defaults, fieldClass, primaryClass, useDesktop } from '../desktop';
import { shouldHandleGlobalPlayShortcut, formatMediaClock } from '../components/mediaSyncModel';
import { useMediaSyncPlayer } from '../components/MediaSyncPlayer';
import { editTiming, millisecond, readingRate, VideoTimeline } from '../components/VideoTimeline';
import { VideoClipDialog, type VideoClipOptions } from '../components/VideoClipDialog';
import { MediaFileName } from '../components/MediaFileName';

const STYLE_TEXT = [
  ['font_family', 'Família da fonte'], ['font_size', 'Tamanho da fonte', 12, 140],
  ['text_color', 'Cor do texto'], ['bg_color', 'Cor do fundo'], ['bg_opacity', 'Opacidade do fundo', 0, 100],
  ['outline_color', 'Cor do contorno'], ['outline_width', 'Largura do contorno', 0, 12],
] as const;
const STYLE_FLAGS = [['bold', 'Negrito'], ['italic', 'Itálico'], ['show_speaker', 'Exibir falante']] as const;
const VIDEO_EXT = /\.(mp4|mkv|mov|avi|webm|m4v|wmv|mpeg|mpg|ts|mts|3gp|flv)$/i;

function loadDraft(summary: OutputDataSummary): EditableSubtitle[] {
  return summary.segments.filter(c => c.text.trim()).sort((a, b) => a.start - b.start).map((cue, index) => ({
    id: cue.id ?? index, start: millisecond(cue.start), end: millisecond(cue.end), text: cue.text,
    speaker: cue.speaker ?? null, style_override: cue.style_override ?? {},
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
    void api().readOutputSummary?.(path, { editor: true }).then(summary => {
      if (cancelled) return;
      if (!summary?.revision) setMessage('Não foi possível ler os dados deste trabalho.');
      else if (!summary.isVideo && !VIDEO_EXT.test(summary.mediaPath || '')) setMessage('Escolha um trabalho cuja mídia original seja um vídeo.');
      else setSource(summary);
    }).catch(error => { if (!cancelled) setMessage(String(error)); });
    return () => { cancelled = true; };
  }, [path]);
  if (source) return <VideoWorkspace key={path} dataPath={path} output={works.find(work => work.dataPath === path)?.history?.output_dir || output} source={source} onDirtyChange={onDirtyChange} onClose={() => setPath('')} />;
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

function VideoWorkspace({ dataPath, output, source, onDirtyChange, onClose }: { dataPath: string; output: string; source: OutputDataSummary; onDirtyChange(dirty: boolean): void; onClose(): void }) {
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
  const discard = useRef<HTMLDialogElement>(null);
  const anchor = useRef<number | undefined>();
  const nextId = useRef(source.segments.reduce((id, cue) => Math.max(id, (cue.id ?? -1) + 1), source.segments.length));
  const player = useMediaSyncPlayer({ dataPath, mediaAvailable: saved.mediaAvailable });
  const { cues } = history;
  const dirty = useMemo(() => JSON.stringify(cues) !== JSON.stringify(baseline), [cues, baseline]);
  const active = cues.find(cue => cue.start <= player.currentTime && player.currentTime < cue.end);
  const selected = cues.filter(cue => selection.has(cue.id));
  const first = selected[0];
  const last = selected.at(-1);
  const contiguous = first && last && cues.indexOf(last) - cues.indexOf(first) + 1 === selected.length;
  const base = saved.videoStyle || DEFAULT_VIDEO_STYLE;
  const style = { ...base, ...active?.style_override };
  const duration = player.duration || saved.duration || cues.at(-1)?.end || 0;
  const disabled = busy || !!desktop.task || desktop.queue.running || !!desktop.queue.activeId;
  const speakers = [...new Set(cues.map(cue => cue.speaker || ''))];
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
  const seek = (seconds: number) => player.seekTo(seconds, { autoplay: false });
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
      if (event.ctrlKey || event.metaKey || event.altKey || !shouldHandleGlobalPlayShortcut(target, false)) return;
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
  }, [cues, player.currentTime, player.togglePlay, player.skipBy, disabled]);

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
  function split() {
    if (!first) return;
    const time = millisecond(player.currentTime);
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
    select(id, false, false);
  }
  async function save() {
    const result = await desktop.runTask('edit-transcript', { data_path: dataPath, subtitle_cues: cues, expected_revision: saved.revision, include_vtt: true });
    if (!result.ok) throw new Error(String(result.error || result.message || 'Falha ao salvar.'));
    const refreshed = await api().readOutputSummary?.(dataPath, { editor: true });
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
    if (!active) return;
    player.pause();
    const response = await api().videoAction({ op: 'editor-frame', data_path: dataPath, frame_seconds: player.currentTime, cue_start: active.start, cue_end: active.end, sample_text: active.text, sample_speaker: active.speaker, style: { ...style, min_font_size: Math.min(style.font_size, style.min_font_size) }, output_format: format });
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
    paintOrder: 'stroke fill', overflowWrap: 'anywhere',
  };
  const effective = { ...base, ...first?.style_override };
  const inherited = (key: keyof VideoSubtitleStyle) => selected.every(c => c.style_override[key] === undefined) ? ' · herdado' : selected.every(c => c.style_override[key] === first?.style_override[key]) ? ' · personalizado' : ' · misto';
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-2">
      <button className={buttonClass} onClick={() => dirty ? discard.current?.showModal() : onClose()}>Escolher outro trabalho</button>
      <span className="mr-auto text-sm font-semibold">
        <MediaFileName name={saved.title || dataPath.split(/[\\/]/).at(-1)?.replace(/\.data\.json$/i, '') || ''} />
        {dirty && ' · alterações não salvas'}
      </span>
      <button className={primaryClass} disabled={disabled || !dirty} onClick={() => attempt(save)}>Salvar e regerar saídas</button>
      <select aria-label="Formato de exportação" className={`${fieldClass} !w-auto`} value={format} onChange={e => setFormat(e.target.value as typeof format)}><option value="mp4">MP4</option><option value="mkv">MKV</option></select>
      <button className={buttonClass} disabled={disabled || !saved.mediaAvailable || cues.length === 0} onClick={() => attempt(exportVideo)}>Exportar vídeo legendado</button>
    </div>
    {(status || clipPath) && <div className="flex flex-wrap items-center gap-2 text-sm text-lauda-ink">
      {status && <p role="status">{status}</p>}
      {clipPath && <button type="button" className={buttonClass} onClick={() => { void api().revealPath(clipPath).catch(desktop.error); }}>Mostrar clipe na pasta</button>}
    </div>}
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_270px]">
      <div className="min-w-0 space-y-3">
        <section aria-label="Player do editor de vídeo" className={`${cardClass} !p-3`}>
          {player.streamInfo?.url && !player.streamError && <div className="relative mx-auto max-h-[50vh] max-w-full bg-black" style={{ aspectRatio: `${size.width}/${size.height}`, width: `min(100%, ${50 * size.width / size.height}vh)`, containerType: 'inline-size' }}>
            <video ref={node => { player.mediaRef.current = node; }} className="absolute inset-0 h-full w-full" src={player.streamInfo.url} preload="metadata" aria-label="Vídeo original" onLoadedMetadata={event => {
              const { videoWidth, videoHeight } = event.currentTarget;
              if (videoWidth && videoHeight) setSize({ width: videoWidth, height: videoHeight });
              player.handleLoadedMetadata();
            }} onTimeUpdate={e => player.reportTime(e.currentTarget.currentTime)} onSeeked={e => player.reportTime(e.currentTarget.currentTime, true)} onPlay={() => { setPreview(''); player.setPlaying(true); }} onPause={() => player.setPlaying(false)} onEnded={() => player.setPlaying(false)} onError={player.handleMediaError} />
            {!preview && active && <div data-testid="video-editor-overlay" className="pointer-events-none absolute flex overflow-hidden" style={{ inset: `${style.margin_y_pct}% ${style.margin_x_pct}%`, alignItems: style.position === 'middle' ? 'center' : style.position === 'top' ? 'flex-start' : 'flex-end', justifyContent: style.alignment === 'center' ? 'center' : style.alignment === 'left' ? 'flex-start' : 'flex-end' }}><div className="max-w-full whitespace-pre-wrap rounded px-2 leading-tight" style={overlay}>{style.show_speaker && active.speaker ? `[${active.speaker}] ` : ''}{active.text}</div></div>}
            {preview && <img className="absolute inset-0 h-full w-full object-contain" src={preview} alt="Prévia exata do quadro com libass" />}
          </div>}
          {player.streamError && <p role="status" className="text-sm">{player.streamError}</p>}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button className={buttonClass} onClick={player.togglePlay}>{player.playing ? 'Pausar' : 'Reproduzir'}</button>
            <button className={buttonClass} onClick={() => jumpCue(-1)}>Legenda anterior</button><button className={buttonClass} onClick={() => player.skipBy(-1)}>−1 s</button>
            <button className={buttonClass} onClick={() => player.skipBy(1)}>+1 s</button><button className={buttonClass} onClick={() => jumpCue(1)}>Próxima legenda</button>
            <select aria-label="Velocidade do vídeo" className={`${fieldClass} !w-auto`} value={player.playbackRate} onChange={e => player.setPlaybackRate(Number(e.target.value))}>{[0.5, 1, 1.5, 2].map(rate => <option key={rate} value={rate}>{rate}×</option>)}</select>
            <span>{formatMediaClock(player.currentTime)} / {formatMediaClock(duration)}</span>
            <button className={buttonClass} disabled={!active || busy || !saved.mediaAvailable} onClick={() => preview ? setPreview('') : attempt(exactPreview)}>{preview ? 'Voltar ao vídeo' : 'Prévia exata do quadro'}</button>
          </div>
          <input className="w-full" type="range" aria-label="Posição no vídeo" min={0} max={duration || 1} step={0.001} value={player.currentTime} onChange={e => { setPreview(''); seek(Number(e.target.value)); }} />
        </section>
        <VideoTimeline cues={cues} duration={duration} time={player.currentTime} selected={selection} onSelect={select} onSelectRange={(a,b) => setSelection(new Set(cues.filter(c => c.end > Math.min(a,b) && c.start < Math.max(a,b)).map(c => c.id)))} onChange={next => { if (!disabled) commit(next); }} onSeek={time => { setPreview(''); seek(time); }} />
        <div className="flex flex-wrap gap-2">
          <button className={buttonClass} disabled={!history.past.length || disabled} onClick={undo}>Desfazer</button><button className={buttonClass} disabled={!history.future.length || disabled} onClick={redo}>Refazer</button>
          <button className={buttonClass} disabled={disabled} onClick={insert}>Inserir legenda</button><button className={buttonClass} disabled={selected.length !== 1 || disabled} onClick={split}>Dividir na agulha</button><button className={buttonClass} disabled={selected.length !== 2 || disabled} onClick={join}>Unir legendas</button><button className={buttonClass} disabled={!selected.length || disabled} onClick={() => { commit(cues.filter(c => !selection.has(c.id))); setSelection(new Set()); }}>Excluir seleção</button>
        </div>
      </div>
      <aside aria-label="Inspetor de legendas" className={`${cardClass} min-w-0 !p-3 text-xs`}>
        <h3 className="font-semibold">{selected.length} selecionada(s)</h3>
        <label className="block">Selecionar falante<select className={fieldClass} value={speakerFilter} onChange={e => { setSpeakerFilter(e.target.value); setSelection(new Set(cues.filter(c => (c.speaker || '') === e.target.value).map(c => c.id))); }}><option value="*">Escolher falante</option>{speakers.map(name => <option key={name} value={name}>{name || 'Sem falante'}</option>)}</select></label>
        <fieldset disabled={disabled || !first} className="space-y-2">
          {contiguous && saved.mediaAvailable && selected.every(cue => cue.text.trim()) && <VideoClipDialog
            start={first.start}
            end={selected.reduce((end, cue) => Math.max(end, cue.end), 0)}
            duration={duration}
            onExport={options => attempt(() => exportClip(options))}
          />}
          {selected.length > 1 && !contiguous && <p>Selecione legendas consecutivas para exportar um clipe.</p>}
          {first && selected.length === 1 && <>
            <label className="block">Texto<textarea className={fieldClass} rows={3} value={first.text} onChange={e => apply({ text: e.target.value })} /></label>
            {(['start','end'] as const).map(key => <label key={key} className="block">{key === 'start' ? 'Início (ms)' : 'Fim (ms)'}<input key={`${first.id}-${first[key]}`} type="number" min={0} step={1} className={fieldClass} defaultValue={Math.round(first[key] * 1000)} onBlur={e => { if (e.target.value !== '') { const next = editTiming(cues, first.id, key, Number(e.target.value) / 1000, duration); commit(next); e.target.value = String(Math.round((next.find(c => c.id === first.id) || first)[key] * 1000)); } }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>)}
            <p>{readingRate(first).toFixed(1)} CPS · {(first.end - first.start).toFixed(3)} s</p>
          </>}
          <label className="block">Nome do falante<input className={fieldClass} value={speaker} onChange={e => setSpeaker(e.target.value)} maxLength={128} /></label>
          <div className="flex flex-wrap gap-2"><button className={buttonClass} onClick={() => apply({ speaker: speaker.trim() || null })}>Aplicar à seleção</button><button className={buttonClass} disabled={!first || !selected.every(c => c.speaker === first.speaker)} onClick={() => commit(cues.map(c => c.speaker === first?.speaker ? { ...c, speaker: speaker.trim() || null } : c))}>Renomear no vídeo</button></div>
          <details open><summary className="cursor-pointer font-semibold">Estilo das legendas</summary><div className="space-y-2 pt-2">
            {STYLE_TEXT.map(([key,label,min,max]) => <label key={key} className="block">{label}{inherited(key)}<input className={fieldClass} type={key.endsWith('_color') ? 'color' : min !== undefined ? 'number' : 'text'} min={min} max={max} value={effective[key]} onChange={e => { if (min === undefined) setStyle(key, e.target.value); else if (e.target.value !== '' && Number(e.target.value) >= min && Number(e.target.value) <= max!) setStyle(key, Number(e.target.value)); }} /></label>)}
            {STYLE_FLAGS.map(([key,label]) => <label key={key} className="flex items-center gap-2"><input type="checkbox" checked={effective[key]} onChange={e => setStyle(key, e.target.checked)} />{label}{inherited(key)}</label>)}
            <label className="block">Posição{inherited('position')}<select className={fieldClass} value={effective.position} onChange={e => setStyle('position', e.target.value as VideoSubtitleStyle['position'])}><option value="bottom">Inferior</option><option value="middle">Central</option><option value="top">Superior</option></select></label>
            <label className="block">Alinhamento{inherited('alignment')}<select className={fieldClass} value={effective.alignment} onChange={e => setStyle('alignment', e.target.value as VideoSubtitleStyle['alignment'])}><option value="left">Esquerda</option><option value="center">Centro</option><option value="right">Direita</option></select></label>
            <button className={buttonClass} onClick={() => apply({ style_override: {} })}>Restaurar estilo padrão do vídeo</button>
          </div></details>
        </fieldset>
      </aside>
    </div>
    <dialog ref={discard} aria-label="Alterações não salvas" className={`${cardClass} text-lauda-ink`}><p>Descartar as alterações e escolher outro trabalho?</p><div className="flex gap-2"><button autoFocus className={buttonClass} onClick={() => discard.current?.close()}>Continuar editando</button><button className={primaryClass} onClick={onClose}>Descartar e continuar</button></div></dialog>
  </div>;
}
