import React, { Suspense, lazy, useCallback, useEffect, useId, useRef, useState } from 'react';
import { FileAudio, Loader2 } from 'lucide-react';
import type { CloseConfirmationRequest, OpenJobResultTarget, PageKey, Preferences, QueueItem, QueueState, ScheduleReconcileAction, ScheduleReconciliation, TaskProgress, TaskAction, TaskResult } from './types';
import { Desktop, defaults, api, buttonClass, cardClass, iconButtonClass, primaryClass } from './desktop';
import { syncModalDialog } from './accessibility';
import { pickResultTarget } from '../electron/taskbar-progress';
import { countIgnoredDroppedEntries, extractDroppedFilePaths, hasOpenModalDialog, isExternalFileDrag, mergeIncomingMediaPaths } from './globalDragDrop';
import { Sidebar } from './components/Sidebar';
import { UiModeSelector } from './components/UiModeSelector';
import { Header } from './components/Header';
import { MediaFileName } from './components/MediaFileName';
import { JobPage } from './pages/JobPage';

const VideoEditorPage = lazy(() => import('./pages/VideoEditorPage').then(m => ({ default: m.VideoEditorPage })));
const ResultsPage = lazy(() => import('./pages/ResultsPage').then(m => ({ default: m.ResultsPage })));
const LogPage = lazy(() => import('./pages/LogPage').then(m => ({ default: m.LogPage })));
const FilesPage = lazy(() => import('./pages/FilesPage').then(m => ({ default: m.FilesPage })));
const LimitsPage = lazy(() => import('./pages/LimitsPage').then(m => ({ default: m.LimitsPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then(m => ({ default: m.SettingsPage })));
const HelpPage = lazy(() => import('./pages/HelpPage').then(m => ({ default: m.HelpPage })));
const GlobalSearchModal = lazy(() => import('./components/GlobalSearchModal').then(m => ({ default: m.GlobalSearchModal })));

const DROP_WITHOUT_MEDIA = 'Nenhum arquivo de áudio ou vídeo suportado foi encontrado.';
const LEGACY_RESULT_PAGES = new Set<PageKey>(['report', 'transcript', 'subtitles']);
const titles: Record<PageKey, string> = { results: 'Resultados', video: 'Editor de vídeo', job: 'Novo trabalho', report: 'Resultados', log: 'Logs', transcript: 'Resultados', subtitles: 'Resultados', files: 'Arquivos', limits: 'Desempenho', settings: 'Configurações', help: 'Ajuda' };

const PageLoadingFallback: React.FC = () => (
  <div data-testid="page-loading-fallback" role="status" aria-live="polite" className="flex items-center gap-2 rounded-xl border border-lauda-line bg-lauda-surface p-4 text-sm text-lauda-inkSoft">
    <Loader2 aria-hidden="true" size={16} className="shrink-0 animate-spin text-lauda-accent" />
    <span>Carregando tela…</span>
  </div>
);

function formatTaskBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(1).replace('.', ',')} ${units[idx]}`;
}

function formatTaskEta(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `~${total}s restantes`;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins < 60) return `~${mins}m ${String(secs).padStart(2, '0')}s restantes`;
  const hrs = Math.floor(mins / 60);
  return `~${hrs}h ${String(mins % 60).padStart(2, '0')}m restantes`;
}

export const App: React.FC = () => {
  const [page, setPage] = useState<PageKey>('job');
  const [settingsTab, setSettingsTab] = useState<'general' | 'ollama' | 'models' | 'projects'>('general');
  const [prefs, setPrefs] = useState<Preferences>(defaults);
  const [queue, setQueue] = useState<QueueState>({ items: [], running: false, paused: false, activeId: null, schedule: null, controlState: 'idle', controlMessage: null, stopped: false });
  const [reconciliation, setReconciliation] = useState<ScheduleReconciliation | null>(null);
  const [task, setTask] = useState<TaskProgress | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ id: number; message: React.ReactNode } | null>(null);
  const noticeId = useRef(0);
  const [systemDark, setSystemDark] = useState(() => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)').matches : false));
  const [closeReq, setCloseReq] = useState<CloseConfirmationRequest | null>(null);
  const [lastFinishedItem, setLastFinishedItem] = useState<QueueItem | null>(null);
  const [requestedResult, setRequestedResult] = useState<(OpenJobResultTarget & { token: number }) | null>(null);
  const [incomingMedia, setIncomingMedia] = useState<{ token: number; paths: string[] } | null>(null);
  const incomingMediaToken = useRef(0);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [globalSearchMounted, setGlobalSearchMounted] = useState(false);
  const [globalSearchTab, setGlobalSearchTab] = useState<'search' | 'topics'>('search');
  const [globalDropActive, setGlobalDropActive] = useState(false);
  const dragDepthRef = useRef(0);
  const [focusQueueToken, setFocusQueueToken] = useState(0);
  const prevQueueRef = useRef<QueueState | null>(null);
  const closeDialogRef = useRef<HTMLDialogElement | null>(null);
  const closeDialogTitleId = useId();
  const editorDirty = useRef(false);
  const settingsDirty = useRef(false);
  const exitDialog = useRef<HTMLDialogElement>(null);
  const [exitSource, setExitSource] = useState<{ source: 'video' | 'settings'; token: number } | null>(null);
  const exitToken = useRef(0);
  const deferredNavigation = useRef<(() => void) | null>(null);
  const onEditorDirty = useCallback((dirty: boolean) => {
    editorDirty.current = dirty;
    void window.laudaAPI?.setVideoEditorDirty?.(dirty).catch(reportError);
  }, []);
  const onSettingsDirty = useCallback((dirty: boolean) => { settingsDirty.current = dirty; }, []);
  const guardNavigation = useCallback((action: () => void) => {
    if (!editorDirty.current && !settingsDirty.current) { action(); return; }
    deferredNavigation.current = action;
    setExitSource({ source: editorDirty.current ? 'video' : 'settings', token: ++exitToken.current });
  }, []);
  const navigate = useCallback((next: PageKey) => {
    const resolved: PageKey = LEGACY_RESULT_PAGES.has(next) ? 'results' : next;
    if (page === resolved) {
      if (LEGACY_RESULT_PAGES.has(next)) {
        setRequestedResult({ page: next as OpenJobResultTarget['page'], token: Date.now() + Math.random() });
      }
      return;
    }
    guardNavigation(() => {
      if (resolved === 'settings') setSettingsTab('general');
      if (LEGACY_RESULT_PAGES.has(next)) {
        setRequestedResult({ page: next as OpenJobResultTarget['page'], token: Date.now() + Math.random() });
      }
      setPage(resolved);
    });
  }, [page, guardNavigation]);
  const openSettings = useCallback((tab: 'general' | 'ollama' | 'models' | 'projects') => guardNavigation(() => {
    setSettingsTab(tab);
    setPage('settings');
  }), [guardNavigation]);
  const darkMode = prefs.theme === 'escuro' || (prefs.theme === 'auto' && systemDark);

  function reportError(value: unknown) { setError(value instanceof Error ? value.message : String(value)); }
  const notify = useCallback((message: React.ReactNode) => { setNotice({ id: ++noticeId.current, message }); }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const openResult = useCallback((target: OpenJobResultTarget) => guardNavigation(() => {
    const targetPage = target.page || 'transcript';
    setRequestedResult({ ...target, token: Date.now() + Math.random() });
    setPage(['report', 'transcript', 'subtitles', 'files'].includes(targetPage) ? 'results' : targetPage);
    setLastFinishedItem(null);
  }), [guardNavigation]);

  const requestFocusQueue = useCallback(() => guardNavigation(() => {
    setPage('job');
    setFocusQueueToken(token => token + 1);
  }), [guardNavigation]);

  const handleIncomingMedia = useCallback((paths: string[]) => {
    if (!Array.isArray(paths) || paths.length === 0) return;
    guardNavigation(() => {
      setPage('job');
      setIncomingMedia(old => ({
        token: ++incomingMediaToken.current,
        paths: mergeIncomingMediaPaths(old?.paths ?? [], paths),
      }));
    });
  }, [guardNavigation]);

  const handleDroppedPaths = useCallback(async (paths: string[]) => {
    if (!paths.length) return;
    try {
      const found = await api().mediaFromPaths(paths, { requireMediaExtension: true });
      if (!found.length) {
        reportError(DROP_WITHOUT_MEDIA);
        return;
      }
      // Só o aviso do arraste anterior: outros erros continuam até a pessoa fechar.
      setError(old => (old === DROP_WITHOUT_MEDIA ? '' : old));
      const ignored = countIgnoredDroppedEntries(paths, found);
      if (ignored > 0) {
        notify(`${ignored} ${ignored === 1 ? 'item ignorado' : 'itens ignorados'} por não conter áudio ou vídeo suportado.`);
      }
      handleIncomingMedia(found);
    } catch (value) {
      reportError(value);
    }
  }, [handleIncomingMedia, notify]);

  const clearIncomingMedia = useCallback((token: number) => {
    setIncomingMedia(old => (old && old.token === token ? null : old));
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const resetDrag = () => {
      dragDepthRef.current = 0;
      setGlobalDropActive(false);
    };
    const onDragEnter = (event: DragEvent) => {
      if (!isExternalFileDrag(event.dataTransfer)) return;
      if (hasOpenModalDialog(document)) return;
      dragDepthRef.current += 1;
      setGlobalDropActive(true);
    };
    const onDragOver = (event: DragEvent) => {
      if (!isExternalFileDrag(event.dataTransfer)) return;
      event.preventDefault();
      if (hasOpenModalDialog(document)) {
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
        resetDrag();
        return;
      }
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      if (dragDepthRef.current === 0) dragDepthRef.current = 1;
      setGlobalDropActive(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (dragDepthRef.current === 0) return;
      if (event.relatedTarget === null) {
        resetDrag();
        return;
      }
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setGlobalDropActive(false);
    };
    const onDrop = (event: DragEvent) => {
      const external = isExternalFileDrag(event.dataTransfer);
      if (external) event.preventDefault();
      resetDrag();
      if (!external || hasOpenModalDialog(document)) return;
      const fileCount = event.dataTransfer?.files?.length ?? 0;
      const paths = extractDroppedFilePaths(event.dataTransfer, file => window.laudaAPI?.getPathForFile?.(file) || '');
      if (!paths.length) {
        if (fileCount > 0) reportError(DROP_WITHOUT_MEDIA);
        return;
      }
      void handleDroppedPaths(paths);
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragend', resetDrag);
    window.addEventListener('blur', resetDrag);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('dragend', resetDrag);
      window.removeEventListener('blur', resetDrag);
    };
  }, [handleDroppedPaths]);

  const openGlobalSearch = useCallback((tab: 'search' | 'topics' = 'search') => {
    setGlobalSearchTab(tab);
    setGlobalSearchOpen(true);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        const openDialog = document.querySelector('dialog[open]');
        if (openDialog && !globalSearchOpen) return;
        event.preventDefault();
        setGlobalSearchOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [globalSearchOpen]);

  useEffect(() => {
    if (globalSearchOpen) setGlobalSearchMounted(true);
  }, [globalSearchOpen]);

  useEffect(() => {
    syncModalDialog(closeDialogRef.current, Boolean(closeReq));
  }, [closeReq]);
  useEffect(() => { syncModalDialog(exitDialog.current, Boolean(exitSource)); }, [exitSource]);

  useEffect(() => {
    const prev = prevQueueRef.current;
    prevQueueRef.current = queue;
    if (!prev) return;
    if (queue.activeId) {
      setLastFinishedItem(null);
      return;
    }
    const prevById = new Map(prev.items.map(item => [item.id, item]));
    // O status final chega com o item ainda ativo; o encerramento do worker vem depois.
    const newlyDone = queue.items.find(item => ['done', 'error'].includes(item.status) && prevById.has(item.id)
      && (item.id === prev.activeId || prevById.get(item.id)?.status !== item.status));
    if (newlyDone) setLastFinishedItem(newlyDone);
  }, [queue]);

  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const listener = () => setSystemDark(media.matches);
    media.addEventListener('change', listener);
    if (!window.laudaAPI) { setError('A interface está aberta no navegador. Use o aplicativo Lauda Local para processar arquivos.'); return () => media.removeEventListener('change', listener); }
    const unsubscribe = api().onQueueChanged(setQueue);
    const unReconcile = api().onScheduleReconciliation(setReconciliation);
    const unQueueError = api().onQueueError(reportError);
    const unTask = api().onTaskProgress(setTask);
    const unClose = api().onConfirmCloseRequest?.(setCloseReq);
    const unOpenResult = api().onOpenJobResult?.(openResult);
    const unOpenMedia = api().onOpenMediaPaths?.(handleIncomingMedia);
    void api().getPrefs().then(setPrefs).catch(reportError);
    void api().getQueue().then(setQueue).catch(reportError);
    void api().getScheduleReconciliation().then(setReconciliation).catch(reportError);
    void api().consumeLaunchMedia?.().then(paths => {
      if (Array.isArray(paths) && paths.length > 0) handleIncomingMedia(paths);
    }).catch(reportError);
    return () => {
      unsubscribe(); unReconcile(); unQueueError(); unTask();
      unClose?.(); unOpenResult?.(); unOpenMedia?.();
      media.removeEventListener('change', listener);
    };
  }, [openResult, handleIncomingMedia]);

  useEffect(() => { document.documentElement.classList.toggle('dark', darkMode); }, [darkMode]);
  useEffect(() => { document.title = `${titles[page]} — Lauda Local`; }, [page]);

  async function save(patch: Partial<Preferences>) {
    if (!await api().savePrefs(patch)) throw new Error('Não foi possível salvar as preferências.');
    setPrefs(await api().getPrefs());
  }

  async function runTask(action: TaskAction, payload: Record<string, unknown>): Promise<TaskResult> {
    setTask({ action, message: 'Iniciando operação...', fraction: null }); setError('');
    try {
      const result = await api().runTask(action, payload);
      if (!result.ok && !result.cancelled) reportError(result.error || result.message || 'Não foi possível concluir a operação.');
      return result;
    } catch (value) { reportError(value); return { ok: false, error: String(value) }; }
    finally { setTask(null); }
  }

  async function reconcileSchedule(action: ScheduleReconcileAction = 'check'): Promise<ScheduleReconciliation> {
    const result = await api().reconcileSchedule(action);
    setReconciliation(result);
    return result;
  }

  const outputDir = prefs.options.output_dir || '';
  const content = () => {
    switch (page) {
      case 'results':
      case 'report':
      case 'transcript':
      case 'subtitles':
        return <ResultsPage />;
      case 'video': return <VideoEditorPage key={requestedResult?.page === 'video' ? requestedResult.token : 'editor'} onDirtyChange={onEditorDirty} />;
      case 'job': return <JobPage />;
      case 'log': return <LogPage />;
      case 'files': return <FilesPage />;
      case 'limits': return <LimitsPage />;
      case 'settings': return <SettingsPage onDirtyChange={onSettingsDirty} initialTab={settingsTab} />;
      case 'help': return <HelpPage />;
    }
  };

  return <Desktop.Provider value={{ prefs, queue, reconciliation, task, outputDir, save, error: reportError, notify, runTask, reconcileSchedule, navigate, openSettings, openResult, openGlobalSearch, requestedResult, focusQueueToken, requestFocusQueue, incomingMedia, clearIncomingMedia }}>
    <a href="#main-content" className="skip-link visually-hidden">Pular para o conteúdo principal</a>
    <div data-testid="app-shell" className="flex h-screen min-h-0 w-screen overflow-clip bg-lauda-canvas text-lauda-ink">
      <Sidebar queueCount={queue.items.filter(item => ['pending', 'running', 'paused'].includes(item.status)).length} currentPage={page} onPageChange={navigate} />
      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-clip">
        <Header
          modeSelector={<UiModeSelector />}
          title={titles[page]}
          darkMode={darkMode}
          onToggleTheme={() => { void save({ theme: darkMode ? 'claro' : 'escuro' }).catch(reportError); }}
          queue={queue}
          lastFinishedItem={lastFinishedItem}
          onOpenQueue={requestFocusQueue}
          onOpenResult={item => openResult(pickResultTarget(item))}
          onDismissFinished={() => setLastFinishedItem(null)}
          onOpenGlobalSearch={() => openGlobalSearch('search')}
        />
        {error && <div role="alert" className="mx-6 mt-2 flex max-h-32 shrink-0 items-start justify-between gap-4 overflow-auto rounded-xl border border-lauda-danger/40 bg-lauda-danger/10 p-3 text-sm"><span className="min-w-0 break-words select-text">{error}</span><button type="button" className={iconButtonClass} aria-label="Fechar aviso" onClick={() => setError('')}><span aria-hidden="true">✕</span></button></div>}
        {/* Fora do <main>: progresso e cancelamento continuam à vista com a página rolada. */}
        {task && (
          <div data-testid="task-banner" className="mx-6 mt-2 max-h-32 shrink-0 space-y-2 overflow-auto rounded-xl border border-lauda-accent/40 bg-lauda-accent/10 px-4 py-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <Loader2 aria-hidden="true" size={16} className="shrink-0 animate-spin text-lauda-accent" />
                <p role="status" className="min-w-0 break-words font-medium text-lauda-ink">{task.message}</p>
              </div>
              <div className="flex items-center gap-3">
                {task.fraction !== null && (
                  <span className="font-mono text-xs font-semibold text-lauda-accent">
                    {Math.round(Math.min(1, Math.max(0, task.fraction)) * 100)}%
                  </span>
                )}
                {['start-ollama', 'pull-model', 'install-model', 'benchmark', 'plan-migration', 'export-video-clip', 'map-topics', 'ask-transcript', 'regenerate-summary', 'translate-subtitles'].includes(task.action) && (
                  <button type="button" className={buttonClass} onClick={() => { void api().cancelTask().catch(reportError); }}>
                    Cancelar operação
                  </button>
                )}
              </div>
            </div>
            {(task.downloaded_bytes !== undefined || task.speed_bps !== undefined || task.eta_seconds !== undefined) && (
              <div className="flex flex-wrap items-center gap-3 text-xs text-lauda-inkSoft">
                {task.downloaded_bytes !== undefined && (
                  <span>
                    {formatTaskBytes(task.downloaded_bytes)}
                    {task.total_bytes ? ` / ${formatTaskBytes(task.total_bytes)}` : ''}
                  </span>
                )}
                {task.speed_bps !== undefined && task.speed_bps > 0 && (
                  <span>{formatTaskBytes(task.speed_bps)}/s</span>
                )}
                {task.eta_seconds !== undefined && task.eta_seconds !== null && task.eta_seconds >= 0 && (
                  <span>{formatTaskEta(task.eta_seconds)}</span>
                )}
              </div>
            )}
            {task.fraction !== null ? (
              <progress
                aria-label="Progresso da operação"
                aria-valuetext={`${Math.round(Math.min(1, Math.max(0, task.fraction)) * 100)}%`}
                className="h-2 w-full accent-teal-600"
                max={1}
                value={Math.min(1, Math.max(0, task.fraction))}
              />
            ) : (
              <div
                role="progressbar"
                aria-label="Progresso da operação"
                aria-valuetext="Em andamento"
                className="h-2 w-full overflow-hidden rounded-full bg-lauda-line/50"
              >
                <div className="lauda-shimmer h-full w-1/3 rounded-full bg-lauda-accent" />
              </div>
            )}
          </div>
        )}
        <main id="main-content" tabIndex={-1} className={page === 'video' ? 'video-editor-main min-h-0 min-w-0 flex-1' : `min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain p-6 ${page === 'job' ? 'scroll-pb-20' : ''}`}>
          <Suspense fallback={<PageLoadingFallback />}>
            {content()}
          </Suspense>
        </main>
      </div>
    </div>

    <div role="status" aria-atomic="true" className={`pointer-events-none fixed right-4 z-40 max-w-[min(24rem,calc(100vw-2rem))] ${page === 'job' ? 'bottom-20' : 'bottom-4'}`}>
      {notice && <p key={notice.id} className="break-words rounded-lg border border-lauda-accent/50 bg-lauda-paper px-4 py-3 text-sm font-semibold text-lauda-ink shadow-lg">{notice.message}</p>}
    </div>
    {globalDropActive && (
      <div
        data-testid="global-drop-overlay"
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-lauda-canvas/80 p-6 backdrop-blur-sm"
      >
        <div className="max-w-md rounded-2xl border-2 border-dashed border-lauda-accent bg-lauda-paper px-8 py-6 text-center shadow-2xl">
          <FileAudio aria-hidden="true" className="mx-auto mb-3 text-lauda-accent" size={36} />
          <p className="text-base font-bold text-lauda-ink">
            Solte arquivos ou pastas para adicionar em Novo trabalho
          </p>
          <p className="mt-1.5 text-xs text-lauda-inkSoft">
            Áudio e vídeo suportados serão adicionados à seleção atual.
          </p>
        </div>
      </div>
    )}
    <dialog
      ref={exitDialog}
      aria-label={exitSource?.source === 'settings' ? 'Alterações não salvas nas configurações' : 'Alterações não salvas no editor de vídeo'}
      className={`${cardClass} text-lauda-ink`}
      onClose={() => {
        if (exitDialog.current?.open) return;
        deferredNavigation.current = null;
        setExitSource(null);
      }}
    >
      <p>{exitSource?.source === 'settings' ? 'Descartar as alterações feitas nas configurações?' : 'Há alterações não salvas nas legendas. Descartar e sair do editor?'}</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-dialog-initial-focus
          className={buttonClass}
          onClick={() => {
            deferredNavigation.current = null;
            setExitSource(null);
            exitDialog.current?.close();
          }}
        >
          Continuar editando
        </button>
        <button
          type="button"
          className={primaryClass}
          onClick={() => {
            if (exitSource?.source === 'settings') settingsDirty.current = false;
            else editorDirty.current = false;
            const next = deferredNavigation.current;
            deferredNavigation.current = null;
            setExitSource(null);
            exitDialog.current?.close();
            next?.();
          }}
        >
          Descartar e continuar
        </button>
      </div>
    </dialog>
    <dialog
      ref={closeDialogRef}
      aria-labelledby={closeDialogTitleId}
      className="max-w-md rounded-xl border border-lauda-line bg-lauda-paper p-5 text-lauda-ink shadow-xl backdrop:bg-black/50"
      onCancel={event => {
        event.preventDefault();
        setCloseReq(null);
        void api().confirmClose?.(false);
      }}
      onClose={() => {
        if (closeReq) setCloseReq(null);
      }}
    >
      <div className="space-y-3 text-xs">
        <h3 id={closeDialogTitleId} className="text-sm font-bold">
          {closeReq?.maintenance || closeReq?.schedulingEdit ? 'Operação em andamento' : closeReq?.editorDirty ? 'Há legendas com alterações não salvas' : 'Há um processamento ativo'}
        </h3>
        <p className="text-lauda-inkSoft">
          {closeReq?.maintenance || closeReq?.schedulingEdit
            ? 'Aguarde a conclusão da operação de manutenção ou agendamento antes de fechar o Lauda Local.'
            : closeReq?.editorDirty
              ? 'Fechar descarta as alterações feitas desde o último salvamento.'
              : closeReq?.activeName
                ? <>O arquivo <MediaFileName name={closeReq.activeName} /> está sendo processado. Fechar cancela o arquivo atual; a fila restante e os pontos de retomada salvos em disco serão preservados.</>
                : 'O arquivo atual está sendo processado. Fechar cancela o arquivo atual; a fila restante e os pontos de retomada salvos em disco serão preservados.'}
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            data-dialog-initial-focus
            className={buttonClass}
            onClick={() => {
              setCloseReq(null);
              void api().confirmClose?.(false);
            }}
          >
            Continuar trabalhando
          </button>
          {closeReq && !closeReq.maintenance && !closeReq.schedulingEdit && (
            <button
              type="button"
              className={primaryClass}
              onClick={() => {
                setCloseReq(null);
                void api().confirmClose?.(true);
              }}
            >
              {closeReq.editorDirty ? 'Descartar e fechar' : 'Cancelar e fechar'}
            </button>
          )}
        </div>
      </div>
    </dialog>
    {(globalSearchOpen || globalSearchMounted) && (
      <Suspense fallback={null}>
        <GlobalSearchModal
          open={globalSearchOpen}
          initialTab={globalSearchTab}
          onClose={() => setGlobalSearchOpen(false)}
          onSelectResult={openResult}
        />
      </Suspense>
    )}
  </Desktop.Provider>;
};

export default App;
