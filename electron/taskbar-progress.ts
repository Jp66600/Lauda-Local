import type { OpenJobResultTarget, QueueItem, QueueState } from './contracts.js';

export type TaskbarProgressMode = 'none' | 'normal' | 'indeterminate' | 'error' | 'paused';

export interface TaskbarProgressState {
  value: number;
  mode: TaskbarProgressMode;
}

const INDETERMINATE_SUBSTAGES = new Set([
  'probe',
  'loading_model',
  'downloading_model',
  'asr_vad',
  'vad',
  'align',
  'diarize_load',
  'diarize_pyannote',
  'visual',
  'summarize',
  'title',
]);

export function isItemIndeterminate(item: QueueItem | undefined): boolean {
  if (!item) return false;
  if (item.progressMeta?.indeterminate !== undefined) return item.progressMeta.indeterminate;
  if (item.progressMeta?.substage && INDETERMINATE_SUBSTAGES.has(item.progressMeta.substage)) return true;
  return ['probe', 'vad', 'align', 'summarize', 'title', 'visual'].includes(item.stage);
}

export function resolveTaskbarProgress(
  state: QueueState,
  lastTerminalKind?: 'done' | 'error' | 'cancelled' | null,
): TaskbarProgressState {
  const active = state.items.find(item => item.id === state.activeId);
  if (active) {
    const pct = Math.max(0.02, Math.min(1, Number.isFinite(active.fraction) ? active.fraction : 0.02));
    if (active.status === 'paused' || (state.paused && state.controlState === 'paused')) {
      return { value: pct, mode: 'paused' };
    }
    if (isItemIndeterminate(active)) {
      return { value: 2, mode: 'indeterminate' };
    }
    return { value: pct, mode: 'normal' };
  }
  if (lastTerminalKind === 'error' && state.items.some(item => item.status === 'error') && !state.running) {
    return { value: 1, mode: 'error' };
  }
  return { value: -1, mode: 'none' };
}

export function pickResultTarget(item: Pick<QueueItem, 'id' | 'name' | 'options' | 'outputs'>): OpenJobResultTarget {
  const outputs = item.outputs ?? {};
  const outputDir = item.options?.output_dir;
  const dataPath = outputs['data.json'];
  if (outputs['transcript.txt']) {
    return { itemId: item.id, dataPath, filePath: outputs['transcript.txt'], outputDir, page: 'transcript' };
  }
  if (outputs['speech.txt']) {
    return { itemId: item.id, dataPath, filePath: outputs['speech.txt'], outputDir, page: 'transcript' };
  }
  if (outputs['report.txt']) {
    return { itemId: item.id, dataPath, filePath: outputs['report.txt'], outputDir, page: 'report' };
  }
  if (outputs.srt || outputs.vtt) {
    return { itemId: item.id, dataPath, filePath: outputs.srt || outputs.vtt, outputDir, page: 'subtitles' };
  }
  if (dataPath) {
    return { itemId: item.id, dataPath, outputDir, page: 'transcript' };
  }
  return { itemId: item.id, outputDir, page: 'files' };
}

export function buildCompletionNotificationPayload(
  itemName: string,
  kind: 'done' | 'error',
  message?: string,
): { title: string; body: string } {
  if (kind === 'error') {
    return {
      title: `Falha ao processar ${itemName}`,
      body: (message || 'O processamento falhou. Clique para ver detalhes na fila.').slice(0, 220),
    };
  }
  return {
    title: `Transcrição concluída: ${itemName}`,
    body: message && message !== 'Concluído'
      ? message.slice(0, 220)
      : 'Clique para abrir o resultado no Lauda Local.',
  };
}
