import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, CalendarClock, GripVertical, Pause, Play, RotateCcw, X } from 'lucide-react';
import type { Preferences, QueueItem } from '../types';
import { api, useDesktop, buttonClass, iconButtonClass, primaryClass, fieldClass, cardClass, Field, Toggle } from '../desktop';
import { formatDisplayDateTime, formatSpokenDateTime, handleLinearKeyNavigation } from '../accessibility';
import { ProgressBar } from './ProgressBar';
import { capturedJobOptions, describeQueueState, formatCapturedOptions } from './queueState';
export const QUEUE_PAGE_SIZE = 100;
const labels = { pending: 'Na fila', running: 'Processando', paused: 'Pausado', done: 'Concluído', error: 'Erro', cancelled: 'Cancelado' };
function localDateTime(date: Date) { return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }

interface QueueRowProps {
  item: QueueItem;
  pendingIndex: number;
  pendingCount: number;
  isActive: boolean;
  saving: boolean;
  taskBusy: boolean;
  draggingId: string | null;
  prefs: Preferences;
  onDragStart(id: string): void;
  onDragEnd(): void;
  onMove(id: string, direction: number, focusTarget?: boolean): void;
  onDrop(beforeId: string, draggedId: string): void;
  onAction(fn: () => Promise<unknown>): void;
  listRef: React.RefObject<HTMLUListElement | null>;
}

const QueueRow = memo<QueueRowProps>(({
  item, pendingIndex, pendingCount, isActive, saving, taskBusy, draggingId, prefs,
  onDragStart, onDragEnd, onMove, onDrop, onAction, listRef,
}) => {
  const movable = pendingIndex >= 0;
  const capturedSummary = useMemo(() => formatCapturedOptions(item.options), [item.options]);
  return (
    <li
      data-queue-id={item.id}
      draggable={movable && !saving}
      tabIndex={movable ? 0 : undefined}
      aria-label={movable ? `${item.name}, na fila, posição ${pendingIndex + 1} de ${pendingCount}. Use Alt e as setas para cima ou para baixo para reordenar.` : undefined}
      onDragStart={event => {
        if (!movable) return;
        onDragStart(item.id);
        event.dataTransfer.setData('application/x-lauda-queue', item.id);
        event.dataTransfer.effectAllowed = 'move';
      }}
      onDragEnd={onDragEnd}
      onDragOver={event => {
        if (movable && draggingId) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
        }
      }}
      onDrop={event => {
        event.preventDefault();
        onDrop(item.id, event.dataTransfer.getData('application/x-lauda-queue'));
      }}
      onKeyDown={event => {
        if (!movable) return;
        if (event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
          event.preventDefault();
          onMove(item.id, event.key === 'ArrowUp' ? -1 : 1, true);
          return;
        }
        if (event.target === event.currentTarget) {
          handleLinearKeyNavigation(event, listRef.current, 'li[data-queue-id][tabindex="0"]', 'vertical');
        }
      }}
      className={`flex flex-wrap items-center gap-3 rounded-lg py-3 text-xs ${draggingId === item.id ? 'bg-lauda-accent/10' : ''}`}
    >
      <span aria-hidden="true" className={`w-4 shrink-0 ${movable ? 'cursor-grab text-lauda-inkSoft' : 'text-lauda-line'}`} title={movable ? 'Arraste para reordenar' : 'Arquivo fixo'}><GripVertical size={15} /></span>
      <span className={`w-20 shrink-0 font-semibold ${item.status === 'error' ? 'text-lauda-danger' : 'text-lauda-accent'}`}>{labels[item.status]}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold" title={item.options.input_path}>{item.name}</p>
        <p className="mt-1 select-text text-lauda-inkSoft">{item.message}</p>
        {capturedSummary && <p className="mt-0.5 text-[11px] text-lauda-inkSoft">Opções capturadas: {capturedSummary}</p>}
      </div>
      {movable && (
        <div className="flex gap-1">
          <button type="button" aria-label={`Subir ${item.name} na fila`} title={`Subir ${item.name}`} className={buttonClass} disabled={pendingIndex === 0 || saving} onClick={() => onMove(item.id, -1)}><ArrowUp aria-hidden="true" size={13} /></button>
          <button type="button" aria-label={`Descer ${item.name} na fila`} title={`Descer ${item.name}`} className={buttonClass} disabled={pendingIndex === pendingCount - 1 || saving} onClick={() => onMove(item.id, 1)}><ArrowDown aria-hidden="true" size={13} /></button>
        </div>
      )}
      {!isActive && ['done', 'error', 'cancelled'].includes(item.status) && item.outputs?.['data.json'] && (['resumo', 'título'] as const).map(kind => (
        <button key={kind} type="button" aria-label={`Repetir ${kind} de ${item.name}`} title="Reaproveita a transcrição salva com as configurações atuais do Ollama." className={buttonClass} disabled={saving || taskBusy} onClick={() => onAction(async () => { await api().enqueueJobs([{ ...item.options, ...prefs.options, input_path: item.options.input_path, output_dir: item.options.output_dir, ollama_model: prefs.ollama_model, ollama_think: prefs.ollama_think, postprocess_from: item.outputs!['data.json'], summarize: kind === 'resumo', auto_title: kind === 'título', move_original: false }]); await api().startQueue(); })}>Repetir {kind}</button>
      ))}
      {item.outputs?.zip && <button type="button" aria-label={`Mostrar ZIP de ${item.name}`} className={buttonClass} onClick={() => onAction(() => api().revealPath(item.outputs!.zip))}>Mostrar ZIP</button>}
      {['error', 'cancelled'].includes(item.status) && <button type="button" aria-label={`Retomar ${item.name}`} title="Reenfileira com as opções capturadas originalmente e retoma pelos checkpoints salvos." className={buttonClass} disabled={saving || taskBusy} onClick={() => onAction(async () => { await api().enqueueJobs([capturedJobOptions(item.options)]); await api().startQueue(); })}><RotateCcw aria-hidden="true" size={14} />Retomar</button>}
      {!isActive && <button type="button" className={iconButtonClass} disabled={saving} aria-label={`Remover ${item.name} da fila`} title={`Remover ${item.name} da fila`} onClick={() => onAction(() => api().removeJob(item.id))}><X aria-hidden="true" size={15} /></button>}
    </li>
  );
});

