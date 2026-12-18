import React, { useEffect, useState } from 'react';
import type { PageKey, Preferences, QueueState, ScheduleReconcileAction, ScheduleReconciliation, TaskProgress, TaskAction, TaskResult } from './types';
import { Desktop, defaults, api, iconButtonClass } from './desktop';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { JobPage } from './pages/JobPage';
import { ReportPage } from './pages/ReportPage';
import { LogPage } from './pages/LogPage';
import { TranscriptPage } from './pages/TranscriptPage';
import { SubtitlesPage } from './pages/SubtitlesPage';
import { FilesPage } from './pages/FilesPage';
import { LimitsPage } from './pages/LimitsPage';
import { SettingsPage } from './pages/SettingsPage';
import { HelpPage } from './pages/HelpPage';
const titles: Record<PageKey, string> = { job: 'Novo Trabalho', report: 'Relatório', log: 'Registro', transcript: 'Transcrição', subtitles: 'Legendas', files: 'Arquivos', limits: 'Desempenho', settings: 'Configurações', help: 'Ajuda' };
export const App: React.FC = () => {
  const [page, setPage] = useState<PageKey>('job');
  const [prefs, setPrefs] = useState<Preferences>(defaults);
  const [queue, setQueue] = useState<QueueState>({ items: [], running: false, paused: false, activeId: null, schedule: null, controlState: 'idle', controlMessage: null, stopped: false });
  const [reconciliation, setReconciliation] = useState<ScheduleReconciliation | null>(null);
  const [task, setTask] = useState<TaskProgress | null>(null);
  const [error, setError] = useState('');
  const [systemDark, setSystemDark] = useState(() => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)').matches : false));
  const darkMode = prefs.theme === 'escuro' || (prefs.theme === 'auto' && systemDark);
  function reportError(value: unknown) { setError(value instanceof Error ? value.message : String(value)); }
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const listener = () => setSystemDark(media.matches);
    media.addEventListener('change', listener);
    if (!window.laudaAPI) { setError('A interface está aberta no navegador. Use o aplicativo Lauda Local para processar arquivos.'); return () => media.removeEventListener('change', listener); }
    const unsubscribe = api().onQueueChanged(setQueue);
    const unReconcile = api().onScheduleReconciliation(setReconciliation);
    const unQueueError = api().onQueueError(reportError);
    const unTask = api().onTaskProgress(setTask);
    void api().getPrefs().then(setPrefs).catch(reportError);
    void api().getQueue().then(setQueue).catch(reportError);
    void api().getScheduleReconciliation().then(setReconciliation).catch(reportError);
    return () => { unsubscribe(); unReconcile(); unQueueError(); unTask(); media.removeEventListener('change', listener); };
  }, []);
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
      case 'job': return <JobPage />;
      case 'report': return <ReportPage outputDir={outputDir} />;
      case 'transcript': return <TranscriptPage outputDir={outputDir} />;
      case 'subtitles': return <SubtitlesPage outputDir={outputDir} />;
      case 'log': return <LogPage />;
      case 'files': return <FilesPage />;
      case 'limits': return <LimitsPage />;
      case 'settings': return <SettingsPage />;
      case 'help': return <HelpPage />;
    }
  };
  return <Desktop.Provider value={{ prefs, queue, reconciliation, task, outputDir, save, error: reportError, runTask, reconcileSchedule, navigate: setPage }}>
    <a href="#main-content" className="skip-link visually-hidden">Pular para o conteúdo principal</a>
    <div className="flex h-screen w-screen overflow-hidden bg-lauda-canvas text-lauda-ink">
      <Sidebar currentPage={page} onPageChange={setPage} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header title={titles[page]} darkMode={darkMode} onToggleTheme={() => { void save({ theme: darkMode ? 'claro' : 'escuro' }).catch(reportError); }} />
        <main id="main-content" tabIndex={-1} className="flex-1 overflow-auto p-6">
          {error && <div role="alert" className="mb-4 flex items-start justify-between gap-4 rounded-xl border border-lauda-danger/40 bg-lauda-danger/10 p-4 text-sm"><span className="select-text">{error}</span><button type="button" className={iconButtonClass} aria-label="Fechar aviso" onClick={() => setError('')}><span aria-hidden="true">✕</span></button></div>}
          {task && <div className="mb-4 rounded-xl border border-lauda-accent/40 bg-lauda-accent/10 p-4 text-sm"><div className="flex items-center justify-between gap-4"><p role="status">{task.message}</p>{['pull-model','benchmark','plan-migration'].includes(task.action) && <button type="button" className="text-xs font-semibold" onClick={() => { void api().cancelTask().catch(reportError); }}>Cancelar operação</button>}</div>{task.fraction !== null && <progress aria-label="Progresso da operação" aria-valuetext={`${Math.round(Math.min(1, Math.max(0, task.fraction)) * 100)}%`} className="mt-2 h-2 w-full" max={1} value={task.fraction} />}</div>}
          {content()}
        </main>
      </div>
    </div>
  </Desktop.Provider>;
};

export default App;
