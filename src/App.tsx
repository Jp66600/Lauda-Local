import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { CloseConfirmationRequest, OpenJobResultTarget, PageKey, Preferences, QueueItem, QueueState, ScheduleReconcileAction, ScheduleReconciliation, TaskProgress, TaskAction, TaskResult } from './types';
import { Desktop, defaults, api, buttonClass, cardClass, iconButtonClass, primaryClass } from './desktop';
import { syncModalDialog } from './accessibility';
import { pickResultTarget } from '../electron/taskbar-progress';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { JobPage } from './pages/JobPage';
import { VideoEditorPage } from './pages/VideoEditorPage';
import { ResultsPage } from './pages/ResultsPage';
import { ReportPage } from './pages/ReportPage';
import { LogPage } from './pages/LogPage';
import { TranscriptPage } from './pages/TranscriptPage';
import { SubtitlesPage } from './pages/SubtitlesPage';
import { FilesPage } from './pages/FilesPage';
import { LimitsPage } from './pages/LimitsPage';
import { SettingsPage } from './pages/SettingsPage';
import { HelpPage } from './pages/HelpPage';

const titles: Record<PageKey, string> = { results: 'Resultados', video: 'Editor de vídeo', job: 'Novo trabalho', report: 'Relatório', log: 'Logs', transcript: 'Transcrição', subtitles: 'Legendas', files: 'Arquivos', limits: 'Desempenho', settings: 'Configurações', help: 'Ajuda' };

