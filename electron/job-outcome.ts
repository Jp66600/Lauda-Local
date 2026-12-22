import type { JobOutcome } from './contracts.js';

export const JOB_OUTCOMES: readonly JobOutcome[] = ['ok', 'warnings', 'transcription_failed'];

/** Filas antigas só têm o texto: o motor concluía o item mesmo quando o ASR falhava. */
export function legacyOutcome(message: string | undefined): JobOutcome {
  if (!message?.startsWith('Concluído com avisos: ')) return 'ok';
  return /(?:^Concluído com avisos: |; )Transcrição: /.test(message) ? 'transcription_failed' : 'warnings';
}

export function legacyFailureMessage(message: string): string {
  return message.replace(/^Concluído com avisos: /, '');
}

/** Mesma regra de `transcription_failure` (src/lauda/outcome.py), lida do JSON do trabalho. */
export function dataTranscriptionFailure(data: any): string | null {
  if (!data || !Array.isArray(data.partial_failures)) return null;
  if ((Array.isArray(data.segments) && data.segments.length) || (typeof data.text === 'string' && data.text.trim())) return null;
  const prefixes = ['Transcrição:', ...(Array.isArray(data.probe?.audio) && data.probe.audio.length ? ['Extração de áudio:'] : [])];
  for (const failure of data.partial_failures) {
    if (typeof failure !== 'string') continue;
    const prefix = prefixes.find(entry => failure.startsWith(entry));
    if (prefix) return failure.slice(prefix.length).trim() || 'motivo não informado';
  }
  return null;
}
