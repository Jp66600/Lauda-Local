import type { JobOptions, MeetingPreset, OutputDelivery, ProgressMeta, QueueControlState, QueueItem, QueueState, QueueSchedule, QueueScheduleOptions, QueueStore, ScheduleWaitReason, WorkerEvent } from './contracts.js';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { legacyFailureMessage, legacyOutcome } from './job-outcome.js';
import { captureOutputPlan, pendingDeliveries, settleDeliveries } from './output-plan.js';
import {
  alignStartToRecurrence,
  DEFAULT_IDLE_MINUTES,
  formatLocalTimeOfDay,
  hasScheduleRules,
  nextOccurrenceAfter,
  normalizeDaysOfWeek,
  parseTimeOfDay,
  resolveScheduleOccurrence,
} from './schedule-rules.js';
export interface WorkerHandle { control(command: 'pause' | 'resume' | 'cancel'): void; done: Promise<void> }
export type WorkerFactory = (options: JobOptions, event: (event: WorkerEvent) => void) => WorkerHandle;
export type QueueChangeReason = 'progress' | 'transition' | 'command';
export interface QueueChangeMeta { reason: QueueChangeReason; persist: 'immediate' | 'batched' }
export interface QueueRuntime {
  now(): number;
  setTimer(callback: () => void, delay: number): unknown;
  clearTimer(timer: unknown): void;
  canStart(): boolean;
  isOnBattery(): boolean;
  getIdleSeconds(): number;
  onError(error: unknown): void;
}
function cloneQueueItem(item: QueueItem): QueueItem {
  return {
    ...item,
    options: {
      ...item.options,
      ...(item.options.limits ? { limits: { ...item.options.limits } } : {}),
      ...(item.options.meeting_preset ? { meeting_preset: structuredClone(item.options.meeting_preset) } : {}),
      ...(item.options.project_snapshot ? { project_snapshot: structuredClone(item.options.project_snapshot) } : {}),
      ...(item.options.summary_template ? { summary_template: { ...item.options.summary_template } } : {}),
      ...(item.options.subtitle_translation ? { subtitle_translation: { ...item.options.subtitle_translation } } : {}),
      ...(item.options.speaker_hints ? { speaker_hints: [...item.options.speaker_hints] } : {}),
      ...(item.options.video_style ? { video_style: structuredClone(item.options.video_style) } : {}),
      ...(item.options.output_plan ? { output_plan: item.options.output_plan.map(entry => ({ ...entry, options: { ...entry.options } })) } : {}),
    },
    ...(item.outputs ? { outputs: { ...item.outputs } } : {}),
    ...(item.deliveries ? { deliveries: item.deliveries.map(delivery => ({ ...delivery })) } : {}),
    ...(item.progressMeta ? { progressMeta: { ...item.progressMeta } } : {}),
  };
}
/** Estado das entregas: o worker informa o que gravou; o plano capturado guarda as demais. */
function mergeDeliveries(current: OutputDelivery[] | undefined, incoming: OutputDelivery[]): OutputDelivery[] {
  const byId = new Map(incoming.map(item => [item.id, { ...item }]));
  const merged = (current ?? []).map(item => byId.get(item.id) ?? { ...item });
  for (const item of incoming) if (!merged.some(existing => existing.id === item.id)) merged.push({ ...item });
  return merged;
}
function cloneSchedule(schedule: QueueSchedule | null): QueueSchedule | null {
  return schedule ? structuredClone(schedule) : null;
}
/** Filas gravadas antes do desfecho explícito mostravam falha de ASR como item concluído. */
function restoreOutcome(item: QueueItem): QueueItem {
  if (item.status !== 'done' || item.outcome) return item;
  const outcome = legacyOutcome(item.message);
  if (outcome !== 'transcription_failed') return { ...item, outcome };
  return { ...item, status: 'error', outcome, message: legacyFailureMessage(item.message) };
}
const runtime: QueueRuntime = {
  now: Date.now,
  setTimer: (callback, delay) => { const timer = setTimeout(callback, delay); timer.unref(); return timer; },
  clearTimer: timer => clearTimeout(timer as NodeJS.Timeout),
  canStart: () => true,
  isOnBattery: () => false,
  getIdleSeconds: () => 0,
  onError: error => console.error('Falha na fila:', error),
};
const finished = new Set(['done', 'error', 'cancelled']);
export class JobQueue {
  private items: QueueItem[] = [];
  private watchReceipts = new Set<string>();
  private running = false;
  private paused = false;
  private schedule: QueueSchedule | null = null;
  private scheduleWaitReason: ScheduleWaitReason | null = null;
  private timer: unknown = null;
  private scheduling = false;
  private controlState: QueueControlState = 'idle';
  private controlMessage: string | null = null;
  private stopped = false;
  private active: { item: QueueItem; worker: WorkerHandle; requeue: boolean; cancelling: boolean } | null = null;
  private clock: QueueRuntime;
  constructor(private factory: WorkerFactory, private changed: (state: QueueState, meta: QueueChangeMeta) => void, restored: QueueItem[] | QueueStore = [], clock: Partial<QueueRuntime> = {}) {
    this.clock = { ...runtime, ...clock };
    const isLegacyArray = Array.isArray(restored);
    if (!isLegacyArray && (!restored || typeof restored !== 'object' || restored.version !== 2 || !Array.isArray(restored.items))) {
      throw new Error('Formato da fila inválido ou versão desconhecida.');
    }
    const store = !isLegacyArray ? restored : null;
    this.watchReceipts = new Set(store?.watchReceipts ?? []);
    const items = isLegacyArray ? restored : store!.items;
    this.items = items.filter(item => item?.options?.input_path && item.id).map(restoreOutcome).map(item => ({
      ...structuredClone(item), status: finished.has(item.status) ? item.status : 'pending',
      message: finished.has(item.status) ? item.message : 'Pronto para retomar do último checkpoint salvo em disco (sem worker em memória).',
    }));
    this.paused = Boolean(store?.paused);
    this.controlState = this.paused ? 'paused' : 'idle';
    if (store?.schedule && Number.isFinite(Date.parse(store.schedule.startsAt)) && typeof store.schedule.id === 'string') {
      this.schedule = structuredClone(store.schedule);
      if (this.paused) this.scheduleWaitReason = 'time';
    }
  }
  snapshot(): QueueState {
    return {
      items: this.items.map(cloneQueueItem),
      running: this.running,
      paused: this.paused,
      activeId: this.active?.item.id || null,
      schedule: cloneSchedule(this.schedule),
      controlState: this.controlState,
      controlMessage: this.controlMessage,
      stopped: this.stopped,
      scheduleWaitReason: this.scheduleWaitReason,
    };
  }
  persisted(): QueueStore { return { version: 2, items: this.items.map(cloneQueueItem), paused: this.paused, schedule: cloneSchedule(this.schedule), ...(this.watchReceipts.size ? { watchReceipts: [...this.watchReceipts] } : {}) }; }
  hasWatchReceipt(key: string): boolean { return this.watchReceipts.has(key); }
  /** A confirmação e o item são persistidos na mesma gravação atômica da fila. */
  enqueueWatched(option: JobOptions, receipt: string): boolean {
    if (this.watchReceipts.has(receipt)) return true;
    if (!/^[a-f0-9]{64}$/.test(receipt) || this.watchReceipts.size >= 50_000) throw new Error('Histórico do monitoramento atingiu o limite de 50000 arquivos.');
    if (this.items.length >= 10_000) throw new Error('A fila atingiu o limite máximo de itens.');
    const key = path.resolve(option.input_path).toLowerCase();
    if (this.items.some(item => !finished.has(item.status) && path.resolve(item.options.input_path).toLowerCase() === key)) return false;
    this.watchReceipts.add(receipt);
    try { this.enqueue([option], true); }
    catch (error) { this.watchReceipts.delete(receipt); throw error; }
    return true;
  }
  startFromWatchFolder() {
    // Uma chegada nunca equivale a um comando manual de retomar/iniciar agora.
    if (!this.paused && !this.schedule && !this.stopped && !this.running && this.clock.canStart()) this.start();
  }
  get busy() { return this.active !== null; }
  halt() {
    this.running = false; this.paused = true; this.schedule = null; this.scheduleWaitReason = null; this.controlState = 'paused'; this.controlMessage = null; this.stopped = false;
    if (this.active) { this.active.cancelling = true; this.active.worker.control('cancel'); }
  }
  private publish(reason: QueueChangeReason = 'command') {
    this.changed(this.snapshot(), { reason, persist: reason === 'progress' ? 'batched' : 'immediate' });
  }
  activateScheduling() { this.scheduling = true; this.checkSchedule(); }
  dispose() { this.scheduling = false; if (this.timer !== null) this.clock.clearTimer(this.timer); this.timer = null; }
  private arm() {
    if (this.timer !== null) this.clock.clearTimer(this.timer);
    this.timer = null;
    if (!this.scheduling || !this.schedule) return;
    const now = this.clock.now();
    let delay: number | null = null;
    if (this.running && !this.paused) {
      if (this.schedule.activeWindowEndAt) {
        const endMs = Date.parse(this.schedule.activeWindowEndAt);
        if (Number.isFinite(endMs)) delay = Math.max(10, Math.min(30000, endMs - now));
      }
      if ((this.schedule.pauseWhenConditionsLost ?? true) && this.schedule.requireIdle) {
        delay = delay === null ? 5000 : Math.min(delay, 5000);
      }
      if ((this.schedule.pauseWhenConditionsLost ?? true) && this.schedule.requireAcPower) {
        delay = delay === null ? 15000 : Math.min(delay, 15000);
      }
      if (delay === null) return;
    } else if (this.scheduleWaitReason === 'idle') {
      delay = 5000;
    } else if (this.scheduleWaitReason === 'battery') {
      delay = 15000;
    } else {
      const remaining = Date.parse(this.schedule.startsAt) - now;
      delay = remaining <= 0 ? 1000 : Math.max(10, Math.min(30000, remaining));
    }
    this.timer = this.clock.setTimer(() => { this.timer = null; this.checkSchedule(); }, delay);
  }
  private hasQueuedWork(): boolean {
    return Boolean((this.active && !finished.has(this.active.item.status)) || this.items.some(item => item.status === 'pending'));
  }
  private setScheduleWaitState(reason: ScheduleWaitReason, message: string | null, nextSchedule?: QueueSchedule) {
    const scheduleChanged = Boolean(nextSchedule && (nextSchedule.startsAt !== this.schedule?.startsAt || nextSchedule.activeWindowEndAt !== this.schedule?.activeWindowEndAt));
    const reasonChanged = this.scheduleWaitReason !== reason;
    const messageChanged = message !== null && this.controlMessage !== message;
    if (!scheduleChanged && !reasonChanged && !messageChanged && this.paused && !this.running) return;
    const previous = {
      schedule: this.schedule,
      scheduleWaitReason: this.scheduleWaitReason,
      running: this.running,
      paused: this.paused,
      controlState: this.controlState,
      controlMessage: this.controlMessage,
    };
    if (nextSchedule) this.schedule = nextSchedule;
    this.scheduleWaitReason = reason;
    this.running = false;
    this.paused = true;
    this.applyPauseControl();
    if (message !== null && this.controlState === 'paused') {
      this.controlMessage = message;
    }
    try { this.publish(); }
    catch (error) { Object.assign(this, previous); throw error; }
  }
  private pauseForScheduleRule(reason: ScheduleWaitReason | 'window-end', message: string, nextSchedule: QueueSchedule | null) {
    const previous = {
      schedule: this.schedule,
      scheduleWaitReason: this.scheduleWaitReason,
      paused: this.paused,
      controlState: this.controlState,
      controlMessage: this.controlMessage,
    };
    this.schedule = nextSchedule;
    this.scheduleWaitReason = nextSchedule ? (reason === 'window-end' ? 'time' : reason) : null;
    this.paused = true;
    this.applyPauseControl();
    if (this.controlState === 'paused') {
      this.controlMessage = message;
    }
    try { this.publish(); }
    catch (error) { Object.assign(this, previous); throw error; }
    if (this.active && !this.active.cancelling && !finished.has(this.active.item.status)) {
      this.active.worker.control('pause');
    }
    this.arm();
  }
  private startScheduled(startMs: number, windowEndMs: number | null) {
    if (!this.clock.canStart()) return;
    const previous = {
      schedule: this.schedule,
      scheduleWaitReason: this.scheduleWaitReason,
      running: this.running,
      paused: this.paused,
      controlState: this.controlState,
      controlMessage: this.controlMessage,
      stopped: this.stopped,
    };
    if (hasScheduleRules(this.schedule)) {
      this.schedule = {
        ...cloneSchedule(this.schedule)!,
        startsAt: new Date(startMs).toISOString(),
        activeWindowEndAt: windowEndMs !== null ? new Date(windowEndMs).toISOString() : null,
      };
    } else {
      this.schedule = null;
    }
    this.scheduleWaitReason = null;
    this.running = true;
    this.paused = false;
    this.stopped = false;
    if (this.active && !this.active.cancelling && !finished.has(this.active.item.status) && this.active.item.status === 'paused') {
      this.controlState = 'resume-pending';
      this.controlMessage = 'Tentando retomar o processamento do ponto em memória.';
    } else {
      this.controlState = 'idle';
      this.controlMessage = null;
    }
    try { this.publish(); }
    catch (error) { Object.assign(this, previous); throw error; }
    this.arm();
    if (this.active && !this.active.cancelling && !finished.has(this.active.item.status)) this.active.worker.control('resume');
    this.next();
  }
  checkSchedule() {
    if (!this.scheduling || !this.schedule) return;
    if (!this.hasQueuedWork()) {
      const previous = { schedule: this.schedule, scheduleWaitReason: this.scheduleWaitReason };
      this.schedule = null;
      this.scheduleWaitReason = null;
      try { this.publish(); }
      catch (error) { Object.assign(this, previous); throw error; }
      this.arm();
      return;
    }
    const now = this.clock.now();
    if (this.running && !this.paused) {
      if (this.schedule.activeWindowEndAt) {
        const endMs = Date.parse(this.schedule.activeWindowEndAt);
        if (Number.isFinite(endMs) && now >= endMs) {
          const recurrence = this.schedule.recurrence ?? 'once';
          const pauseAtEnd = this.schedule.pauseAtWindowEnd ?? true;
          const nextSchedule = recurrence === 'once'
            ? null
            : {
              ...cloneSchedule(this.schedule)!,
              startsAt: new Date(nextOccurrenceAfter(this.schedule, endMs)).toISOString(),
              activeWindowEndAt: null,
            };
          if (pauseAtEnd) {
            this.pauseForScheduleRule(
              'window-end',
              nextSchedule
                ? `Fim da janela de execução (${this.schedule.windowEndTime}); fila pausada até o próximo horário agendado.`
                : `Fim da janela de execução (${this.schedule.windowEndTime}); fila pausada automaticamente.`,
              nextSchedule,
            );
          } else {
            const previous = this.schedule;
            this.schedule = nextSchedule;
            try { this.publish(); }
            catch (error) { this.schedule = previous; throw error; }
            this.arm();
          }
          return;
        }
      }
      if (this.schedule.pauseWhenConditionsLost ?? true) {
        if (this.schedule.requireAcPower && this.clock.isOnBattery()) {
          this.pauseForScheduleRule(
            'battery',
            'Execução pausada automaticamente: computador passou para bateria (regra Somente na tomada).',
            cloneSchedule(this.schedule),
          );
          return;
        }
        if (this.schedule.requireIdle) {
          const minIdleSec = (this.schedule.idleMinutes ?? DEFAULT_IDLE_MINUTES) * 60;
          if (this.clock.getIdleSeconds() < minIdleSec) {
            this.pauseForScheduleRule(
              'idle',
              'Execução pausada automaticamente: atividade do usuário detectada (aguardando ociosidade).',
              cloneSchedule(this.schedule),
            );
            return;
          }
        }
      }
      this.arm();
      return;
    }

    const occ = resolveScheduleOccurrence(this.schedule, now);
    if (occ.phase === 'expired-window') {
      const previous = {
        schedule: this.schedule,
        scheduleWaitReason: this.scheduleWaitReason,
        running: this.running,
        paused: this.paused,
        controlState: this.controlState,
        controlMessage: this.controlMessage,
      };
      this.schedule = null;
      this.scheduleWaitReason = null;
      this.running = false;
      this.paused = true;
      this.applyPauseControl();
      if (this.controlState === 'paused') {
        this.controlMessage = 'Janela agendada encerrada antes do início; fila mantida pausada.';
      }
      try { this.publish(); }
      catch (error) { Object.assign(this, previous); throw error; }
      this.arm();
      return;
    }

    if (occ.phase === 'future') {
      const nextIso = new Date(occ.nextStartMs).toISOString();
      const updated = (this.schedule.startsAt !== nextIso || this.schedule.activeWindowEndAt)
        ? { ...cloneSchedule(this.schedule)!, startsAt: nextIso, activeWindowEndAt: null }
        : undefined;
      this.setScheduleWaitState('time', null, updated);
      this.arm();
      return;
    }

    const inWindowSchedule: QueueSchedule = {
      ...cloneSchedule(this.schedule)!,
      startsAt: new Date(occ.startMs).toISOString(),
      activeWindowEndAt: occ.windowEndMs !== null ? new Date(occ.windowEndMs).toISOString() : null,
    };

    if (!this.clock.canStart()) {
      this.setScheduleWaitState('maintenance', null, inWindowSchedule);
      this.arm();
      return;
    }
    if (this.schedule.requireAcPower && this.clock.isOnBattery()) {
      this.setScheduleWaitState('battery', 'Agendamento aguardando alimentação na tomada.', inWindowSchedule);
      this.arm();
      return;
    }
    if (this.schedule.requireIdle) {
      const minIdleSec = (this.schedule.idleMinutes ?? DEFAULT_IDLE_MINUTES) * 60;
      if (this.clock.getIdleSeconds() < minIdleSec) {
        this.setScheduleWaitState(
          'idle',
          `Agendamento aguardando ociosidade (${this.schedule.idleMinutes ?? DEFAULT_IDLE_MINUTES} min).`,
          inWindowSchedule,
        );
        this.arm();
        return;
      }
    }
    this.startScheduled(occ.startMs, occ.windowEndMs);
  }
  planSchedule(startsAt: string, launchWhenClosed: boolean, wakeComputer = false, options: QueueScheduleOptions = {}): QueueSchedule {
    let date = Date.parse(startsAt);
    if (!Number.isFinite(date) || date <= this.clock.now()) throw new Error('Escolha uma data e hora no futuro.');
    if (!this.hasQueuedWork()) throw new Error('Adicione arquivos à fila antes de agendar.');
    const recurrence = options.recurrence ?? 'once';
    let daysOfWeek: QueueSchedule['daysOfWeek'];
    if (recurrence === 'weekly') {
      daysOfWeek = normalizeDaysOfWeek(options.daysOfWeek ?? []);
      if (daysOfWeek.length === 0) throw new Error('Escolha ao menos um dia da semana para o agendamento semanal.');
      date = alignStartToRecurrence(date, recurrence, daysOfWeek);
    }
    const localStartTime = options.localStartTime || formatLocalTimeOfDay(date);
    if (options.windowEndTime) {
      if (!parseTimeOfDay(options.windowEndTime)) throw new Error('Horário de encerramento da janela inválido.');
      if (options.windowEndTime === localStartTime) throw new Error('O fim da janela não pode ser igual ao horário de início.');
    }
    const schedule: QueueSchedule = {
      id: randomUUID(),
      startsAt: new Date(date).toISOString(),
      launchWhenClosed,
      wakeComputer: launchWhenClosed && wakeComputer,
    };
    if (recurrence !== 'once') {
      schedule.recurrence = recurrence;
      schedule.localStartTime = localStartTime;
    }
    if (recurrence === 'weekly' && daysOfWeek) {
      schedule.daysOfWeek = daysOfWeek;
    }
    if (options.windowEndTime) {
      schedule.localStartTime = localStartTime;
      schedule.windowEndTime = options.windowEndTime;
      schedule.pauseAtWindowEnd = options.pauseAtWindowEnd ?? true;
    }
    if (options.requireAcPower) {
      schedule.requireAcPower = true;
    }
    if (options.requireIdle) {
      schedule.requireIdle = true;
      schedule.idleMinutes = options.idleMinutes ?? DEFAULT_IDLE_MINUTES;
    }
    if ((options.requireAcPower || options.requireIdle) && options.pauseWhenConditionsLost !== undefined) {
      schedule.pauseWhenConditionsLost = options.pauseWhenConditionsLost;
    }
    return schedule;
  }
  private applyPauseControl() {
    if (this.active && !this.active.cancelling && !finished.has(this.active.item.status)) {
      if (this.active.item.status === 'paused') {
        this.controlState = 'paused'; this.controlMessage = null;
      } else if (this.controlState !== 'pause-failed') {
        this.controlState = 'pause-pending';
        this.controlMessage = 'Solicitando pausa em memória do arquivo atual; os próximos aguardam pausados.';
      }
      return;
    }
    this.controlState = 'paused'; this.controlMessage = null;
  }
  setSchedule(schedule: QueueSchedule) {
    if (!Number.isFinite(Date.parse(schedule.startsAt))) throw new Error('Horário de agendamento inválido.');
    if (!this.hasQueuedWork()) throw new Error('A fila terminou antes de salvar o agendamento. Adicione novos arquivos.');
    const previous = { schedule: this.schedule, scheduleWaitReason: this.scheduleWaitReason, running: this.running, paused: this.paused, controlState: this.controlState, controlMessage: this.controlMessage, stopped: this.stopped };
    this.schedule = structuredClone(schedule); this.scheduleWaitReason = 'time'; this.running = false; this.paused = true; this.stopped = false;
    this.applyPauseControl();
    try { this.publish(); }
    catch (error) { Object.assign(this, previous); throw error; }
    if (this.active && !this.active.cancelling && !finished.has(this.active.item.status)) this.active.worker.control('pause');
    this.arm();
    return this.snapshot();
  }
  cancelSchedule() { const previous = { schedule: this.schedule, scheduleWaitReason: this.scheduleWaitReason }; this.schedule = null; this.scheduleWaitReason = null; try { this.publish(); } catch (error) { Object.assign(this, previous); throw error; } this.arm(); return this.snapshot(); }
  updateScheduleMetadata(expectedId: string, updater: (current: QueueSchedule) => QueueSchedule): QueueState {
    if (!this.schedule || this.schedule.id !== expectedId) throw new Error('O agendamento mudou antes da atualização.');
    const previous = structuredClone(this.schedule);
    const next = structuredClone(updater(structuredClone(this.schedule)));
    if (!next || next.id !== expectedId || !Number.isFinite(Date.parse(next.startsAt))) {
      throw new Error('Horário de agendamento inválido.');
    }
    this.schedule = next;
    try { this.publish(); }
    catch (error) { this.schedule = previous; throw error; }
    this.arm();
    return this.snapshot();
  }
  enqueue(options: JobOptions[], preserveStopped = false) {
    // Valida o lote inteiro antes de alterar a fila.
    for (const option of options) {
      if (!option.input_path || !path.isAbsolute(option.input_path)) throw new Error('Escolha um arquivo de mídia com caminho completo.');
      captureOutputPlan(option);
    }
    const previous = { items: [...this.items], stopped: this.stopped };
    if (!preserveStopped) this.stopped = false;
    for (const option of options) {
      const key = path.resolve(option.input_path).toLowerCase();
      if (this.items.some(item => !finished.has(item.status) && path.resolve(item.options.input_path).toLowerCase() === key)) continue;
      const captured = captureOutputPlan(structuredClone(option));
      this.items.push({ id: randomUUID(), name: path.basename(option.input_path), options: captured, status: 'pending', stage: 'probe', fraction: 0, message: 'Na fila', deliveries: pendingDeliveries(captured.output_plan ?? []) });
    }
    try {
      if (preserveStopped && JSON.stringify(this.persisted()).length > 10_000_000) throw new Error('A fila atingiu o limite de armazenamento; remova itens antigos antes de monitorar.');
      this.publish();
    } catch (error) { Object.assign(this, previous); throw error; }
    return this.snapshot();
  }
  updateSpeakers(id: string, patch: { speaker_hints?: string[] | null; meeting_preset?: MeetingPreset | null }) {
    const item = this.items.find(entry => entry.id === id);
    if (!item || item.status !== 'pending' || item === this.active?.item) {
      throw new Error('Só é possível alterar os falantes de arquivos que ainda estão aguardando na fila.');
    }
    const previous = {
      speaker_hints: item.options.speaker_hints ? [...item.options.speaker_hints] : item.options.speaker_hints,
      meeting_preset: item.options.meeting_preset ? structuredClone(item.options.meeting_preset) : item.options.meeting_preset,
    };
    if ('speaker_hints' in patch) {
      if (patch.speaker_hints && patch.speaker_hints.length > 0) item.options.speaker_hints = [...patch.speaker_hints];
      else delete item.options.speaker_hints;
    }
    if ('meeting_preset' in patch) {
      if (patch.meeting_preset) item.options.meeting_preset = structuredClone(patch.meeting_preset);
      else delete item.options.meeting_preset;
    }
    try { this.publish(); }
    catch (error) {
      if (previous.speaker_hints !== undefined) item.options.speaker_hints = previous.speaker_hints;
      else delete item.options.speaker_hints;
      if (previous.meeting_preset !== undefined) item.options.meeting_preset = previous.meeting_preset;
      else delete item.options.meeting_preset;
      throw error;
    }
    return this.snapshot();
  }
  reorderPending(ids: string[]) {
    const pending = this.items.filter(item => item.status === 'pending' && item !== this.active?.item);
    const expected = new Set(pending.map(item => item.id));
    if (!Array.isArray(ids) || ids.length !== pending.length || new Set(ids).size !== ids.length || ids.some(id => !expected.has(id))) throw new Error('A fila mudou. Atualize a ordem e tente novamente.');
    const byId = new Map(pending.map(item => [item.id, item]));
    let index = 0;
    const previous = this.items;
    this.items = this.items.map(item => expected.has(item.id) ? byId.get(ids[index++])! : item);
    try { this.publish(); } catch (error) { this.items = previous; throw error; }
    return this.snapshot();
  }
  start() {
    if (!this.clock.canStart()) throw new Error('Aguarde a operação em andamento antes de iniciar a fila.');
    const previous = { schedule: this.schedule, scheduleWaitReason: this.scheduleWaitReason, running: this.running, paused: this.paused, controlState: this.controlState, controlMessage: this.controlMessage, stopped: this.stopped };
    this.schedule = null; this.scheduleWaitReason = null; this.running = true; this.paused = false; this.stopped = false;
    if (this.active && !this.active.cancelling && !finished.has(this.active.item.status) && this.active.item.status === 'paused') {
      this.controlState = 'resume-pending';
      this.controlMessage = 'Tentando retomar o processamento do ponto em memória.';
    } else {
      this.controlState = 'idle'; this.controlMessage = null;
    }
    try { this.publish(); } catch (error) { Object.assign(this, previous); throw error; }
    this.arm();
    if (this.active && !this.active.cancelling && !finished.has(this.active.item.status)) this.active.worker.control('resume');
    this.next(); return this.snapshot();
  }
  pauseQueue() {
    const previous = { schedule: this.schedule, scheduleWaitReason: this.scheduleWaitReason, paused: this.paused, controlState: this.controlState, controlMessage: this.controlMessage };
    this.schedule = null; this.scheduleWaitReason = null; this.paused = true;
    this.applyPauseControl();
    try { this.publish(); } catch (error) { Object.assign(this, previous); throw error; }
    this.arm();
    if (this.active && !this.active.cancelling && !finished.has(this.active.item.status)) this.active.worker.control('pause');
    return this.snapshot();
  }
  stop() {
    const previous = { schedule: this.schedule, scheduleWaitReason: this.scheduleWaitReason, running: this.running, paused: this.paused, controlState: this.controlState, controlMessage: this.controlMessage, stopped: this.stopped };
    this.running = false; this.paused = false; this.schedule = null; this.scheduleWaitReason = null; this.controlState = 'idle'; this.controlMessage = null; this.stopped = true;
    try { this.publish(); } catch (error) { Object.assign(this, previous); throw error; }
    this.arm(); if (this.active) { this.active.cancelling = true; this.active.worker.control('cancel'); } return this.snapshot();
  }
  shutdown() {
    const running = this.running; this.running = false;
    try { this.publish(); } catch (error) { this.running = running; throw error; }
    if (this.active) { this.active.requeue = true; this.active.cancelling = true; this.active.worker.control('cancel'); }
    return this.snapshot();
  }
  pause(paused: boolean) { if (paused) this.pauseQueue(); else this.start(); return true; }
  cancel() {
    if (!this.active) return false;
    const previous = { cancelling: this.active.cancelling, controlState: this.controlState, controlMessage: this.controlMessage };
    this.active.cancelling = true;
    this.controlState = this.paused ? 'paused' : 'idle';
    this.controlMessage = null;
    try { this.publish(); } catch (error) { this.active.cancelling = previous.cancelling; this.controlState = previous.controlState; this.controlMessage = previous.controlMessage; throw error; }
    this.active.worker.control('cancel');
    return true;
  }
  remove(id: string) {
    const previous = { items: this.items, schedule: this.schedule, scheduleWaitReason: this.scheduleWaitReason, running: this.running, paused: this.paused, controlState: this.controlState, controlMessage: this.controlMessage, stopped: this.stopped };
    this.items = this.items.filter(item => item.id !== id || item === this.active?.item);
    if (!this.active && !this.items.some(item => item.status === 'pending')) {
      this.schedule = null; this.scheduleWaitReason = null; this.running = false; this.paused = false; this.controlState = 'idle'; this.controlMessage = null;
    }
    if (this.items.length === 0) this.stopped = false;
    try { this.publish(); } catch (error) { Object.assign(this, previous); throw error; }
    this.arm(); return this.snapshot();
  }
  clearFinished() {
    const previous = { items: this.items, running: this.running, paused: this.paused, controlState: this.controlState, controlMessage: this.controlMessage, stopped: this.stopped };
    this.items = this.items.filter(item => !finished.has(item.status) || item === this.active?.item);
    if (!this.active && !this.items.some(item => item.status === 'pending')) {
      this.running = false; this.paused = false; this.controlState = 'idle'; this.controlMessage = null;
    }
    if (this.items.length === 0) this.stopped = false;
    try { this.publish(); } catch (error) { Object.assign(this, previous); throw error; }
    return this.snapshot();
  }
  private next() {
    if (this.active) { this.publish(); return; }
    const item = this.items.find(entry => entry.status === 'pending');
    if (!item) {
      this.running = false; this.paused = false; this.schedule = null; this.scheduleWaitReason = null; this.controlState = 'idle'; this.controlMessage = null;
      this.arm(); this.publish(); return;
    }
    if (!this.running || this.paused) {
      this.controlState = this.paused ? 'paused' : 'idle'; this.controlMessage = null;
      this.publish(); return;
    }
    const previous = { status: item.status, message: item.message, startedAt: item.startedAt, finishedAt: item.finishedAt, progressMeta: item.progressMeta, controlState: this.controlState, controlMessage: this.controlMessage, stopped: this.stopped };
    item.status = 'running'; item.message = 'Iniciando processamento...'; item.startedAt = this.clock.now(); delete item.finishedAt; delete item.progressMeta; this.controlState = 'idle'; this.controlMessage = null; this.stopped = false;
    try { this.publish(); }
    catch (error) { item.status = previous.status; item.message = previous.message; item.startedAt = previous.startedAt; item.finishedAt = previous.finishedAt; item.progressMeta = previous.progressMeta; this.controlState = previous.controlState; this.controlMessage = previous.controlMessage; this.stopped = previous.stopped; this.running = false; this.paused = true; throw error; }
    try {
      const worker = this.factory(item.options, event => this.event(item, event));
      this.active = { item, worker, requeue: false, cancelling: false };
      void worker.done.catch(error => {
        // O evento `error` já trouxe a causa; o código de saída não pode apagá-la.
        if (item.status === 'cancelled' || item.status === 'error') return;
        item.status = 'error'; item.message = String(error); delete item.outcome;
      }).then(() => {
        const requeue = this.active?.item === item && this.active.requeue;
        if (requeue && item.status !== 'done') { item.status = 'pending'; delete item.outcome; item.message = 'Interrompido ao fechar (worker encerrado). O próximo início retomará do último checkpoint salvo em disco.'; }
        else if (!finished.has(item.status)) { item.status = 'error'; item.message = 'O processo encerrou sem entregar um resultado.'; }
        this.active = null; this.next();
      }).catch(error => { this.halt(); this.clock.onError(error); });
      try { this.publish(); }
      catch (error) { this.running = false; this.paused = true; this.controlState = 'paused'; this.controlMessage = null; if (this.active) this.active.cancelling = true; worker.control('cancel'); throw error; }
    } catch (error) {
      item.status = 'error'; item.message = String(error);
      if (this.active) { this.running = false; this.paused = true; this.controlState = 'paused'; this.controlMessage = null; throw error; }
      this.active = null; this.next();
    }
  }
  private event(item: QueueItem, event: WorkerEvent) {
    if (event.t === 'progress') {
      if (finished.has(item.status)) { this.publish('transition'); return; }
      const nextStage = event.stage || item.stage;
      const nextFraction = event.fraction ?? item.fraction;
      const nextMessage = event.message || '';
      const nextMeta: ProgressMeta | undefined = (
        event.substage !== undefined || event.indeterminate !== undefined ||
        event.audio_pos !== undefined || event.audio_total !== undefined ||
        event.speed_x !== undefined || event.engine_label !== undefined
      ) ? {
        ...item.progressMeta,
        ...(event.substage !== undefined ? { substage: event.substage } : {}),
        ...(event.indeterminate !== undefined ? { indeterminate: event.indeterminate } : {}),
        ...(event.audio_pos !== undefined ? { audio_pos: event.audio_pos } : {}),
        ...(event.audio_total !== undefined ? { audio_total: event.audio_total } : {}),
        ...(event.speed_x !== undefined ? { speed_x: event.speed_x } : {}),
        ...(event.engine_label !== undefined ? { engine_label: event.engine_label } : {}),
      } : item.progressMeta;
      const metaEqual = JSON.stringify(nextMeta ?? null) === JSON.stringify(item.progressMeta ?? null);
      if (nextStage === item.stage && nextFraction === item.fraction && nextMessage === item.message && metaEqual) return;
      const stageChanged = nextStage !== item.stage;
      const previousProgress = { stage: item.stage, fraction: item.fraction, message: item.message, progressMeta: item.progressMeta };
      item.stage = nextStage; item.fraction = nextFraction; item.message = nextMessage;
      if (nextMeta) item.progressMeta = nextMeta;
      try { this.publish(stageChanged ? 'transition' : 'progress'); }
      catch (error) {
        item.stage = previousProgress.stage; item.fraction = previousProgress.fraction; item.message = previousProgress.message; item.progressMeta = previousProgress.progressMeta;
        this.running = false; this.paused = true; this.controlState = 'paused';
        if (this.active) { this.active.cancelling = true; this.active.worker.control('cancel'); }
        throw error;
      }
      return;
    }
    const previous = cloneQueueItem(item);
    const previousControl = { controlState: this.controlState, controlMessage: this.controlMessage };
    if (event.t === 'state' && !finished.has(item.status)) {
      if (event.kind === 'pausado') {
        item.status = 'paused';
        if (this.paused) { this.controlState = 'paused'; this.controlMessage = event.message || null; }
      } else if (event.kind === 'retomado') {
        item.status = 'running';
        if (!this.paused) { this.controlState = 'idle'; this.controlMessage = null; }
      } else if (event.kind === 'pausa_falhou') {
        item.status = 'running';
        if (this.paused) {
          this.controlState = 'pause-failed';
          this.controlMessage = event.message || 'Não foi possível pausar o atual; próximos aguardando pausados; atual continua.';
        }
      } else if (event.kind === 'retoma_falhou') {
        item.status = 'paused';
        if (!this.paused) {
          this.controlState = 'resume-failed';
          this.controlMessage = event.message || 'Não consegui retomar o processo; tentando novamente.';
        }
      }
      item.message = event.message || item.message;
    } else if (event.t === 'outputs' && !finished.has(item.status)) { item.outputs = event.result; if (event.deliveries) item.deliveries = mergeDeliveries(item.deliveries, event.deliveries); }
    else if (event.t === 'done') { item.status = 'done'; item.fraction = 1; item.finishedAt = this.clock.now(); if (item.progressMeta) item.progressMeta.indeterminate = false; item.outputs = event.result; if (event.deliveries) item.deliveries = mergeDeliveries(item.deliveries, event.deliveries); item.message = event.message || 'Concluído'; item.outcome = event.outcome ?? legacyOutcome(event.message); }
    else if (event.t === 'error') { item.status = 'error'; item.finishedAt = this.clock.now(); if (item.progressMeta) item.progressMeta.indeterminate = false; if (event.result) item.outputs = event.result; if (event.deliveries) item.deliveries = mergeDeliveries(item.deliveries, event.deliveries); item.deliveries = settleDeliveries(item.deliveries, 'failed'); item.message = event.message || 'Falha no processamento.'; if (event.outcome) item.outcome = event.outcome; }
    else if (event.t === 'cancelled') { item.status = 'cancelled'; item.finishedAt = this.clock.now(); if (item.progressMeta) item.progressMeta.indeterminate = false; item.deliveries = settleDeliveries(item.deliveries, 'cancelled'); item.message = 'Cancelado. O ponto de retomada (checkpoint em disco) foi preservado.' + (['summarize','title'].includes(item.stage) ? ' Parada da inferência no servidor Ollama não confirmada; o serviço compartilhado continua ativo.' : ''); }
    try { this.publish('transition'); }
    catch (error) {
      for (const key of Object.keys(item)) if (!(key in previous)) delete (item as any)[key];
      Object.assign(item, previous);
      Object.assign(this, previousControl);
      this.running = false; this.paused = true; this.controlState = 'paused';
      if (this.active) { this.active.cancelling = true; this.active.worker.control('cancel'); } throw error;
    }
  }
}
