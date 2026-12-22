import type { QueueState, QueueStore } from './contracts.js';
import type { QueueChangeMeta } from './jobs.js';

export interface QueuePersistenceOptions {
  write(store: QueueStore): void;
  getStore(): QueueStore;
  emitUi(state: QueueState): void;
  onError?(error: unknown): void;
  batchMs?: number;
  uiThrottleMs?: number;
  now?: () => number;
}

export class QueuePersistence {
  private dirty = false;
  private diskTimer: NodeJS.Timeout | null = null;
  private uiTimer: NodeJS.Timeout | null = null;
  private pendingUiState: QueueState | null = null;
  private lastUiEmit = -Infinity;
  private readonly batchMs: number;
  private readonly uiThrottleMs: number;
  private readonly now: () => number;

  constructor(private readonly options: QueuePersistenceOptions) {
    this.batchMs = Math.max(50, options.batchMs ?? 1500);
    this.uiThrottleMs = Math.max(0, options.uiThrottleMs ?? 80);
    this.now = options.now ?? Date.now;
  }

  get hasPendingWrite(): boolean {
    return this.dirty;
  }

  handleChange(state: QueueState, meta?: QueueChangeMeta): void {
    const immediate = !meta || meta.persist === 'immediate';
    if (immediate) {
      this.clearDiskTimer();
      this.clearUiTimer();
      this.pendingUiState = null;
      this.dirty = false;
      this.options.write(this.options.getStore());
      this.lastUiEmit = this.now();
      this.options.emitUi(state);
      return;
    }

    this.dirty = true;
    this.scheduleDiskFlush();
    this.emitOrScheduleUi(state);
  }

  flush(rethrow = false): boolean {
    this.clearDiskTimer();
    if (this.pendingUiState) {
      this.clearUiTimer();
      const latest = this.pendingUiState;
      this.pendingUiState = null;
      this.lastUiEmit = this.now();
      this.options.emitUi(latest);
    }
    if (!this.dirty) return true;
    this.dirty = false;
    try {
      this.options.write(this.options.getStore());
      return true;
    } catch (error) {
      if (rethrow) throw error;
      this.options.onError?.(error);
      return false;
    }
  }

  dispose(): void {
    this.clearDiskTimer();
    this.clearUiTimer();
    this.pendingUiState = null;
    this.dirty = false;
  }

  private scheduleDiskFlush(): void {
    if (this.diskTimer) return;
    this.diskTimer = setTimeout(() => {
      this.diskTimer = null;
      this.flush(false);
    }, this.batchMs);
    this.diskTimer.unref();
  }

  private emitOrScheduleUi(state: QueueState): void {
    const elapsed = this.now() - this.lastUiEmit;
    if (this.uiThrottleMs === 0 || elapsed >= this.uiThrottleMs) {
      this.clearUiTimer();
      this.pendingUiState = null;
      this.lastUiEmit = this.now();
      this.options.emitUi(state);
      return;
    }
    this.pendingUiState = state;
    if (this.uiTimer) return;
    const wait = Math.max(1, this.uiThrottleMs - elapsed);
    this.uiTimer = setTimeout(() => {
      this.uiTimer = null;
      const latest = this.pendingUiState;
      this.pendingUiState = null;
      if (latest) {
        this.lastUiEmit = this.now();
        this.options.emitUi(latest);
      }
    }, wait);
    this.uiTimer.unref();
  }

  private clearDiskTimer(): void {
    if (this.diskTimer) {
      clearTimeout(this.diskTimer);
      this.diskTimer = null;
    }
  }

  private clearUiTimer(): void {
    if (this.uiTimer) {
      clearTimeout(this.uiTimer);
      this.uiTimer = null;
    }
  }
}
