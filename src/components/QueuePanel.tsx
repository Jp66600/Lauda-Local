import React, { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, CalendarClock, ChevronDown, ExternalLink, GripVertical, MoreHorizontal, Pause, Play, RotateCcw, Users, X } from 'lucide-react';
import type { Preferences, QueueItem, QueueScheduleRequest, ScheduleRecurrence, ScheduleWeekday, VoiceLibrary } from '../types';
import { api, useDesktop, buttonClass, iconButtonClass, primaryClass, fieldClass, cardClass, Field, Toggle } from '../desktop';
import { formatDisplayDateTime, formatSpokenDateTime, handleLinearKeyNavigation, syncModalDialog } from '../accessibility';
import { ProgressBar } from './ProgressBar';
import { DeliveryList } from './OutputPlanPicker';
import { MediaFileName } from './MediaFileName';
import { createSpeakerHintRows, SpeakerHintsListEditor } from './SpeakerHintsListEditor';
import { missingDeliveries } from '../../electron/output-plan';
import { pickResultTarget } from '../../electron/taskbar-progress';
import { describeItemStatus, toneText } from '../jobOutcome';
import { captureMeeting, useVoiceLibrary } from '../voiceProfiles';
import {
  capturedJobOptions,
  describeQueueState,
  formatCapturedOptions,
  formatScheduleSummary,
  normalizeSpeakerHintsList,
  speakerHintsListError,
  summarizeDeliveries,
  WEEKDAY_FULL_NAMES,
  WEEKDAY_SHORT_NAMES,
} from './queueState';

