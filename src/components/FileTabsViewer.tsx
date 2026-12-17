import React, { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Copy, RefreshCw, FolderOpen, FileText, AlertTriangle } from 'lucide-react';
import type { OutputFileEntry, Density, OutputSpeechSegment, OutputDiarizationSummary } from '../types';
import { api, useDesktop, buttonClass, primaryClass, fieldClass, cardClass } from '../desktop';
import { formatSpokenClockRange, formatSpokenSubtitleRange, handleLinearKeyNavigation } from '../accessibility';

interface Props { outputDir: string; fileExtensions: string[]; emptyMessage: string; allowBackfill?: boolean }

export const FILE_PAGE_SIZE = 60;
export const BLOCK_PAGE_SIZE = 100;
export const TEXT_PAGE_LINES = 300;

function clock(seconds: number) { return new Date(Math.max(0, seconds) * 1000).toISOString().slice(11, 19); }

export function parseSubtitleCues(content: string): { time: string; text: string }[] {
  if (!content) return [];
  return content
    .replace(/^WEBVTT[^\n]*\n/i, '')
    .trim()
    .split(/\r?\n\s*\r?\n/)
    .map(block => {
      const lines = block.split(/\r?\n/);
      const index = lines.findIndex(line => line.includes('-->'));
      return index < 0 ? null : { time: lines[index], text: lines.slice(index + 1).join('\n') };
    })
    .filter((cue): cue is { time: string; text: string } => !!cue);
}

function PageControls({
  page,
  totalItems,
  pageSize,
  unit,
  onChange,
}: {
  page: number;
  totalItems: number;
  pageSize: number;
  unit: string;
  onChange(next: number): void;
}) {
  if (totalItems <= pageSize) return null;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const start = safePage * pageSize + 1;
  const end = Math.min(totalItems, (safePage + 1) * pageSize);
  return (
    <nav aria-label={`Paginação de ${unit}`} className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-lauda-inkSoft">
      <span>Mostrando {start}–{end} de {totalItems} {unit}</span>
      <div className="flex items-center gap-2">
        <button type="button" aria-label={`Anterior — ${unit}`} className={buttonClass} disabled={safePage === 0} onClick={() => onChange(safePage - 1)}>Anterior</button>
        <span>Página {safePage + 1} de {totalPages}</span>
        <button type="button" aria-label={`Próxima — ${unit}`} className={buttonClass} disabled={safePage >= totalPages - 1} onClick={() => onChange(safePage + 1)}>Próxima</button>
      </div>
    </nav>
  );
}

