import React, { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Copy, RefreshCw, FolderOpen, FileText, AlertTriangle, Pencil } from 'lucide-react';
import type { JobOptions, OutputFileEntry, Density, OutputSpeechSegment, OutputDiarizationSummary, OutputDataSummary, OutputPlanEntry, TaskResult } from '../types';
import { api, useDesktop, defaults, buttonClass, primaryClass, fieldClass, cardClass } from '../desktop';
import { formatSpokenClockRange, formatSpokenSubtitleRange, handleLinearKeyNavigation, syncModalDialog } from '../accessibility';
import { TranscriptEditor } from './TranscriptEditor';
import { VideoSpeakersPanel } from './VideoSpeakersPanel';
import { computeSegmentEdits, createDraftSegments, type DraftSegment } from './transcriptEditorModel';

interface Props { onContentUpdated?: () => void; contentQuery?: string; speakerFilter?: string; onDirtyChange?: (dirty: boolean) => void; suppliedFiles?: OutputFileEntry[]; suppliedPath?: string; outputDir: string; fileExtensions: string[]; emptyMessage: string; allowBackfill?: boolean; allowEdit?: boolean }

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

export const FileTabsViewer: React.FC<Props> = ({ outputDir, fileExtensions, emptyMessage, allowBackfill, allowEdit, suppliedFiles, suppliedPath, contentQuery = '', speakerFilter = '', onDirtyChange, onContentUpdated }) => {
  const desktop = useDesktop();
  const scanKey = useId();
  const discardTitleId = useId();
  const scanGeneration = useRef(0);
  const loadedPathRef = useRef('');
  const fileListRef = useRef<HTMLDivElement | null>(null);
  const discardDialogRef = useRef<HTMLDialogElement | null>(null);
  const [files, setFiles] = useState<OutputFileEntry[]>([]);
  const [current, setCurrent] = useState('');
  const [content, setContent] = useState('');
  const [segments, setSegments] = useState<OutputSpeechSegment[]>([]);
  const [drafts, setDrafts] = useState<DraftSegment[]>([]);
  const [diarization, setDiarization] = useState<OutputDiarizationSummary | null>(null);
  const [mediaAvailable, setMediaAvailable] = useState<boolean | undefined>(undefined);
  const [hasVtt, setHasVtt] = useState(false);
  const [hasVideoOutput, setHasVideoOutput] = useState(false);
  const [videoPlanEntries, setVideoPlanEntries] = useState<OutputPlanEntry[]>([]);
  const [reviews, setReviews] = useState<NonNullable<OutputDataSummary['asrReviews']>>([]);
  const [voiceMatches, setVoiceMatches] = useState<NonNullable<OutputDataSummary['voiceMatches']>>([]);
  const [zip, setZip] = useState('');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [mode, setMode] = useState<'text' | 'structured' | 'edit'>('structured');
  // Só decide sair do Editor depois que o resumo do arquivo atual terminar de carregar.
  const [summaryReady, setSummaryReady] = useState(false);
  const [pendingDiscardAction, setPendingDiscardAction] = useState<(() => void) | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [density, setDensity] = useState<Density>(desktop.prefs.options.subtitle_density || 'equilibrada');
  const [vtt, setVtt] = useState(!!desktop.prefs.options.write_vtt);
  const [filePage, setFilePage] = useState(0);
  const [contentPage, setContentPage] = useState(0);
  const filterKey = fileExtensions.join('|');
  const currentDataPath = current.replace(/\.(report|transcript|falas)\.txt$|\.(srt|vtt|data\.json)$/i, '.data.json');

  async function refresh() {
    if (suppliedFiles) {
      const entries = suppliedFiles.filter(file => fileExtensions.some(ext => file.name.endsWith(ext)));
      setFiles(entries); setCurrent(old => entries.find(f => f.path === suppliedPath)?.path || (entries.some(f => f.path === old) ? old : entries[0]?.path || '')); return;
    }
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
      const req = desktop.requestedResult;
      const reqMatch = req
        ? entries.find(file => (req.filePath && file.path === req.filePath) || (req.dataPath && file.path.replace(/\.(report|transcript|falas)\.txt$|\.(srt|vtt)$/i, '.data.json') === req.dataPath))
        : undefined;
      setFiles(entries);
      setCurrent(old => reqMatch?.path || (entries.some(file => file.path === old) ? old : entries[0]?.path || ''));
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
  }, [outputDir, filterKey, desktop.requestedResult?.token, suppliedFiles, suppliedPath]);

  async function loadSelectedFile(targetPath: string, signal?: { cancelled: boolean }) {
    const isSamePath = Boolean(targetPath && targetPath === loadedPathRef.current);
    loadedPathRef.current = targetPath;
    if (!isSamePath) {
      setContent('');
      setSegments([]);
      setDrafts([]);
      setDiarization(null);
      setMediaAvailable(undefined);
      setHasVtt(false);
      setHasVideoOutput(false);
      setVideoPlanEntries([]);
      setReviews([]);
      setVoiceMatches([]);
      setZip('');
      setContentPage(0);
    }
    setSummaryReady(false);
    if (!targetPath) { setSummaryReady(true); return; }
    setLoading(true);
    void api().readFile(targetPath)
      .then(value => { if (!signal?.cancelled) setContent(value); })
      .catch(error => { if (!signal?.cancelled) desktop.error(error); })
      .finally(() => { if (!signal?.cancelled) setLoading(false); });
    const dataPath = targetPath.replace(/\.(report|transcript|falas)\.txt$|\.(srt|vtt|data\.json)$/i, '.data.json');
    const summaryLoader: Promise<OutputDataSummary | null> = api().readOutputSummary
      ? api().readOutputSummary!(dataPath)
      : api().readFile(dataPath).then((value): OutputDataSummary => {
          const data = JSON.parse(value);
          return {
            segments: data.segments || [],
            zip: data.outputs?.zip || '',
            diarization: data.diarization,
            hasVtt: Boolean(data.outputs?.vtt),
          };
        });
    void summaryLoader
      .then(summary => {
        if (!signal?.cancelled && summary) {
          const loadedSegments = summary.segments || [];
          setSegments(loadedSegments);
          setDrafts(createDraftSegments(loadedSegments));
          setDiarization(summary.diarization ?? null);
          setMediaAvailable(summary.mediaAvailable);
          setHasVtt(Boolean(summary.hasVtt));
          setHasVideoOutput(Boolean(summary.hasVideoOutput));
          setVideoPlanEntries(summary.videoPlanEntries || []);
          setReviews(summary.asrReviews || []);
          setVoiceMatches(summary.voiceMatches || []);
          setZip(summary.zip || '');
        }
      })
      .catch(() => { /* O texto legado continua visível sem JSON. */ })
      .finally(() => { if (!signal?.cancelled) setSummaryReady(true); });
  }

  useEffect(() => {
    const signal = { cancelled: false };
    void loadSelectedFile(current, signal);
    return () => { signal.cancelled = true; };
  }, [current]);

  async function backfill() {
    const result = await desktop.runTask('backfill', { output_dir: outputDir, density, formats: vtt ? ['srt', 'vtt'] : ['srt'] });
    setMessage([String(result.message || result.error || ''), ...(result.errors as string[] || [])].join('\n'));
    await refresh();
  }

  const selected = useMemo(() => files.find(file => file.path === current), [files, current]);
  const isTranscript = /\.(transcript|falas)\.txt$/i.test(current);
  const isSubtitle = /\.(srt|vtt)$/i.test(current);
  const canEdit = Boolean(allowEdit && isTranscript && segments.length > 0);
  const dirtyCount = useMemo(
    () => (mode === 'edit' ? computeSegmentEdits(segments, drafts).length : 0),
    [mode, segments, drafts],
  );

  useEffect(() => { onDirtyChange?.(dirtyCount > 0); }, [dirtyCount, onDirtyChange]);

  useEffect(() => {
    syncModalDialog(discardDialogRef.current, Boolean(pendingDiscardAction));
  }, [pendingDiscardAction]);

  useEffect(() => {
    // Recarregar após salvar esvazia os trechos por um instante; isso não deve fechar o Editor.
    if (mode === 'edit' && summaryReady && !canEdit) setMode('structured');
  }, [mode, canEdit, summaryReady]);

  function runWithUnsavedGuard(actionFn: () => void) {
    if (dirtyCount > 0) {
      setPendingDiscardAction(() => actionFn);
      return;
    }
    actionFn();
  }

  async function handleSaveSuccess(result: TaskResult) {
    await loadSelectedFile(current);
    onContentUpdated?.();
    setMessage(String(result.message || 'Transcrição salva e saídas regeneradas.'));
  }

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

  const matchedCues = useMemo(() => cues.filter(cue => cue.text.toLocaleLowerCase().includes(contentQuery.toLocaleLowerCase())), [cues, contentQuery]);
  const pagedCues = useMemo(() => {
    const total = Math.max(1, Math.ceil(matchedCues.length / BLOCK_PAGE_SIZE));
    const safe = Math.min(contentPage, total - 1);
    return matchedCues.slice(safe * BLOCK_PAGE_SIZE, (safe + 1) * BLOCK_PAGE_SIZE);
  }, [matchedCues, contentPage]);

  const matchedSegments = useMemo(() => segments.filter(segment => (!speakerFilter || (segment.speaker || 'Fala') === speakerFilter) && segment.text.toLocaleLowerCase().includes(contentQuery.toLocaleLowerCase())), [segments, contentQuery, speakerFilter]);
  useEffect(() => { setContentPage(0); }, [contentQuery, speakerFilter]);
  const pagedSegments = useMemo(() => matchedSegments.slice(contentPage * BLOCK_PAGE_SIZE, (contentPage + 1) * BLOCK_PAGE_SIZE), [matchedSegments, contentPage]);

  const pagedText = useMemo(() => {
    if (textLines.length <= TEXT_PAGE_LINES) return content;
    const total = Math.max(1, Math.ceil(textLines.length / TEXT_PAGE_LINES));
    const safe = Math.min(contentPage, total - 1);
    return textLines.slice(safe * TEXT_PAGE_LINES, (safe + 1) * TEXT_PAGE_LINES).join('\n');
  }, [textLines, content, contentPage]);

  const act = (fn: () => Promise<unknown>) => { void fn().catch(desktop.error); };

  return <div className="space-y-4">
    {allowBackfill && <section className={cardClass}><h3 className="text-sm font-semibold">Gerar legendas que faltam</h3><p className="text-xs text-lauda-inkSoft">Usa os trechos dos arquivos JSON já processados. Preserva as legendas existentes e atualiza o ZIP; não transcreve de novo.</p><div className="flex flex-wrap items-center gap-3"><select aria-label="Densidade das legendas antigas" className={`${fieldClass} !w-auto`} value={density} onChange={event => setDensity(event.target.value as Density)}><option value="curta">Curtas</option><option value="equilibrada">Equilibradas</option><option value="longa">Longas</option></select><label className="flex items-center gap-2 text-xs"><input type="checkbox" className="h-4 w-4 accent-teal-600" checked={vtt} onChange={event => setVtt(event.target.checked)} />Também VTT</label><button type="button" className={primaryClass} disabled={!outputDir || !!desktop.task || !!desktop.queue.activeId || desktop.queue.running} onClick={() => void backfill()}>Gerar as que faltam</button></div>{message && <pre role="status" className="whitespace-pre-wrap text-xs select-text">{message}</pre>}</section>}
    <div className="flex flex-wrap gap-3"><input aria-label="Buscar resultado" placeholder="Procurar por trabalho..." className={`${fieldClass} min-w-48 flex-1`} value={search} onChange={event => setSearch(event.target.value)} /><button type="button" className={buttonClass} disabled={loading} onClick={() => runWithUnsavedGuard(() => void refresh())}><RefreshCw aria-hidden="true" size={14} className={loading ? 'animate-spin' : ''} />Atualizar</button></div>
    <p className="break-all text-[11px] text-lauda-inkSoft select-text">Pasta: {outputDir || 'Escolha uma pasta em Novo trabalho.'}</p>
    <PageControls page={safeFilePage} totalItems={visible.length} pageSize={FILE_PAGE_SIZE} unit="arquivos" onChange={setFilePage} />
    <div ref={fileListRef} role="group" aria-label="Arquivos de resultado disponíveis" className="flex max-h-40 flex-wrap gap-2 overflow-auto p-0.5">{pagedFiles.map(file => <button type="button" key={file.path} aria-pressed={file.path === current} onKeyDown={event => handleLinearKeyNavigation(event, fileListRef.current, 'button', 'both')} className={`${buttonClass} max-w-sm truncate ${file.path === current ? '!border-lauda-accent !text-lauda-accent' : ''}`} title={file.path} onClick={() => runWithUnsavedGuard(() => { setMode('structured'); setCurrent(file.path); })}>{file.relativePath?.split(/[\\/]/).filter(part => part !== '.arquivos').join(' / ') || file.name}</button>)}</div>
    {!selected ? <div className={`${cardClass} py-12 text-center text-xs text-lauda-inkSoft`}><FileText aria-hidden="true" className="mx-auto mb-3" />{loading ? <span role="status">Lendo a pasta...</span> : emptyMessage}</div> : <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs"><strong className="break-all">{selected.name}</strong><div className="flex flex-wrap gap-2">{(isSubtitle || isTranscript) && <button type="button" className={buttonClass} onClick={() => runWithUnsavedGuard(() => setMode(value => value === 'text' ? 'structured' : 'text'))}>{mode === 'text' ? 'Ver blocos' : 'Ver texto'}</button>}{canEdit && <button type="button" className={`${buttonClass} ${mode === 'edit' ? '!border-lauda-accent !text-lauda-accent' : ''}`} aria-pressed={mode === 'edit'} onClick={() => { if (mode === 'edit') runWithUnsavedGuard(() => setMode('structured')); else setMode('edit'); }}><Pencil aria-hidden="true" size={13} />Editar</button>}{hasVideoOutput && mediaAvailable && currentDataPath.endsWith('.data.json') && <button type="button" className={buttonClass} disabled={Boolean(desktop.task || desktop.queue.activeId || desktop.queue.running)} title="Regenera somente o vídeo legendado a partir do texto e estilo atuais, sem refazer transcrição." onClick={() => act(async () => { const outputDirTarget = desktop.outputDir || desktop.prefs.options.output_dir || ''; await api().enqueueJobs([{ model: 'small', language: 'auto', device: 'auto', compute_type: 'auto', beam_size: 5, temperature: 0, diarize: false, summarize: false, visual: false, subtitle_density: 'equilibrada', ...defaults.options, ...desktop.prefs.options, input_path: currentDataPath, output_dir: outputDirTarget, postprocess_from: currentDataPath, retry_video: true, retry_outputs: false, auto_title: false, move_original: false, ...(videoPlanEntries.length ? { output_plan: videoPlanEntries } : {}) } as JobOptions]); await api().startQueue(); setMessage('Re-renderização do vídeo legendado iniciada na fila.'); })}>Regerar vídeo legendado</button>}<button type="button" className={buttonClass} disabled={!content} onClick={() => act(async () => { await api().copyText(content); setMessage('Texto copiado.'); })}><Copy aria-hidden="true" size={13} />Copiar</button><button type="button" className={buttonClass} onClick={() => act(() => api().openPath(current))}>Abrir arquivo</button><button type="button" className={buttonClass} onClick={() => act(() => api().revealPath(current))}><FolderOpen aria-hidden="true" size={13} />Mostrar na pasta</button>{zip && <button type="button" className={buttonClass} onClick={() => act(() => api().revealPath(zip))}>Mostrar ZIP</button>}</div></div>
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
      {!loading && mode !== 'text' && isTranscript && reviews.length > 0 && <section aria-label="Revisão da segunda passada" className={cardClass}>
        <h3 className="text-sm font-semibold">Segunda passada: {reviews.length} trecho(s) para conferir</h3>
        <p className="text-xs text-lauda-inkSoft">O texto original foi preservado. O delta de logprob é um sinal do modelo, sem garantia de acerto entre estratégias. Ouça o trecho no editor antes de alterar.</p>
        {reviews.filter(review => review.segment_index >= contentPage * BLOCK_PAGE_SIZE && review.segment_index < (contentPage + 1) * BLOCK_PAGE_SIZE).map(review => <details key={review.segment_index} className="border-b border-lauda-line py-3 text-xs">
          <summary className="cursor-pointer">Trecho {review.segment_index + 1}: {formatSpokenClockRange(review.start, review.end)} — {review.status === 'error' ? 'revisão indisponível' : 'comparar hipóteses'}</summary>
          <p className="mt-2">Sinais: {review.reasons.join(', ')}</p>
          <p className="mt-2 whitespace-pre-wrap"><strong>Primeira passada: </strong>{review.pass1.text}</p>
          <p className="mt-2 whitespace-pre-wrap"><strong>Segunda passada: </strong>{review.pass2?.text || review.error || 'Nenhuma fala retornada.'}</p>
          {review.delta_avg_logprob != null && <p>Delta logprob: {review.delta_avg_logprob.toFixed(4)}</p>}
        </details>)}
      </section>}
      {!loading && mode === 'structured' && isSubtitle && cues.length > 0 && <PageControls page={contentPage} totalItems={matchedCues.length} pageSize={BLOCK_PAGE_SIZE} unit="legendas" onChange={setContentPage} />}
      {!loading && (mode === 'structured' || mode === 'edit') && isTranscript && segments.length > 0 && <PageControls page={contentPage} totalItems={mode === 'edit' ? segments.length : matchedSegments.length} pageSize={BLOCK_PAGE_SIZE} unit="trechos" onChange={setContentPage} />}
      {!loading && !((mode === 'structured' && isSubtitle && cues.length > 0) || ((mode === 'structured' || mode === 'edit') && isTranscript && segments.length > 0)) && <PageControls page={contentPage} totalItems={textLines.length} pageSize={TEXT_PAGE_LINES} unit="linhas" onChange={setContentPage} />}
      {!loading && mode === 'edit' && canEdit ? (
        <TranscriptEditor
          voiceMatches={voiceMatches}
          fileName={selected.name}
          dataPath={currentDataPath}
          segments={segments}
          drafts={drafts}
          page={contentPage}
          pageSize={BLOCK_PAGE_SIZE}
          mediaAvailable={mediaAvailable}
          initialIncludeVtt={hasVtt || vtt}
          density={density}
          busy={Boolean(desktop.task || desktop.queue.activeId || desktop.queue.running)}
          onDraftsChange={setDrafts}
          onDiscardAll={() => setDrafts(createDraftSegments(segments))}
          onSaveSuccess={handleSaveSuccess}
        />
      ) : (
        <>
          {allowEdit && isTranscript && segments.length > 0 && (
            <VideoSpeakersPanel
              dataPath={currentDataPath}
              segments={segments}
              mediaAvailable={mediaAvailable}
              includeVtt={hasVtt || vtt}
              density={density}
              busy={Boolean(desktop.task || desktop.queue.activeId || desktop.queue.running)}
              onUpdated={handleSaveSuccess}
            />
          )}
          <section tabIndex={0} aria-label={`Conteúdo de ${selected.name}`} className="min-h-80 max-h-[65vh] overflow-auto rounded-xl border border-lauda-line bg-lauda-paper p-5 select-text">
            {loading ? <p role="status" className="text-xs text-lauda-inkSoft">Carregando conteúdo...</p> : mode === 'structured' && isSubtitle && cues.length ? <table className="w-full text-left text-xs"><caption className="sr-only">Legendas de {selected.name}</caption><thead><tr className="border-b border-lauda-line"><th scope="col" className="p-2">Tempo</th><th scope="col" className="p-2">Legenda</th></tr></thead><tbody>{pagedCues.map((cue, index) => <tr key={`${contentPage}-${index}`} className="border-b border-lauda-line"><td className="w-64 whitespace-nowrap p-3 font-mono text-lauda-inkSoft"><span aria-hidden="true">{cue.time}</span><span className="sr-only">{formatSpokenSubtitleRange(cue.time)}</span></td><td className="whitespace-pre-wrap p-3 leading-relaxed">{cue.text}</td></tr>)}</tbody></table> : mode === 'structured' && isTranscript && segments.length ? <ol aria-label={`Trechos da transcrição de ${selected.name}`} className="space-y-4">{pagedSegments.map((segment, index) => <li key={`${contentPage}-${index}`} className="grid grid-cols-1 gap-2 border-b border-lauda-line pb-3 text-sm sm:grid-cols-[160px_1fr] sm:gap-5"><div className="text-xs text-lauda-inkSoft"><p className="font-mono"><span aria-hidden="true">{clock(segment.start)} — {clock(segment.end)}</span><span className="sr-only">{formatSpokenClockRange(segment.start, segment.end)}</span></p><p className="mt-1 font-semibold text-lauda-accent">{segment.speaker || 'Fala'}</p></div><p className="leading-relaxed">{segment.text}</p></li>)}</ol> : <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">{pagedText || 'Este arquivo não contém texto.'}</pre>}
          </section>
        </>
      )}
    </>}
    <dialog
      ref={discardDialogRef}
      aria-labelledby={discardTitleId}
      className="max-w-md rounded-xl border border-lauda-line bg-lauda-paper p-5 text-lauda-ink shadow-xl backdrop:bg-black/50"
      onCancel={event => {
        event.preventDefault();
        setPendingDiscardAction(null);
      }}
      onClose={() => {
        if (pendingDiscardAction) setPendingDiscardAction(null);
      }}
    >
      <div className="space-y-3 text-xs">
        <h3 id={discardTitleId} className="text-sm font-semibold">Alterações não salvas no editor</h3>
        <p className="text-lauda-inkSoft">
          Há {dirtyCount} trecho(s) editado(s) ainda não salvos. Deseja descartar essas alterações antes de continuar?
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            data-dialog-initial-focus
            className={buttonClass}
            onClick={() => setPendingDiscardAction(null)}
          >
            Continuar editando
          </button>
          <button
            type="button"
            className={primaryClass}
            onClick={() => {
              const fn = pendingDiscardAction;
              setPendingDiscardAction(null);
              setDrafts(createDraftSegments(segments));
              fn?.();
            }}
          >
            Descartar e continuar
          </button>
        </div>
      </div>
    </dialog>
  </div>;
};