export const App: React.FC = () => {
  const [page, setPage] = useState<PageKey>('job');
  const [prefs, setPrefs] = useState<Preferences>(defaults);
  const [queue, setQueue] = useState<QueueState>({ items: [], running: false, paused: false, activeId: null, schedule: null, controlState: 'idle', controlMessage: null, stopped: false });
  const [reconciliation, setReconciliation] = useState<ScheduleReconciliation | null>(null);
  const [task, setTask] = useState<TaskProgress | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ id: number; message: string } | null>(null);
  const noticeId = useRef(0);
  const [systemDark, setSystemDark] = useState(() => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)').matches : false));
  const [closeReq, setCloseReq] = useState<CloseConfirmationRequest | null>(null);
  const [lastFinishedItem, setLastFinishedItem] = useState<QueueItem | null>(null);
  const [requestedResult, setRequestedResult] = useState<(OpenJobResultTarget & { token: number }) | null>(null);
  const [focusQueueToken, setFocusQueueToken] = useState(0);
  const prevQueueRef = useRef<QueueState | null>(null);
  const closeDialogRef = useRef<HTMLDialogElement | null>(null);
  const closeDialogTitleId = useId();
  const editorDirty = useRef(false);
  const settingsDirty = useRef(false);
  const exitDialog = useRef<HTMLDialogElement>(null);
  const [exitSource, setExitSource] = useState<'video' | 'settings' | null>(null);
  const deferredNavigation = useRef<(() => void) | null>(null);
  const onEditorDirty = useCallback((dirty: boolean) => {
    editorDirty.current = dirty;
    void window.laudaAPI?.setVideoEditorDirty?.(dirty).catch(reportError);
  }, []);
  const onSettingsDirty = useCallback((dirty: boolean) => { settingsDirty.current = dirty; }, []);
  const guardNavigation = useCallback((action: () => void) => {
    if (!editorDirty.current && !settingsDirty.current) { action(); return; }
    deferredNavigation.current = action;
    setExitSource(editorDirty.current ? 'video' : 'settings');
  }, []);
  const navigate = useCallback((next: PageKey) => {
    if (page !== next) guardNavigation(() => setPage(next));
  }, [page, guardNavigation]);
  const darkMode = prefs.theme === 'escuro' || (prefs.theme === 'auto' && systemDark);

  function reportError(value: unknown) { setError(value instanceof Error ? value.message : String(value)); }
  const notify = useCallback((message: string) => { setNotice({ id: ++noticeId.current, message }); }, []);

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
    const newlyDone = queue.items.find(item => item.status === 'done' && prevById.get(item.id)?.status !== 'done');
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
    void api().getPrefs().then(setPrefs).catch(reportError);
    void api().getQueue().then(setQueue).catch(reportError);
    void api().getScheduleReconciliation().then(setReconciliation).catch(reportError);
    return () => {
      unsubscribe(); unReconcile(); unQueueError(); unTask();
      unClose?.(); unOpenResult?.();
      media.removeEventListener('change', listener);
    };
  }, [openResult]);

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
      case 'results': return <ResultsPage />;
      case 'video': return <VideoEditorPage key={requestedResult?.page === 'video' ? requestedResult.token : 'editor'} onDirtyChange={onEditorDirty} />;
      case 'job': return <JobPage />;
      case 'report': return <ReportPage outputDir={outputDir} />;
      case 'transcript': return <TranscriptPage outputDir={outputDir} />;
      case 'subtitles': return <SubtitlesPage outputDir={outputDir} />;
      case 'log': return <LogPage />;
      case 'files': return <FilesPage />;
      case 'limits': return <LimitsPage />;
      case 'settings': return <SettingsPage onDirtyChange={onSettingsDirty} />;
      case 'help': return <HelpPage />;
    }
  };

  return <Desktop.Provider value={{ prefs, queue, reconciliation, task, outputDir, save, error: reportError, notify, runTask, reconcileSchedule, navigate, openResult, requestedResult, focusQueueToken, requestFocusQueue }}>
    <a href="#main-content" className="skip-link visually-hidden">Pular para o conteúdo principal</a>
    <div className="flex h-screen w-screen overflow-hidden bg-lauda-canvas text-lauda-ink">
      <Sidebar queueCount={queue.items.filter(item => ['pending', 'running', 'paused'].includes(item.status)).length} currentPage={page} onPageChange={navigate} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header
          title={titles[page]}
          darkMode={darkMode}
          onToggleTheme={() => { void save({ theme: darkMode ? 'claro' : 'escuro' }).catch(reportError); }}
          queue={queue}
          lastFinishedItem={lastFinishedItem}
          onOpenQueue={requestFocusQueue}
          onOpenResult={item => openResult(pickResultTarget(item))}
          onDismissFinished={() => setLastFinishedItem(null)}
        />
        {error && <div role="alert" className="mx-6 mt-2 flex max-h-32 shrink-0 items-start justify-between gap-4 overflow-auto rounded-xl border border-lauda-danger/40 bg-lauda-danger/10 p-3 text-sm"><span className="min-w-0 break-words select-text">{error}</span><button type="button" className={iconButtonClass} aria-label="Fechar aviso" onClick={() => setError('')}><span aria-hidden="true">✕</span></button></div>}
        <main id="main-content" tabIndex={-1} className="flex-1 overflow-auto p-6">
          {task && <div className="mb-4 rounded-xl border border-lauda-accent/40 bg-lauda-accent/10 p-4 text-sm"><div className="flex items-center justify-between gap-4"><p role="status">{task.message}</p>{['pull-model','benchmark','plan-migration','export-video-clip'].includes(task.action) && <button type="button" className="text-xs font-semibold" onClick={() => { void api().cancelTask().catch(reportError); }}>Cancelar operação</button>}</div>{task.fraction !== null && <progress aria-label="Progresso da operação" aria-valuetext={`${Math.round(Math.min(1, Math.max(0, task.fraction)) * 100)}%`} className="mt-2 h-2 w-full" max={1} value={task.fraction} />}</div>}
          {content()}
        </main>
      </div>
    </div>

    <div role="status" aria-atomic="true" className="pointer-events-none fixed bottom-4 right-4 z-40 max-w-[min(24rem,calc(100vw-2rem))]">
      {notice && <p key={notice.id} className="break-words rounded-lg border border-lauda-accent/50 bg-lauda-paper px-4 py-3 text-sm font-semibold text-lauda-ink shadow-lg">{notice.message}</p>}
    </div>
    <dialog ref={exitDialog} aria-label={exitSource === 'settings' ? 'Alterações não salvas nas configurações' : 'Alterações não salvas no editor de vídeo'} className={`${cardClass} text-lauda-ink`} onClose={() => { deferredNavigation.current = null; setExitSource(null); }}>
      <p>{exitSource === 'settings' ? 'Descartar as alterações feitas nas configurações?' : 'Há alterações não salvas nas legendas. Descartar e sair do editor?'}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" data-dialog-initial-focus className={buttonClass} onClick={() => exitDialog.current?.close()}>Continuar editando</button>
        <button type="button" className={primaryClass} onClick={() => {
          if (exitSource === 'settings') settingsDirty.current = false;
          else editorDirty.current = false;
          const next = deferredNavigation.current;
          exitDialog.current?.close();
          next?.();
        }}>Descartar e continuar</button>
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
              : `O arquivo ${closeReq?.activeName || 'atual'} está sendo processado. Fechar cancela o arquivo atual; a fila restante e os pontos de retomada salvos em disco serão preservados.`}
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
  </Desktop.Provider>;
};

export default App;
