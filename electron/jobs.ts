import type { JobOptions, QueueItem, QueueState, WorkerEvent } from './contracts.js';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
export interface WorkerHandle { control(command: 'pause' | 'resume' | 'cancel'): void; done: Promise<void> }
export type WorkerFactory = (options: JobOptions, event: (event: WorkerEvent) => void) => WorkerHandle;
const finished = new Set(['done', 'error', 'cancelled']);
export class JobQueue {
  private items: QueueItem[] = [];
  private running = false;
  private active: { item: QueueItem; worker: WorkerHandle } | null = null;
  constructor(private factory: WorkerFactory, private changed: (state: QueueState) => void, restored: QueueItem[] = []) {
    this.items = (Array.isArray(restored) ? restored : []).filter(item => item?.options?.input_path && item.id).map(item => ({
      ...item, status: finished.has(item.status) ? item.status : 'pending',
      message: finished.has(item.status) ? item.message : 'Pronto para retomar do último ponto salvo.',
    }));
  }
  snapshot(): QueueState { return structuredClone({ items: this.items, running: this.running, activeId: this.active?.item.id || null }); }
  get busy() { return this.active !== null; }
  private publish() { this.changed(this.snapshot()); }
  enqueue(options: JobOptions[]) {
    for (const option of options) {
      if (!option.input_path || !path.isAbsolute(option.input_path)) throw new Error('Escolha um arquivo de mídia com caminho completo.');
      const key = path.resolve(option.input_path).toLowerCase();
      if (this.items.some(item => !finished.has(item.status) && path.resolve(item.options.input_path).toLowerCase() === key)) continue;
      this.items.push({ id: randomUUID(), name: path.basename(option.input_path), options: structuredClone(option), status: 'pending', stage: 'probe', fraction: 0, message: 'Na fila' });
    }
    this.publish();
    return this.snapshot();
  }
  start() { this.running = true; this.next(); return this.snapshot(); }
  stop() { this.running = false; this.active?.worker.control('cancel'); this.publish(); return this.snapshot(); }
  pause(paused: boolean) { if (!this.active) return false; this.active.worker.control(paused ? 'pause' : 'resume'); return true; }
  cancel() { if (!this.active) return false; this.active.worker.control('cancel'); return true; }
  remove(id: string) { this.items = this.items.filter(item => item.id !== id || item === this.active?.item); this.publish(); return this.snapshot(); }
  clearFinished() { this.items = this.items.filter(item => !finished.has(item.status) || item === this.active?.item); this.publish(); return this.snapshot(); }
  private next() {
    if (this.active || !this.running) { this.publish(); return; }
    const item = this.items.find(item => item.status === 'pending');
    if (!item) { this.running = false; this.publish(); return; }
    item.status = 'running'; item.message = 'Iniciando processamento...';
    try {
      const worker = this.factory(item.options, event => {
        if (event.t === 'progress') { item.stage = event.stage || item.stage; item.fraction = event.fraction || 0; item.message = event.message || ''; }
        else if (event.t === 'state') {
          if (event.kind === 'pausado') item.status = 'paused';
          if (event.kind === 'retomado' || event.kind === 'pausa_falhou') item.status = 'running';
          item.message = event.message || item.message;
        } else if (event.t === 'done') { item.status = 'done'; item.fraction = 1; item.outputs = event.result; item.message = 'Concluído'; }
        else if (event.t === 'error') { item.status = 'error'; item.message = event.message || 'Falha no processamento.'; }
        else if (event.t === 'cancelled') { item.status = 'cancelled'; item.message = 'Cancelado. O ponto de retomada foi preservado.'; }
        this.publish();
      });
      this.active = { item, worker };
      this.publish();
      void worker.done.catch(error => { if (!finished.has(item.status)) { item.status = 'error'; item.message = String(error); } }).finally(() => {
        if (!finished.has(item.status)) { item.status = 'error'; item.message = 'O processo encerrou sem entregar um resultado.'; }
        this.active = null;
        this.next();
      });
    } catch (error) { item.status = 'error'; item.message = String(error); this.active = null; this.next(); }
  }
}
