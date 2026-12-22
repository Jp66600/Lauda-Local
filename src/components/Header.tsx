import React, { useEffect, useState } from 'react';
import { Sun, Moon, Loader2, Pause, CheckCircle2, AlertTriangle, XCircle, ArrowRight, Search } from 'lucide-react';
import type { QueueItem, QueueState } from '../types';
import { STAGE_LABELS } from './ProgressBar';
import { formatElapsedClock } from './queueState';
import { buttonClass } from '../desktop';
import { describeItemStatus, toneBadge, toneText } from '../jobOutcome';
import { WatchFolderIndicator } from './WatchFoldersPanel';
import { MediaFileName } from './MediaFileName';

interface HeaderProps {
  modeSelector?: React.ReactNode;
  darkMode: boolean;
  onToggleTheme: () => void;
  title: string;
  queue?: QueueState;
  lastFinishedItem?: QueueItem | null;
  onOpenQueue?: () => void;
  onOpenResult?: (item: QueueItem) => void;
  onDismissFinished?: () => void;
  onOpenGlobalSearch?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  modeSelector,
  darkMode,
  onToggleTheme,
  title,
  queue,
  lastFinishedItem,
  onOpenQueue,
  onOpenResult,
  onDismissFinished,
  onOpenGlobalSearch,
}) => {
  const active = queue?.items.find(item => item.id === queue.activeId);
  const pendingCount = queue?.items.filter(item => item.status === 'pending' && item.id !== queue.activeId).length ?? 0;
  const finished = lastFinishedItem ? describeItemStatus(lastFinishedItem) : null;
  const FinishedIcon = finished?.tone === 'danger' ? XCircle : finished?.tone === 'warning' ? AlertTriangle : CheckCircle2;
  const showActivity = Boolean(active || queue?.running || (queue?.paused && pendingCount > 0));
  const isPaused = active?.status === 'paused' || Boolean(queue?.paused && !active);
  const isIndeterminate = Boolean(
    active && !isPaused && (
      active.progressMeta?.indeterminate ||
      ['probe', 'vad', 'align', 'summarize', 'title', 'visual'].includes(active.stage)
    ),
  );
  const pct = active ? Math.min(100, Math.max(0, Math.round((active.fraction || 0) * 100))) : 0;
  const stageText = active ? (STAGE_LABELS[active.stage] || active.stage) : 'Fila pausada';

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    setNowMs(Date.now());
    if (!active || isPaused) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active?.id, active?.startedAt, isPaused]);
  const elapsedSec = active?.startedAt ? Math.max(0, Math.floor((nowMs - active.startedAt) / 1000)) : 0;

  return (
    <header className="min-h-14 shrink-0 px-6 py-2 border-b border-lauda-line bg-lauda-canvas flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold text-lauda-ink tracking-tight">{title}</h2>
      <div className="flex flex-wrap items-center gap-3">
        {modeSelector}
        <WatchFolderIndicator />
        {onOpenGlobalSearch && (
          <button
            type="button"
            data-testid="header-global-search"
            className={buttonClass}
            aria-label="Abrir busca global e mapa de assuntos (Ctrl+K)"
            onClick={onOpenGlobalSearch}
          >
            <Search aria-hidden="true" size={14} />
            <span>Busca global</span>
            <kbd className="rounded border border-lauda-line bg-lauda-surface px-1 py-0.5 font-mono text-[10px] text-lauda-inkSoft">Ctrl+K</kbd>
          </button>
        )}
        {showActivity && onOpenQueue && (
          <button
            type="button"
            data-testid="global-activity-pill"
            onClick={onOpenQueue}
            title="Clique para ir à fila de processamento"
            aria-label={active ? `Atividade em andamento: ${active.name}, ${stageText}, ${pct}%. Clique para abrir a fila.` : `Fila pausada com ${pendingCount} arquivo(s). Clique para abrir a fila.`}
            className="relative overflow-hidden flex items-center gap-2 min-h-8 max-w-sm rounded-lg border border-lauda-accent/40 bg-lauda-paper px-3 py-1 text-left text-xs text-lauda-ink hover:bg-lauda-surface transition-colors"
          >
            {isPaused ? (
              <Pause aria-hidden="true" className="w-3.5 h-3.5 shrink-0 text-lauda-accentWarm" />
            ) : (
              <Loader2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0 animate-spin text-lauda-accent" />
            )}
            {active ? (
              <MediaFileName name={active.name} truncate className="max-w-[140px]" />
            ) : (
              <span className="truncate font-semibold max-w-[140px]">
                {pendingCount} na fila
              </span>
            )}
            <span className="text-lauda-inkSoft truncate">
              {isPaused ? 'Pausado' : stageText}
            </span>
            {active && (
              <span className="font-mono font-semibold text-lauda-accent">
                {pct}%
              </span>
            )}
            {active?.startedAt ? (
              <span className="font-mono text-[11px] text-lauda-inkSoft">
                {formatElapsedClock(elapsedSec)}
              </span>
            ) : null}
            {active && (
              <span
                aria-hidden="true"
                className={`absolute bottom-0 left-0 h-0.5 transition-all duration-300 ${isPaused ? 'bg-lauda-accentWarm' : 'bg-lauda-accent'} ${isIndeterminate ? 'lauda-shimmer' : ''}`}
                style={{ width: `${Math.max(pct, isIndeterminate ? 20 : 2)}%` }}
              />
            )}
          </button>
        )}

        {!showActivity && lastFinishedItem && finished && onOpenResult && (
          <div
            role="status"
            data-testid="global-finished-pill"
            data-tone={finished.tone}
            className={`flex items-center gap-2 rounded-lg border px-2.5 py-1 text-xs ${toneBadge[finished.tone]}`}
          >
            <FinishedIcon aria-hidden="true" className={`w-3.5 h-3.5 shrink-0 ${toneText[finished.tone]}`} />
            <span className="max-w-[240px] truncate font-medium text-lauda-ink" title={lastFinishedItem.name}>
              {finished.label}: <MediaFileName name={lastFinishedItem.name} />
            </span>
            <button
              type="button"
              className={`${buttonClass} !min-h-6 !px-2 !py-0.5 !text-[11px]`}
              onClick={() => { if (finished.tone === 'danger') { onOpenQueue?.(); onDismissFinished?.(); } else onOpenResult(lastFinishedItem); }}
            >
              {finished.tone === 'danger' ? 'Ver na fila' : 'Abrir resultado'}
              <ArrowRight aria-hidden="true" size={12} />
            </button>
            {onDismissFinished && (
              <button
                type="button"
                aria-label="Dispensar aviso de conclusão"
                className="text-lauda-inkSoft hover:text-lauda-ink px-1"
                onClick={onDismissFinished}
              >
                ✕
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onToggleTheme}
          className="flex min-h-8 items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-lauda-button hover:bg-lauda-buttonActive text-lauda-ink transition-colors border border-lauda-line/50"
          aria-label={darkMode ? 'Modo claro — alternar tema da interface' : 'Modo escuro — alternar tema da interface'}
        >
          {darkMode ? <Sun aria-hidden="true" className="w-3.5 h-3.5 text-lauda-accent" /> : <Moon aria-hidden="true" className="w-3.5 h-3.5 text-lauda-accent" />}
          <span>{darkMode ? 'Modo claro' : 'Modo escuro'}</span>
        </button>
      </div>
    </header>
  );
};
