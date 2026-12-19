import { useEffect, useId, useRef, useState } from 'react';
import type { JobOptions, WatchFolderStatus } from '../../electron/contracts';
import { api, useDesktop, defaults, Field, Toggle, fieldClass, cardClass, buttonClass, primaryClass } from '../desktop';
import { applyJobGoal, JOB_GOALS, type JobGoal } from '../jobGoals';
import { captureProject, useProjectLibrary } from '../projects';
import { OutputPlanPicker, formPlan, withPlan } from './OutputPlanPicker';
import { syncModalDialog } from '../accessibility';
import { entryLabel } from '../../electron/output-plan';

function useWatchFolders() {
  const [status, setStatus] = useState<WatchFolderStatus>({ rules: [], active: 0, scanning: false, events: [] });
  const [error, setError] = useState('');
  useEffect(() => {
    if (!window.laudaAPI?.getWatchFolders) return;
    let mounted = true;
    const unsubscribe = api().onWatchFoldersChanged(next => { if (mounted) setStatus(next); });
    void api().getWatchFolders().then(next => { if (mounted) setStatus(next); }).catch(value => { if (mounted) setError(String(value)); });
    return () => { mounted = false; unsubscribe(); };
  }, []);
  return { status, setStatus, error, setError };
}

export function WatchFolderIndicator() {
  const { status, error } = useWatchFolders();
  if (!status.active && !status.error && !error) return null;
  return <span data-testid="watch-folder-indicator" className="text-xs text-lauda-inkSoft" title={status.error || error || 'Monitoramento ativo enquanto o aplicativo estiver aberto. Configure em Configurações → Pastas monitoradas.'}>
    {status.error || error ? 'Monitoramento indisponível' : `${status.active} pasta(s) monitorada(s)`}
  </span>;
}

