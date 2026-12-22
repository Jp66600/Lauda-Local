import fs from 'node:fs';
import path from 'node:path';
import type { QueueItem, WorkDeletePreview, WorkDeleteRequest, WorkDeleteResult } from './contracts.js';
import { isKnownWorkDataPath, isPathInsideDir } from './media-stream.js';

export interface WorkDeletePlan extends WorkDeletePreview {
  jobDirToTrash: string | null;
  filesToTrash: string[];
  dataPathsForIndex: string[];
  outputDirsForIndex: string[];
}

export interface WorkDeleteDependencies {
  knownRoots: string[];
  historyEntries: any[];
  activeQueueItems: QueueItem[];
  trashItem: (targetPath: string) => Promise<void>;
  unregisterMediaPath?: (targetPath: string) => void;
  updateHistory: (updater: (raw: any) => any) => void;
  removeFromSearchIndex: (dataPaths: string[], outputDirs: string[]) => Promise<number>;
}

function normalizeForComparison(target: string): string {
  const resolved = path.resolve(target);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function samePath(a: string | undefined | null, b: string | undefined | null): boolean {
  if (!a || !b) return false;
  return normalizeForComparison(a) === normalizeForComparison(b);
}

function isRegularFile(targetPath: string): boolean {
  try {
    const stat = fs.lstatSync(targetPath);
    return !stat.isSymbolicLink() && stat.isFile();
  } catch {
    return false;
  }
}

function isRegularDir(targetPath: string): boolean {
  try {
    const stat = fs.lstatSync(targetPath);
    return !stat.isSymbolicLink() && stat.isDirectory();
  } catch {
    return false;
  }
}

function isInsideAnyRoot(targetPath: string, knownRoots: string[]): boolean {
  return knownRoots.some(root => isPathInsideDir(targetPath, root) && !samePath(targetPath, root));
}

function isSyntaxInsideAnyRoot(targetPath: string, knownRoots: string[]): boolean {
  if (!path.isAbsolute(targetPath)) return false;
  const normTarget = normalizeForComparison(targetPath);
  for (const root of knownRoots) {
    if (!path.isAbsolute(root)) continue;
    const normRoot = normalizeForComparison(root);
    const rel = path.relative(normRoot, normTarget);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return true;
  }
  return false;
}

function readWorkJson(dataPath: string): Record<string, any> | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function detectDedicatedJobDir(dataPath: string, knownRoots: string[]): string | null {
  const metaDir = path.dirname(dataPath);
  if (path.basename(metaDir).toLowerCase() !== '.lauda') return null;
  const jobDir = path.dirname(metaDir);
  if (!isRegularDir(jobDir) || !isInsideAnyRoot(jobDir, knownRoots)) return null;

  try {
    const metaEntries = fs.readdirSync(metaDir, { withFileTypes: true });
    const dataFiles = metaEntries.filter(
      entry => !entry.isSymbolicLink() && entry.isFile() && entry.name.toLowerCase().endsWith('.data.json'),
    );
    if (dataFiles.length > 1) return null;

    const jobEntries = fs.readdirSync(jobDir, { withFileTypes: true });
    if (jobEntries.some(entry => entry.isFile() && entry.name.toLowerCase().endsWith('.data.json'))) {
      return null;
    }
  } catch {
    return null;
  }
  return path.resolve(jobDir);
}

function resolveMediaCandidate(raw: Record<string, any> | null): { path: string; movedIntoWork: boolean } | null {
  if (!raw) return null;
  const originalOut = typeof raw.outputs?.original === 'string' && path.isAbsolute(raw.outputs.original)
    ? path.resolve(raw.outputs.original)
    : '';
  const sourcePath = typeof raw.source?.path === 'string' && path.isAbsolute(raw.source.path)
    ? path.resolve(raw.source.path)
    : '';
  if (originalOut && isRegularFile(originalOut)) {
    return { path: originalOut, movedIntoWork: true };
  }
  if (sourcePath && isRegularFile(sourcePath)) {
    return { path: sourcePath, movedIntoWork: false };
  }
  return null;
}

function collectSharedWorkFiles(
  request: WorkDeleteRequest,
  dataPath: string | undefined,
  rawData: Record<string, any> | null,
  knownRoots: string[],
): string[] {
  const files = new Map<string, string>();
  const excludedMedia = new Set<string>();
  for (const candidate of [rawData?.outputs?.original, rawData?.source?.path]) {
    if (typeof candidate === 'string' && path.isAbsolute(candidate)) {
      excludedMedia.add(normalizeForComparison(candidate));
    }
  }

  const addIfSafeFile = (candidate: unknown) => {
    if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) return;
    const resolved = path.resolve(candidate);
    if (excludedMedia.has(normalizeForComparison(resolved))) return;
    if (!isRegularFile(resolved) || !isInsideAnyRoot(resolved, knownRoots)) return;
    files.set(normalizeForComparison(resolved), resolved);
  };

  for (const artifact of request.artifactPaths || []) {
    addIfSafeFile(artifact);
  }
  if (dataPath && isRegularFile(dataPath) && isKnownWorkDataPath(dataPath, knownRoots)) {
    addIfSafeFile(dataPath);
    addIfSafeFile(`${dataPath}.bak`);
    const stem = dataPath.slice(0, -'.data.json'.length);
    addIfSafeFile(`${stem}.ask.json`);
    addIfSafeFile(`${stem}.ask.json.bak`);

    const dir = path.dirname(dataPath);
    const dirName = path.basename(dir).toLowerCase();
    const fileStem = path.basename(stem);
    if (dirName === '.lauda' || dirName === '.arquivos') {
      const laudaDir = dirName === '.lauda' ? dir : path.join(path.dirname(dir), '.lauda');
      addIfSafeFile(path.join(laudaDir, `${fileStem}.ask.json`));
      addIfSafeFile(path.join(laudaDir, `${fileStem}.ask.json.bak`));
    } else {
      addIfSafeFile(path.join(dir, '.lauda', `${fileStem}.ask.json`));
      addIfSafeFile(path.join(dir, '.lauda', `${fileStem}.ask.json.bak`));
    }
  }

  if (rawData?.outputs && typeof rawData.outputs === 'object') {
    for (const [key, val] of Object.entries(rawData.outputs)) {
      if (key === 'original') continue;
      addIfSafeFile(val);
    }
  }
  if (Array.isArray(rawData?.deliveries)) {
    for (const item of rawData.deliveries) {
      if (item && typeof item === 'object' && typeof item.path === 'string') {
        addIfSafeFile(item.path);
      }
    }
  }

  return [...files.values()].sort((a, b) => a.localeCompare(b));
}

