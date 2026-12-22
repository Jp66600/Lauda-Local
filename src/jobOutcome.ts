import type { QueueItem } from './types';

export type OutcomeTone = 'success' | 'warning' | 'danger' | 'neutral';
export interface OutcomeView { label: string; tone: OutcomeTone }

export const toneText: Record<OutcomeTone, string> = {
  success: 'text-lauda-accent',
  warning: 'text-amber-800 dark:text-amber-300',
  danger: 'text-lauda-danger',
  neutral: 'text-lauda-inkSoft',
};
export const toneBadge: Record<OutcomeTone, string> = {
  success: 'border-lauda-accent/40 bg-lauda-accent/10',
  warning: 'border-amber-600/40 bg-amber-500/10',
  danger: 'border-lauda-danger/40 bg-lauda-danger/10',
  neutral: 'border-lauda-line bg-lauda-surface',
};

const TRANSCRIPTION_FAILED: OutcomeView = { label: 'Falha na transcrição', tone: 'danger' };
const WITH_WARNINGS: OutcomeView = { label: 'Concluído com avisos', tone: 'warning' };
const DONE: OutcomeView = { label: 'Concluído', tone: 'success' };
const FAILED: OutcomeView = { label: 'Erro', tone: 'danger' };

export function describeItemStatus(item: Pick<QueueItem, 'status' | 'outcome'>): OutcomeView {
  if (item.outcome === 'transcription_failed') return TRANSCRIPTION_FAILED;
  switch (item.status) {
    case 'done': return item.outcome === 'warnings' ? WITH_WARNINGS : DONE;
    case 'error': return FAILED;
    case 'cancelled': return { label: 'Cancelado', tone: 'neutral' };
    case 'pending': return { label: 'Na fila', tone: 'success' };
    case 'paused': return { label: 'Pausado', tone: 'success' };
    default: return { label: 'Processando', tone: 'success' };
  }
}

/** Trabalhos de Resultados e linhas do histórico usam os status gravados pelo motor. */
export function describeWorkStatus(work: { status: string; outcome?: string }): OutcomeView {
  if (work.outcome === 'transcription_failed') return TRANSCRIPTION_FAILED;
  if (work.status === 'erro' || work.status === 'error') return FAILED;
  if (work.outcome === 'warnings') return WITH_WARNINGS;
  if (work.status === 'ok') return DONE;
  return { label: work.status === 'disponível' ? 'Disponível' : work.status, tone: 'neutral' };
}
