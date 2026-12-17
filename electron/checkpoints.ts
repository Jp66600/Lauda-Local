import fs from 'node:fs';
import path from 'node:path';
import type {
  CheckpointDeletePreview,
  CheckpointDeleteResult,
  CheckpointEntry,
  CheckpointListResponse,
} from './contracts.js';

export const CHECKPOINT_MAX_AGE_SECONDS = 7 * 24 * 3600;
const SAFE_KEY_PATTERN = /^[A-Za-z0-9._-]+$/;

export function assertSafeCheckpointKey(key: unknown): string {
  if (typeof key !== 'string' || !key || key.length > 128) {
    throw new Error('Identificador de checkpoint inválido.');
  }
  if (key === '.' || key === '..' || !SAFE_KEY_PATTERN.test(key)) {
    throw new Error(`Identificador de checkpoint inseguro: ${key}`);
  }
  return key;
}

export function normalizeCheckpointKeys(keys: unknown): string[] {
  if (!Array.isArray(keys) || keys.length === 0 || keys.length > 500) {
    throw new Error('Selecione ao menos um checkpoint válido.');
  }
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const rawKey of keys) {
    const clean = assertSafeCheckpointKey(rawKey);
    if (!seen.has(clean)) {
      seen.add(clean);
      unique.push(clean);
    }
  }
  return unique;
}

