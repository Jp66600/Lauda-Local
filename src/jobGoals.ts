/** Rótulos apenas para leitura de regras legadas; as opções capturadas são preservadas. */
export const LEGACY_JOB_GOALS = [
  { id: 'meeting', label: 'Reunião com falantes', hint: 'Falas em DOCX, PDF e TXT' },
  { id: 'subtitles', label: 'Legendar vídeo', hint: 'SRT e vídeo legendado' },
  { id: 'quick', label: 'Transcrição rápida', hint: 'Texto limpo em TXT' },
  { id: 'technical', label: 'Laudo técnico completo', hint: 'Laudo, texto, legendas e JSON' },
  { id: 'custom', label: 'Personalizado', hint: 'Escolha cada opção e saída' },
] as const;
export const MODEL_LABELS: Record<string, string> = {
  tiny: 'Mais rápida · precisão básica', base: 'Rápida · precisão básica',
  small: 'Equilibrada · boa precisão', medium: 'Precisa · mais lenta',
  'large-v3-turbo': 'Alta precisão · acelerada', 'large-v3': 'Máxima precisão · mais lenta',
  'distil-large-v3': 'Alta precisão · otimizada para inglês',
};

export function formatMediaSize(bytes: number | null | undefined): string {
  if (bytes == null) return 'Tamanho indisponível';
  if (bytes < 1024) return `${bytes} B`;
  const power = Math.min(3, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** power).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${['B', 'KB', 'MB', 'GB'][power]}`;
}
