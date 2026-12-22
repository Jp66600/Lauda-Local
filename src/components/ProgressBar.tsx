import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, Pause } from 'lucide-react';
import type { QueueItem } from '../types';
import { DeliveryList } from './OutputPlanPicker';
import { MediaFileName } from './MediaFileName';
import { buttonClass } from '../desktop';
import {
  buildStageSteps,
  computeEtaSeconds,
  deriveEngineLabel,
  formatCapturedOptions,
  formatElapsedClock,
  summarizeDeliveries,
} from './queueState';

interface ProgressBarProps {
  stage: string;
  fraction: number;
  message: string;
  item?: QueueItem;
  activeHint?: string;
  saving?: boolean;
  onCancel?: () => void;
  onStopQueue?: () => void;
  onRevealFile?: (path: string) => void;
}

export const STAGE_LABELS: Record<string, string> = {
  probe: 'Analisando mídia',
  extract: 'Extraindo áudio WAV',
  vad: 'Verificando voz e silêncio',
  asr: 'Transcrevendo áudio (STT)',
  asr_review: 'Segunda passada seletiva',
  align: 'Alinhando segmentos',
  diarize: 'Identificando falantes',
  summarize: 'Gerando resumo (Ollama)',
  title: 'Sugerindo título (Ollama)',
  translation: 'Traduzindo legendas (Ollama)',
  visual: 'Gerando miniaturas de vídeo',
  video: 'Gravando vídeo legendado',
  render: 'Gerando saídas',
};

