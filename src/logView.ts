import type { LogPosition } from './types';

export const MAX_LOG_CHARS = 512 * 1024;
export const LOG_PAGE_LINES = 400;
export const LOG_FILE_NAMES = { worker: 'lauda-worker.log', lauda: 'lauda.log', main: 'electron-main.log' } as const;
export type LogFile = keyof typeof LOG_FILE_NAMES;
export interface LogTail extends LogPosition { text: string }
export interface LogLine { file: LogFile; lineNumber: number; text: string }
export const emptyLogTail = (): LogTail => ({ text: '', firstLine: 1, truncated: false });

export function updateLogTail(current: LogTail, delta: string, reset = false, position?: LogPosition, maxChars = MAX_LOG_CHARS): LogTail {
  const combined = reset ? delta : current.text + delta;
  let start = Math.max(0, combined.length - maxChars);
  if (start > 0) {
    const firstBreak = combined.indexOf('\n', start);
    if (firstBreak >= 0) start = firstBreak + 1;
    // Não separa pares UTF-16 quando uma única linha excede a janela inteira.
    else if (combined.charCodeAt(start) >= 0xdc00 && combined.charCodeAt(start) <= 0xdfff) start++;
  }
  const firstLine = reset ? position?.firstLine ?? 1 : current.firstLine;
  let removedLines = 0;
  for (let i = 0; i < start; i++) if (combined[i] === '\n') removedLines++;
  return {
    text: combined.slice(start), firstLine: firstLine + removedLines,
    truncated: (reset ? position?.truncated ?? false : current.truncated) || start > 0,
  };
}

export function appendLogTail(current: string, delta: string, reset = false, maxChars = MAX_LOG_CHARS): string {
  return updateLogTail({ ...emptyLogTail(), text: current }, delta, reset, undefined, maxChars).text;
}

export function logLines(file: LogFile, tail: LogTail): LogLine[] {
  if (!tail.text) return [];
  const lines = tail.text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines.map((text, index) => ({ file, lineNumber: tail.firstLine + index, text: text.replace(/\r$/, '') }));
}

export function filterLogLines(lines: LogLine[], search: string, level: string): LogLine[] {
  const needle = search.toLowerCase();
  return lines.filter(line => (!needle || line.text.toLowerCase().includes(needle))
    && (level === 'all' || (level === 'error' ? /ERROR|CRITICAL/.test(line.text) : /WARN|ERROR|CRITICAL/.test(line.text))));
}

// Todas as correspondências da cauda, inclusive as outras páginas; sem gutter.
export function logLinesText(lines: LogLine[], source: 'worker' | 'app'): string {
  if (source === 'worker') return lines.map(line => line.text).join('\n');
  return (['lauda', 'main'] as const).map(file => {
    const group = lines.filter(line => line.file === file);
    return group.length ? `--- ${LOG_FILE_NAMES[file]} ---\n${group.map(line => line.text).join('\n')}` : '';
  }).filter(Boolean).join('\n');
}