export const QueuePanel: React.FC = () => {
  const desktop = useDesktop();
  const { queue, reconciliation } = desktop;
  const active = useMemo(() => queue.items.find(item => item.id === queue.activeId), [queue.items, queue.activeId]);
  const pending = useMemo(() => queue.items.filter(item => item.status === 'pending' && item.id !== queue.activeId), [queue.items, queue.activeId]);
  const pendingIndexMap = useMemo(() => new Map(pending.map((item, idx) => [item.id, idx])), [pending]);
  const ids = useMemo(() => pending.map(item => item.id), [pending]);
  const [date, setDate] = useState(() => localDateTime(new Date(Date.now() + 3600000)));
  const [launchWhenClosed, setLaunch] = useState(navigator.userAgent.includes('Windows'));
  const [wake, setWake] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [page, setPage] = useState(0);
  const listRef = useRef<HTMLUListElement | null>(null);
  const itemNames = useMemo(() => new Map(queue.items.map(item => [item.id, item.name])), [queue.items]);
  useEffect(() => { if (queue.schedule) { setDate(localDateTime(new Date(queue.schedule.startsAt))); setLaunch(queue.schedule.launchWhenClosed); setWake(queue.schedule.wakeComputer); } }, [queue.schedule?.id]);
  const action = useCallback((fn: () => Promise<unknown>) => { setMessage(''); void fn().catch(desktop.error); }, [desktop.error]);
  const move = useCallback((id: string, direction: number, focusTarget = false) => {
    action(async () => {
      const index = ids.indexOf(id), target = index + direction;
      if (index < 0 || target < 0 || target >= ids.length) return;
      const order = [...ids]; [order[index], order[target]] = [order[target], order[index]];
      await api().reorderQueue(order);
      if (focusTarget) {
        requestAnimationFrame(() => {
          listRef.current?.querySelector<HTMLElement>(`li[data-queue-id="${id}"]`)?.focus();
        });
      }
      const movedName = itemNames.get(id) || 'Item';
      setMessage(`Ordem atualizada: ${movedName} agora está na posição ${target + 1} de ${ids.length} aguardando. O arquivo em processamento e seus checkpoints foram preservados.`);
    });
  }, [action, ids, itemNames]);
  const drop = useCallback((before: string, id: string) => {
    action(async () => {
      if (!ids.includes(id) || !ids.includes(before) || id === before) return;
      const order = ids.filter(value => value !== id); order.splice(order.indexOf(before), 0, id);
      await api().reorderQueue(order); setDragging(null);
      setMessage('Ordem atualizada. O processamento atual continua do mesmo ponto.');
    });
  }, [action, ids]);
  const handleDragEnd = useCallback(() => setDragging(null), []);
  async function schedule(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setMessage('');
    try {
      const when = new Date(date);
      if (!Number.isFinite(when.getTime()) || when.getTime() <= Date.now()) throw new Error('Escolha uma data e hora no futuro.');
      await api().scheduleQueue({ startsAt: when.toISOString(), launchWhenClosed, wakeComputer: wake });
      setMessage('Agendamento salvo. A ordem e as opções capturadas dos arquivos permanecem na fila.');
    } catch (error) { desktop.error(error); }
    finally { setSaving(false); }
  }
  const available = !!pending.length || !!active;
  const stateInfo = describeQueueState(queue);
  const totalPages = Math.max(1, Math.ceil(queue.items.length / QUEUE_PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const visibleItems = useMemo(
    () => queue.items.length <= QUEUE_PAGE_SIZE ? queue.items : queue.items.slice(safePage * QUEUE_PAGE_SIZE, (safePage + 1) * QUEUE_PAGE_SIZE),
    [queue.items, safePage],
  );
  const activeIndex = queue.activeId ? queue.items.findIndex(item => item.id === queue.activeId) : -1;
  const activePage = activeIndex >= 0 ? Math.floor(activeIndex / QUEUE_PAGE_SIZE) : -1;
  return <section className={cardClass} aria-label="Fila de processamento">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-sm font-bold">Fila de processamento <span className="font-normal text-lauda-inkSoft">({pending.length} aguardando)</span></h2><p role="status" className={`mt-1 text-xs font-semibold ${stateInfo.isWarning ? 'text-lauda-danger' : 'text-lauda-accent'}`}>{stateInfo.headerLabel}</p>{stateInfo.detail && <p className="mt-1 text-xs text-lauda-inkSoft">{stateInfo.detail}</p>}</div><div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} disabled={saving || !queue.items.some(item => ['done','error','cancelled'].includes(item.status))} onClick={() => action(() => api().clearFinished())}>Limpar concluídos</button><button type="button" className={buttonClass} disabled={!available || (!queue.running && !active) || queue.paused || saving} onClick={() => action(() => api().pauseQueue())}><Pause aria-hidden="true" size={14} />Pausar fila</button><button type="button" className={primaryClass} disabled={!available || !!desktop.task || saving || (queue.running && !queue.paused)} onClick={() => action(() => api().startQueue())}><Play aria-hidden="true" size={14} />{stateInfo.primaryActionLabel}</button></div></div>
    {active && <div className="space-y-3"><ProgressBar stage={active.stage} fraction={active.fraction} message={`${active.name}: ${active.message}`} /><div className="flex flex-wrap items-center gap-3 text-xs"><span className="text-lauda-inkSoft">{stateInfo.activeHint}</span><button type="button" className={buttonClass} disabled={saving} onClick={() => action(() => api().cancelJob())}>Cancelar só o atual</button><button type="button" className={buttonClass} disabled={saving} onClick={() => action(() => api().stopQueue())}>Cancelar atual e parar</button></div></div>}
    {!!queue.items.length && <><p className="text-[11px] text-lauda-inkSoft">Arraste os itens aguardando ou use as setas. O arquivo em andamento fica fixo e cada trabalho mantém suas opções capturadas. Atalho no item focado: ↑ / ↓ para navegar e Alt + ↑ / ↓ para mover.</p>
    {queue.items.length > QUEUE_PAGE_SIZE && <nav aria-label="Paginação da fila" className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-lauda-inkSoft"><span>Mostrando {safePage * QUEUE_PAGE_SIZE + 1}–{Math.min(queue.items.length, (safePage + 1) * QUEUE_PAGE_SIZE)} de {queue.items.length} itens</span><div className="flex gap-2">{activePage >= 0 && activePage !== safePage && <button type="button" className={buttonClass} onClick={() => setPage(activePage)}>Ir para atual</button>}<button type="button" aria-label="Anterior — página da fila" className={buttonClass} disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Anterior</button><button type="button" aria-label="Próxima — página da fila" className={buttonClass} disabled={safePage >= totalPages - 1} onClick={() => setPage(safePage + 1)}>Próxima</button></div></nav>}
    <ul ref={listRef} className="divide-y divide-lauda-line">{visibleItems.map(item => (
      <QueueRow
        key={item.id}
        item={item}
        pendingIndex={pendingIndexMap.get(item.id) ?? -1}
        pendingCount={pending.length}
        isActive={item.id === queue.activeId}
        saving={saving}
        taskBusy={!!desktop.task}
        draggingId={dragging}
        prefs={desktop.prefs}
        onDragStart={setDragging}
        onDragEnd={handleDragEnd}
        onMove={move}
        onDrop={drop}
        onAction={action}
        listRef={listRef}
      />
    ))}</ul></>}
    {!queue.items.length && <p className="text-xs text-lauda-inkSoft">Adicione os arquivos abaixo. A fila será guardada ao fechar o aplicativo.</p>}
    <details className="rounded-lg border border-lauda-line p-4" open={Boolean(queue.schedule || (reconciliation && reconciliation.status !== 'ok')) || undefined}><summary className="flex cursor-pointer items-center gap-2 text-xs font-semibold"><CalendarClock aria-hidden="true" size={15} />Agendar execução da fila</summary><form className="mt-4 space-y-4" onSubmit={event => void schedule(event)}>
      {reconciliation && reconciliation.status !== 'ok' && <div role="alert" aria-label="Reconciliação do agendamento Windows" className="space-y-2 rounded-lg border border-lauda-danger/40 bg-lauda-danger/10 p-3 text-xs">
        <p className="font-semibold text-lauda-danger">{reconciliation.message}</p>
        {reconciliation.nativeError && <p className="select-text text-[11px] text-lauda-inkSoft">Detalhe nativo: {reconciliation.nativeError}</p>}
        {reconciliation.registeredCommand && <p className="select-text text-[11px] text-lauda-inkSoft">Registrado na tarefa: {reconciliation.registeredCommand}</p>}
        {reconciliation.currentCommand && <p className="select-text text-[11px] text-lauda-inkSoft">Aplicativo atual: {reconciliation.currentCommand}</p>}
        {reconciliation.orphanTasks.length > 0 && <p className="select-text text-[11px] text-lauda-inkSoft">Tarefas pendentes deste perfil: {reconciliation.orphanTasks.join(', ')}</p>}
        <div className="flex flex-wrap gap-2 pt-1">
          {reconciliation.canRepair && <button type="button" className={primaryClass} disabled={saving} onClick={() => action(async () => { const res = await desktop.reconcileSchedule('repair'); if (res.status === 'ok') setMessage('Tarefa do Windows reparada para o aplicativo e horário atuais.'); })}>{reconciliation.status === 'missing-task' ? 'Recriar tarefa no Windows' : 'Atualizar tarefa no Windows'}</button>}
          {reconciliation.canKeepInApp && <button type="button" className={buttonClass} disabled={saving} onClick={() => action(async () => { const res = await desktop.reconcileSchedule('keep-in-app'); if (res.status === 'ok') setMessage('Agendamento mantido somente com o Lauda aberto.'); })}>Manter só com o app aberto</button>}
          {reconciliation.canRemoveTasks && <button type="button" className={buttonClass} disabled={saving} onClick={() => action(async () => { const res = await desktop.reconcileSchedule('remove-orphans'); if (res.status === 'ok') setMessage('Tarefas antigas deste perfil removidas do Windows.'); })}>Tentar remover novamente</button>}
          <button type="button" className={buttonClass} disabled={saving} onClick={() => action(() => desktop.reconcileSchedule('check'))}>Verificar novamente</button>
        </div>
      </div>}
      {queue.schedule && <div className="rounded-lg bg-lauda-accent/10 p-3 text-xs"><strong>Início: <time dateTime={queue.schedule.startsAt}><span aria-hidden="true">{formatDisplayDateTime(queue.schedule.startsAt)}</span><span className="sr-only">{formatSpokenDateTime(queue.schedule.startsAt)}</span></time></strong><p className="mt-1">{queue.schedule.launchWhenClosed ? 'O Windows abrirá o Lauda mesmo se o aplicativo estiver fechado, na sua sessão ativa.' : 'Mantenha o Lauda aberto para a fila iniciar no horário escolhido.'}</p><button type="button" className={`${buttonClass} mt-3`} disabled={saving} onClick={() => action(() => api().cancelQueueSchedule())}>Cancelar agendamento</button></div>}
      <Field label="Data e hora de início" hint={`Horário local do computador (${Intl.DateTimeFormat().resolvedOptions().timeZone}).`}><input aria-label="Data e hora de início da fila" type="datetime-local" className={fieldClass} required value={date} onChange={event => setDate(event.target.value)} /></Field>
      <Toggle label="Abrir o Lauda automaticamente no Windows" checked={launchWhenClosed} onChange={setLaunch} hint="Usa o Agendador de Tarefas na sua sessão, sem guardar senha. O PC precisa estar ligado e sua sessão ativa." />
      {launchWhenClosed && <Toggle label="Permitir acordar o PC para executar" checked={wake} onChange={setWake} hint="Depende dos temporizadores de ativação e das opções de energia do Windows; não liga um PC desligado." />}
      <p className="text-[11px] text-lauda-inkSoft">Se houver trabalho em andamento, agendar solicita pausa em memória. O início agendado retoma esse trabalho e segue a nova ordem dos itens aguardando. Ao fechar o aplicativo, a retomada usa os checkpoints já gravados em disco.</p>
      <button className={primaryClass} type="submit" disabled={!available || saving || !!desktop.task}>{saving ? 'Salvando...' : queue.schedule ? 'Atualizar agendamento' : 'Agendar fila'}</button>
    </form></details>
    {message && <p role="status" className="text-xs text-lauda-accent">{message}</p>}
  </section>;
};