export const QUEUE_PAGE_SIZE = 100;
const WEEKDAYS: ScheduleWeekday[] = [0, 1, 2, 3, 4, 5, 6];
function localDateTime(date: Date) { return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
function localClock(date: Date) { return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`; }

interface QueueRowProps {
  item: QueueItem;
  pendingIndex: number;
  pendingCount: number;
  saving: boolean;
  taskBusy: boolean;
  draggingId: string | null;
  prefs: Preferences;
  voiceLibrary: VoiceLibrary;
  onRefreshVoices(): Promise<VoiceLibrary>;
  onDragStart(id: string): void;
  onDragEnd(): void;
  onMove(id: string, direction: number, focusTarget?: boolean): void;
  onDrop(beforeId: string, draggedId: string): void;
  onAction(fn: () => Promise<unknown>): void;
  onOpenResult(item: QueueItem): void;
  onOpenVideo(item: QueueItem): void;
  listRef: React.RefObject<HTMLUListElement | null>;
}

const QueueRow = memo<QueueRowProps>(({
  item, pendingIndex, pendingCount, saving, taskBusy, draggingId, prefs,
  voiceLibrary, onRefreshVoices, onDragStart, onDragEnd, onMove, onDrop, onAction, onOpenResult, onOpenVideo, listRef,
}) => {
  const movable = pendingIndex >= 0;
  const statusView = describeItemStatus(item);
  const transcriptionFailed = item.outcome === 'transcription_failed';
  const capturedSummary = useMemo(() => formatCapturedOptions(item.options), [item.options]);
  const deliverySummary = useMemo(() => summarizeDeliveries(item.deliveries), [item.deliveries]);
  const missingList = useMemo(() => missingDeliveries(item.deliveries), [item.deliveries]);
  const [speakersOpen, setSpeakersOpen] = useState(false);
  const [hintsDraft, setHintsDraft] = useState(() => createSpeakerHintRows(item.options.speaker_hints ?? []));
  const [presetDraft, setPresetDraft] = useState(() => item.options.meeting_preset?.id || '');
  // Snapshots de progresso clonam o array; só nomes alterados devem substituir o rascunho.
  const savedHintsKey = JSON.stringify(item.options.speaker_hints ?? []);

  useEffect(() => {
    setHintsDraft(createSpeakerHintRows(JSON.parse(savedHintsKey) as string[]));
    setPresetDraft(item.options.meeting_preset?.id || '');
  }, [savedHintsKey, item.options.meeting_preset?.id]);

  // Sem transcrição salva não há o que reaproveitar: só reprocessar o arquivo resolve.
  const canReuseTranscript = Boolean(
    ['done', 'error', 'cancelled'].includes(item.status) && item.outputs?.['data.json'] && !transcriptionFailed,
  );
  const hasSecondaryActions = canReuseTranscript || Boolean(item.outputs?.zip);

  const canRetryVideo = Boolean(
    canReuseTranscript &&
    item.options.output_plan?.some(e => e.content === 'video') &&
    !item.deliveries?.some(d => d.content === 'video' && d.status === 'skipped'),
  );

  const speakerBadgeCount = item.options.speaker_hints?.length ?? 0;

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
      className={`rounded-lg py-3 text-xs space-y-2 ${draggingId === item.id ? 'bg-lauda-accent/10' : ''}`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span aria-hidden="true" className={`w-4 shrink-0 ${movable ? 'cursor-grab text-lauda-inkSoft' : 'text-lauda-line'}`} title={movable ? 'Arraste para reordenar' : 'Arquivo fixo'}><GripVertical size={15} /></span>
        <span data-testid="queue-item-status" data-tone={statusView.tone} className={`w-24 shrink-0 font-semibold ${toneText[statusView.tone]}`}>{statusView.label}</span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <MediaFileName name={item.name} title={item.options.input_path} truncate className="block min-w-0" />
            {deliverySummary.total > 0 && (
              <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${deliverySummary.failed > 0 ? 'border-lauda-danger/40 bg-lauda-danger/10 text-lauda-danger' : 'border-lauda-line bg-lauda-surface text-lauda-inkSoft'}`}>
                {deliverySummary.summaryText}
              </span>
            )}
            {(speakerBadgeCount > 0 || item.options.meeting_preset) && (
              <span className="rounded-full border border-lauda-accent/30 bg-lauda-accent/10 px-2 py-0.5 text-[10px] font-semibold text-lauda-accent">
                {speakerBadgeCount > 0 ? `${speakerBadgeCount} falante(s)` : item.options.meeting_preset?.name}
              </span>
            )}
          </div>
          <p className={`select-text break-words ${item.status === 'error' ? 'text-lauda-danger' : 'text-lauda-inkSoft'}`}>{item.message}</p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {movable && (
            <>
              <button type="button" aria-label={`Subir ${item.name} na fila`} title={`Subir ${item.name}`} className={buttonClass} disabled={pendingIndex === 0 || saving} onClick={() => onMove(item.id, -1)}><ArrowUp aria-hidden="true" size={13} /></button>
              <button type="button" aria-label={`Descer ${item.name} na fila`} title={`Descer ${item.name}`} className={buttonClass} disabled={pendingIndex === pendingCount - 1 || saving} onClick={() => onMove(item.id, 1)}><ArrowDown aria-hidden="true" size={13} /></button>
              <button
                type="button"
                aria-expanded={speakersOpen}
                aria-label={`Falantes deste vídeo para ${item.name}`}
                className={`${buttonClass} ${speakersOpen ? '!border-lauda-accent !text-lauda-accent' : ''}`}
                disabled={saving}
                onClick={() => setSpeakersOpen(v => !v)}
              >
                <Users aria-hidden="true" size={13} />
                Falantes deste vídeo
              </button>
            </>
          )}

          {item.status === 'done' && (
            <button
              type="button"
              aria-label={`Abrir resultado de ${item.name}`}
              className={primaryClass}
              onClick={() => onOpenResult(item)}
            >
              <ExternalLink aria-hidden="true" size={13} />
              Abrir resultado
            </button>
          )}

          {item.status === 'done' && item.outputs?.['data.json'] && (item.outputs['video.mp4'] || item.outputs['video.mkv'] || /\.(mp4|mkv|mov|avi|webm|m4v|wmv|mpeg|mpg|ts|mts|3gp|flv)$/i.test(item.options.input_path)) && (
            <button type="button" className={buttonClass} onClick={() => onOpenVideo(item)}>Abrir no editor de vídeo</button>
          )}

          {['error', 'cancelled'].includes(item.status) && (
            <button
              type="button"
              aria-label={`${item.status === 'error' ? 'Tentar novamente' : 'Retomar'} ${item.name}`}
              title="Reenfileira com as opções capturadas originalmente e retoma pelos checkpoints salvos."
              className={item.status === 'error' ? primaryClass : buttonClass}
              disabled={saving || taskBusy}
              onClick={() => onAction(async () => { await api().enqueueJobs([capturedJobOptions(item.options)]); await api().startQueue(); })}
            >
              <RotateCcw aria-hidden="true" size={14} />{item.status === 'error' ? 'Tentar novamente' : 'Retomar'}
            </button>
          )}

          {hasSecondaryActions && (
            <details className="relative">
              <summary
                aria-label={`Mais ações para ${item.name}`}
                className={`${buttonClass} list-none cursor-pointer`}
              >
                <MoreHorizontal aria-hidden="true" size={14} />
                Mais ações
                <ChevronDown aria-hidden="true" size={12} />
              </summary>
              <div className="absolute right-0 z-20 mt-1 w-60 rounded-lg border border-lauda-line bg-lauda-paper p-1.5 shadow-lg flex flex-col gap-1">
                {canReuseTranscript && (['resumo', 'título'] as const).map(kind => (
                  <button
                    key={kind}
                    type="button"
                    aria-label={`Repetir ${kind} de ${item.name}`}
                    title="Reaproveita a transcrição salva com as configurações atuais do Ollama."
                    className={`${buttonClass} !justify-start w-full`}
                    disabled={saving || taskBusy}
                    onClick={() => onAction(async () => {
                      await api().enqueueJobs([{ ...item.options, ...prefs.options, input_path: item.options.input_path, output_dir: item.options.output_dir, ollama_model: prefs.ollama_model, ollama_think: prefs.ollama_think, postprocess_from: item.outputs!['data.json'], summarize: kind === 'resumo', auto_title: kind === 'título', move_original: false }]);
                      await api().startQueue();
                    })}
                  >
                    Repetir {kind}
                  </button>
                ))}
                {canReuseTranscript && missingList.length > 0 && (
                  <button
                    type="button"
                    aria-label={`Repetir saídas que faltaram de ${item.name}`}
                    title="Regrava só as entregas que falharam ou foram canceladas, a partir da transcrição salva, sem transcrever de novo."
                    className={`${buttonClass} !justify-start w-full`}
                    disabled={saving || taskBusy}
                    onClick={() => onAction(async () => {
                      await api().enqueueJobs([{ ...capturedJobOptions(item.options), postprocess_from: item.outputs!['data.json'], retry_outputs: true, summarize: false, auto_title: false, move_original: false }]);
                      await api().startQueue();
                    })}
                  >
                    Repetir saídas que faltaram
                  </button>
                )}
                {canRetryVideo && (
                  <button
                    type="button"
                    aria-label={`Repetir vídeo legendado de ${item.name}`}
                    title="Regenera apenas o vídeo legendado com o texto revisado e estilo atual, sem refazer transcrição nem saídas textuais."
                    className={`${buttonClass} !justify-start w-full`}
                    disabled={saving || taskBusy}
                    onClick={() => onAction(async () => {
                      await api().enqueueJobs([{ ...capturedJobOptions(item.options), video_style: prefs.options.video_style ?? item.options.video_style, postprocess_from: item.outputs!['data.json'], retry_video: true, retry_outputs: false, summarize: false, auto_title: false, move_original: false }]);
                      await api().startQueue();
                    })}
                  >
                    Repetir vídeo
                  </button>
                )}
                {item.outputs?.zip && (
                  <button
                    type="button"
                    aria-label={`Mostrar ZIP de ${item.name}`}
                    className={`${buttonClass} !justify-start w-full`}
                    onClick={() => onAction(() => api().revealPath(item.outputs!.zip))}
                  >
                    Mostrar ZIP
                  </button>
                )}
              </div>
            </details>
          )}

          <button type="button" className={iconButtonClass} disabled={saving} aria-label={`Remover ${item.name} da fila`} title={`Remover ${item.name} da fila`} onClick={() => onAction(() => api().removeJob(item.id))}><X aria-hidden="true" size={15} /></button>
        </div>
      </div>

      {movable && speakersOpen && (
        <div className="ml-7 rounded-lg border border-lauda-line bg-lauda-surface/60 p-3 space-y-2">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <SpeakerHintsListEditor label={<>Falantes esperados (<MediaFileName name={item.name} />)</>} context={item.name} rows={hintsDraft} onChange={setHintsDraft} disabled={saving} />
            <Field label={<>Preset de voz (<MediaFileName name={item.name} />)</>}>
              <select
                aria-label={`Preset de voz de ${item.name}`}
                className={`${fieldClass} !py-1.5 !text-xs`}
                value={presetDraft}
                onChange={event => setPresetDraft(event.target.value)}
              >
                <option value="">Sem preset</option>
                {presetDraft && !voiceLibrary.presets.some(p => p.id === presetDraft) && (
                  <option value={presetDraft}>{item.options.meeting_preset?.name || presetDraft}</option>
                )}
                {voiceLibrary.presets.map(preset => (
                  <option key={preset.id} value={preset.id}>{preset.name}</option>
                ))}
              </select>
            </Field>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={buttonClass} onClick={() => setSpeakersOpen(false)}>Fechar</button>
            <button
              type="button"
              className={primaryClass}
              disabled={saving || Boolean(speakerHintsListError(hintsDraft.map(row => row.value)))}
              onClick={() => onAction(async () => {
                const updater = api().updateJobSpeakers;
                if (!updater) return;
                const values = hintsDraft.map(row => row.value);
                const error = speakerHintsListError(values);
                if (error) throw new Error(error);
                const parsedHints = normalizeSpeakerHintsList(values);
                const latestLib = presetDraft ? await onRefreshVoices() : voiceLibrary;
                const nextPreset = presetDraft
                  ? (presetDraft === item.options.meeting_preset?.id && !latestLib.presets.some(p => p.id === presetDraft)
                    ? item.options.meeting_preset
                    : captureMeeting(latestLib, presetDraft))
                  : null;
                await updater(item.id, {
                  speaker_hints: parsedHints.length ? parsedHints : null,
                  meeting_preset: nextPreset,
                });
                setSpeakersOpen(false);
              })}
            >
              Salvar falantes deste vídeo
            </button>
          </div>
        </div>
      )}

      {(capturedSummary || (item.deliveries && item.deliveries.length > 0)) && (
        <details className="ml-7 rounded-lg border border-lauda-line/70 bg-lauda-surface/40 px-3 py-1.5 text-[11px] text-lauda-inkSoft">
          <summary className="cursor-pointer font-medium text-lauda-ink">
            Detalhes{deliverySummary.total > 0 ? ` · ${deliverySummary.summaryText}` : ''}
          </summary>
          <div className="mt-1.5 space-y-1">
            {capturedSummary && <p>Opções capturadas: {capturedSummary}</p>}
            {item.deliveries && item.deliveries.length > 0 && (
              <DeliveryList deliveries={item.deliveries} name={item.name} onReveal={file => onAction(() => api().revealPath(file))} />
            )}
          </div>
        </details>
      )}
    </li>
  );
});

