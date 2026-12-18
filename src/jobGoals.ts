import type { JobOptions, OutputPlanEntry } from './types';
import { withPlan } from './components/OutputPlanPicker';

export const JOB_GOALS = [
  { id: 'meeting', label: 'Reunião com falantes', hint: 'Falas em DOCX, PDF e TXT' },
  { id: 'subtitles', label: 'Legendar vídeo', hint: 'SRT e vídeo legendado' },
  { id: 'quick', label: 'Transcrição rápida', hint: 'Texto limpo em TXT' },
  { id: 'technical', label: 'Laudo técnico completo', hint: 'Laudo, texto, legendas e JSON' },
  { id: 'custom', label: 'Personalizado', hint: 'Escolha cada opção e saída' },
] as const;
export type JobGoal = typeof JOB_GOALS[number]['id'];

/** Presets alteram só a intenção; destino, hardware e estilo continuam preservados. */
export function applyJobGoal(form: JobOptions, goal: JobGoal): JobOptions {
  if (goal === 'custom') return form;
  const entry = (content: OutputPlanEntry['content'], format: string, options = {}): OutputPlanEntry => ({ content, format, options });
  const plans: Record<Exclude<JobGoal, 'custom'>, OutputPlanEntry[]> = {
    meeting: ['docx', 'pdf', 'txt'].map(format => entry('speech', format, { times: true, speakers: true, grouping: 'grouped', include_summary: true })),
    subtitles: [entry('subtitles', 'srt', { density: form.subtitle_density }), entry('video', 'mp4', { density: form.subtitle_density, profile: 'auto' })],
    quick: [entry('transcript', 'txt')],
    technical: [entry('report', 'txt'), entry('transcript', 'txt'), entry('data', 'json'), entry('subtitles', 'srt', { density: form.subtitle_density })],
  };
  return withPlan({ ...form, diarize: goal === 'meeting', summarize: false, summary_style: goal === 'meeting' ? 'ata' : (form.summary_style ?? 'executivo'), auto_title: false, visual: goal === 'technical', ...(goal === 'quick' ? { model: 'tiny', asr_second_pass: false, word_timestamps: false } : {}) }, plans[goal]);
}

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
