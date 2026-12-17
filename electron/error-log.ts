import fs from 'node:fs';
import path from 'node:path';

export function logMainError(file: string, label: string, error: unknown): void {
  const detail = error instanceof Error ? error.stack || error.message : String(error);
  const message = `${new Date().toISOString()} ERROR ${label}: ${detail.slice(0, 16000)}\n`;
  console.error(message.trimEnd());
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file) && fs.statSync(file).size >= 1_000_000) fs.renameSync(file, `${file}.1`);
    fs.appendFileSync(file, message, 'utf8');
  } catch (loggingError) { console.error('Não foi possível gravar o log principal:', loggingError); }
}
