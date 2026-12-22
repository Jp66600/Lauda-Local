import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { LogCursor, LogCursorEntry, LogExportRequest, LogPosition, LogsResponse } from './contracts.js';

export const DEFAULT_LOG_TAIL_BYTES = 512 * 1024;

// Guarda apenas contagens, nunca o conteúdo. No polling, conta somente o prefixo novo.
const lineIndexes = new Map<string, { ino: number; birthtimeMs: number; size: number; offset: number; breaks: number }>();

async function lineAt(fh: fs.promises.FileHandle, filePath: string, entry: LogCursorEntry, offset: number): Promise<number> {
  const previous = lineIndexes.get(filePath);
  const reuse = previous && previous.ino === entry.ino && previous.birthtimeMs === entry.birthtimeMs
    && previous.size <= entry.offset && previous.offset <= offset;
  let position = reuse ? previous.offset : 0;
  let breaks = reuse ? previous.breaks : 0;
  while (position < offset) {
    const buffer = await readRange(fh, position, Math.min(64 * 1024, offset - position));
    if (!buffer.length) break;
    for (const byte of buffer) if (byte === 10) breaks++;
    position += buffer.length;
  }
  lineIndexes.set(filePath, { ...entry, size: entry.offset, offset: position, breaks });
  // O aplicativo usa três arquivos; limita também usos transitórios (testes/perfis).
  if (lineIndexes.size > 32) lineIndexes.delete(lineIndexes.keys().next().value!);
  return breaks + 1;
}

interface LogRead { text: string; entry: LogCursorEntry | null; position: LogPosition }

// Um caractere UTF-8 pode estar sendo gravado em partes entre dois polls.
function completeUtf8Length(buffer: Buffer): number {
  if (!buffer.length) return 0;
  let start = buffer.length - 1;
  while (start > 0 && (buffer[start] & 0xc0) === 0x80) start--;
  const first = buffer[start];
  const width = first >= 0xf0 ? 4 : first >= 0xe0 ? 3 : first >= 0xc0 ? 2 : 1;
  return buffer.length - start < width ? start : buffer.length;
}

async function readWindow(fh: fs.promises.FileHandle, filePath: string, entry: LogCursorEntry, start: number, tail: boolean): Promise<LogRead> {
  const buffer = await readRange(fh, start, entry.offset - start);
  const end = completeUtf8Length(buffer);
  let skip = 0;
  if (tail && start > 0) {
    const firstBreak = buffer.subarray(0, end).indexOf(10);
    if (firstBreak >= 0) skip = firstBreak + 1;
    else while (skip < end && (buffer[skip] & 0xc0) === 0x80) skip++;
  }
  const firstLine = await lineAt(fh, filePath, entry, start + skip);
  return {
    text: buffer.subarray(skip, end).toString('utf8'),
    entry: { ...entry, offset: start + end },
    position: { firstLine, truncated: start > 0 },
  };
}

async function readRange(fh: fs.promises.FileHandle, start: number, length: number): Promise<Buffer> {
  if (length <= 0) return Buffer.alloc(0);
  const buffer = Buffer.allocUnsafe(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await fh.read(buffer, offset, length - offset, start + offset);
    if (bytesRead === 0) break;
    offset += bytesRead;
  }
  return offset === length ? buffer : buffer.subarray(0, offset);
}

export async function readLogTailAsync(
  filePath: string,
  maxBytes = DEFAULT_LOG_TAIL_BYTES,
): Promise<LogRead> {
  let fh: fs.promises.FileHandle;
  try {
    fh = await fs.promises.open(filePath, 'r');
  } catch (error: any) {
    if (error?.code === 'ENOENT') return { text: '', entry: null, position: { firstLine: 1, truncated: false } };
    throw error;
  }
  try {
    const stat = await fh.stat();
    const size = Number(stat.size);
    const entry: LogCursorEntry = {
      offset: size,
      ino: Number(stat.ino),
      birthtimeMs: Number(stat.birthtimeMs),
    };
    if (size <= 0 || maxBytes <= 0) return { text: '', entry, position: { firstLine: 1, truncated: false } };
    const start = Math.max(0, size - maxBytes);
    return await readWindow(fh, filePath, entry, start, true);
  } finally {
    await fh.close();
  }
}

export async function readLogDeltaAsync(
  filePath: string,
  prev: LogCursorEntry | null | undefined,
  maxBytes = DEFAULT_LOG_TAIL_BYTES,
): Promise<LogRead & { reset: boolean; changed: boolean }> {
  if (!prev) {
    const tail = await readLogTailAsync(filePath, maxBytes);
    return { ...tail, reset: true, changed: tail.text.length > 0 || tail.entry !== null };
  }
  let fh: fs.promises.FileHandle;
  try {
    fh = await fs.promises.open(filePath, 'r');
  } catch (error: any) {
    if (error?.code === 'ENOENT') return { text: '', reset: true, changed: true, entry: null, position: { firstLine: 1, truncated: false } };
    throw error;
  }
  try {
    const stat = await fh.stat();
    const size = Number(stat.size);
    const ino = Number(stat.ino);
    const birthtimeMs = Number(stat.birthtimeMs);
    const sameFile = ino === prev.ino && Math.abs(birthtimeMs - prev.birthtimeMs) < 1;

    if (sameFile && size === prev.offset) {
      return { text: '', reset: false, changed: false, entry: prev, position: { firstLine: 1, truncated: false } };
    }

    const entry: LogCursorEntry = { offset: size, ino, birthtimeMs };
    if (sameFile && size > prev.offset && size - prev.offset <= maxBytes) {
      return { ...await readWindow(fh, filePath, entry, prev.offset, false), reset: false, changed: true };
    }

    // Arquivo rotacionado, truncado ou cresceu além da janela máxima: recarrega a cauda.
    const start = Math.max(0, size - maxBytes);
    return { ...await readWindow(fh, filePath, entry, start, true), reset: true, changed: true };
  } finally {
    await fh.close();
  }
}

