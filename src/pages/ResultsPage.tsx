import React, { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Copy, Check, FileText } from 'lucide-react';
import type { JobOptions, OutputDataSummary, OutputWork } from '../types';
import { api, useDesktop, defaults, buttonClass, primaryClass, fieldClass, cardClass } from '../desktop';
import { FileTabsViewer } from '../components/FileTabsViewer';
import { OpenFolderButton } from '../components/ActionButtons';
import { buildMeetingMinutesMarkdown, resolveSpeakerDisplay, SUMMARY_STYLE_LABELS } from '../components/meetingMinutes';
import { formatSpokenDuration, handleLinearKeyNavigation, syncModalDialog } from '../accessibility';

const TABS = ['Visão geral e Resumo', 'Transcrição', 'Legendas', 'Arquivos e Vídeo'] as const;
const TRANSCRIPT = ['.transcript.txt', '.falas.txt'];
const SUBTITLES = ['.srt', '.vtt'];
const REPORT = ['.report.txt'];
const PAGE_SIZE = 60;
const fileUrl = (file: string) => `file:///${file.replace(/\\/g, '/').split('/').map((part, index) => index === 0 && /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part)).join('/').replace(/^\//, '')}`;

export const ResultsPage: React.FC = () => {
  const desktop = useDesktop();
  const scanKey = useId();
  const [works, setWorks] = useState<OutputWork[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [tab, setTab] = useState(0);
  const [search, setSearch] = useState('');
  const term = useDeferredValue(search);
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(0);
  const [summary, setSummary] = useState<OutputDataSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [transcriptQuery, setTranscriptQuery] = useState('');
  const [speaker, setSpeaker] = useState('');
  const [subtitleQuery, setSubtitleQuery] = useState('');
  const [dirty, setDirty] = useState(false);
  const [pendingWork, setPendingWork] = useState<string | null>(null);
  const [seekRequest, setSeekRequest] = useState<{ seconds: number; token: number } | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [copiedMinutes, setCopiedMinutes] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const tabs = useRef<HTMLElement>(null);
  const generation = useRef(0);
  const handledRequest = useRef<number | undefined>();
  const request = desktop.requestedResult;
  const root = request?.outputDir || desktop.outputDir;
  const selected = works.find(w => w.id === selectedId);
  const selectedRoot = selected?.history?.output_dir || root;
  const filtered = useMemo(() => works.filter(w => `${w.title} ${w.id}`.toLocaleLowerCase().includes(term.toLocaleLowerCase()) && (status === 'all' || (status === 'error' ? ['erro', 'error'].includes(w.status) : !['erro', 'error'].includes(w.status)))), [works, term, status]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pages - 1);
  const busy = Boolean(desktop.task || desktop.queue.activeId || desktop.queue.running);

  async function refresh() {
    if (!root) return;
    const current = ++generation.current;
    setLoading(true);
    try {
      const result = await api().getOutputWorks(root, { scanKey });
      if (generation.current !== current) return;
      setWorks(result);
      const requested = handledRequest.current !== request?.token ? result.find(w => (request?.dataPath && w.dataPath === request.dataPath) || w.artifacts.some(f => f.path === request?.filePath)) : undefined;
      handledRequest.current = request?.token;
      setSelectedId(old => requested?.id || (result.some(w => w.id === old) ? old : result[0]?.id || ''));
      if (requested) {
        setTab(request?.page === 'transcript' ? 1 : request?.page === 'subtitles' ? 2 : request?.page === 'files' ? 3 : 0);
        if (typeof request?.seekSeconds === 'number' && Number.isFinite(request.seekSeconds)) {
          setSeekRequest({ seconds: request.seekSeconds, token: request.token ?? Date.now() });
        }
      }
    } catch (error) { if (generation.current === current) desktop.error(error); }
    finally { if (generation.current === current) setLoading(false); }
  }
  useEffect(() => { void refresh(); return () => { generation.current++; void api().cancelOutputFiles?.(scanKey).catch(() => {}); }; }, [root, request?.token]);
  useEffect(() => { setPage(0); }, [term, status]);
  useEffect(() => { syncModalDialog(dialog.current, pendingWork !== null); }, [pendingWork]);
  useEffect(() => {
    let cancelled = false; setSummary(null); setSpeaker(''); setTranscriptQuery(''); setSubtitleQuery('');
    if (selected?.dataPath) void api().readOutputSummary?.(selected.dataPath).then(value => { if (!cancelled) setSummary(value); }).catch(desktop.error);
    return () => { cancelled = true; };
  }, [selected?.id, selected?.dataPath, selected?.artifacts]);
  useEffect(() => {
    setRenameTitle(summary?.title || selected?.title || '');
  }, [summary?.title, selected?.id, selected?.title]);
  useEffect(() => () => { if (copyTimer.current) clearTimeout(copyTimer.current); }, []);
  const speakerStats = useMemo(() => {
    const stats = new Map<string, number>();
    for (const segment of summary?.segments || []) {
      const name = segment.speaker ? resolveSpeakerDisplay(segment.speaker, summary?.voiceMatches) : 'Fala';
      stats.set(name, (stats.get(name) || 0) + Math.max(0, segment.end - segment.start));
    }
    return [...stats];
  }, [summary]);
  const minutesMarkdown = useMemo(() => {
    if (!selected) return '';
    return buildMeetingMinutesMarkdown({
      title: summary?.title || selected.title,
      date: summary?.createdAt || selected.date,
      duration: summary?.duration ?? selected.duration,
      language: summary?.language,
      speakerStats,
      summary: summary?.summary,
      segments: summary?.segments,
      voiceMatches: summary?.voiceMatches,
    });
  }, [selected, summary, speakerStats]);
  async function copyMinutes() {
    if (!minutesMarkdown) return;
    try {
      await api().copyText(minutesMarkdown);
      setCopiedMinutes(true);
      desktop.notify('Ata copiada em Markdown.');
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopiedMinutes(false), 2000);
    } catch (error) {
      desktop.error(error);
    }
  }
  async function chooseWork(id: string) {
    setSelectedId(id);
    const work = works.find(w => w.id === id);
    if (work && !work.artifacts.length && work.history?.output_dir) {
      try {
        const entries = await api().getOutputWorks(work.history.output_dir, { scanKey: `${scanKey}-history` });
        const match = entries.find(w => w.id === id);
        if (match) setWorks(previous => previous.map(w => w.id === id ? match : w));
      } catch (error) { desktop.error(error); }
    }
  }
  async function reloadSummary() {
    if (selected?.dataPath) setSummary(await api().readOutputSummary!(selected.dataPath));
  }
  const act = (fn: () => Promise<unknown>) => { void fn().catch(desktop.error); };
  const selectedWorkFolder = useMemo(() => {
    if (!selected) return '';
    if (selected.dataPath && /[\\/]\.lauda[\\/][^\\/]+$/i.test(selected.dataPath)) return selected.id;
    const visible = selected.artifacts.find(f => !/[\\/]\.(?:arquivos|lauda)[\\/]/i.test(f.path));
    if (visible) return visible.path.replace(/[\\/][^\\/]+$/, '');
    return selectedRoot;
  }, [selected, selectedRoot]);
  async function applyJobRename(useAi: boolean) {
    if (!selected?.dataPath) return;
    setRenaming(true);
    try {
      const result = await desktop.runTask('rename-job', {
        data_path: selected.dataPath,
        use_ai: useAi,
        ...(useAi ? {} : { title: renameTitle.trim() }),
      });
      if (!result.ok) return;
      desktop.notify(String(result.message || 'Título aplicado.'));
      await refresh();
      await reloadSummary();
    } catch (error) {
      desktop.error(error);
    } finally {
      setRenaming(false);
    }
  }
  async function retry(video = false) {
    if (!selected?.dataPath) return;
    await api().enqueueJobs([{ ...defaults.options, ...desktop.prefs.options, input_path: selected.dataPath, output_dir: selectedRoot, postprocess_from: selected.dataPath, retry_outputs: !video, retry_video: video, auto_title: false, move_original: false, ...(video && summary?.videoPlanEntries?.length ? { output_plan: summary.videoPlanEntries } : {}) } as JobOptions]);
    await api().startQueue();
    desktop.notify(video ? 'Regeração do vídeo iniciada na fila.' : 'Repetição das saídas iniciada na fila.');
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap gap-2"><input aria-label="Buscar trabalhos" placeholder="Buscar trabalhos..." className={`${fieldClass} min-w-40 flex-1`} value={search} onChange={e => setSearch(e.target.value)} /><select aria-label="Filtrar trabalhos por status" className={`${fieldClass} !w-auto`} value={status} onChange={e => setStatus(e.target.value)}><option value="all">Todos os trabalhos</option><option value="available">Disponíveis</option><option value="error">Com erro</option></select><button className={buttonClass} disabled={loading || dirty} onClick={() => void refresh()}>Atualizar trabalhos</button></div>
    {loading && <p role="status">Lendo trabalhos...</p>}
    <div className="grid items-start gap-4 xl:grid-cols-[260px_minmax(0,1fr)]">
      <section aria-label="Trabalhos disponíveis" className={`${cardClass} max-h-[70vh] overflow-auto`}>
        <p className="text-xs">{filtered.length} trabalhos</p>
        {pages > 1 && <nav aria-label="Paginação de trabalhos" className="flex gap-2"><button className={buttonClass} disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Anterior</button><span>{safePage + 1}/{pages}</span><button className={buttonClass} disabled={safePage === pages - 1} onClick={() => setPage(safePage + 1)}>Próxima</button></nav>}
        {filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE).map(work => <button key={work.id} type="button" aria-pressed={selectedId === work.id} className={`${buttonClass} !block w-full text-left ${selectedId === work.id ? '!border-lauda-accent' : ''}`} onClick={() => { if (work.id === selectedId) return; if (dirty) setPendingWork(work.id); else void chooseWork(work.id); }}><strong className="block break-words">{work.title}</strong><span className="block text-[11px] font-normal">{work.date ? new Date(work.date).toLocaleString('pt-BR') : 'Data não registrada'} · {work.status} · {work.artifacts.length} arquivos</span>{work.duration != null && <span className="text-[11px]">{formatSpokenDuration(work.duration)}</span>}</button>)}
        {!loading && !filtered.length && <div className="space-y-2 rounded-lg bg-lauda-surface p-4 text-center text-xs text-lauda-inkSoft">
          <FileText aria-hidden="true" className="mx-auto text-lauda-accent" />
          <p>{works.length ? 'Nenhum trabalho corresponde aos filtros.' : 'Nenhum trabalho nesta pasta de saída.'}</p>
          {works.length > 0
            ? <button type="button" className={buttonClass} onClick={() => { setSearch(''); setStatus('all'); }}>Limpar filtros</button>
            : <button type="button" className={buttonClass} onClick={() => desktop.navigate?.('job')}>Abrir Novo trabalho</button>}
        </div>}
      </section>
      {selected && <article aria-label={`Trabalho ${selected.title}`} className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold">{summary?.title || selected.title}</h2>
            <p className="text-xs text-lauda-inkSoft">{summary?.duration != null ? formatSpokenDuration(summary.duration) : selected.duration != null ? formatSpokenDuration(selected.duration) : 'Duração não registrada'} · {selected.status}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={buttonClass}
              disabled={!minutesMarkdown || (!summary?.summary?.available && !(summary?.segments?.length))}
              onClick={() => void copyMinutes()}
            >
              {copiedMinutes ? <Check aria-hidden="true" size={14} /> : <Copy aria-hidden="true" size={14} />}
              {copiedMinutes ? '✓ Ata copiada' : 'Copiar Ata'}
            </button>
            {selectedWorkFolder && <OpenFolderButton path={selectedWorkFolder} label="Abrir pasta do trabalho" />}
          </div>
        </div>
        {selected.dataPath && (
          <details className="rounded-lg border border-lauda-line bg-lauda-surface/50 p-3 text-xs">
            <summary className="cursor-pointer font-semibold">Renomear arquivos / título por IA (&lt; 15 palavras)</summary>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                aria-label="Novo título do trabalho"
                className={`${fieldClass} min-w-48 flex-1 !py-1.5 !text-xs`}
                placeholder="Ex.: Alinhamento de entregas Dashfull e Lybber"
                value={renameTitle}
                onChange={e => setRenameTitle(e.target.value)}
              />
              <button type="button" className={buttonClass} disabled={busy || renaming || !renameTitle.trim()} onClick={() => void applyJobRename(false)}>Aplicar título</button>
              <button type="button" className={primaryClass} disabled={busy || renaming} onClick={() => void applyJobRename(true)}>Gerar título por IA (&lt; 15 palavras)</button>
            </div>
            <p className="mt-1 text-[11px] text-lauda-inkSoft">Atualiza os arquivos gerados e o registro no Hub, mantendo o arquivo de mídia original intacto.</p>
          </details>
        )}
        <nav ref={tabs} aria-label="Seções do trabalho" role="tablist" className="flex flex-wrap gap-2">{TABS.map((label, index) => <button key={label} id={`${scanKey}-tab-${index}`} aria-controls={`${scanKey}-panel-${index}`} role="tab" aria-selected={tab === index} tabIndex={tab === index ? 0 : -1} className={`${buttonClass} ${tab === index ? '!border-lauda-accent' : ''}`} onClick={() => setTab(index)} onKeyDown={event => { handleLinearKeyNavigation(event, tabs.current, 'button', 'horizontal'); const all = [...tabs.current!.querySelectorAll('button')]; const focused = all.indexOf(document.activeElement as HTMLButtonElement); if (focused >= 0) setTab(focused); }}>{label}</button>)}</nav>
        {[0,1,2,3].map(index => <section key={`${selected.id}-${index}`} id={`${scanKey}-panel-${index}`} role="tabpanel" aria-labelledby={`${scanKey}-tab-${index}`} hidden={tab !== index}>
          {index === 0 && <div className="space-y-4">
            {selected.history?.detail && <p role="status">{selected.history.detail}</p>}
            {summary?.warnings?.map((warning,i) => <p role="status" key={i}>{warning}</p>)}
            <section className={cardClass}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold">Resumo</h3>
                  {summary?.summary?.style && SUMMARY_STYLE_LABELS[summary.summary.style] && (
                    <span className="rounded-full border border-lauda-line bg-lauda-surface px-2 py-0.5 text-[11px] text-lauda-inkSoft">{SUMMARY_STYLE_LABELS[summary.summary.style]}</span>
                  )}
                </div>
                <button
                  type="button"
                  className={buttonClass}
                  disabled={!minutesMarkdown || (!summary?.summary?.available && !(summary?.segments?.length))}
                  onClick={() => void copyMinutes()}
                >
                  {copiedMinutes ? <Check aria-hidden="true" size={13} /> : <Copy aria-hidden="true" size={13} />}
                  {copiedMinutes ? '✓ Copiado' : 'Copiar Ata (Markdown)'}
                </button>
              </div>
              <p className="whitespace-pre-wrap text-sm select-text">{summary?.summary?.summary || 'Este trabalho não possui resumo disponível.'}</p>{(['topics','action_items','quotes'] as const).map((key,i) => <div key={key}><h4 className="font-semibold text-sm">{['Tópicos','Itens de ação','Citações'][i]}</h4><ul className="list-disc pl-5 text-sm">{summary?.summary?.[key]?.map((text,j) => <li key={j}>{text}</li>)}</ul></div>)}</section>
            <section className={cardClass}><h3 className="font-bold">Falantes</h3>{speakerStats.map(([name,seconds]) => <p key={name} className="text-sm">{name}: {formatSpokenDuration(seconds)}</p>)}<button className={buttonClass} onClick={() => setTab(1)}>Nomear falantes deste vídeo</button></section>
            <details className={cardClass}><summary className="cursor-pointer text-sm font-bold">Laudo técnico</summary><FileTabsViewer outputDir={root} suppliedFiles={selected.artifacts} suppliedDataPath={selected.dataPath} fileExtensions={REPORT} emptyMessage="Laudo técnico não disponível." /></details>
          </div>}
          {index === 1 && <div className="space-y-3"><div className="flex flex-wrap gap-2"><input aria-label="Buscar na transcrição" className={`${fieldClass} flex-1`} value={transcriptQuery} onChange={e => setTranscriptQuery(e.target.value)} /><select aria-label="Filtrar por falante" className={`${fieldClass} !w-auto`} value={speaker} onChange={e => setSpeaker(e.target.value)}><option value="">Todos os falantes</option>{speakerStats.map(([name]) => <option key={name}>{name}</option>)}</select></div><FileTabsViewer outputDir={root} suppliedFiles={selected.artifacts} suppliedDataPath={selected.dataPath} fileExtensions={TRANSCRIPT} suppliedPath={request?.filePath} seekRequest={seekRequest} allowEdit onContentUpdated={() => { void reloadSummary().catch(desktop.error); }} contentQuery={transcriptQuery} speakerFilter={speaker} onDirtyChange={setDirty} emptyMessage="Transcrição de texto não disponível neste trabalho." /></div>}
          {index === 2 && <div className="space-y-3"><input aria-label="Buscar nas legendas" className={fieldClass} value={subtitleQuery} onChange={e => setSubtitleQuery(e.target.value)} /><details className={cardClass}><summary className="cursor-pointer text-sm">Gerar legendas que faltam</summary><p className="text-xs">Usa os trechos deste trabalho, preservando as legendas existentes.</p><button className={buttonClass} disabled={busy || !selected.dataPath} onClick={() => act(async () => { const result = await desktop.runTask('backfill', { output_dir: selectedRoot, data_path: selected.dataPath, density: desktop.prefs.options.subtitle_density || 'equilibrada', formats: ['srt','vtt'] }); if (result.ok) desktop.notify(String(result.message || 'Legendas geradas.')); await refresh(); })}>Gerar as que faltam</button></details><FileTabsViewer outputDir={root} suppliedFiles={selected.artifacts} suppliedDataPath={selected.dataPath} fileExtensions={SUBTITLES} contentQuery={subtitleQuery} emptyMessage="Este trabalho não possui legendas." /></div>}
          {index === 3 && <section className={cardClass}>
            <div className="flex flex-wrap gap-2"><button className={buttonClass} disabled={busy || !selected.dataPath} onClick={() => act(() => retry())}>Repetir saídas que faltaram</button><button className={buttonClass} disabled={busy || !selected.dataPath || !summary?.mediaAvailable} onClick={() => act(() => retry(true))}>Regerar vídeo</button><button className={buttonClass} disabled={!selected.dataPath || !summary?.mediaAvailable} onClick={() => desktop.openResult?.({ page: 'video', dataPath: selected.dataPath, outputDir: selectedRoot })}>Abrir no editor de vídeo</button></div>
            <ul className="divide-y divide-lauda-line">{selected.artifacts.map(file => <li key={file.path} className="flex flex-wrap items-center gap-2 py-2 text-xs"><span className="min-w-0 flex-1 break-all">{file.name}</span><button className={buttonClass} aria-label={`Abrir ${file.name}`} onClick={() => act(() => api().openPath(file.path))}>Abrir</button><button className={buttonClass} aria-label={`Mostrar ${file.name} na pasta`} onClick={() => act(() => api().revealPath(file.path))}>Mostrar na pasta</button></li>)}</ul>
            {selected.artifacts.filter(f => /\.legendado\.(mp4|mkv)$/i.test(f.name)).map(file => <div key={file.path}><p className="text-xs">{file.name}</p><video controls preload="metadata" className="max-h-96 w-full" src={fileUrl(file.path)} aria-label={`Vídeo ${file.name}`} /><p className="text-xs text-lauda-inkSoft">Se o formato não reproduzir aqui, use Abrir para assistir no aplicativo externo.</p></div>)}
            {!selected.artifacts.length && <p className="text-xs">Os arquivos deste registro não estão na pasta consultada. O histórico foi preservado.</p>}
          </section>}
        </section>)}
      </article>}
    </div>
    <dialog ref={dialog} aria-label="Alterações não salvas" onCancel={() => setPendingWork(null)} className={cardClass}><p>Há alterações não salvas. Descartar e abrir outro trabalho?</p><button data-dialog-initial-focus className={buttonClass} onClick={() => setPendingWork(null)}>Continuar editando</button><button className={primaryClass} onClick={() => { void chooseWork(pendingWork!); setPendingWork(null); setDirty(false); }}>Descartar e continuar</button></dialog>
  </div>;
};
