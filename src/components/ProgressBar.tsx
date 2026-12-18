import React, { useEffect, useRef, useState } from 'react';

interface ProgressBarProps {
  stage: string;
  fraction: number;
  message: string;
  onCancel?: () => void;
}

const STAGE_LABELS: Record<string, string> = {
  probe: 'Analisando mídia',
  extract: 'Extraindo áudio WAV',
  vad: 'Verificando voz e volume',
  asr: 'Transcrevendo áudio (STT)',
  align: 'Alinhando palavras',
  diarize: 'Identificando falantes',
  summarize: 'Gerando resumo (Ollama)',
  visual: 'Gerando miniaturas de vídeo',
  video: 'Gravando vídeo legendado',
  render: 'Gerando relatórios e legendas',
};

export const ProgressBar: React.FC<ProgressBarProps> = ({
  stage,
  fraction,
  message,
  onCancel,
}) => {
  const percentage = Math.min(100, Math.max(0, Math.round((fraction || 0) * 100)));
  const stageName = STAGE_LABELS[stage] || stage || 'Processando';
  const [announcement, setAnnouncement] = useState('');
  const lastStageRef = useRef<string>('');
  const lastBucketRef = useRef<number>(-1);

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
    <div className="bg-lauda-paper rounded-xl border border-lauda-line p-5 shadow-sm space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <span className="text-xs font-semibold text-lauda-accent uppercase tracking-wider">
            Etapa Atual: {stageName}
          </span>
          <p className="text-sm font-medium text-lauda-ink mt-0.5 truncate max-w-lg">
            {message || 'Aguarde o encerramento do processamento...'}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="text-lg font-bold text-lauda-ink font-mono">{percentage}%</span>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="min-h-8 px-3 py-1.5 bg-lauda-danger/10 text-lauda-danger hover:bg-lauda-danger/20 text-xs font-semibold rounded-lg transition-colors border border-lauda-danger/20"
            >
              Cancelar
            </button>
          )}
        </div>
      </div>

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
          className="bg-lauda-accent h-full transition-all duration-300 ease-out"
          style={{ width: `${percentage}%` }}
        />
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
};