export async function readLogsSnapshotAsync(
  logsDir: string,
  cursor?: LogCursor,
  maxBytes = DEFAULT_LOG_TAIL_BYTES,
): Promise<LogsResponse> {
  const laudaPath = path.join(logsDir, 'lauda.log');
  const mainPath = path.join(logsDir, 'electron-main.log');
  const workerPath = path.join(logsDir, 'lauda-worker.log');

  if (!cursor) {
    const [lauda, main, worker] = await Promise.all([
      readLogTailAsync(laudaPath, maxBytes),
      readLogTailAsync(mainPath, maxBytes),
      readLogTailAsync(workerPath, maxBytes),
    ]);
    return {
      appLog: [lauda.text, main.text].filter(Boolean).join('\n'),
      workerLog: worker.text,
      cursor: { lauda: lauda.entry, main: main.entry, worker: worker.entry },
      changed: true,
      appReset: true,
      workerReset: true,
      laudaReset: true,
      mainReset: true,
      laudaDelta: lauda.text,
      mainDelta: main.text,
      workerDelta: worker.text,
      positions: { lauda: lauda.position, main: main.position, worker: worker.position },
    };
  }

  const [lauda, main, worker] = await Promise.all([
    readLogDeltaAsync(laudaPath, cursor.lauda, maxBytes),
    readLogDeltaAsync(mainPath, cursor.main, maxBytes),
    readLogDeltaAsync(workerPath, cursor.worker, maxBytes),
  ]);

  return {
    appLog: [lauda.text, main.text].filter(Boolean).join('\n'),
    workerLog: worker.text,
    cursor: { lauda: lauda.entry, main: main.entry, worker: worker.entry },
    changed: lauda.changed || main.changed || worker.changed,
    appReset: lauda.reset || main.reset,
    workerReset: worker.reset,
    laudaReset: lauda.reset,
    mainReset: main.reset,
    laudaDelta: lauda.text,
    mainDelta: main.text,
    workerDelta: worker.text,
    positions: { lauda: lauda.position, main: main.position, worker: worker.position },
  };
}

export function logExportName(source: LogExportRequest['source'], date = new Date()): string {
  const stamp = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}_${String(date.getHours()).padStart(2, '0')}-${String(date.getMinutes()).padStart(2, '0')}-${String(date.getSeconds()).padStart(2, '0')}`;
  return `lauda-${source}-${stamp}.log`;
}

export async function writeLogExportAsync(logsDir: string, destination: string, request: LogExportRequest): Promise<void> {
  const names = request.source === 'worker' ? ['lauda-worker.log'] : ['lauda.log', 'electron-main.log'];
  const sources = ['lauda-worker.log', 'lauda.log', 'electron-main.log'].map(name => path.join(logsDir, name));
  const targetStat = await fs.promises.stat(destination).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  for (const source of sources) {
    const sourceStat = await fs.promises.stat(source).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (path.resolve(source).toLowerCase() === path.resolve(destination).toLowerCase()
      || (targetStat && sourceStat && targetStat.dev === sourceStat.dev && targetStat.ino === sourceStat.ino)) {
      throw new Error('Escolha outro destino para preservar os logs originais.');
    }
  }
  const temporary = path.join(path.dirname(destination), `.${path.basename(destination)}.${randomUUID()}.tmp`);
  const output = await fs.promises.open(temporary, 'wx');
  try {
    if (request.scope === 'filtered') {
      await output.writeFile(request.text, 'utf8');
    } else {
      // Cada fonte é lida até seu tamanho no início da cópia: um log ativo não prolonga a exportação.
      let writtenSource = false;
      for (const name of names) {
        const input = await fs.promises.open(path.join(logsDir, name), 'r').catch(error => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        });
        if (!input) continue;
        try {
          const { size } = await input.stat();
          if (!size) continue;
          if (names.length > 1) {
            await output.writeFile(`${writtenSource ? '\n' : ''}--- ${name} ---\n`, 'utf8');
          }
          for (let offset = 0; offset < size;) {
            const chunk = await readRange(input, offset, Math.min(64 * 1024, size - offset));
            if (!chunk.length) break;
            await output.writeFile(chunk);
            offset += chunk.length;
          }
          writtenSource = true;
        } finally { await input.close(); }
      }
    }
    await output.sync();
    await output.close();
    await fs.promises.rename(temporary, destination);
  } finally {
    await output.close().catch(() => {});
    await fs.promises.rm(temporary, { force: true });
  }
}
