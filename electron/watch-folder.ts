import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readJson, writeJson } from './json-store.js';
import { parseBoolean, parseOptions, parseWatchFolderRequest } from './validation.js';
import type { JobOptions, WatchFolderRequest, WatchFolderRule, WatchFolderStatus } from './contracts.js';

export const MEDIA_SUFFIXES = new Set(['.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.wma', '.aiff', '.mp4', '.mkv', '.webm', '.mov', '.avi', '.m4v', '.mpg', '.mpeg', '.wmv', '.ts']);
const key = (file: string) => process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);
const stamp = (s: fs.Stats) => `${s.size}:${s.mtimeMs}:${s.ctimeMs}:${s.ino}`;
const MAX_FILES = 50_000;
export function containsFolder(parent: string, child: string): boolean {
  const rel = path.relative(key(parent), key(child));
  return !rel || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
}
export function watchReceipt(ruleId: string, hash: string): string {
  return createHash('sha256').update(`${ruleId}\0${hash}`).digest('hex');
}

async function physicalDestination(file: string): Promise<string> {
  const suffix: string[] = [];
  let parent = path.resolve(file);
  while (true) {
    try { return path.join(await fs.promises.realpath(parent), ...suffix.reverse()); }
    catch (error: any) {
      if (error.code !== 'ENOENT' || path.dirname(parent) === parent) throw error;
      suffix.push(path.basename(parent)); parent = path.dirname(parent);
    }
  }
}

/** Windows FileShare.None refuses files still open by a recorder, even if idle.
 * The same exclusive handle reads the hash. The path is an environment value,
 * never PowerShell source. Abort closes the helper and its file handle. */
export async function closedFileHash(file: string, signal: AbortSignal): Promise<string> {
  if (process.platform === 'win32') {
    const script = "$ErrorActionPreference='Stop'; $stream=$null; $sha=$null; try { if (([IO.File]::GetAttributes($env:LAUDA_WATCH_FILE) -band ([IO.FileAttributes]::Hidden -bor [IO.FileAttributes]::System)) -ne 0) { throw 'Arquivo oculto/sistema ignorado.' }; $stream=[IO.File]::Open($env:LAUDA_WATCH_FILE,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None); $sha=[Security.Cryptography.SHA256]::Create(); [Console]::Write([BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant()) } finally { if ($sha) { $sha.Dispose() }; if ($stream) { $stream.Dispose() } }";
    return new Promise((resolve, reject) => {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
        env: { ...process.env, LAUDA_WATCH_FILE: file }, windowsHide: true, signal, timeout: 300_000, maxBuffer: 8192,
      }, (error, stdout) => {
        const hash = stdout.trim();
        if (error || !/^[a-f0-9]{64}$/.test(hash)) reject(new Error(signal.aborted ? 'Leitura cancelada.' : 'Arquivo ainda aberto, oculto ou inacessível; aguardando nova verificação.'));
        else resolve(hash);
      });
    });
  }
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file, { signal })) hash.update(chunk);
  return hash.digest('hex');
}

async function mediaFiles(folder: string, recursive: boolean, signal?: AbortSignal): Promise<Map<string, fs.Stats>> {
  const files = new Map<string, fs.Stats>();
  let visited = 0;
  async function walk(dir: string, depth: number) {
    signal?.throwIfAborted();
    // lstat also refuses a root/directory replaced by a junction after activation.
    const rootStat = await fs.promises.lstat(dir);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error('Pasta deve ser local e não pode ser um link/junção.');
    if (depth > 64) throw new Error('Subpastas excedem 64 níveis.');
    const entries = await fs.promises.opendir(dir);
    for await (const entry of entries) {
      signal?.throwIfAborted();
      if (++visited > MAX_FILES) throw new Error('Pasta excede 50000 entradas; escolha uma pasta menor.');
      if (entry.name.startsWith('.') || entry.name.startsWith('~') || entry.isSymbolicLink()) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory() && recursive) await walk(file, depth + 1);
      else if (entry.isFile() && MEDIA_SUFFIXES.has(path.extname(entry.name).toLowerCase()) && !/\.(part|tmp|crdownload)(\.|$)/i.test(entry.name)) {
        try {
          const stat = await fs.promises.lstat(file);
          if (stat.isFile() && !stat.isSymbolicLink()) files.set(key(file), stat);
        } catch (error: any) { if (error.code !== 'ENOENT') throw error; }
      }
    }
  }
  await walk(folder, 0);
  return files;
}