function resolveSafeCheckpointDir(checkpointRoot: string, key: string): string {
  const safeKey = assertSafeCheckpointKey(key);
  const rootResolved = path.resolve(checkpointRoot);
  const rootReal = fs.existsSync(rootResolved) ? fs.realpathSync(rootResolved) : rootResolved;
  const candidate = path.join(rootReal, safeKey);
  const stat = fs.lstatSync(candidate);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error(`Checkpoint ${safeKey} não é uma pasta segura.`);
  }
  const targetReal = fs.realpathSync(candidate);
  const rel = path.relative(rootReal, targetReal);
  if (!rel || rel !== safeKey || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Caminho de checkpoint fora da pasta de perfil: ${safeKey}`);
  }
  return targetReal;
}

function measureTreeWithoutSymlinks(rootDir: string): {
  sizeBytes: number;
  fileCount: number;
  files: string[];
  hasSymlink: boolean;
} {
  let sizeBytes = 0;
  let fileCount = 0;
  let hasSymlink = false;
  const files: string[] = [];
  const stack: string[] = [rootDir];

  while (stack.length > 0) {
    const current = stack.pop()!;
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        hasSymlink = true;
        continue;
      }
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        const stat = fs.lstatSync(full);
        sizeBytes += stat.size;
        fileCount++;
        if (files.length < 50) {
          files.push(path.relative(rootDir, full));
        }
      }
    }
  }
  files.sort((a, b) => a.localeCompare(b));
  return { sizeBytes, fileCount, files, hasSymlink };
}

function inspectCheckpointDir(
  checkpointRoot: string,
  key: string,
  activeSourcePaths: Set<string>,
  nowMs: number,
): CheckpointEntry {
  const targetDir = resolveSafeCheckpointDir(checkpointRoot, key);
  const dirStat = fs.lstatSync(targetDir);
  const tree = measureTreeWithoutSymlinks(targetDir);
  const statePath = path.join(targetDir, 'state.json');
  const wavPath = path.join(targetDir, 'audio.wav');
  const asrWindowsPath = path.join(targetDir, 'asr-windows.json');
  const hasWav = fs.existsSync(wavPath) && fs.lstatSync(wavPath).isFile();
  const wavBytes = hasWav ? fs.lstatSync(wavPath).size : 0;
  const hasAsrWindows = fs.existsSync(asrWindowsPath) && fs.lstatSync(asrWindowsPath).isFile();

  let stage = 'desconhecido';
  let sourceName = key;
  let sourcePath = '';
  let model = '';
  let device = '';
  let segmentsCount = 0;
  let attempts = 0;
  let savedAtMs = dirStat.mtimeMs;
  let corrupted = false;

  if (!fs.existsSync(statePath)) {
    corrupted = true;
    stage = hasAsrWindows ? 'asr-parcial' : 'incompleto';
  } else {
    try {
      const stateStat = fs.lstatSync(statePath);
      if (stateStat.isSymbolicLink() || !stateStat.isFile()) {
        throw new Error('state.json inválido');
      }
      const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(statePath)));
      if (!payload || typeof payload !== 'object' || payload.format_version !== 1) {
        corrupted = true;
        stage = 'incompatível';
      } else {
        stage = typeof payload.stage === 'string' && payload.stage ? payload.stage : 'desconhecido';
        attempts = typeof payload.attempts === 'number' && Number.isFinite(payload.attempts) ? payload.attempts : 0;
        if (typeof payload.saved_at === 'number' && Number.isFinite(payload.saved_at) && payload.saved_at > 0) {
          savedAtMs = payload.saved_at * 1000;
        } else {
          savedAtMs = stateStat.mtimeMs;
        }
        const source = payload.result?.source;
        const processing = payload.result?.processing;
        if (typeof source?.name === 'string' && source.name) sourceName = source.name;
        if (typeof source?.path === 'string') sourcePath = source.path;
        if (typeof processing?.model === 'string') model = processing.model;
        if (typeof processing?.device === 'string') device = processing.device;
        if (Array.isArray(payload.result?.segments)) segmentsCount = payload.result.segments.length;
      }
    } catch {
      corrupted = true;
      stage = 'corrompido';
    }
  }

  const ageSeconds = Math.max(0, Math.floor((nowMs - savedAtMs) / 1000));
  const expired = ageSeconds > CHECKPOINT_MAX_AGE_SECONDS;
  const normalizedSource = sourcePath ? path.resolve(sourcePath).toLowerCase() : '';
  const inActiveQueue = Boolean(normalizedSource && activeSourcePaths.has(normalizedSource));

  return {
    key,
    directory: targetDir,
    sourceName,
    sourcePath,
    stage,
    model,
    device,
    segmentsCount,
    attempts,
    savedAt: new Date(savedAtMs).toISOString(),
    ageSeconds,
    expired,
    corrupted,
    sizeBytes: tree.sizeBytes,
    fileCount: tree.fileCount,
    hasWav,
    wavBytes,
    hasAsrWindows,
    files: tree.files,
    inActiveQueue,
  };
}

export function listCheckpoints(
  checkpointRoot: string,
  activeSourcePaths: Set<string> = new Set(),
  nowMs = Date.now(),
): CheckpointListResponse {
  const rootResolved = path.resolve(checkpointRoot);
  if (!fs.existsSync(rootResolved)) {
    return { root: rootResolved, totalBytes: 0, expiredCount: 0, items: [] };
  }
  const rootStat = fs.lstatSync(rootResolved);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    return { root: rootResolved, totalBytes: 0, expiredCount: 0, items: [] };
  }
  const items: CheckpointEntry[] = [];
  for (const entry of fs.readdirSync(rootResolved, { withFileTypes: true })) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
    try {
      assertSafeCheckpointKey(entry.name);
      items.push(inspectCheckpointDir(rootResolved, entry.name, activeSourcePaths, nowMs));
    } catch {
      // Ignora entradas inválidas ou inseguras fora do protocolo de checkpoint.
    }
  }
  items.sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt) || a.key.localeCompare(b.key));
  const totalBytes = items.reduce((sum, item) => sum + item.sizeBytes, 0);
  const expiredCount = items.filter(item => item.expired).length;
  return { root: rootResolved, totalBytes, expiredCount, items };
}

export function previewDeleteCheckpoints(
  checkpointRoot: string,
  keys: unknown,
  activeSourcePaths: Set<string> = new Set(),
  nowMs = Date.now(),
): CheckpointDeletePreview {
  const rootResolved = path.resolve(checkpointRoot);
  const cleanKeys = normalizeCheckpointKeys(keys);
  const items: CheckpointEntry[] = [];
  const missingKeys: string[] = [];

  for (const key of cleanKeys) {
    const candidate = path.join(rootResolved, key);
    if (!fs.existsSync(candidate)) {
      missingKeys.push(key);
      continue;
    }
    items.push(inspectCheckpointDir(rootResolved, key, activeSourcePaths, nowMs));
  }

  return {
    root: rootResolved,
    keys: items.map(item => item.key),
    missingKeys,
    items,
    totalBytes: items.reduce((sum, item) => sum + item.sizeBytes, 0),
    inQueueCount: items.filter(item => item.inActiveQueue).length,
    preservedNote:
      'Somente os arquivos temporários de retomada listados acima (dentro da pasta checkpoints do perfil) serão apagados. Nenhum arquivo original de áudio/vídeo nem resultados gerados serão removidos.',
  };
}

export function deleteCheckpoints(checkpointRoot: string, keys: unknown): CheckpointDeleteResult {
  const rootResolved = path.resolve(checkpointRoot);
  const cleanKeys = normalizeCheckpointKeys(keys);
  const deletedKeys: string[] = [];
  const missingKeys: string[] = [];
  const errors: string[] = [];
  let freedBytes = 0;

  for (const key of cleanKeys) {
    const candidate = path.join(rootResolved, key);
    if (!fs.existsSync(candidate)) {
      missingKeys.push(key);
      continue;
    }
    try {
      const targetDir = resolveSafeCheckpointDir(rootResolved, key);
      const tree = measureTreeWithoutSymlinks(targetDir);
      if (tree.hasSymlink) {
        throw new Error(`Checkpoint ${key} contém link simbólico; remoção bloqueada por segurança.`);
      }
      // Remove exclusivamente o subdiretório validado dentro de CHECKPOINT_ROOT.
      fs.rmSync(targetDir, { recursive: true, force: false });
      deletedKeys.push(key);
      freedBytes += tree.sizeBytes;
    } catch (error) {
      errors.push(`${key}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return { deletedKeys, freedBytes, missingKeys, errors };
}