export const QueuePanel: React.FC = () => {
  const desktop = useDesktop();
  const { queue, reconciliation } = desktop;
  const voices = useVoiceLibrary();
  const scheduleDialogTitleId = useId();
  const scheduleDialogRef = useRef<HTMLDialogElement | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);

  const active = useMemo(() => queue.items.find(item => item.id === queue.activeId), [queue.items, queue.activeId]);
  const nonActiveItems = useMemo(() => queue.items.filter(item => item.id !== queue.activeId), [queue.items, queue.activeId]);
  const pending = useMemo(() => nonActiveItems.filter(item => item.status === 'pending'), [nonActiveItems]);
  const pendingIndexMap = useMemo(() => new Map(pending.map((item, idx) => [item.id, idx])), [pending]);
  const ids = useMemo(() => pending.map(item => item.id), [pending]);

  const [date, setDate] = useState(() => localDateTime(queue.schedule ? new Date(queue.schedule.startsAt) : new Date(Date.now() + 3600000)));
  const [launchWhenClosed, setLaunch] = useState(() => queue.schedule ? queue.schedule.launchWhenClosed : navigator.userAgent.includes('Windows'));
  const [wake, setWake] = useState(() => queue.schedule?.wakeComputer ?? false);
  const [recurrence, setRecurrence] = useState<ScheduleRecurrence>(() => queue.schedule?.recurrence ?? 'once');
  const [daysOfWeek, setDaysOfWeek] = useState<ScheduleWeekday[]>(() => queue.schedule?.daysOfWeek?.length ? queue.schedule.daysOfWeek : [1, 2, 3, 4, 5]);
  const [hasWindow, setHasWindow] = useState(() => Boolean(queue.schedule?.windowEndTime));
  const [windowEndTime, setWindowEndTime] = useState(() => queue.schedule?.windowEndTime || '06:00');
  const [pauseAtWindowEnd, setPauseAtWindowEnd] = useState(() => queue.schedule?.pauseAtWindowEnd ?? true);
  const [requireAcPower, setRequireAcPower] = useState(() => Boolean(queue.schedule?.requireAcPower));
  const [requireIdle, setRequireIdle] = useState(() => Boolean(queue.schedule?.requireIdle));
  const [idleMinutes, setIdleMinutes] = useState(() => queue.schedule?.idleMinutes ?? 5);
  const [pauseWhenConditionsLost, setPauseWhenConditionsLost] = useState(() => queue.schedule?.pauseWhenConditionsLost ?? true);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const listRef = useRef<HTMLUListElement | null>(null);
  const itemNames = useMemo(() => new Map(queue.items.map(item => [item.id, item.name])), [queue.items]);

  useEffect(() => {
    syncModalDialog(scheduleDialogRef.current, scheduleOpen);
  }, [scheduleOpen]);

  useEffect(() => {
    if (!queue.schedule) return;
    setDate(localDateTime(new Date(queue.schedule.startsAt)));
    setLaunch(queue.schedule.launchWhenClosed);
    setWake(queue.schedule.wakeComputer);
    setRecurrence(queue.schedule.recurrence ?? 'once');
    if (queue.schedule.daysOfWeek?.length) setDaysOfWeek(queue.schedule.daysOfWeek);
    setHasWindow(Boolean(queue.schedule.windowEndTime));
    if (queue.schedule.windowEndTime) setWindowEndTime(queue.schedule.windowEndTime);
    setPauseAtWindowEnd(queue.schedule.pauseAtWindowEnd ?? true);
    setRequireAcPower(Boolean(queue.schedule.requireAcPower));
    setRequireIdle(Boolean(queue.schedule.requireIdle));
    setIdleMinutes(queue.schedule.idleMinutes ?? 5);
    setPauseWhenConditionsLost(queue.schedule.pauseWhenConditionsLost ?? true);
  }, [queue.schedule?.id]);

  const action = useCallback((fn: () => Promise<unknown>) => { void fn().catch(desktop.error); }, [desktop.error]);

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
      desktop.notify(<>Ordem atualizada: <MediaFileName name={movedName} /> agora está na posição {target + 1} de {ids.length} aguardando. O arquivo em processamento e seus checkpoints foram preservados.</>);
    });
  }, [action, desktop.notify, ids, itemNames]);

  const drop = useCallback((before: string, id: string) => {
    action(async () => {
      if (!ids.includes(id) || !ids.includes(before) || id === before) return;
      const order = ids.filter(value => value !== id); order.splice(order.indexOf(before), 0, id);
      await api().reorderQueue(order); setDragging(null);
      desktop.notify('Ordem atualizada. O processamento atual continua do mesmo ponto.');
    });
  }, [action, desktop.notify, ids]);

  const handleDragEnd = useCallback(() => setDragging(null), []);
  const toggleWeekday = useCallback((day: ScheduleWeekday) => {
    setDaysOfWeek(prev => prev.includes(day) ? prev.filter(entry => entry !== day) : [...prev, day].sort((a, b) => a - b));
  }, []);

  const openResult = useCallback((item: QueueItem) => {
    desktop.openResult?.(pickResultTarget(item));
  }, [desktop]);

  async function schedule(event: React.FormEvent) {
    event.preventDefault(); setSaving(true);
    try {
      const when = new Date(date);
      if (!Number.isFinite(when.getTime()) || when.getTime() <= Date.now()) throw new Error('Escolha uma data e hora no futuro.');
      if (recurrence === 'weekly' && daysOfWeek.length === 0) throw new Error('Escolha ao menos um dia da semana para o agendamento semanal.');
      if (hasWindow) {
        if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(windowEndTime)) throw new Error('Informe o horário de encerramento da janela.');
        if (windowEndTime === localClock(when)) throw new Error('O fim da janela não pode ser igual ao horário de início.');
      }
      if (requireIdle && (!Number.isInteger(idleMinutes) || idleMinutes < 1 || idleMinutes > 240)) {
        throw new Error('Tempo de ociosidade inválido (1 a 240 minutos).');
      }
      const payload: QueueScheduleRequest = {
        startsAt: when.toISOString(),
        launchWhenClosed,
        wakeComputer: wake,
        ...(recurrence !== 'once' ? { recurrence } : {}),
        ...(recurrence === 'weekly' ? { daysOfWeek } : {}),
        ...(hasWindow ? { windowEndTime, pauseAtWindowEnd } : {}),
        ...(requireAcPower ? { requireAcPower: true } : {}),
        ...(requireIdle ? { requireIdle: true, idleMinutes } : {}),
        ...(requireAcPower || requireIdle ? { pauseWhenConditionsLost } : {}),
      };
      await api().scheduleQueue(payload);
      setScheduleOpen(false);
      desktop.notify('Agendamento salvo. A ordem e as opções capturadas dos arquivos permanecem na fila.');
    } catch (error) { desktop.error(error); }
    finally { setSaving(false); }
  }

  const available = !!pending.length || !!active;
  const stateInfo = describeQueueState(queue);
  const totalPages = Math.max(1, Math.ceil(nonActiveItems.length / QUEUE_PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const visibleItems = useMemo(
    () => nonActiveItems.length <= QUEUE_PAGE_SIZE ? nonActiveItems : nonActiveItems.slice(safePage * QUEUE_PAGE_SIZE, (safePage + 1) * QUEUE_PAGE_SIZE),
    [nonActiveItems, safePage],
  );

  return <section className={cardClass} aria-label="Fila de processamento">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-sm font-bold">Fila de processamento <span className="font-normal text-lauda-inkSoft">({pending.length} aguardando)</span></h2>
        <p role="status" className={`mt-1 text-xs font-semibold ${stateInfo.isWarning ? 'text-lauda-danger' : 'text-lauda-accent'}`}>{stateInfo.headerLabel}</p>
        {stateInfo.detail && <p className="mt-1 text-xs text-lauda-inkSoft">{stateInfo.detail}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonClass} onClick={() => setScheduleOpen(true)}>
          <CalendarClock aria-hidden="true" size={14} />Agendar
        </button>
        <button type="button" className={buttonClass} disabled={saving || !queue.items.some(item => ['done','error','cancelled'].includes(item.status))} onClick={() => action(() => api().clearFinished())}>Limpar concluídos</button>
        <button type="button" className={buttonClass} disabled={!available || (!queue.running && !active) || queue.paused || saving} onClick={() => action(() => api().pauseQueue())}><Pause aria-hidden="true" size={14} />Pausar fila</button>
        <button type="button" className={primaryClass} disabled={!available || !!desktop.task || saving || (queue.running && !queue.paused)} onClick={() => action(() => api().startQueue())}><Play aria-hidden="true" size={14} />{stateInfo.primaryActionLabel}</button>
      </div>
    </div>

    {queue.schedule && (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-lauda-accent/10 px-3 py-2 text-xs">
        <div className="min-w-0 flex-1">
          <span className="font-semibold text-lauda-ink">
            Agendada ({(queue.schedule.recurrence ?? 'once') === 'once' ? 'Início' : 'Próximo'}:{' '}
            <time dateTime={queue.schedule.startsAt}>
              <span aria-hidden="true">{formatDisplayDateTime(queue.schedule.startsAt)}</span>
              <span className="sr-only">{formatSpokenDateTime(queue.schedule.startsAt)}</span>
            </time>
            )
          </span>
          <span className="ml-2 text-lauda-inkSoft">{formatScheduleSummary(queue.schedule)}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} onClick={() => setScheduleOpen(true)}>Editar agendamento</button>
          <button type="button" className={buttonClass} disabled={saving} onClick={() => action(() => api().cancelQueueSchedule())}>Cancelar agendamento</button>
        </div>
      </div>
    )}

    {reconciliation && reconciliation.status !== 'ok' && (
      <div role="alert" aria-label="Reconciliação do agendamento Windows" className="space-y-2 rounded-lg border border-lauda-danger/40 bg-lauda-danger/10 p-3 text-xs">
        <p className="font-semibold text-lauda-danger">{reconciliation.message}</p>
        <div className="flex flex-wrap gap-2">
          {reconciliation.canRepair && <button type="button" className={primaryClass} disabled={saving} onClick={() => action(async () => { const res = await desktop.reconcileSchedule('repair'); if (res.status === 'ok') desktop.notify('Tarefa do Windows reparada para o aplicativo e horário atuais.'); })}>{reconciliation.status === 'missing-task' ? 'Recriar tarefa no Windows' : 'Atualizar tarefa no Windows'}</button>}
          {reconciliation.canKeepInApp && <button type="button" className={buttonClass} disabled={saving} onClick={() => action(async () => { const res = await desktop.reconcileSchedule('keep-in-app'); if (res.status === 'ok') desktop.notify('Agendamento mantido somente com o Lauda aberto.'); })}>Manter só com o app aberto</button>}
          {reconciliation.canRemoveTasks && <button type="button" className={buttonClass} disabled={saving} onClick={() => action(async () => { const res = await desktop.reconcileSchedule('remove-orphans'); if (res.status === 'ok') desktop.notify('Tarefas antigas deste perfil removidas do Windows.'); })}>Tentar remover novamente</button>}
          <button type="button" className={buttonClass} onClick={() => setScheduleOpen(true)}>Ver detalhes</button>
        </div>
      </div>
    )}

    {active && (
      <ProgressBar
        item={active}
        stage={active.stage}
        fraction={active.fraction}
        message={active.message}
        activeHint={stateInfo.activeHint}
        saving={saving}
        onCancel={() => action(() => api().cancelJob())}
        onStopQueue={() => action(() => api().stopQueue())}
        onRevealFile={file => action(() => api().revealPath(file))}
      />
    )}

    {nonActiveItems.length > 0 && (
      <>
        {pending.length > 1 && (
          <p className="text-[11px] text-lauda-inkSoft">Arraste os itens aguardando ou use as setas (Alt + ↑ / ↓) para reordenar sem interromper o processamento atual.</p>
        )}
        {nonActiveItems.length > QUEUE_PAGE_SIZE && (
          <nav aria-label="Paginação da fila" className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-lauda-inkSoft">
            <span>Mostrando {safePage * QUEUE_PAGE_SIZE + 1}–{Math.min(nonActiveItems.length, (safePage + 1) * QUEUE_PAGE_SIZE)} de {nonActiveItems.length} itens</span>
            <div className="flex gap-2">
              <button type="button" aria-label="Anterior — página da fila" className={buttonClass} disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Anterior</button>
              <button type="button" aria-label="Próxima — página da fila" className={buttonClass} disabled={safePage >= totalPages - 1} onClick={() => setPage(safePage + 1)}>Próxima</button>
            </div>
          </nav>
        )}
        <ul ref={listRef} className="divide-y divide-lauda-line">
          {visibleItems.map(item => (
            <QueueRow
              key={item.id}
              item={item}
              pendingIndex={pendingIndexMap.get(item.id) ?? -1}
              pendingCount={pending.length}
              saving={saving}
              taskBusy={!!desktop.task}
              draggingId={dragging}
              prefs={desktop.prefs}
              voiceLibrary={voices.library}
              onRefreshVoices={voices.refresh}
              onDragStart={setDragging}
              onDragEnd={handleDragEnd}
              onMove={move}
              onDrop={drop}
              onAction={action}
              onOpenResult={openResult}
              onOpenVideo={item => desktop.openResult?.({ ...pickResultTarget(item), page: 'video' })}
              listRef={listRef}
            />
          ))}
        </ul>
      </>
    )}

    {!queue.items.length && <p className="text-xs text-lauda-inkSoft">Adicione os arquivos abaixo. A fila será guardada ao fechar o aplicativo.</p>}

    <dialog
      ref={scheduleDialogRef}
      aria-labelledby={scheduleDialogTitleId}
      className="max-w-xl w-full rounded-xl border border-lauda-line bg-lauda-paper p-5 text-lauda-ink shadow-xl backdrop:bg-black/50"
      onCancel={event => {
        event.preventDefault();
        setScheduleOpen(false);
      }}
      onClose={() => {
        if (scheduleOpen) setScheduleOpen(false);
      }}
    >
      <div className="space-y-4 text-xs">
        <div className="flex items-center justify-between gap-2">
          <h3 id={scheduleDialogTitleId} className="flex items-center gap-2 text-sm font-bold">
            <CalendarClock aria-hidden="true" size={16} />Agendar execução da fila
          </h3>
          <button type="button" data-dialog-initial-focus aria-label="Fechar agendamento" className={iconButtonClass} onClick={() => setScheduleOpen(false)}>
            <X aria-hidden="true" size={15} />
          </button>
        </div>

        <form className="space-y-4" onSubmit={event => void schedule(event)}>
          {reconciliation && reconciliation.status !== 'ok' && (
            <div className="space-y-2 rounded-lg border border-lauda-danger/40 bg-lauda-danger/10 p-3 text-xs">
              <p className="font-semibold text-lauda-danger">{reconciliation.message}</p>
              {reconciliation.nativeError && <p className="select-text text-[11px] text-lauda-inkSoft">Detalhe nativo: {reconciliation.nativeError}</p>}
              {reconciliation.registeredCommand && <p className="select-text text-[11px] text-lauda-inkSoft">Registrado na tarefa: {reconciliation.registeredCommand}</p>}
              {reconciliation.currentCommand && <p className="select-text text-[11px] text-lauda-inkSoft">Aplicativo atual: {reconciliation.currentCommand}</p>}
              {reconciliation.orphanTasks.length > 0 && <p className="select-text text-[11px] text-lauda-inkSoft">Tarefas pendentes deste perfil: {reconciliation.orphanTasks.join(', ')}</p>}
              <div className="flex flex-wrap gap-2 pt-1">
                <button type="button" className={buttonClass} disabled={saving} onClick={() => action(() => desktop.reconcileSchedule('check'))}>Verificar novamente</button>
              </div>
            </div>
          )}

          {queue.schedule && (
            <div className="rounded-lg bg-lauda-accent/10 p-3 text-xs space-y-1">
              <strong>{(queue.schedule.recurrence ?? 'once') === 'once' ? 'Início:' : 'Próximo início:'} <time dateTime={queue.schedule.startsAt}><span aria-hidden="true">{formatDisplayDateTime(queue.schedule.startsAt)}</span><span className="sr-only">{formatSpokenDateTime(queue.schedule.startsAt)}</span></time></strong>
              <p className="font-medium text-lauda-ink">{formatScheduleSummary(queue.schedule)}</p>
              {queue.schedule.activeWindowEndAt && <p className="text-lauda-inkSoft">Janela ativa até <time dateTime={queue.schedule.activeWindowEndAt}><span aria-hidden="true">{formatDisplayDateTime(queue.schedule.activeWindowEndAt)}</span><span className="sr-only">{formatSpokenDateTime(queue.schedule.activeWindowEndAt)}</span></time></p>}
              <p>{queue.schedule.launchWhenClosed ? 'O Windows abrirá o Lauda mesmo se o aplicativo estiver fechado, na sua sessão ativa.' : 'Mantenha o Lauda aberto para a fila iniciar no horário escolhido.'}</p>
            </div>
          )}

          <Field label="Data e hora de início" hint={`Horário local do computador (${Intl.DateTimeFormat().resolvedOptions().timeZone}).`}><input aria-label="Data e hora de início da fila" type="datetime-local" className={fieldClass} required value={date} onChange={event => setDate(event.target.value)} /></Field>
          <Field label="Recorrência" hint="Semanal e diário reutilizam a ordem atual e encerram automaticamente quando não restarem arquivos pendentes.">
            <select aria-label="Recorrência do agendamento" className={fieldClass} value={recurrence} onChange={event => setRecurrence(event.target.value as ScheduleRecurrence)}>
              <option value="once">Uma vez</option>
              <option value="daily">Todos os dias</option>
              <option value="weekly">Dias da semana</option>
            </select>
          </Field>
          {recurrence === 'weekly' && (
            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold">Dias da semana</legend>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Selecionar dias da semana">
                {WEEKDAYS.map(day => {
                  const selected = daysOfWeek.includes(day);
                  return <button key={day} type="button" aria-pressed={selected} aria-label={WEEKDAY_FULL_NAMES[day]} className={`${selected ? primaryClass : buttonClass} min-h-7 min-w-10 px-2.5 py-1 text-xs`} onClick={() => toggleWeekday(day)}>{WEEKDAY_SHORT_NAMES[day]}</button>;
                })}
              </div>
            </fieldset>
          )}
          <Toggle label="Limitar janela de execução" checked={hasWindow} onChange={setHasWindow} hint="Define um horário máximo de execução (por exemplo, 22:00 até 06:00 da manhã seguinte)." />
          {hasWindow && (
            <div className="space-y-3 rounded-lg border border-lauda-line/80 p-3">
              <Field label="Horário de encerramento da janela" hint="Se for menor ou igual ao início, encerra no dia seguinte. Horários perdidos após o fim da janela não iniciam fora do período.">
                <input aria-label="Horário de encerramento da janela" type="time" className={fieldClass} required value={windowEndTime} onChange={event => setWindowEndTime(event.target.value)} />
              </Field>
              <Toggle label="Pausar fila automaticamente ao fim da janela" checked={pauseAtWindowEnd} onChange={setPauseAtWindowEnd} hint="Preserva o trabalho atual e os checkpoints em disco; em recorrências, retoma na próxima janela." />
            </div>
          )}
          <Toggle label="Somente na tomada (não executar na bateria)" checked={requireAcPower} onChange={setRequireAcPower} hint="Aguarda alimentação externa para iniciar; se configurado abaixo, pausa automaticamente ao desconectar da tomada." />
          <Toggle label="Aguardar computador ocioso" checked={requireIdle} onChange={setRequireIdle} hint="Inicia apenas quando não houver interação recente do usuário." />
          {requireIdle && (
            <Field label="Minutos de ociosidade" hint="Tempo mínimo sem uso do teclado ou mouse antes de iniciar (1 a 240 min).">
              <input aria-label="Minutos de ociosidade" type="number" min={1} max={240} className={fieldClass} value={idleMinutes} onChange={event => setIdleMinutes(Math.max(1, Math.min(240, Number(event.target.value) || 1)))} />
            </Field>
          )}
          {(requireAcPower || requireIdle) && (
            <Toggle label="Pausar automaticamente se a condição deixar de valer" checked={pauseWhenConditionsLost} onChange={setPauseWhenConditionsLost} hint="Se passar para bateria ou houver atividade do usuário, pausa a fila até a condição voltar dentro da janela." />
          )}
          <Toggle label="Abrir o Lauda automaticamente no Windows" checked={launchWhenClosed} onChange={setLaunch} hint="Usa o Agendador de Tarefas na sua sessão, sem guardar senha. O PC precisa estar ligado e sua sessão ativa." />
          {launchWhenClosed && (
            <Toggle label="Permitir acordar o PC para executar" checked={wake} onChange={setWake} hint="Depende dos temporizadores de ativação e das opções de energia do Windows; não liga um PC desligado." />
          )}
          <p className="text-[11px] text-lauda-inkSoft">Se houver trabalho em andamento, agendar solicita pausa em memória. Pausar ou iniciar manualmente prevalece sobre qualquer recorrência ou janela; reordenar itens aguardando mantém o agendamento e suas condições. Ao fechar o aplicativo, a retomada usa os checkpoints já gravados em disco.</p>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <button type="button" className={buttonClass} onClick={() => setScheduleOpen(false)}>Cancelar</button>
            <button className={primaryClass} type="submit" disabled={!available || saving || !!desktop.task}>{saving ? 'Salvando...' : queue.schedule ? 'Atualizar agendamento' : 'Agendar fila'}</button>
          </div>
        </form>
      </div>
    </dialog>

  </section>;
};