function deriveTitle(
  request: WorkDeleteRequest,
  rawData: Record<string, any> | null,
  historyEntries: any[],
): string {
  if (typeof rawData?.subject === 'string' && rawData.subject.trim()) return rawData.subject.trim();
  if (typeof rawData?.file_stem === 'string' && rawData.file_stem.trim()) return rawData.file_stem.trim();
  const hist = historyEntries.find(item => {
    if (!item || typeof item !== 'object') return false;
    if (request.dataPath && samePath(item.data_path, request.dataPath)) return true;
    if (request.historyDataPath && samePath(item.data_path, request.historyDataPath)) return true;
    if (request.historyReportPath && samePath(item.report_path, request.historyReportPath)) return true;
    return Boolean(
      request.historyFinishedAt &&
      (item.finished_at || item.processed_at) === request.historyFinishedAt &&
      (item.input_path || item.path || '') === (request.historyInputPath || ''),
    );
  });
  if (hist) {
    const label = hist.subject || hist.file_name || hist.name;
    if (typeof label === 'string' && label.trim()) return label.trim();
  }
  if (request.dataPath) {
    const dir = path.dirname(request.dataPath);
    if (path.basename(dir).toLowerCase() === '.lauda') {
      return path.basename(path.dirname(dir));
    }
    return path.basename(request.dataPath).replace(/\.data\.json$/i, '');
  }
  return path.basename(request.workId) || 'Trabalho';
}