export const FileTabsViewer: React.FC<Props> = ({ outputDir, fileExtensions, emptyMessage, allowBackfill }) => {
  const desktop = useDesktop();
  const scanKey = useId();
  const scanGeneration = useRef(0);
  const fileListRef = useRef<HTMLDivElement | null>(null);
  const [files, setFiles] = useState<OutputFileEntry[]>([]);
  const [current, setCurrent] = useState('');
  const [content, setContent] = useState('');
  const [segments, setSegments] = useState<OutputSpeechSegment[]>([]);
  const [diarization, setDiarization] = useState<OutputDiarizationSummary | null>(null);
  const [zip, setZip] = useState('');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [mode, setMode] = useState<'text' | 'structured'>('structured');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [density, setDensity] = useState<Density>(desktop.prefs.options.subtitle_density || 'equilibrada');
  const [vtt, setVtt] = useState(!!desktop.prefs.options.write_vtt);
  const [filePage, setFilePage] = useState(0);
  const [contentPage, setContentPage] = useState(0);
  const filterKey = fileExtensions.join('|');

  async function refresh() {
    if (!outputDir) {
      setFiles([]);
      setCurrent('');
      return;
    }
    const generation = ++scanGeneration.current;
    setLoading(true);
    try {
      const entries = (await api().getOutputFiles(outputDir, { extensions: fileExtensions, scanKey }))
        .filter(file => fileExtensions.some(ext => file.name.endsWith(ext)));
      if (generation !== scanGeneration.current) return;
      setFiles(entries);
      setCurrent(old => entries.some(file => file.path === old) ? old : entries[0]?.path || '');
    } catch (error) {
      if (generation === scanGeneration.current) desktop.error(error);
    } finally {
      if (generation === scanGeneration.current) setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    return () => {
      scanGeneration.current++;
      void api().cancelOutputFiles?.(scanKey)?.catch(() => {});
    };
  }, [outputDir, filterKey]);

  useEffect(() => {
    let cancelled = false;
    setContent('');
    setSegments([]);
    setDiarization(null);
    setZip('');
    setContentPage(0);
    if (!current) return;
    setLoading(true);
    void api().readFile(current)
      .then(value => { if (!cancelled) setContent(value); })
      .catch(error => { if (!cancelled) desktop.error(error); })
      .finally(() => { if (!cancelled) setLoading(false); });
    const dataPath = current.replace(/\.(report|transcript)\.txt$|\.(srt|vtt)$/i, '.data.json');
    const summaryLoader = api().readOutputSummary
      ? api().readOutputSummary!(dataPath)
      : api().readFile(dataPath).then(value => {
          const data = JSON.parse(value);
          return { segments: data.segments || [], zip: data.outputs?.zip || '', diarization: data.diarization };
        });
    void summaryLoader
      .then(summary => {
        if (!cancelled && summary) {
          setSegments(summary.segments || []);
          setDiarization(summary.diarization ?? null);
          setZip(summary.zip || '');
        }
      })
      .catch(() => { /* O texto legado continua visível sem JSON. */ });
    return () => { cancelled = true; };
  }, [current]);

  async function backfill() {
    const result = await desktop.runTask('backfill', { output_dir: outputDir, density, formats: vtt ? ['srt', 'vtt'] : ['srt'] });
    setMessage([String(result.message || result.error || ''), ...(result.errors as string[] || [])].join('\n'));
    await refresh();
  }

  const selected = useMemo(() => files.find(file => file.path === current), [files, current]);
  const isTranscript = current.endsWith('.transcript.txt');
  const isSubtitle = /\.(srt|vtt)$/i.test(current);

  const cues = useMemo(
    () => (isSubtitle ? parseSubtitleCues(content) : []),
    [content, isSubtitle],
  );

  const visible = useMemo(() => {
    const term = deferredSearch.trim().toLowerCase();
    if (!term) return files;
    return files.filter(file => `${file.name} ${file.relativePath || ''}`.toLowerCase().includes(term));
  }, [files, deferredSearch]);

  useEffect(() => { setFilePage(0); }, [deferredSearch, files]);
  useEffect(() => { setContentPage(0); }, [mode]);

  const fileTotalPages = Math.max(1, Math.ceil(visible.length / FILE_PAGE_SIZE));
  const safeFilePage = Math.min(filePage, fileTotalPages - 1);
  const pagedFiles = useMemo(
    () => visible.slice(safeFilePage * FILE_PAGE_SIZE, (safeFilePage + 1) * FILE_PAGE_SIZE),
    [visible, safeFilePage],
  );

  const textLines = useMemo(
    () => (content ? content.split(/\r?\n/) : []),
    [content],
  );

  const pagedCues = useMemo(() => {
    const total = Math.max(1, Math.ceil(cues.length / BLOCK_PAGE_SIZE));
    const safe = Math.min(contentPage, total - 1);
    return cues.slice(safe * BLOCK_PAGE_SIZE, (safe + 1) * BLOCK_PAGE_SIZE);
  }, [cues, contentPage]);

  const pagedSegments = useMemo(() => {
    const total = Math.max(1, Math.ceil(segments.length / BLOCK_PAGE_SIZE));
    const safe = Math.min(contentPage, total - 1);
    return segments.slice(safe * BLOCK_PAGE_SIZE, (safe + 1) * BLOCK_PAGE_SIZE);
  }, [segments, contentPage]);

  const pagedText = useMemo(() => {
    if (textLines.length <= TEXT_PAGE_LINES) return content;
    const total = Math.max(1, Math.ceil(textLines.length / TEXT_PAGE_LINES));
    const safe = Math.min(contentPage, total - 1);
    return textLines.slice(safe * TEXT_PAGE_LINES, (safe + 1) * TEXT_PAGE_LINES).join('\n');
  }, [textLines, content, contentPage]);

  const act = (fn: () => Promise<unknown>) => { void fn().catch(desktop.error); };

  return <div className="space-y-4">
    {allowBackfill && <section className={cardClass}><h3 className="text-sm font-semibold">Gerar legendas que faltam</h3><p className="text-xs text-lauda-inkSoft">Usa os trechos dos arquivos JSON já processados. Preserva as legendas existentes e atualiza o ZIP; não transcreve de novo.</p><div className="flex flex-wrap items-center gap-3"><select aria-label="Densidade das legendas antigas" className={`${fieldClass} !w-auto`} value={density} onChange={event => setDensity(event.target.value as Density)}><option value="curta">Curtas</option><option value="equilibrada">Equilibradas</option><option value="longa">Longas</option></select><label className="flex items-center gap-2 text-xs"><input type="checkbox" className="h-4 w-4 accent-teal-600" checked={vtt} onChange={event => setVtt(event.target.checked)} />Também VTT</label><button type="button" className={primaryClass} disabled={!outputDir || !!desktop.task || !!desktop.queue.activeId || desktop.queue.running} onClick={() => void backfill()}>Gerar as que faltam</button></div>{message && <pre role="status" className="whitespace-pre-wrap text-xs select-text">{message}</pre>}</section>}
    <div className="flex flex-wrap gap-3"><input aria-label="Buscar resultado" placeholder="Procurar por trabalho..." className={`${fieldClass} min-w-48 flex-1`} value={search} onChange={event => setSearch(event.target.value)} /><button type="button" className={buttonClass} disabled={loading} onClick={() => void refresh()}><RefreshCw aria-hidden="true" size={14} className={loading ? 'animate-spin' : ''} />Atualizar</button></div>
    <p className="break-all text-[11px] text-lauda-inkSoft select-text">Pasta: {outputDir || 'Escolha uma pasta em Novo trabalho.'}</p>
    <PageControls page={safeFilePage} totalItems={visible.length} pageSize={FILE_PAGE_SIZE} unit="arquivos" onChange={setFilePage} />
    <div ref={fileListRef} role="group" aria-label="Arquivos de resultado disponíveis" className="flex max-h-40 flex-wrap gap-2 overflow-auto p-0.5">{pagedFiles.map(file => <button type="button" key={file.path} aria-pressed={file.path === current} onKeyDown={event => handleLinearKeyNavigation(event, fileListRef.current, 'button', 'both')} className={`${buttonClass} max-w-sm truncate ${file.path === current ? '!border-lauda-accent !text-lauda-accent' : ''}`} title={file.path} onClick={() => setCurrent(file.path)}>{file.relativePath?.split(/[\\/]/).filter(part => part !== '.arquivos').join(' / ') || file.name}</button>)}</div>
    {!selected ? <div className={`${cardClass} py-12 text-center text-xs text-lauda-inkSoft`}><FileText aria-hidden="true" className="mx-auto mb-3" />{loading ? <span role="status">Lendo a pasta...</span> : emptyMessage}</div> : <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs"><strong className="break-all">{selected.name}</strong><div className="flex flex-wrap gap-2">{(isSubtitle || isTranscript) && <button type="button" className={buttonClass} onClick={() => setMode(value => value === 'text' ? 'structured' : 'text')}>{mode === 'text' ? 'Ver blocos' : 'Ver texto'}</button>}<button type="button" className={buttonClass} disabled={!content} onClick={() => act(async () => { await api().copyText(content); setMessage('Texto copiado.'); })}><Copy aria-hidden="true" size={13} />Copiar</button><button type="button" className={buttonClass} onClick={() => act(() => api().openPath(current))}>Abrir arquivo</button><button type="button" className={buttonClass} onClick={() => act(() => api().revealPath(current))}><FolderOpen aria-hidden="true" size={13} />Mostrar na pasta</button>{zip && <button type="button" className={buttonClass} onClick={() => act(() => api().revealPath(zip))}>Mostrar ZIP</button>}</div></div>
      {!allowBackfill && message && <p role="status" className="text-xs text-lauda-accent">{message}</p>}
      {diarization?.divergence_detected && (
        <section role="status" aria-label="Divergência de falantes" className="rounded-lg border border-lauda-accentWarm bg-lauda-accentWarm/10 p-3 text-xs space-y-1">
          <div className="flex items-center gap-2 font-semibold text-lauda-ink">
            <AlertTriangle aria-hidden="true" size={14} className="text-lauda-accentWarm shrink-0" />
            <span>Divergência na contagem de falantes</span>
          </div>
          <p className="text-lauda-inkSoft">
            {diarization.expected_speakers != null
              ? `Esperados: ${diarization.expected_speakers}`
              : `Faixa esperada: ${diarization.expected_min_speakers ?? '—'} a ${diarization.expected_max_speakers ?? '—'}`}
            {' · '}
            {`Detectados pela voz: ${diarization.detected_speakers ?? '—'}`}
            {' · '}
            {`Aplicados: ${diarization.applied_speakers ?? diarization.speaker_count ?? '—'}`}
            {diarization.forced_speakers ? ' · Modo forçado' : ' · Contagem natural mantida'}
          </p>
          {diarization.divergence_reason && <p className="text-lauda-ink">{diarization.divergence_reason}</p>}
        </section>
      )}
      {!loading && mode === 'structured' && isSubtitle && cues.length > 0 && <PageControls page={contentPage} totalItems={cues.length} pageSize={BLOCK_PAGE_SIZE} unit="legendas" onChange={setContentPage} />}
      {!loading && mode === 'structured' && isTranscript && segments.length > 0 && <PageControls page={contentPage} totalItems={segments.length} pageSize={BLOCK_PAGE_SIZE} unit="trechos" onChange={setContentPage} />}
      {!loading && !(mode === 'structured' && ((isSubtitle && cues.length > 0) || (isTranscript && segments.length > 0))) && <PageControls page={contentPage} totalItems={textLines.length} pageSize={TEXT_PAGE_LINES} unit="linhas" onChange={setContentPage} />}
      <section tabIndex={0} aria-label={`Conteúdo de ${selected.name}`} className="min-h-80 max-h-[65vh] overflow-auto rounded-xl border border-lauda-line bg-lauda-paper p-5 select-text">
        {loading ? <p role="status" className="text-xs text-lauda-inkSoft">Carregando conteúdo...</p> : mode === 'structured' && isSubtitle && cues.length ? <table className="w-full text-left text-xs"><caption className="sr-only">Legendas de {selected.name}</caption><thead><tr className="border-b border-lauda-line"><th scope="col" className="p-2">Tempo</th><th scope="col" className="p-2">Legenda</th></tr></thead><tbody>{pagedCues.map((cue, index) => <tr key={`${contentPage}-${index}`} className="border-b border-lauda-line"><td className="w-64 whitespace-nowrap p-3 font-mono text-lauda-inkSoft"><span aria-hidden="true">{cue.time}</span><span className="sr-only">{formatSpokenSubtitleRange(cue.time)}</span></td><td className="whitespace-pre-wrap p-3 leading-relaxed">{cue.text}</td></tr>)}</tbody></table> : mode === 'structured' && isTranscript && segments.length ? <ol aria-label={`Trechos da transcrição de ${selected.name}`} className="space-y-4">{pagedSegments.map((segment, index) => <li key={`${contentPage}-${index}`} className="grid grid-cols-1 gap-2 border-b border-lauda-line pb-3 text-sm sm:grid-cols-[160px_1fr] sm:gap-5"><div className="text-xs text-lauda-inkSoft"><p className="font-mono"><span aria-hidden="true">{clock(segment.start)} — {clock(segment.end)}</span><span className="sr-only">{formatSpokenClockRange(segment.start, segment.end)}</span></p><p className="mt-1 font-semibold text-lauda-accent">{segment.speaker || 'Fala'}</p></div><p className="leading-relaxed">{segment.text}</p></li>)}</ol> : <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">{pagedText || 'Este arquivo não contém texto.'}</pre>}
      </section>
    </>}
  </div>;
};