interface Dependencies {
  enqueue(options: JobOptions, receipt: string): boolean;
  hasReceipt(receipt: string): boolean;
  start(): void;
  canEnqueue(): boolean;
  audit(message: string): void;
  changed?(status: WatchFolderStatus): void;
  hash?(file: string, signal: AbortSignal): Promise<string>;
  now?(): number;
}
interface Runtime {
  controller: AbortController;
  candidates: Map<string, { stamp: string; since: number; complete: boolean }>;
  error?: string;
}

/** Polling avoids missed fs.watch events, recursive Windows handle leaks and
 * recording rename races. One serialized scan, bounded traversal and streaming hash. */
export class WatchFolders {
  private rules: WatchFolderRule[] = [];
  private runtimes = new Map<string, Runtime>();
  private events: WatchFolderStatus['events'] = [];
  private timer: NodeJS.Timeout | null = null;
  private scanning = false;
  private disposed = false;
  private error: string | undefined;
  private mutation = false;
  constructor(private file: string, private deps: Dependencies) {
    try {
      const raw = readJson(file, { version: 1, rules: [] });
      if (!raw || raw.version !== 1 || !Array.isArray(raw.rules) || raw.rules.length > 32 || Object.keys(raw).some(k => !['version', 'rules'].includes(k))) throw new Error('Arquivo de regras inválido.');
      const ids = new Set<string>();
      this.rules = raw.rules.map((rule: any) => {
        if (!rule || typeof rule !== 'object' || Object.keys(rule).some(k => !['id', 'enabled', 'folder', 'recursive', 'goal', 'options', 'autoStart', 'includeExisting', 'stabilitySeconds', 'ignoredPaths'].includes(k))) throw new Error('Regra persistida inválida.');
        const { id, enabled, ignoredPaths, ...request } = rule;
        if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || ids.has(id)) throw new Error('ID de regra inválido.');
        ids.add(id);
        parseBoolean(enabled, 'enabled');
        if (!Array.isArray(ignoredPaths) || ignoredPaths.length > MAX_FILES || ignoredPaths.some(p => typeof p !== 'string' || p.length > 4096 || !path.isAbsolute(p) || !containsFolder(rule.folder, p))) throw new Error('Lista de arquivos ignorados inválida.');
        const clean = parseWatchFolderRequest({ ...request, confirmExisting: true });
        return { ...clean, id, enabled, ignoredPaths, options: parseOptions(rule.options) };
      });
    } catch (error) { this.error = `Monitoramento bloqueado para preservar as regras: ${String(error)}`; this.record(this.error); }
  }
  snapshot(): WatchFolderStatus {
    return { rules: structuredClone(this.rules), active: this.error || this.disposed ? 0 : this.rules.filter(r => r.enabled).length, scanning: this.scanning, ...(this.error ? { error: this.error } : {}), events: [...this.events] };
  }
  private record(message: string) {
    this.events.push({ at: new Date().toISOString(), message });
    this.events = this.events.slice(-50);
    this.deps.audit(message);
    this.deps.changed?.(this.snapshot());
  }
  private guard() { if (this.error || this.disposed) throw new Error(this.error ?? 'Monitoramento encerrado.'); }
  start() {
    if (this.timer || this.disposed || this.error) return;
    this.timer = setInterval(() => { void this.scan(); }, 2000);
    this.timer.unref();
    void this.scan();
  }
  async add(request: WatchFolderRequest, options: JobOptions): Promise<WatchFolderStatus> {
    this.guard();
    if (this.mutation) throw new Error('Aguarde a atualização das pastas monitoradas.');
    this.mutation = true;
    try {
      if (this.rules.length >= 32) throw new Error('Limite de 32 pastas monitoradas.');
      const clean = parseWatchFolderRequest(request);
      if (this.rules.some(rule => containsFolder(rule.folder, clean.folder) || containsFolder(clean.folder, rule.folder))) throw new Error('Pastas monitoradas não podem se sobrepor.');
      const canonical = await fs.promises.realpath(clean.folder);
      if (key(canonical) !== key(clean.folder)) throw new Error('Escolha o caminho real da pasta, sem links/junções.');
      for (const rule of [...this.rules, { ...clean, options }]) {
        if (containsFolder(clean.folder, await physicalDestination(rule.options.output_dir)) || containsFolder(rule.folder, await physicalDestination(options.output_dir))) throw new Error('A pasta de saídas deve ficar fora de todas as pastas monitoradas.');
      }
      const files = await mediaFiles(clean.folder, clean.recursive);
      this.guard();
      const rule: WatchFolderRule = { ...clean, options: parseOptions(options), id: randomUUID(), enabled: true, ignoredPaths: clean.includeExisting ? [] : [...files.keys()] };
      const next = [...this.rules, rule];
      writeJson(this.file, { version: 1, rules: next });
      this.rules = next;
      this.record(`Pasta ativada: ${rule.folder}; ${rule.ignoredPaths.length} arquivos antigos ignorados; objetivo ${rule.goal}.`);
      return this.snapshot();
    } finally { this.mutation = false; }
  }
  setEnabled(id: string, enabled: boolean): WatchFolderStatus {
    this.guard();
    if (this.mutation) throw new Error('Aguarde a atualização das pastas monitoradas.');
    if (!this.rules.some(r => r.id === id)) throw new Error('Regra não encontrada.');
    const next = this.rules.map(r => r.id === id ? { ...r, enabled } : r);
    writeJson(this.file, { version: 1, rules: next });
    this.rules = next;
    this.runtimes.get(id)?.controller.abort(); this.runtimes.delete(id);
    this.record(`Pasta ${enabled ? 'retomada' : 'pausada'}: ${id}.`);
    return this.snapshot();
  }
  remove(id: string): WatchFolderStatus {
    this.guard();
    if (this.mutation) throw new Error('Aguarde a atualização das pastas monitoradas.');
    if (!this.rules.some(r => r.id === id)) throw new Error('Regra não encontrada.');
    const next = this.rules.filter(r => r.id !== id);
    writeJson(this.file, { version: 1, rules: next }); this.rules = next;
    this.runtimes.get(id)?.controller.abort(); this.runtimes.delete(id);
    this.record(`Pasta removida: ${id}; trabalhos já enfileirados foram preservados.`);
    return this.snapshot();
  }
  dispose() {
    this.disposed = true;
    if (this.timer) clearInterval(this.timer); this.timer = null;
    for (const state of this.runtimes.values()) state.controller.abort();
    this.runtimes.clear();
  }
  async scan(): Promise<void> {
    if (this.scanning || this.disposed || this.error) return;
    this.scanning = true;
    try {
      for (const rule of this.rules.filter(r => r.enabled)) {
        if (this.disposed || !this.rules.some(r => r.id === rule.id && r.enabled)) continue;
        let state = this.runtimes.get(rule.id);
        if (!state) { state = { controller: new AbortController(), candidates: new Map() }; this.runtimes.set(rule.id, state); }
        const { signal } = state.controller;
        try {
          const files = await mediaFiles(rule.folder, rule.recursive, signal);
          const ignored = new Set(rule.ignoredPaths);
          for (const file of state.candidates.keys()) if (!files.has(file)) state.candidates.delete(file);
          for (const [file, stat] of files) {
            signal.throwIfAborted();
            if (ignored.has(file) || stat.size === 0) continue;
            const now = this.deps.now?.() ?? Date.now();
            const previous = state.candidates.get(file);
            if (!previous || previous.stamp !== stamp(stat)) {
              state.candidates.set(file, { stamp: stamp(stat), since: now, complete: false });
              if (!previous) this.record(`Detectado: ${file}; aguardando estabilidade e fechamento.`);
              continue;
            }
            if (previous.complete || now - previous.since < rule.stabilitySeconds * 1000 || !this.deps.canEnqueue()) continue;
            try {
              // No following a link substituted between scan and hash.
              const canonical = await fs.promises.realpath(file);
              if (key(canonical) !== file || !containsFolder(rule.folder, canonical)) throw new Error('Link/junção recusado.');
              const hash = await (this.deps.hash ?? closedFileHash)(file, signal);
              signal.throwIfAborted();
              const after = await fs.promises.lstat(file);
              signal.throwIfAborted();
              if (!this.deps.canEnqueue()) continue;
              if (!after.isFile() || after.isSymbolicLink() || stamp(after) !== previous.stamp) {
                state.candidates.delete(file); continue;
              }
              const receipt = watchReceipt(rule.id, hash);
              const duplicate = this.deps.hasReceipt(receipt);
              if (!duplicate && !this.deps.enqueue({ ...structuredClone(rule.options), input_path: file }, receipt)) continue;
              previous.complete = true;
              this.record(`${duplicate ? 'Ignorado (conteúdo já enfileirado)' : 'Enfileirado'}: ${file}; regra ${rule.id}.`);
              if (!duplicate && rule.autoStart) this.deps.start();
              state.error = undefined;
            } catch (error) {
              if (signal.aborted) break;
              const message = `Aguardando arquivo/condições: ${file}. ${String(error)}`;
              if (state.error !== message) { state.error = message; this.record(message); }
            }
          }
        } catch (error) {
          if (!signal.aborted) {
            const message = `Pasta indisponível: ${rule.folder}. ${String(error)}`;
            if (state.error !== message) { state.error = message; this.record(message); }
          }
        }
      }
    } finally { this.scanning = false; }
  }
}