export function buildWorkDeletePlan(
  request: WorkDeleteRequest,
  knownRoots: string[],
  historyEntries: any[],
): WorkDeletePlan {
  const validRoots = knownRoots.filter(root => path.isAbsolute(root) && isRegularDir(root));
  let validDataPath: string | undefined;
  let rawData: Record<string, any> | null = null;

  if (request.dataPath) {
    if (fs.existsSync(request.dataPath)) {
      if (!isKnownWorkDataPath(request.dataPath, validRoots)) {
        throw new Error('Acesso negado: o trabalho não pertence a uma pasta conhecida.');
      }
      validDataPath = path.resolve(request.dataPath);
      rawData = readWorkJson(validDataPath);
    } else if (!isSyntaxInsideAnyRoot(request.dataPath, validRoots)) {
      throw new Error('Acesso negado: o trabalho não pertence a uma pasta conhecida.');
    }
  }

  for (const artifact of request.artifactPaths || []) {
    if (fs.existsSync(artifact) && !isInsideAnyRoot(artifact, validRoots)) {
      throw new Error('Acesso negado: um ou mais arquivos estão fora das pastas de saída conhecidas.');
    }
  }

  const title = deriveTitle(request, rawData, historyEntries);
  const mediaCandidate = resolveMediaCandidate(rawData);
  const dedicatedDir = validDataPath ? detectDedicatedJobDir(validDataPath, validRoots) : null;

  const dataPathsForIndex = new Set<string>();
  if (request.dataPath) dataPathsForIndex.add(path.resolve(request.dataPath));
  if (request.historyDataPath && path.isAbsolute(request.historyDataPath)) {
    dataPathsForIndex.add(path.resolve(request.historyDataPath));
  }

  if (dedicatedDir) {
    let embeddedOriginal: WorkDeletePreview['embeddedOriginal'] = null;
    let externalOriginalPath: string | null = null;
    if (mediaCandidate) {
      if (isPathInsideDir(mediaCandidate.path, dedicatedDir)) {
        embeddedOriginal = {
          path: mediaCandidate.path,
          name: path.basename(mediaCandidate.path),
          movedIntoWork: mediaCandidate.movedIntoWork,
          preserveDestinationDir: path.dirname(dedicatedDir),
        };
      } else {
        externalOriginalPath = mediaCandidate.path;
      }
    } else if (typeof rawData?.source?.path === 'string' && rawData.source.path.trim()) {
      externalOriginalPath = rawData.source.path;
    }

    return {
      workId: request.workId,
      title,
      targetKind: 'folder',
      trashPaths: [dedicatedDir],
      embeddedOriginal,
      externalOriginalPath,
      jobDirToTrash: dedicatedDir,
      filesToTrash: [],
      dataPathsForIndex: [...dataPathsForIndex],
      outputDirsForIndex: [dedicatedDir],
    };
  }

  const filesToTrash = collectSharedWorkFiles(request, validDataPath, rawData, validRoots);
  const externalOriginalPath = mediaCandidate
    ? mediaCandidate.path
    : (typeof rawData?.source?.path === 'string' && rawData.source.path.trim() ? rawData.source.path : null);

  return {
    workId: request.workId,
    title,
    targetKind: filesToTrash.length > 0 ? 'files' : 'history-only',
    trashPaths: filesToTrash,
    embeddedOriginal: null,
    externalOriginalPath,
    jobDirToTrash: null,
    filesToTrash,
    dataPathsForIndex: [...dataPathsForIndex],
    outputDirsForIndex: [],
  };
}

function assertWorkNotQueued(plan: WorkDeletePlan, activeQueueItems: QueueItem[]): void {
  const activeStatuses = new Set(['pending', 'running', 'paused']);
  const trashSet = new Set(plan.filesToTrash.map(normalizeForComparison));

  const touchesTarget = (candidate: unknown): boolean => {
    if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) return false;
    if (plan.jobDirToTrash && (samePath(candidate, plan.jobDirToTrash) || isPathInsideDir(candidate, plan.jobDirToTrash))) {
      return true;
    }
    if (trashSet.has(normalizeForComparison(candidate))) return true;
    if (plan.dataPathsForIndex.some(dp => samePath(candidate, dp))) return true;
    return false;
  };

  for (const item of activeQueueItems) {
    if (!activeStatuses.has(item.status)) continue;
    if (
      touchesTarget(item.options?.input_path) ||
      touchesTarget(item.options?.postprocess_from) ||
      touchesTarget(item.options?.output_dir) ||
      (item.outputs && Object.values(item.outputs).some(touchesTarget))
    ) {
      throw new Error('Este trabalho está ativo ou aguardando na fila. Conclua ou remova o item da fila antes de excluir.');
    }
  }
}

