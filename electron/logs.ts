import fs from 'node:fs';
import path from 'node:path';
import type { LogCursor, LogCursorEntry, LogsResponse } from './contracts.js';

export const DEFAULT_LOG_TAIL_BYTES = 512 * 1024;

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

function decodeTailBuffer(buffer: Buffer, partialStart: boolean): string {
  if (buffer.length === 0) return '';
  let start = 0;
  if (partialStart) {
    // Pula bytes de continuação UTF-8 se o corte caiu no meio de um caractere.
    while (start < buffer.length && start < 4 && (buffer[start] & 0b1100_0000) === 0b1000_0000) {
      start++;
    }
  }
  const text = buffer.subarray(start).toString('utf8');
  if (!partialStart) return text;
  const firstBreak = text.indexOf('\n');
  return firstBreak >= 0 ? text.slice(firstBreak + 1) : text;
}

export async function readLogTailAsync(
  filePath: string,
  maxBytes = DEFAULT_LOG_TAIL_BYTES,
): Promise<{ text: string; entry: LogCursorEntry | null }> {
  let fh: fs.promises.FileHandle;
  try {
    fh = await fs.promises.open(filePath, 'r');
  } catch (error: any) {
    if (error?.code === 'ENOENT') return { text: '', entry: null };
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
    if (size <= 0 || maxBytes <= 0) return { text: '', entry };
    const start = Math.max(0, size - maxBytes);
    const buffer = await readRange(fh, start, size - start);
    return { text: decodeTailBuffer(buffer, start > 0), entry };
  } finally {
    await fh.close();
  }
}

export async function readLogDeltaAsync(
  filePath: string,
  prev: LogCursorEntry | null | undefined,
  maxBytes = DEFAULT_LOG_TAIL_BYTES,
): Promise<{ text: string; reset: boolean; changed: boolean; entry: LogCursorEntry | null }> {
  if (!prev) {
    const tail = await readLogTailAsync(filePath, maxBytes);
    return { text: tail.text, reset: true, changed: tail.text.length > 0 || tail.entry !== null, entry: tail.entry };
  }
  let fh: fs.promises.FileHandle;
  try {
    fh = await fs.promises.open(filePath, 'r');
  } catch (error: any) {
    if (error?.code === 'ENOENT') return { text: '', reset: true, changed: true, entry: null };
    throw error;
  }
  try {
    const stat = await fh.stat();
    const size = Number(stat.size);
    const ino = Number(stat.ino);
    const birthtimeMs = Number(stat.birthtimeMs);
    const sameFile = ino === prev.ino && Math.abs(birthtimeMs - prev.birthtimeMs) < 1;

    if (sameFile && size === prev.offset) {
      return { text: '', reset: false, changed: false, entry: prev };
    }

    const entry: LogCursorEntry = { offset: size, ino, birthtimeMs };
    if (sameFile && size > prev.offset && size - prev.offset <= maxBytes) {
      const buffer = await readRange(fh, prev.offset, size - prev.offset);
      return { text: decodeTailBuffer(buffer, false), reset: false, changed: true, entry };
    }

    // Arquivo rotacionado, truncado ou cresceu além da janela máxima: recarrega a cauda.
    const start = Math.max(0, size - maxBytes);
    const buffer = await readRange(fh, start, size - start);
    return { text: decodeTailBuffer(buffer, start > 0), reset: true, changed: true, entry };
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
  };
}