export function WatchFoldersPanel({ currentOptions, compact = false }: { currentOptions?: JobOptions; compact?: boolean }) {
  const desktop = useDesktop();
  const projects = useProjectLibrary();
  const { status, setStatus, error, setError } = useWatchFolders();
  const [folder, setFolder] = useState('');
  const [recursive, setRecursive] = useState(false);
  const [autoStart, setAutoStart] = useState(false);
  const [includeExisting, setIncludeExisting] = useState(false);
  const [goal, setGoal] = useState<JobGoal>('custom');
  const [projectId, setProjectId] = useState('');
  const [stabilitySeconds, setStabilitySeconds] = useState(10);
  const [optionDraft, setOptionDraft] = useState<Partial<JobOptions>>({});
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const options = { ...defaults.options, ...desktop.prefs.options, ...currentOptions, ...optionDraft } as JobOptions;
  useEffect(() => syncModalDialog(dialogRef.current, confirm), [confirm]);

  async function act(action: () => Promise<WatchFolderStatus>) {
    setBusy(true); setError('');
    try { setStatus(await action()); }
    catch (value) { setError(value instanceof Error ? value.message : String(value)); }
    finally { setBusy(false); }
  }
  async function add(confirmed = false) {
    if (includeExisting && !confirmed) { setConfirm(true); return; }
    setConfirm(false);
    await act(async () => {
      const result = await api().addWatchFolder({ folder, recursive, autoStart, includeExisting, confirmExisting: confirmed, stabilitySeconds, goal,
        options: { ...options, input_path: undefined, project_snapshot: captureProject(projects.library, projectId) },
      });
      setFolder(''); desktop.notify('Pasta monitorada adicionada.');
      return result;
    });
  }
  return <details className={cardClass} open={compact ? undefined : true}>
    <summary className="cursor-pointer text-sm font-bold">Pastas monitoradas</summary>
    <div className="space-y-4" data-testid="watch-folders-panel">
      <p className="text-xs text-lauda-inkSoft">Enquanto o aplicativo estiver aberto, novos áudios e vídeos entram na fila após ficarem estáveis e fechados. Pausas, paradas, limites e agendamentos são respeitados. As opções abaixo ficam capturadas na regra.</p>
      {(error || status.error) && <p role="alert" className="text-sm text-red-500">{error || status.error}</p>}
      <ul className="space-y-2" aria-label="Regras de pasta monitorada">
        {status.rules.map(rule => <li key={rule.id} className="rounded border border-lauda-line p-3 text-xs space-y-2">
          <p className="break-all font-semibold">{rule.folder}</p>
          <p>{rule.enabled ? 'Ativa' : 'Pausada'} · {JOB_GOALS.find(g => g.id === rule.goal)?.label} · {rule.recursive ? 'Com subpastas' : 'Só esta pasta'} · {rule.autoStart ? 'Iniciar automaticamente' : 'Apenas adicionar'} · estabilidade {rule.stabilitySeconds} s</p>
          <p>Projeto: {rule.options.project_snapshot?.name || 'Sem projeto'} · Modelo: {rule.options.model || 'Padrão'} · Saídas: {rule.options.output_plan?.map(entryLabel).join(', ')}</p>
          <p className="break-all">Destino: {rule.options.output_dir}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass} disabled={busy} aria-label={`${rule.enabled ? 'Pausar' : 'Retomar'} monitoramento de ${rule.folder}`} onClick={() => void act(() => api().setWatchFolderEnabled(rule.id, !rule.enabled))}>{rule.enabled ? 'Pausar monitoramento' : 'Retomar monitoramento'}</button>
            <button type="button" className={buttonClass} disabled={busy} aria-label={`Remover monitoramento de ${rule.folder}`} onClick={() => void act(() => api().removeWatchFolder(rule.id))}>Remover regra</button>
          </div>
        </li>)}
      </ul>
      <fieldset disabled={busy || !!status.error} className="space-y-4">
        <legend className="text-sm font-semibold">Adicionar pasta monitorada</legend>
        <Field label="Pasta de entrada"><input className={fieldClass} value={folder} onChange={e => setFolder(e.target.value)} /></Field>
        <button type="button" className={buttonClass} onClick={() => void act(async () => { const selected = await api().selectFolder(); if (selected) setFolder(selected); return api().getWatchFolders(); })}>Escolher pasta de entrada</button>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Objetivo da pasta"><select className={fieldClass} value={goal} onChange={e => { const next = e.target.value as JobGoal; setGoal(next); setOptionDraft(applyJobGoal(options, next)); }}>{JOB_GOALS.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}</select></Field>
          <Field label="Projeto da pasta"><select className={fieldClass} value={projectId} onChange={e => setProjectId(e.target.value)}><option value="">Sem projeto</option>{projects.library.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Pasta de saídas" hint="Escolha um destino fora das pastas monitoradas para evitar ciclos de importação."><input className={fieldClass} value={options.output_dir || ''} onChange={e => setOptionDraft(old => ({ ...old, output_dir: e.target.value }))} /></Field>
          <Field label="Estabilidade de escrita (segundos)" hint="De 5 a 300 segundos. Gravações abertas são recusadas pelo Windows."><input className={fieldClass} type="number" min={5} max={300} value={stabilitySeconds} onChange={e => setStabilitySeconds(Number(e.target.value))} /></Field>
        </div>
        {projects.error && <p role="alert">{projects.error}</p>}
        <OutputPlanPicker compact form={options} onChange={plan => { setGoal('custom'); setOptionDraft(withPlan(options, plan)); }} />
        <Toggle checked={recursive} onChange={setRecursive} label="Incluir subpastas" />
        <Toggle checked={autoStart} onChange={setAutoStart} label="Iniciar fila automaticamente" />
        <p className="text-xs text-lauda-inkSoft">Desligado: apenas adicionar à fila. Ligado: iniciar se a fila estiver ociosa, sem pausa, parada ou agendamento. Uma fila já em execução continua normalmente.</p>
        <Toggle checked={includeExisting} onChange={setIncludeExisting} label="Incluir arquivos já existentes (exige confirmação)" />
        <p className="text-xs text-lauda-inkSoft">Por padrão, caminhos já existentes são ignorados permanentemente nesta regra. Pausar preserva a regra e a deduplicação; ao retomar, novos arquivos acumulados aguardam a janela de estabilidade. Remover não cancela trabalhos enfileirados. Recriar uma regra inicia um novo histórico.</p>
        <button type="button" className={primaryClass} disabled={!folder.trim() || !formPlan(options).length || projects.loading} onClick={() => void add()}>Adicionar monitoramento</button>
      </fieldset>
      <details><summary className="cursor-pointer text-xs">Atividade recente do monitoramento</summary><ul className="mt-2 space-y-1 text-xs break-all">{status.events.map((e, i) => <li key={i}>{new Date(e.at).toLocaleTimeString('pt-BR')} · {e.message}</li>)}</ul><p className="text-xs">Registro persistente completo em Logs → Abrir pasta de logs.</p></details>
    </div>
    <dialog ref={dialogRef} aria-labelledby={titleId} onCancel={e => { e.preventDefault(); setConfirm(false); }} className="max-w-lg rounded-xl border border-lauda-line bg-lauda-paper p-5 text-lauda-ink backdrop:bg-black/50">
      <h3 id={titleId} className="font-bold">Incluir arquivos existentes?</h3>
      <p className="my-4 text-sm">Todos os áudios e vídeos já presentes em {folder} poderão entrar na fila com as opções escolhidas.</p>
      <div className="flex gap-2"><button type="button" autoFocus className={buttonClass} onClick={() => setConfirm(false)}>Cancelar</button><button type="button" className={primaryClass} onClick={() => void add(true)}>Confirmar inclusão e ativar</button></div>
    </dialog>
  </details>;
}