async function moveFileWithoutOverwrite(sourcePath: string, destinationDir: string): Promise<string> {
  const parsed = path.parse(sourcePath);
  let candidate = path.join(destinationDir, parsed.base);
  let suffix = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(destinationDir, `${parsed.name} (${suffix})${parsed.ext}`);
    suffix++;
  }
  await fs.promises.mkdir(destinationDir, { recursive: true });
  try {
    await fs.promises.rename(sourcePath, candidate);
    return candidate;
  } catch (error: any) {
    if (error?.code !== 'EXDEV') throw error;
    const srcStat = await fs.promises.stat(sourcePath);
    await fs.promises.copyFile(sourcePath, candidate, fs.constants.COPYFILE_EXCL);
    const dstStat = await fs.promises.stat(candidate);
    if (dstStat.size !== srcStat.size) {
      await fs.promises.unlink(candidate).catch(() => {});
      throw new Error(`Falha ao preservar mídia original: cópia incompleta para ${candidate}.`);
    }
    await fs.promises.unlink(sourcePath);
    return candidate;
  }
}

export function shouldRemoveHistoryEntry(entry: any, request: WorkDeleteRequest, plan: WorkDeletePlan): boolean {
  if (!entry || typeof entry !== 'object') return false;
  const trashFileSet = new Set(plan.filesToTrash.map(normalizeForComparison));

  if (typeof entry.data_path === 'string' && entry.data_path) {
    if (plan.dataPathsForIndex.some(dp => samePath(entry.data_path, dp))) return true;
    if (plan.jobDirToTrash && isPathInsideDir(entry.data_path, plan.jobDirToTrash)) return true;
  }
  for (const field of ['report_path', 'transcript_path'] as const) {
    const value = entry[field];
    if (typeof value === 'string' && value) {
      if (plan.jobDirToTrash && (samePath(value, plan.jobDirToTrash) || isPathInsideDir(value, plan.jobDirToTrash))) {
        return true;
      }
      if (trashFileSet.has(normalizeForComparison(value))) return true;
    }
  }
  if (request.historyReportPath && typeof entry.report_path === 'string' && samePath(entry.report_path, request.historyReportPath)) {
    return true;
  }
  if (request.historyFinishedAt) {
    const entryDate = String(entry.finished_at || entry.processed_at || '');
    const entryInput = String(entry.input_path || entry.path || '');
    const entryData = String(entry.data_path || '');
    if (
      entryDate === request.historyFinishedAt &&
      entryInput === (request.historyInputPath || '') &&
      (!request.historyDataPath || samePath(entryData, request.historyDataPath))
    ) {
      return true;
    }
  }
  return false;
}

export async function executeWorkDelete(
  request: WorkDeleteRequest,
  deps: WorkDeleteDependencies,
): Promise<WorkDeleteResult> {
  const plan = buildWorkDeletePlan(request, deps.knownRoots, deps.historyEntries);
  assertWorkNotQueued(plan, deps.activeQueueItems);

  let preservedOriginalPath: string | null = null;
  if (plan.embeddedOriginal && request.preserveOriginal !== false) {
    preservedOriginalPath = await moveFileWithoutOverwrite(
      plan.embeddedOriginal.path,
      plan.embeddedOriginal.preserveDestinationDir,
    );
  }

  const deletedPaths: string[] = [];
  if (plan.jobDirToTrash) {
    deps.unregisterMediaPath?.(plan.jobDirToTrash);
    await deps.trashItem(plan.jobDirToTrash);
    deletedPaths.push(plan.jobDirToTrash);
  } else {
    for (const filePath of plan.filesToTrash) {
      deps.unregisterMediaPath?.(filePath);
      await deps.trashItem(filePath);
      deletedPaths.push(filePath);
    }
  }

  let removedHistoryCount = 0;
  deps.updateHistory(raw => {
    if (!Array.isArray(raw)) return raw;
    const kept = raw.filter(entry => {
      if (shouldRemoveHistoryEntry(entry, request, plan)) {
        removedHistoryCount++;
        return false;
      }
      return true;
    });
    return kept;
  });

  const removedIndexCount =
    plan.dataPathsForIndex.length > 0 || plan.outputDirsForIndex.length > 0
      ? await deps.removeFromSearchIndex(plan.dataPathsForIndex, plan.outputDirsForIndex)
      : 0;

  return {
    ok: true,
    deletedPaths,
    preservedOriginalPath,
    removedHistoryCount,
    removedIndexCount,
  };
}
