import type { JobOptions, QueueItem, QueueState, QueueSchedule, QueueStore, WorkerEvent } from './contracts.js';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
export interface WorkerHandle { control(command: 'pause' | 'resume' | 'cancel'): void; done: Promise<void> }
export type WorkerFactory = (options: JobOptions, event: (event: WorkerEvent) => void) => WorkerHandle;
export interface QueueRuntime {
  now(): number;
  setTimer(callback: () => void, delay: number): unknown;
  clearTimer(timer: unknown): void;
  canStart(): boolean;
}
const runtime: QueueRuntime = {
  now: Date.now,
  setTimer: (callback, delay) => { const timer = setTimeout(callback, delay); timer.unref(); return timer; },
  clearTimer: timer => clearTimeout(timer as NodeJS.Timeout),
  canStart: () => true,
};
const finished = new Set(['done', 'error', 'cancelled']);
export class JobQueue {
  private items: QueueItem[] = [];
  private running = false;
  private paused = false;
  private schedule: QueueSchedule | null = null;
  private timer: unknown = null;
  private scheduling = false;
  private active: { item: QueueItem; worker: WorkerHandle; requeue: boolean } | null = null;
  private clock: QueueRuntime;
  constructor(private factory: WorkerFactory, private changed: (state: QueueState) => void, restored: QueueItem[] | QueueStore = [], clock: Partial<QueueRuntime> = {}) {
    this.clock = { ...runtime, ...clock };
    const store = !Array.isArray(restored) && restored?.version === 2 ? restored : null;
    const items = Array.isArray(restored) ? restored : Array.isArray(store?.items) ? store.items : [];
    this.items = items.filter(item => item?.options?.input_path && item.id).map(item => ({
      ...structuredClone(item), status: finished.has(item.status) ? item.status : 'pending',
      message: finished.has(item.status) ? item.message : 'Pronto para retomar do último ponto salvo.',
    }));
    this.paused = Boolean(store?.paused);
    if (store?.schedule && Number.isFinite(Date.parse(store.schedule.startsAt)) && typeof store.schedule.id === 'string') this.schedule = structuredClone(store.schedule);
  }
  snapshot(): QueueState { return structuredClone({ items: this.items, running: this.running, paused: this.paused, activeId: this.active?.item.id || null, schedule: this.schedule }); }
  persisted(): QueueStore { return { version: 2, items: this.snapshot().items, paused: this.paused, schedule: this.schedule ? structuredClone(this.schedule) : null }; }
  get busy() { return this.active !== null; }
  private publish() { this.changed(this.snapshot()); }
  activateScheduling() { this.scheduling = true; this.checkSchedule(); }
  dispose() { this.scheduling = false; if (this.timer !== null) this.clock.clearTimer(this.timer); this.timer = null; }
  private arm() {
    if (this.timer !== null) this.clock.clearTimer(this.timer);
    this.timer = null;
    if (!this.scheduling || !this.schedule) return;
    const remaining = Date.parse(this.schedule.startsAt) - this.clock.now();
    const delay = remaining <= 0 ? 1000 : Math.max(10, Math.min(30000, remaining));
    this.timer = this.clock.setTimer(() => { this.timer = null; this.checkSchedule(); }, delay);
  }
  checkSchedule() {
    if (!this.scheduling || !this.schedule) return;
    if (Date.parse(this.schedule.startsAt) <= this.clock.now() && this.clock.canStart()) { this.start(); return; }
    this.arm();
  }
  planSchedule(startsAt: string, launchWhenClosed: boolean, wakeComputer = false): QueueSchedule {
    const date = Date.parse(startsAt);
    if (!Number.isFinite(date) || date <= this.clock.now()) throw new Error('Escolha uma data e hora no futuro.');
    if ((!this.active || finished.has(this.active.item.status)) && !this.items.some(item => item.status === 'pending')) throw new Error('Adicione arquivos à fila antes de agendar.');
    return { id: randomUUID(), startsAt: new Date(date).toISOString(), launchWhenClosed, wakeComputer: launchWhenClosed && wakeComputer };
  }
  setSchedule(schedule: QueueSchedule) {
    if (!Number.isFinite(Date.parse(schedule.startsAt))) throw new Error('Horário de agendamento inválido.');
    if ((!this.active || finished.has(this.active.item.status)) && !this.items.some(item => item.status === 'pending')) throw new Error('A fila terminou antes de salvar o agendamento. Adicione novos arquivos.');
    this.schedule = structuredClone(schedule);
    this.running = false;
    this.paused = true;
    if (this.active && !finished.has(this.active.item.status)) this.active.worker.control('pause');
    this.publish(); this.arm();
    return this.snapshot();
  }
  cancelSchedule() { this.schedule = null; this.arm(); this.publish(); return this.snapshot(); }
  enqueue(options: JobOptions[]) {
    // Valida o lote inteiro antes de alterar a fila.
    for (const option of options) if (!option.input_path || !path.isAbsolute(option.input_path)) throw new Error('Escolha um arquivo de mídia com caminho completo.');
    for (const option of options) {
      const key = path.resolve(option.input_path).toLowerCase();
      if (this.items.some(item => !finished.has(item.status) && path.resolve(item.options.input_path).toLowerCase() === key)) continue;
      this.items.push({ id: randomUUID(), name: path.basename(option.input_path), options: structuredClone(option), status: 'pending', stage: 'probe', fraction: 0, message: 'Na fila' });
    }
    this.publish(); return this.snapshot();
  }
  reorderPending(ids: string[]) {
    const pending = this.items.filter(item => item.status === 'pending' && item !== this.active?.item);
    const expected = new Set(pending.map(item => item.id));
    if (!Array.isArray(ids) || ids.length !== pending.length || new Set(ids).size !== ids.length || ids.some(id => !expected.has(id))) throw new Error('A fila mudou. Atualize a ordem e tente novamente.');
    const byId = new Map(pending.map(item => [item.id, item]));
    let index = 0;
    this.items = this.items.map(item => expected.has(item.id) ? byId.get(ids[index++])! : item);
    this.publish(); return this.snapshot();
  }
  start() {
    if (!this.clock.canStart()) throw new Error('Aguarde a operação em andamento antes de iniciar a fila.');
    this.schedule = null; this.arm(); this.running = true; this.paused = false;
    if (this.active && !finished.has(this.active.item.status)) this.active.worker.control('resume');
    this.next(); return this.snapshot();
  }
  pauseQueue() {
    this.schedule = null; this.arm(); this.paused = true;
    if (this.active && !finished.has(this.active.item.status)) this.active.worker.control('pause');
    this.publish(); return this.snapshot();
  }
  stop() { this.running = false; this.paused = false; this.schedule = null; this.arm(); this.active?.worker.control('cancel'); this.publish(); return this.snapshot(); }
  shutdown() { this.running = false; if (this.active) { this.active.requeue = true; this.active.worker.control('cancel'); } this.publish(); return this.snapshot(); }
  pause(paused: boolean) { if (paused) this.pauseQueue(); else this.start(); return true; }
  cancel() { if (!this.active) return false; this.active.worker.control('cancel'); return true; }
  remove(id: string) {
    this.items = this.items.filter(item => item.id !== id || item === this.active?.item);
    if (!this.active && !this.items.some(item => item.status === 'pending')) { this.schedule = null; this.arm(); }
    this.publish(); return this.snapshot();
  }
  clearFinished() { this.items = this.items.filter(item => !finished.has(item.status) || item === this.active?.item); this.publish(); return this.snapshot(); }
  private next() {
    if (this.active || !this.running || this.paused) { this.publish(); return; }
    const item = this.items.find(item => item.status === 'pending');
    if (!item) { this.running = false; this.publish(); return; }
    item.status = 'running'; item.message = 'Iniciando processamento...';
    try {
      const worker = this.factory(item.options, event => this.event(item, event));
      this.active = { item, worker, requeue: false }; this.publish();
      void worker.done.catch(error => { if (!finished.has(item.status)) { item.status = 'error'; item.message = String(error); } }).finally(() => {
        const requeue = this.active?.item === item && this.active.requeue;
        if (requeue && item.status !== 'done') { item.status = 'pending'; item.message = 'Interrompido ao fechar. O próximo início retomará do ponto salvo.'; }
        else if (!finished.has(item.status)) { item.status = 'error'; item.message = 'O processo encerrou sem entregar um resultado.'; }
        this.active = null; this.next();
      });
    } catch (error) { item.status = 'error'; item.message = String(error); this.active = null; this.next(); }
  }
  private event(item: QueueItem, event: WorkerEvent) {
    if (event.t === 'progress' && !finished.has(item.status)) { item.stage = event.stage || item.stage; item.fraction = event.fraction ?? item.fraction; item.message = event.message || ''; }
    else if (event.t === 'state' && !finished.has(item.status)) {
      if (event.kind === 'pausado') item.status = 'paused';
      if (event.kind === 'retomado' || event.kind === 'pausa_falhou') item.status = 'running';
      item.message = event.message || item.message;
    } else if (event.t === 'done') { item.status = 'done'; item.fraction = 1; item.outputs = event.result; item.message = 'Concluído'; }
    else if (event.t === 'error') { item.status = 'error'; item.message = event.message || 'Falha no processamento.'; }
    else if (event.t === 'cancelled') { item.status = 'cancelled'; item.message = 'Cancelado. O ponto de retomada foi preservado.'; }
    this.publish();
  }
}