export const ProgressBar: React.FC<ProgressBarProps> = ({
  stage,
  fraction,
  message,
  item,
  activeHint,
  saving,
  onCancel,
  onStopQueue,
  onRevealFile,
}) => {
  const percentage = Math.min(100, Math.max(0, Math.round((fraction || 0) * 100)));
  const stageName = STAGE_LABELS[stage] || stage || 'Processando';
  const [announcement, setAnnouncement] = useState('');
  const lastStageRef = useRef<string>('');
  const lastBucketRef = useRef<number>(-1);

  const isPaused = item?.status === 'paused';
  const isIndeterminate = Boolean(
    !isPaused && (
      item?.progressMeta?.indeterminate ||
      ['probe', 'vad', 'align', 'summarize', 'title', 'visual'].includes(stage)
    ),
  );
  const engineLabel = useMemo(() => deriveEngineLabel(item), [item]);
  const steps = useMemo(() => buildStageSteps(item?.options, stage), [item?.options, stage]);
  const capturedSummary = useMemo(() => (item?.options ? formatCapturedOptions(item.options) : ''), [item?.options]);
  const deliverySummary = useMemo(() => summarizeDeliveries(item?.deliveries), [item?.deliveries]);

  const fallbackStartRef = useRef<number>(Date.now());
  const startedAt = item?.startedAt ?? fallbackStartRef.current;
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    setNowMs(Date.now());
    if (!item || isPaused) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [item?.id, isPaused, startedAt]);

  const elapsedSeconds = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  const etaSeconds = computeEtaSeconds(item, elapsedSeconds);
  const audioPos = item?.progressMeta?.audio_pos;
  const audioTotal = item?.progressMeta?.audio_total;
  const speedX = item?.progressMeta?.speed_x;

  useEffect(() => {
    const bucket = Math.floor(percentage / 25);
    if (stageName !== lastStageRef.current) {
      lastStageRef.current = stageName;
      lastBucketRef.current = bucket;
      setAnnouncement(`Etapa atual: ${stageName} (${percentage}%)`);
      return;
    }
    if (bucket !== lastBucketRef.current && (percentage === 100 || bucket > lastBucketRef.current)) {
      lastBucketRef.current = bucket;
      setAnnouncement(`${stageName}: ${percentage}% concluído`);
    }
  }, [stageName, percentage]);

  return (
    <div
      data-active-job-id={item?.id}
      className="bg-lauda-paper rounded-xl border border-lauda-accent/35 p-4 shadow-sm space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${isPaused ? 'bg-lauda-accentWarm/15 text-lauda-accentWarm' : 'bg-lauda-accent/15 text-lauda-accent'}`}>
              {isPaused ? <Pause aria-hidden="true" size={11} /> : <Loader2 aria-hidden="true" size={11} className="animate-spin" />}
              {isPaused ? 'Pausado em memória' : stageName}
            </span>
            {engineLabel && (
              <span className="rounded-full border border-lauda-line bg-lauda-surface px-2 py-0.5 text-[11px] font-medium text-lauda-inkSoft">
                {engineLabel}
              </span>
            )}
          </div>
          {item?.name && (
            <p className="truncate text-sm font-bold" title={item.options.input_path}>
              <MediaFileName name={item.name} className="font-bold" />
            </p>
          )}
          <p className="text-xs font-medium text-lauda-inkSoft break-words">
            {message || 'Aguarde o encerramento do processamento...'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span aria-hidden="true" className="text-lg font-bold text-lauda-ink font-mono">{percentage}%</span>
        </div>
      </div>

      {item && steps.length > 0 && (
        <ol aria-label="Etapas do processamento" className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {steps.map((step, index) => (
            <li key={step.key} className="inline-flex items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium border ${
                  step.status === 'done'
                    ? 'border-lauda-accent/30 bg-lauda-accent/10 text-lauda-accent'
                    : step.status === 'active'
                      ? 'border-lauda-accent bg-lauda-accent text-white'
                      : 'border-lauda-line bg-lauda-surface text-lauda-inkSoft'
                }`}
              >
                {step.status === 'done' && <Check aria-hidden="true" size={11} />}
                {step.label}
              </span>
              {index < steps.length - 1 && <span aria-hidden="true" className="text-lauda-inkSoft">→</span>}
            </li>
          ))}
        </ol>
      )}

      <div
        role="progressbar"
        aria-label={`Progresso: ${stageName}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percentage}
        aria-valuetext={`${percentage}% — ${stageName}`}
        className="w-full bg-lauda-surface h-3 rounded-full overflow-hidden border border-lauda-line/60"
      >
        <div
          className={`h-full transition-all duration-300 ease-out ${isPaused ? 'bg-lauda-accentWarm' : 'bg-lauda-accent'} ${isIndeterminate ? 'lauda-shimmer' : ''}`}
          style={{ width: `${Math.max(percentage, isIndeterminate ? 12 : 0)}%` }}
        />
      </div>

      {item && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-lauda-inkSoft">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono">
            <span>Decorrido: {formatElapsedClock(elapsedSeconds)}</span>
            {audioPos != null && (
              <span>
                Áudio: {formatElapsedClock(audioPos)}
                {audioTotal ? ` / ${formatElapsedClock(audioTotal)}` : ''}
              </span>
            )}
            {speedX != null && speedX > 0 && <span>{speedX.toFixed(1)}x tempo real</span>}
            {etaSeconds !== null ? (
              <span>Restante aprox.: ~{formatElapsedClock(etaSeconds)}</span>
            ) : isIndeterminate && !isPaused ? (
              <span className="font-sans">Aguardando resposta do motor...</span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onCancel && (
              <button
                type="button"
                className={buttonClass}
                disabled={saving}
                onClick={onCancel}
              >
                Cancelar só o atual
              </button>
            )}
            {onStopQueue && (
              <button
                type="button"
                className={buttonClass}
                disabled={saving}
                onClick={onStopQueue}
              >
                Cancelar atual e parar
              </button>
            )}
          </div>
        </div>
      )}

      {!item && onCancel && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-8 px-3 py-1.5 bg-lauda-danger/10 text-lauda-danger hover:bg-lauda-danger/20 text-xs font-semibold rounded-lg transition-colors border border-lauda-danger/20"
          >
            Cancelar
          </button>
        </div>
      )}

      {item && (capturedSummary || activeHint || (item.deliveries && item.deliveries.length > 0)) && (
        <details className="rounded-lg border border-lauda-line/80 bg-lauda-surface/50 px-3 py-2 text-[11px] text-lauda-inkSoft">
          <summary className="cursor-pointer font-semibold text-lauda-ink">
            Detalhes técnicos · {deliverySummary.summaryText}
          </summary>
          <div className="mt-2 space-y-1.5">
            {capturedSummary && <p>Opções capturadas: {capturedSummary}</p>}
            {activeHint && <p>{activeHint}</p>}
            {item.deliveries && item.deliveries.length > 0 && onRevealFile && (
              <DeliveryList deliveries={item.deliveries} name={item.name} onReveal={onRevealFile} />
            )}
          </div>
        </details>
      )}

      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
};
