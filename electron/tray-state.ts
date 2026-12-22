import type { QueueState, WatchFolderStatus } from './contracts.js';

export interface TrayMenuState {
  statusLabel: string;
  tooltip: string;
  toggleAction: 'pause' | 'resume' | null;
  toggleLabel: string;
}

export function hasTrayBackgroundActivity(queue: QueueState, watchFolders: WatchFolderStatus): boolean {
  const hasQueuedWork = queue.items.some(item => item.status === 'pending' || item.status === 'running' || item.status === 'paused');
  return queue.running || hasQueuedWork || queue.schedule !== null || watchFolders.active > 0;
}

export function shouldMinimizeToTrayOnClose(params: {
  minimizeToTray: boolean;
  forceQuit: boolean;
  quitAfterWork: boolean;
  queue: QueueState;
  watchFolders: WatchFolderStatus;
}): boolean {
  if (!params.minimizeToTray || params.forceQuit || params.quitAfterWork) return false;
  return hasTrayBackgroundActivity(params.queue, params.watchFolders);
}

export function buildTrayMenuState(queue: QueueState, watchFolders: WatchFolderStatus): TrayMenuState {
  const runningItem = queue.items.find(item => item.status === 'running');
  const pausedItem = queue.items.find(item => item.status === 'paused');
  const pendingCount = queue.items.filter(item => item.status === 'pending').length;
  const queuedTotal = (runningItem ? 1 : 0) + (pausedItem ? 1 : 0) + pendingCount;

  let statusLabel = 'Fila: vazia';
  if (runningItem && !queue.paused) {
    const pct = runningItem.fraction != null
      ? ` (${Math.round(Math.max(0, Math.min(1, runningItem.fraction)) * 100)}%)`
      : '';
    statusLabel = `Fila: processando ${queuedTotal > 1 ? `1 de ${queuedTotal}` : '1 arquivo'}${pct}`;
  } else if (queue.paused || pausedItem) {
    statusLabel = `Fila: pausada (${queuedTotal} ${queuedTotal === 1 ? 'arquivo' : 'arquivos'})`;
  } else if (pendingCount > 0 && queue.schedule) {
    statusLabel = `Fila: ${pendingCount} ${pendingCount === 1 ? 'arquivo agendado' : 'arquivos agendados'}`;
  } else if (pendingCount > 0) {
    statusLabel = `Fila: ${pendingCount} aguardando`;
  } else if (watchFolders.active > 0) {
    statusLabel = `Fila: vazia · ${watchFolders.active} ${watchFolders.active === 1 ? 'pasta monitorada' : 'pastas monitoradas'}`;
  }

  let toggleAction: 'pause' | 'resume' | null = null;
  let toggleLabel = 'Pausar/Retomar fila';
  if (queue.running && !queue.paused) {
    toggleAction = 'pause';
    toggleLabel = 'Pausar fila';
  } else if (queuedTotal > 0) {
    toggleAction = 'resume';
    toggleLabel = queue.paused || pausedItem ? 'Retomar fila' : 'Iniciar fila';
  }

  const tooltip = `Lauda Local — ${statusLabel}`.slice(0, 127);
  return { statusLabel, tooltip, toggleAction, toggleLabel };
}
