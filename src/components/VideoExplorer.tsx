import { useEffect, useRef, useState } from 'react';
import { Film, Layers, MessageSquareText, Search } from 'lucide-react';
import type { EditableSubtitle, OutputWork, VideoPreset, VideoSubtitleStyle } from '../../electron/contracts';
import { api, fieldClass } from '../desktop';
import { scrollWithin } from '../accessibility';
import { formatVideoTime, hasReadingWarning } from './videoEditorModel';

function WorkThumbnail({ dataPath }: { dataPath: string }) {
  const host = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState('');
  useEffect(() => {
    let cancelled = false;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      observer.disconnect();
      void api().openMediaStream?.(dataPath).then(result => { if (!cancelled && result.ok && result.isVideo && result.url) setUrl(result.url); }).catch(() => {});
    });
    if (host.current) observer.observe(host.current);
    return () => { cancelled = true; observer.disconnect(); };
  }, [dataPath]);
  return <span ref={host} className="video-work-thumbnail" aria-hidden="true"><Film size={20} />{url && <video muted preload="metadata" src={url} onLoadedMetadata={e => { e.currentTarget.currentTime = Math.min(1, e.currentTarget.duration / 2); }} />}</span>;
}

export function VideoExplorer({ works, dataPath, cues, selected, activeId, disabled, onOpen, onSelect, onPreset, onSelectSpeaker }: {
  works: OutputWork[]; dataPath: string; cues: EditableSubtitle[]; selected: Set<number>; activeId?: number; disabled: boolean;
  onOpen(path: string): void; onSelect(id: number, extend: boolean, range: boolean): void;
  onPreset(style: VideoSubtitleStyle): void; onSelectSpeaker(speaker: string): void;
}) {
  const [tab, setTab] = useState(0);
  const [query, setQuery] = useState('');
  const [speaker, setSpeaker] = useState('*');
  const [warnings, setWarnings] = useState(false);
  const [presets, setPresets] = useState<VideoPreset[]>([]);
  const [presetError, setPresetError] = useState('');
  const [scanned, setScanned] = useState(false);
  const [videos, setVideos] = useState<OutputWork[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const tabs = ['Legendas', 'Trabalhos', 'Presets'];
  useEffect(() => {
    let cancelled = false;
    void api().videoAction({ op: 'capabilities' }).then(result => { if (!cancelled && Array.isArray(result.presets)) setPresets(result.presets as VideoPreset[]); }).catch(() => { if (!cancelled) setPresetError('Não foi possível carregar os presets.'); });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    if (tab !== 1) return;
    let cancelled = false;
    setScanned(false); setVideos([]);
    // Read summaries sequentially: browsing a folder must not start a burst of workers.
    void (async () => {
      const found: OutputWork[] = [];
      for (const work of works) {
        if (cancelled) return;
        if (!work.dataPath) continue;
        try {
          const summary = await api().readOutputSummary?.(work.dataPath);
          if (summary?.isVideo || /\.(mp4|mkv|mov|avi|webm|m4v|wmv|mpeg|mpg|ts|mts|3gp|flv)$/i.test(summary?.mediaPath || '')) {
            found.push({ ...work, duration: summary?.duration ?? work.duration });
            if (!cancelled) setVideos([...found]);
          }
        } catch { /* An unreadable work must not hide the other videos. */ }
      }
      if (!cancelled) setScanned(true);
    })();
    return () => { cancelled = true; };
  }, [tab, works]);
  useEffect(() => {
    if (tab !== 0 || activeId === undefined) return;
    const target = list.current?.querySelector<HTMLElement>(`[data-explorer-cue="${activeId}"]`);
    scrollWithin(target || null, list.current);
  }, [activeId, tab]);
  const filtered = cues.filter(cue => (!query || `${cue.text} ${cue.speaker || ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())) && (speaker === '*' || (cue.speaker || '') === speaker) && (!warnings || hasReadingWarning(cue)));
  return <aside className="video-explorer video-panel" aria-label="Explorador do editor">
    <div role="tablist" aria-label="Explorador" className="video-explorer-tabs" onKeyDown={e => {
      const index = ['ArrowRight', 'ArrowDown'].includes(e.key) ? (tab + 1) % 3 : ['ArrowLeft', 'ArrowUp'].includes(e.key) ? (tab + 2) % 3 : e.key === 'Home' ? 0 : e.key === 'End' ? 2 : -1;
      if (index < 0) return;
      e.preventDefault(); e.stopPropagation(); setTab(index);
      e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')[index].focus({ preventScroll: true });
    }}>{tabs.map((label, index) => <button key={label} role="tab" id={`video-explorer-tab-${index}`} aria-controls={`video-explorer-panel-${index}`} aria-selected={tab === index} tabIndex={tab === index ? 0 : -1} onClick={() => setTab(index)}>{label}</button>)}</div>
    <div role="tabpanel" id={`video-explorer-panel-${tab}`} aria-labelledby={`video-explorer-tab-${tab}`} className="video-explorer-content" tabIndex={0}>
      {tab === 0 && <>
        <label className="video-search"><Search size={14} aria-hidden="true" /><input className={fieldClass} aria-label="Buscar legendas" placeholder="Buscar legendas…" value={query} onChange={e => setQuery(e.target.value)} /></label>
        <select aria-label="Filtrar por falante" className={fieldClass} value={speaker} onChange={e => setSpeaker(e.target.value)}><option value="*">Todos os falantes</option>{[...new Set(cues.map(c => c.speaker || ''))].map(name => <option key={name} value={name}>{name || 'Sem falante'}</option>)}</select>
        <label className="flex items-center gap-2"><input type="checkbox" checked={warnings} onChange={e => setWarnings(e.target.checked)} />Somente alertas de leitura</label>
        {speaker !== '*' && <button disabled={disabled} onClick={() => onSelectSpeaker(speaker)}>Selecionar falas deste falante</button>}
        <p className="text-lauda-inkSoft">{filtered.length} de {cues.length} legendas · Ctrl/Shift: seleção em grupo</p>
        <div ref={list} className="video-cue-list">{filtered.map(cue => <button key={cue.id} data-explorer-cue={cue.id} aria-pressed={selected.has(cue.id)} aria-current={activeId === cue.id ? 'true' : undefined} className="video-cue-row" onClick={e => onSelect(cue.id, e.ctrlKey || e.metaKey, e.shiftKey)}>
          <span className="flex items-center justify-between gap-1 text-lauda-inkSoft"><span>{cue.speaker || 'Sem falante'}</span>{hasReadingWarning(cue) && <span className="text-lauda-accentWarm" title="CPS alto ou duração fora de 0,8–6 s">⚠ <span className="sr-only">Alerta de leitura</span></span>}</span>
          <span className="line-clamp-2">{cue.text || 'Legenda vazia'}</span><span className="font-mono text-[10px] text-lauda-inkSoft">{formatVideoTime(cue.start)}</span>
        </button>)}{!filtered.length && <p>Nenhuma legenda encontrada.</p>}</div>
      </>}
      {tab === 1 && <div className="space-y-2">{videos.map(work => <button key={work.id} className="video-work-row" aria-pressed={work.dataPath === dataPath} onClick={() => onOpen(work.dataPath!)}><WorkThumbnail dataPath={work.dataPath!} /><span className="min-w-0"><span className="line-clamp-2 font-semibold">{work.title}</span><span className="block font-mono text-lauda-inkSoft">{formatVideoTime(work.duration || 0)}</span></span></button>)}{!videos.length && <p>{scanned ? 'Nenhum vídeo encontrado nesta pasta de trabalhos.' : 'Procurando vídeos nos trabalhos disponíveis…'}</p>}</div>}
      {tab === 2 && <div className="space-y-2"><p className="text-lauda-inkSoft">Aplicar à seleção. O estilo do restante do vídeo é preservado.</p>{presets.map(preset => <button key={preset.id} disabled={disabled || !selected.size} className="video-preset-row" onClick={() => onPreset(preset.style)}><Layers size={16} aria-hidden="true" /><span>{preset.name}</span><MessageSquareText size={18} aria-hidden="true" style={{ color: preset.style.text_color, background: preset.style.bg_color }} /></button>)}{presetError && <p role="status">{presetError}</p>}</div>}
    </div>
  </aside>;
}
