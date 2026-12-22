import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
export const storageIssues: string[] = [];

export function readJson(file: string, fallback: unknown): any {
  return locked(file, () => readUnlocked(file, fallback));
}
function readUnlocked(file: string, fallback: unknown): any {
  let source: Buffer;
  try { source = fs.readFileSync(file); }
  catch (error: any) { if (error.code === 'ENOENT') return fallback; throw error; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(source)); }
  catch {
    fs.copyFileSync(file, `${file}.corrupt-${randomUUID()}`);
    let restored: unknown;
    try { restored = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(`${file}.bak`))); }
    catch (cause) { throw new Error(`JSON corrompido sem backup válido: ${file}`, { cause }); }
    atomic(file, restored);
    const issue = `Recuperado do backup: ${file}. O original corrompido foi preservado.`;
    storageIssues.push(issue);
    return restored;
  }
}
function atomic(file: string, value: unknown) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const fd = fs.openSync(temporary, 'wx');
    try { fs.writeFileSync(fd, JSON.stringify(value, null, 2), 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, { force: true }); }
}
export function locked<T>(file: string, action: () => T): T {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lock = `${file}.lock`, deadline = Date.now() + 5000;
  let epermRetries = 0;
  while (true) {
    try { fs.mkdirSync(lock); break; }
    catch (error: any) {
      // On Windows NTFS, concurrent rmdirSync + mkdirSync can transiently raise EPERM (STATUS_DELETE_PENDING).
      if (process.platform === 'win32' && error.code === 'EPERM' && epermRetries < 4 && Date.now() < deadline) {
        epermRetries++;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
        continue;
      }
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() >= deadline) throw new Error(`Perfil ocupado: ${lock}. Verifique escritores ativos antes de remover o lock.`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try { return action(); }
  finally { fs.rmdirSync(lock); }
}
export function updateJson(file: string, fallback: unknown, change: (value: any) => unknown) {
  return locked(file, () => {
    const previous = readUnlocked(file, fallback), next = change(previous);
    if (fs.existsSync(file)) atomic(`${file}.bak`, previous);
    atomic(file, next);
    return next;
  });
}
export function writeJson(file: string, value: unknown) { updateJson(file, null, () => value); }
