import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, nativeTheme, clipboard, powerMonitor, Notification, screen, Tray } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { readMediaInfo } from './media-info.js';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { groupOutputWorks, historyItems, hydrateWorkProjectsAsync, mergePrefs, outputFilesAsync, readOutputSummaryAsync } from './storage.js';
import { extractAudioClip, extractVoiceSample, resolveMediaSourceForData } from './audio-clip.js';
import { isKnownWorkArtifactPath, isKnownWorkDataPath, MediaStreamServer } from './media-stream.js';
import { buildWorkDeletePlan, executeWorkDelete } from './work-delete.js';
import { clearAskHistory, readAskHistory } from './ask-history.js';
import {
  applyHistoryRetention,
  buildHistoryImportPreview,
  mergeOrReplaceHistory,
  normalizeHistoryRetention,
  readHistoryImportFile,
  summarizeHistoryImportResult,
  writeHistoryExportFile,
} from './history-store.js';
import { deleteCheckpoints, listCheckpoints, previewDeleteCheckpoints } from './checkpoints.js';
import { logExportName, readLogsSnapshotAsync, writeLogExportAsync } from './logs.js';
import { readJson as readStoredJson, writeJson as writeStoredJson, updateJson as updateStoredJson, storageIssues } from './json-store.js';
import { backendConsumer } from './backend-events.js';
import { logMainError } from './error-log.js';
import { terminateTree, terminateTreeSync } from './process-tree.js';
import { extractLaunchMediaArgs, resolveProfileDir, resolveProfileUserDataDir, shouldTriggerScheduleOnSecondInstance } from './profile-instance.js';
import { DEFAULT_WINDOW_HEIGHT, DEFAULT_WINDOW_WIDTH, MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH, resolveWindowBounds, sanitizeWindowState, type WindowBounds } from './window-state.js';
import { buildTrayMenuState, shouldMinimizeToTrayOnClose } from './tray-state.js';
import { resolveBackendCommand, resolveBackendEnv } from './backend-command.js';
import { QueuePersistence } from './queue-persistence.js';
import {
  migrateStore,
  parseAbsolutePath,
  parseAudioClipRequest,
  parseBoolean,
  parseCheckpointKeys,
  parseCopyText,
  parseDialogFilters,
  parseEvent,
  parseHistoryImportRequest,
  parseHistoryRetentionRequest,
  parseInfoResult,
  parseJobId,
  parseLogCursor,
  parseLogExportRequest,
  parseMediaFromPathsOptions,
  parseMediaPaths,
  parseMediaStreamRequest,
  parseOpenMediaStreamRequest,
  parseOptions,
  parseOutputFilesOptions,
  parseOutputSummaryOptions,
  parsePreferences,
  parseProjectDossierExportRequest,
  parseReorderIds,
  parseScanKey,
  parseScheduleReconcileAction,
  parseScheduleRequest,
  parseTaskEvent,
  parseTaskPayload,
  parseTopicMapFilter,
  parseGlobalSearchRequest,
  parseUpdateSpeakersPayload,
  parseVideoActionPayload,
  parseVoiceSampleRequest,
  parseWorkDeleteRequest,
} from './validation.js';
import { buildCompletionNotificationPayload, pickResultTarget, resolveTaskbarProgress } from './taskbar-progress.js';
import { JobQueue } from './jobs.js';
import { WatchFolders, MEDIA_SUFFIXES } from './watch-folder.js';
import { parseWatchFolderRequest } from './validation.js';
import { parseProjectLibrary, projectSnapshot } from './projects.js';
import { parseVoiceLibrary, meetingSnapshot } from './voices.js';
import { captureOutputPlan, NEW_PROFILE_DEFAULT_PLAN } from './output-plan.js';
import { resolveScheduleOccurrence } from './schedule-rules.js';
import { taskName, WindowsQueueScheduler } from './windows-scheduler.js';
import type { JobOptions, OutputDelivery, Preferences, QueueItem, QueueStore, QueueSchedule, ScheduleReconcileAction, ScheduleReconciliation, TaskAction, TaskResult, WorkerEvent } from './contracts.js';

const SOURCE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const APP_ROOT = app.isPackaged ? app.getAppPath() : SOURCE_ROOT;
const ROOT_DIR = app.isPackaged ? path.dirname(process.execPath) : SOURCE_ROOT;
const USER_DIR = resolveProfileDir(process.argv, process.env, os.homedir());
const PREFS_PATH = path.join(USER_DIR, 'ui.json');
const WINDOW_STATE_PATH = path.join(USER_DIR, 'window-state.json');
const QUEUE_PATH = path.join(USER_DIR, 'electron-queue.json');
const HISTORY_PATH = path.join(USER_DIR, 'history.json');
const CHECKPOINTS_DIR = path.join(USER_DIR, 'checkpoints');
const MAIN_LOG_PATH = path.join(USER_DIR, 'logs', 'electron-main.log');
function defaultDocumentsDir(): string {
  try { return app.getPath('documents'); }
  catch { return path.join(os.homedir(), 'Documents'); }
}
const OUTPUT_DIR = path.join(defaultDocumentsDir(), 'Lauda-Transcrições');
const DEV_URL = !app.isPackaged && process.argv.includes('--dev') ? 'http://localhost:5173' : undefined;
if (process.env.LAUDA_TEST_APP_DATA) app.setPath('appData', process.env.LAUDA_TEST_APP_DATA);
app.setPath('userData', resolveProfileUserDataDir(app.getPath('appData'), USER_DIR, process.env.LAUDA_TEST_USER_DATA));

// Controles nativos (datas, horas) seguem o idioma do app, não o do Windows.
app.commandLine.appendSwitch('lang', 'pt-BR');

const ownInstance = app.requestSingleInstanceLock({ profileDir: USER_DIR });
if (!ownInstance) {
  app.quit();
} else {
  startPrimaryInstance();
}

function startPrimaryInstance() {
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let forceQuitRequested = false;
let rendererMediaReady = false;
let pendingLaunchMedia: string[] = [];
let normalWindowBounds: { x?: number; y?: number; width: number; height: number } | null = null;
let windowStateSaveTimer: NodeJS.Timeout | null = null;
let videoEditorDirty = false;
let storageIssueCursor = 0;
function reportMainError(label: string, error: unknown) {
  logMainError(MAIN_LOG_PATH, label, error);
  send('queue-error', error instanceof Error ? error.message : String(error));
}
function readJson(file: string, fallback: unknown): any {
  try { return readStoredJson(file, fallback); }
  finally { reportStorageIssues(); }
}
function writeJson(file: string, value: unknown) {
  try { return writeStoredJson(file, value); }
  finally { reportStorageIssues(); }
}
function updateJson(file: string, fallback: unknown, change: (value: any) => unknown) {
  try { return updateStoredJson(file, fallback, change); }
  finally { reportStorageIssues(); }
}
function reportStorageIssues() {
  while (storageIssueCursor < storageIssues.length) reportMainError('Recuperação do perfil', storageIssues[storageIssueCursor++]);
}
let maintenance = false;
let quitAfterWork = false;
let taskWorker: { worker: ReturnType<typeof startBackend>; action: TaskAction; cancelled: boolean } | null = null;
const migrationPlans = new Map<string, unknown>();
const DEFAULT_LIMITS = { cpu_percent: 60, ram_percent: 50, gpu_percent: 60, vram_percent: 80 };
const DEFAULT_DOWNLOAD_LIMITS = { max_mb_per_sec: 0, min_free_gb: 1, max_retries: 2 };
const mediaSuffixes = MEDIA_SUFFIXES;
const mediaFilters = [{ name: 'Áudio e vídeo', extensions: [...mediaSuffixes].map(ext => ext.slice(1)) }, { name: 'Todos', extensions: ['*'] }];
const windowsScheduler = new WindowsQueueScheduler(USER_DIR, process.execPath, [...(app.isPackaged ? [] : [APP_ROOT]), `--lauda-profile-dir=${USER_DIR}`], ROOT_DIR);
let startupFailure: string | null = null;
let queueFile: any = [];
let restoredQueue: QueueStore = { version: 2, items: [], paused: false, schedule: null };
let backupLegacyQueue = false;
try {
  queueFile = readJson(QUEUE_PATH, []);
  const migrated = migrateStore(queueFile);
  restoredQueue = migrated.store;
  backupLegacyQueue = migrated.migrated && fs.existsSync(QUEUE_PATH);
}
catch (error) { startupFailure = `A fila não foi carregada; alterações bloqueadas para preservar o perfil. ${String(error)}`; reportMainError('Falha ao carregar fila', startupFailure); }
let previousSchedule: QueueSchedule | null = restoredQueue.schedule || null;
let schedulingEdit = false;
let scheduleReconciliation: ScheduleReconciliation | null = null;
let initialReconciliation: Promise<ScheduleReconciliation> | null = null;
const explicitTaskRemovals = new Set<string>();
let pendingTaskRemoval: Promise<void> = Promise.resolve();
let reconcileChain: Promise<ScheduleReconciliation> = Promise.resolve({
  status: 'ok', message: '', orphanTasks: [], checkedAt: new Date(0).toISOString(),
  canRepair: false, canKeepInApp: false, canRemoveTasks: false,
});

const EXPLICIT_OUTPUT_KEYS = ['output_plan', 'write_txt', 'write_transcript', 'write_json', 'write_srt', 'write_vtt'] as const;
function hasExplicitOutputConfig(options: Record<string, unknown> | undefined): boolean {
  return Boolean(options && EXPLICIT_OUTPUT_KEYS.some(key => options[key] !== undefined));
}
function resolveVisibleJobFolder(outputs?: Record<string, string>, deliveries?: OutputDelivery[]): string | null {
  if (outputs?.zip) return path.dirname(outputs.zip);
  if (Array.isArray(deliveries)) {
    const doneVisible = deliveries.find(item => item.status === 'done' && item.path && !item.path.toLowerCase().endsWith('.data.json'));
    if (doneVisible?.path) return path.dirname(doneVisible.path);
  }
  if (outputs) {
    for (const [key, val] of Object.entries(outputs)) {
      if (key !== 'data.json' && key !== 'original' && val) return path.dirname(val);
    }
    if (outputs['data.json']) {
      const metaDir = path.dirname(outputs['data.json']);
      const dirName = path.basename(metaDir);
      return dirName === '.lauda' || dirName === '.arquivos' ? path.dirname(metaDir) : metaDir;
    }
  }
  return null;
}

function prefs(): Preferences {
  const saved = readJson(PREFS_PATH, {});
  parsePreferences(saved, { allowLegacyDiskKeys: true });
  const merged = mergePrefs({ ui_mode: 'simple', theme: 'auto', notify_on_complete: true, minimize_to_tray: false, limits: DEFAULT_LIMITS, download_limits: DEFAULT_DOWNLOAD_LIMITS, history_max_entries: 60, options: { output_dir: OUTPUT_DIR } }, saved);
  if (!hasExplicitOutputConfig(merged.options)) {
    merged.options = {
      ...merged.options,
      output_plan: structuredClone(NEW_PROFILE_DEFAULT_PLAN),
      write_txt: false,
      write_transcript: true,
      write_json: false,
      write_srt: true,
      write_vtt: false,
      create_zip: merged.options.create_zip ?? false,
      ai_file_naming: false,
    };
  }
  return merged;
}
function savePrefs(patch: Partial<Preferences>) {
  const cleanPatch = parsePreferences(patch, { allowLegacyDiskKeys: false });
  updateJson(PREFS_PATH, {}, saved => {
    parsePreferences(saved, { allowLegacyDiskKeys: true });
    const merged = mergePrefs(mergePrefs({ ui_mode:'simple', theme:'auto', notify_on_complete: true, minimize_to_tray: false, limits:DEFAULT_LIMITS, download_limits:DEFAULT_DOWNLOAD_LIMITS, options:{output_dir:OUTPUT_DIR} }, saved), cleanPatch);
    if (cleanPatch.options?.ollama_host === '') delete merged.options.ollama_host;
    return merged;
  });
  syncTrayState();
  return true;
}
function send(channel: string, value: unknown) { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, value); }
const backendProcesses = new Set<ReturnType<typeof spawn>>();
function backendCommand(action: string, file?: string): [string, string[]] {
  return resolveBackendCommand({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    rootDir: ROOT_DIR,
    action,
    file,
  });
}
function startBackend(action: string, payload: unknown, event: (value: any) => void) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-electron-'));
  const file = path.join(temporary, 'request.json');
  fs.writeFileSync(file, JSON.stringify(payload), 'utf8');
  let command: string, args: string[];
  try { [command, args] = backendCommand(action, file); }
  catch (error) { fs.rmSync(temporary, { recursive: true, force: true }); throw error; }
  const proc = spawn(command, args, {
    cwd: ROOT_DIR, windowsHide: true, detached: process.platform !== 'win32',
    env: resolveBackendEnv({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appRoot: APP_ROOT,
      userDir: USER_DIR,
      rootDir: ROOT_DIR,
      parentPid: process.pid,
    }),
  });
  let errors = '';
  let closed = false;
  let cancelling = false;
  let receivedTerminal = false;
  let brokenTimer: NodeJS.Timeout | null = null;
  proc.stdout.setEncoding('utf8'); proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', chunk => { errors = (errors + chunk).slice(-8000); });
  const sendControl = (command: 'pause' | 'resume' | 'cancel'): boolean => {
    if (closed || proc.exitCode !== null || !proc.stdin.writable || proc.stdin.destroyed) return false;
    try { proc.stdin.write(`${command}\n`); return true; }
    catch { return false; }
  };
  const cancelWorker = () => {
    if (cancelling) return;
    cancelling = true;
    if (brokenTimer) { clearTimeout(brokenTimer); brokenTimer = null; }
    void terminateTree(proc, { graceMs: 3000, requestGraceful: () => sendControl('cancel') });
  };
  const onChannelBroken = (reason: string, error?: unknown) => {
    if (closed || proc.exitCode !== null || proc.signalCode !== null) return;
    if (action === 'run' && !cancelling) {
      queue.halt();
      send('queue-changed', queue.snapshot());
      reportMainError(reason, error ?? new Error(reason));
    }
    void terminateTree(proc);
  };
  proc.stdin.on('error', error => {
    if (!closed && !cancelling && !receivedTerminal && proc.exitCode === null) {
      onChannelBroken('Canal de controle do motor falhou', error);
    }
  });
  proc.stdin.on('close', () => {
    if (closed || cancelling || receivedTerminal || proc.exitCode !== null || proc.signalCode !== null || action !== 'run') return;
    brokenTimer = setTimeout(() => {
      brokenTimer = null;
      if (!closed && !cancelling && !receivedTerminal && proc.exitCode === null && proc.signalCode === null) {
        onChannelBroken('Canal de controle do motor fechou inesperadamente');
      }
    }, 300);
    brokenTimer.unref();
  });
  proc.stdout.on('error', error => onChannelBroken('Canal de eventos do motor falhou', error));
  const lines = readline.createInterface({ input: proc.stdout });
  const consumer = backendConsumer(value => {
    if (action === 'run') parseEvent(value);
    else if (action === 'task') parseTaskEvent(value);
    else parseInfoResult(action, value);
    if (value?.t === 'done' || value?.t === 'error' || value?.t === 'cancelled' || value?.t === 'task-done') receivedTerminal = true;
    event(value);
  }, error => {
    cancelling = true;
    if (action === 'run') { queue.halt(); send('queue-changed', queue.snapshot()); }
    reportMainError('Falha interna do consumidor', error);
    void terminateTree(proc);
  });
  lines.on('line', line => consumer.line(line));
  backendProcesses.add(proc);
  const done = new Promise<void>((resolve, reject) => {
    let spawnError: Error | null = null;
    let settled = false;
    const finalize = (code: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      closed = true;
      if (brokenTimer) { clearTimeout(brokenTimer); brokenTimer = null; }
      backendProcesses.delete(proc);
      lines.close();
      let cleanupError: unknown = null;
      try { fs.rmSync(temporary, { recursive: true, force: true }); }
      catch (error) { cleanupError = error; reportMainError('Falha na limpeza do worker', error); }
      if (consumer.failure) reject(consumer.failure);
      else if (spawnError) reject(spawnError);
      else if (code && code !== 0) reject(new Error(errors.trim() || `O motor encerrou com código ${code}.`));
      else if (signal) reject(new Error(errors.trim() || `O motor encerrou pelo sinal ${signal}.`));
      else if (cleanupError) reject(cleanupError);
      else resolve();
    };
    proc.once('error', error => {
      spawnError = error;
      consumer.accept({ t: 'error', message: `Não foi possível iniciar o motor: ${error.message}` });
      if (!proc.pid) finalize(null, null);
    });
    proc.once('close', (code, signal) => finalize(code, signal));
  });
  return {
    requestCancel: () => sendControl('cancel'),
    control: (command: 'pause' | 'resume' | 'cancel') => {
      if (command === 'cancel') { cancelWorker(); return; }
      if (cancelling) return;
      if (!sendControl(command) && !closed && proc.exitCode === null) {
        onChannelBroken('Canal de controle indisponível');
      }
    },
    done,
    process: proc,
  };
}
const outputScans = new Map<string, AbortController>();
const scannedOutputDirs = new Set<string>();
const mediaStreamServer = new MediaStreamServer();
function cancelAllOutputScans() {
  for (const controller of outputScans.values()) controller.abort();
  outputScans.clear();
}
let lastTerminalKind: 'done' | 'error' | 'cancelled' | null = null;
const activeNotifications = new Set<Notification>();
function syncWindowProgressBar(state = queue.snapshot()) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const next = resolveTaskbarProgress(state, lastTerminalKind);
  if (next.mode === 'none') {
    mainWindow.setProgressBar(-1);
  } else {
    mainWindow.setProgressBar(next.value, { mode: next.mode });
  }
}
function maybeNotifyJobFinished(itemName: string, itemSnapshot: QueueItem | undefined, kind: 'done' | 'error', value: any) {
  if (process.env.LAUDA_TEST_HIDE === '1') return;
  if (prefs().notify_on_complete === false || !Notification.isSupported()) return;
  const payload = buildCompletionNotificationPayload(itemName, kind, value?.message);
  const note = new Notification(payload);
  activeNotifications.add(note);
  note.on('close', () => activeNotifications.delete(note));
  note.on('click', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      if (itemSnapshot) {
        const target = pickResultTarget({ ...itemSnapshot, outputs: value?.result ?? itemSnapshot.outputs });
        send('open-job-result', target);
      }
    }
  });
  note.show();
}
const queuePersistence = new QueuePersistence({
  write: store => writeJson(QUEUE_PATH, store),
  getStore: () => queue.persisted(),
  emitUi: state => { send('queue-changed', state); syncWindowProgressBar(state); syncTrayState(); },
  onError: error => reportMainError('Falha ao salvar fila', error),
});
const queue = new JobQueue((options, event) => {
  const itemName = path.basename(options.input_path);
  return startBackend('run', options, value => {
    if (value.t === 'done' || value.t === 'error' || value.t === 'cancelled') {
      lastTerminalKind = value.t;
    } else if (value.t === 'progress') {
      lastTerminalKind = null;
    }
    event(value as WorkerEvent);
    if (value.t === 'done' || value.t === 'error') {
      const snap = queue.snapshot().items.find(entry => entry.options.input_path === options.input_path && entry.status === value.t);
      maybeNotifyJobFinished(itemName, snap, value.t, value);
    }
    if (value.t === 'done' && prefs().open_folder) {
      const folder = resolveVisibleJobFolder(value.result, value.deliveries);
      if (folder) void shell.openPath(folder);
    }
  });
}, (state, meta) => {
  if (backupLegacyQueue) {
    fs.copyFileSync(QUEUE_PATH, path.join(USER_DIR, `electron-queue.v1-${Date.now()}.backup.json`));
    backupLegacyQueue = false;
  }
  syncWindowProgressBar(state);
  syncTrayState();
  queuePersistence.handleChange(state, meta);
  const oldTask = previousSchedule?.taskName;
  const taskChanged = Boolean(oldTask && (previousSchedule!.id !== state.schedule?.id || !state.schedule?.launchWhenClosed || oldTask !== state.schedule?.taskName));
  if (oldTask && taskChanged && !explicitTaskRemovals.has(oldTask.toLowerCase())) {
    const removal = windowsScheduler.remove(oldTask).then(
      () => { void runReconciliation('check'); },
      error => {
        reportMainError('Falha ao remover tarefa agendada anterior', error);
        const detail = error instanceof Error ? error.message : String(error);
        void runReconciliation('check', { autoRemoveOrphans: false, lastNativeError: detail });
      },
    );
    pendingTaskRemoval = pendingTaskRemoval.then(() => removal, () => removal);
  }
  previousSchedule = state.schedule;
  if (quitAfterWork && !queue.busy) {
    queuePersistence.flush(false);
    app.quit();
  }
}, restoredQueue, {
  canStart: () => !maintenance && !schedulingEdit && !quitAfterWork,
  isOnBattery: () => (app.isReady() ? powerMonitor.isOnBatteryPower() : false),
  getIdleSeconds: () => (app.isReady() ? powerMonitor.getSystemIdleTime() : 0),
  onError: error => { reportMainError('Falha ao finalizar worker', error); send('queue-changed', queue.snapshot()); },
});
const watchFolders = new WatchFolders(path.join(USER_DIR, 'watch-folders.json'), {
  enqueue: (options, receipt) => queue.enqueueWatched(parseOptions({ ...options, limits: prefs().limits }), receipt),
  hasReceipt: receipt => queue.hasWatchReceipt(receipt),
  canEnqueue: () => !startupFailure && !maintenance && !schedulingEdit && !quitAfterWork,
  start: () => queue.startFromWatchFolder(),
  audit: message => logMainError(MAIN_LOG_PATH, 'Pasta monitorada', message),
  changed: status => { send('watch-folders-changed', status); syncTrayState(); },
});
function publishReconciliation(next: ScheduleReconciliation, logFailure = true): ScheduleReconciliation {
  scheduleReconciliation = next;
  if (logFailure && next.status !== 'ok') {
    logMainError(MAIN_LOG_PATH, 'Reconciliação do agendamento Windows', next.nativeError ? `${next.message} (${next.nativeError})` : next.message);
  }
  send('schedule-reconciliation', next);
  return next;
}
function runReconciliation(action: ScheduleReconcileAction = 'check', options: { autoRemoveOrphans?: boolean; lastNativeError?: string } = {}): Promise<ScheduleReconciliation> {
  const executeReconcile = async (): Promise<ScheduleReconciliation> => {
    await pendingTaskRemoval;
    if (startupFailure) {
      return publishReconciliation({
        status: 'error', message: startupFailure, orphanTasks: [], checkedAt: new Date().toISOString(),
        canRepair: false, canKeepInApp: false, canRemoveTasks: false,
      }, false);
    }
    if (action === 'check' || action === 'remove-orphans') {
      if (action === 'remove-orphans' && (maintenance || schedulingEdit)) throw new Error('Aguarde a operação em andamento.');
      const result = await windowsScheduler.reconcile(queue.snapshot().schedule, {
        autoRemoveOrphans: options.autoRemoveOrphans ?? true,
      });
      if (options.lastNativeError && !result.nativeError && result.status !== 'ok') {
        result.nativeError = options.lastNativeError;
      }
      return publishReconciliation(result, !options.lastNativeError);
    }
    if (maintenance || schedulingEdit) throw new Error('Aguarde a operação em andamento.');
    const current = queue.snapshot().schedule;
    if (!current || !current.launchWhenClosed) {
      const result = await windowsScheduler.reconcile(current, { autoRemoveOrphans: true });
      return publishReconciliation(result);
    }
    if (action === 'repair') {
      const occ = resolveScheduleOccurrence(current, Date.now());
      if ((current.recurrence ?? 'once') === 'once' && Date.parse(current.startsAt) <= Date.now() && (!current.windowEndTime || occ.phase === 'expired-window')) {
        throw new Error('O horário agendado já passou. Escolha um novo horário ou clique em Iniciar agora.');
      }
      schedulingEdit = true;
      try {
        const registered = await windowsScheduler.register(current);
        if (registered.taskName && registered.taskName !== current.taskName) {
          queue.updateScheduleMetadata(current.id, item => ({ ...item, taskName: registered.taskName }));
        }
        const result = await windowsScheduler.reconcile(queue.snapshot().schedule, { autoRemoveOrphans: true });
        return publishReconciliation(result);
      } finally { schedulingEdit = false; queue.checkSchedule(); }
    }
    // action === 'keep-in-app'
    schedulingEdit = true;
    const targetName = current.taskName || taskName(USER_DIR, current.id);
    explicitTaskRemovals.add(targetName.toLowerCase());
    let removeError: string | undefined;
    try {
      try { await windowsScheduler.remove(targetName); }
      catch (error) {
        removeError = error instanceof Error ? error.message : String(error);
        reportMainError('Falha ao remover tarefa agendada no Windows', error);
      }
      queue.updateScheduleMetadata(current.id, item => {
        const next: QueueSchedule = { ...item, launchWhenClosed: false, wakeComputer: false };
        delete next.taskName;
        return next;
      });
      const result = await windowsScheduler.reconcile(queue.snapshot().schedule, { autoRemoveOrphans: !removeError });
      if (removeError && !result.nativeError && result.status !== 'ok') result.nativeError = removeError;
      return publishReconciliation(result, false);
    } finally {
      explicitTaskRemovals.delete(targetName.toLowerCase());
      schedulingEdit = false;
      queue.checkSchedule();
    }
  };
  const next = reconcileChain.then(executeReconcile, executeReconcile);
  reconcileChain = next.catch(() => scheduleReconciliation ?? {
    status: 'ok', message: '', orphanTasks: [], checkedAt: new Date().toISOString(),
    canRepair: false, canKeepInApp: false, canRemoveTasks: false,
  });
  return next;
}
function activeQueueSourcePaths(): Set<string> {
  const active = new Set<string>();
  for (const item of queue.snapshot().items) {
    if ((item.status === 'running' || item.status === 'paused' || item.status === 'pending') && item.options?.input_path) {
      active.add(path.resolve(item.options.input_path).toLowerCase());
    }
  }
  return active;
}
function idle() { if (queue.busy || (queue.snapshot().running && !queue.snapshot().paused) || maintenance || schedulingEdit) throw new Error('Aguarde o trabalho ou a operação em andamento.'); }
function handle(channel: string, fn: (...args: any[]) => any) {
  ipcMain.handle(channel, async (event: IpcMainInvokeEvent, ...args: any[]) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) throw new Error('Origem IPC não autorizada.');
    if (startupFailure && !/^(get-|read-|open-|reveal-path|copy-text|select-|list-|preview-|global-search|consume-launch-media)/.test(channel)) throw new Error(startupFailure);
    try { return await fn(...args); }
    catch (error) { reportMainError(`IPC ${channel}`, error); throw error; }
  });
}
function absolute(value: unknown): string { return parseAbsolutePath(value); }
async function collectMedia(paths: string[], { requireMediaExtension = false } = {}): Promise<string[]> {
  const validated = parseMediaPaths(paths);
  const results = new Set<string>();
  async function visit(entry: string, explicit = false) {
    const file = absolute(entry), stat = await fs.promises.lstat(file);
    if (stat.isSymbolicLink()) return;
    if (stat.isDirectory()) {
      for (const child of await fs.promises.readdir(file)) await visit(path.join(file, child));
    } else if (stat.isFile() && ((explicit && !requireMediaExtension) || mediaSuffixes.has(path.extname(file).toLowerCase()))) results.add(file);
  }
  for (const entry of validated) await visit(entry, true);
  return [...results].sort();
}
let initialLaunchMediaPromise: Promise<void> = Promise.resolve();
async function handleLaunchMedia(argv: readonly string[], workingDirectory?: string, additionalData?: unknown) {
  const candidates = extractLaunchMediaArgs({
    argv,
    workingDirectory,
    isPackaged: app.isPackaged,
    appRoot: APP_ROOT,
    sourceRoot: SOURCE_ROOT,
    currentProfileDir: USER_DIR,
    additionalData,
  });
  if (candidates.length === 0) return;
  const existing: string[] = [];
  for (const candidate of candidates) {
    try {
      const stat = await fs.promises.lstat(candidate);
      if (!stat.isSymbolicLink() && (stat.isFile() || stat.isDirectory())) existing.push(candidate);
    } catch {
      // Ignore nonexistent CLI paths.
    }
  }
  const found = existing.length > 0 ? await collectMedia(existing, { requireMediaExtension: true }) : [];
  if (found.length === 0) {
    const message = 'Nenhum arquivo de áudio ou vídeo suportado foi encontrado nos caminhos informados.';
    if (rendererMediaReady && mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isCrashed()) {
      send('queue-error', message);
    }
    return;
  }
  if (rendererMediaReady && mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isCrashed()) {
    send('open-media-paths', found);
  } else {
    pendingLaunchMedia = [...new Set([...pendingLaunchMedia, ...found])];
  }
}
async function info(action: string, overrides: Record<string, any> = {}) {
  let value: any = null;
  const saved = prefs();
  const payload = action === 'video' || action === 'search' || action === 'topic-map' || action === 'search-remove' || action === 'project-dossier'
    ? overrides
    : { ...saved.options, limits: saved.limits, ...(saved.ollama_model ? { ollama_model: saved.ollama_model } : {}), ...(saved.ollama_think ? { ollama_think: saved.ollama_think } : {}), ...overrides };
  const worker = startBackend(action, payload, event => { value = event; });
  const timeout = setTimeout(() => void terminateTree(worker.process), 60000);
  try { await worker.done; if (!value || value.t === 'error') throw new Error(value?.message || 'O motor não respondeu.'); return value; }
  finally { clearTimeout(timeout); }
}
async function task(rawAction: TaskAction, rawPayload: Record<string, unknown>): Promise<TaskResult> {
  const { action, payload: validatedPayload } = parseTaskPayload(rawAction, rawPayload);
  idle();
  const usesWorkSubtitles = action === 'ask-transcript' || action === 'regenerate-summary' || action === 'translate-subtitles' || action === 'export-video-clip' || (action === 'edit-transcript' && validatedPayload.subtitle_cues);
  if (usesWorkSubtitles && !isKnownWorkDataPath(String(validatedPayload.data_path), collectKnownWorkRoots())) throw new Error('Selecione um trabalho conhecido.');
  let payload = validatedPayload;
  maintenance = true;
  let result: TaskResult = { ok: false, error: 'A operação encerrou sem resultado.' };
  let received = false;
  let planToken: string | undefined;
  try {
    if (action === 'export-video-clip') {
      const { data_path, output_dir, name, ...options } = payload;
      const dataPath = String(data_path);
      const mediaPath = await resolveMediaSourceForData(dataPath);
      if (!mediaPath) throw new Error('Vídeo original indisponível.');
      const workFolder = resolveVisibleJobFolder({ 'data.json': dataPath })!;
      payload = {
        ...options,
        data_path: dataPath,
        source_path: mediaPath,
        target_path: path.join(typeof output_dir === 'string' ? output_dir : path.join(workFolder, 'Clipes'), String(name)),
      };
    }
    if (action === 'apply-migration') {
      planToken = String(payload.planToken || '');
      const plan = migrationPlans.get(planToken);
      if (!plan) throw new Error('Gere uma prévia nesta sessão antes de aplicar.');
      payload = { plan };
    }
    if (action === 'ask-transcript' || action === 'regenerate-summary' || action === 'translate-subtitles' || (action === 'rename-job' && payload.use_ai)) {
      const saved = prefs();
      payload = {
        ...payload,
        options: {
          ...saved.options,
          ...(saved.ollama_model ? { ollama_model: saved.ollama_model } : {}),
          ...(saved.ollama_think ? { ollama_think: saved.ollama_think } : {}),
          ...(typeof payload.options === 'object' && payload.options ? payload.options : {}),
        },
      };
    }
    if (action === 'map-topics') {
      const saved = prefs();
      const extraRoot = typeof payload.output_dir === 'string' && payload.output_dir ? [payload.output_dir] : [];
      const roots = [...new Set([...collectSearchRoots(), ...extraRoot])];
      payload = {
        ...payload,
        roots,
        options: {
          ...saved.options,
          ...(saved.ollama_model ? { ollama_model: saved.ollama_model } : {}),
          ...(saved.ollama_think ? { ollama_think: saved.ollama_think } : {}),
          ...(typeof payload.options === 'object' && payload.options ? payload.options : {}),
        },
      };
    }
    if (action === 'install-model' || action === 'pull-model' || action === 'uninstall-model') {
      const saved = prefs();
      const rawDl = (payload.download_limits && typeof payload.download_limits === 'object') ? payload.download_limits as Record<string, unknown> : {};
      payload = {
        ...payload,
        options: {
          ...saved.options,
          ...(typeof payload.options === 'object' && payload.options ? payload.options : {}),
        },
        ...(action === 'uninstall-model' ? {} : {
          download_limits: {
            ...(saved.download_limits ?? DEFAULT_DOWNLOAD_LIMITS),
            ...rawDl,
          },
        }),
      };
    }
    if (action === 'start-ollama') payload = { options: prefs().options };
    const worker = startBackend('task', { action, payload }, event => {
      if (event.t === 'task-progress') {
        send('task-progress', {
          action,
          fraction: event.fraction ?? null,
          message: event.message,
          ...(event.downloaded_bytes !== undefined ? { downloaded_bytes: event.downloaded_bytes } : {}),
          ...(event.total_bytes !== undefined ? { total_bytes: event.total_bytes } : {}),
          ...(event.speed_bps !== undefined ? { speed_bps: event.speed_bps } : {}),
          ...(event.eta_seconds !== undefined ? { eta_seconds: event.eta_seconds } : {}),
          ...(event.indeterminate !== undefined ? { indeterminate: event.indeterminate } : {}),
        });
      }
      if (event.t === 'task-done') { result = event.result; received = true; }
      if (event.t === 'error') { result = { ok: false, error: event.message }; received = true; }
    });
    taskWorker = { worker, action, cancelled: false };
    const deadline = setTimeout(() => {
      if (action === 'ask-transcript') {
        result = { ok: false, error: 'Prazo da consulta esgotado. Confira Ollama e escolha um modelo menor. Parada no servidor não confirmada.' };
        received = true;
      }
      void terminateTree(worker.process);
    }, action === 'ask-transcript' ? 315000 : 2 * 60 * 60 * 1000);
    try { await worker.done; } finally { clearTimeout(deadline); }
    if (action === 'plan-migration' && result.plan) {
      migrationPlans.clear();
      const token = randomUUID(); migrationPlans.set(token, result.plan);
      const { plan: _privatePlan, ...publicResult } = result;
      return { ...publicResult, planToken: token };
    }
    if (planToken) migrationPlans.delete(planToken);
    if (action === 'projects' && payload.operation === 'assign-job-project' && result.ok && typeof result.data_path === 'string') {
      const assigned = (result.project && typeof result.project === 'object' ? result.project : null) as { id?: string; name?: string } | null;
      updateJson(HISTORY_PATH, [], raw => {
        if (!Array.isArray(raw)) return raw;
        return raw.map(entry => {
          if (!entry || typeof entry !== 'object' || entry.data_path !== result.data_path) return entry;
          return {
            ...entry,
            project_id: assigned?.id || '',
            project_name: assigned?.name || '',
          };
        });
      });
    }
    if (action === 'rename-job' && result.ok && typeof result.title === 'string' && typeof result.data_path === 'string') {
      const outputs = (result.outputs && typeof result.outputs === 'object' ? result.outputs : {}) as Record<string, string>;
      updateJson(HISTORY_PATH, [], raw => {
        if (!Array.isArray(raw)) return raw;
        return raw.map(entry => {
          if (!entry || typeof entry !== 'object') return entry;
          const matchesData = entry.data_path === result.data_path;
          const matchesReport = entry.report_path && outputs['report.txt'] && path.dirname(entry.report_path) === path.dirname(outputs['report.txt']);
          if (!matchesData && !matchesReport) return entry;
          return {
            ...entry,
            subject: result.title,
            data_path: result.data_path,
            ...(outputs['report.txt'] ? { report_path: outputs['report.txt'] } : {}),
            ...(outputs['transcript.txt'] || outputs['speech.txt']
              ? { transcript_path: outputs['transcript.txt'] || outputs['speech.txt'] }
              : {}),
          };
        });
      });
    }
    return taskWorker?.cancelled ? { ok: false, cancelled: true, message: action === 'ask-transcript' ? 'Consulta cancelada; parada no servidor não confirmada.' : 'Operação cancelada.' } : result;
  } catch (error) { return taskWorker?.cancelled ? { ok: false, cancelled: true, message: 'Operação cancelada.' } : received ? result : { ok: false, error: String(error) }; }
  finally { taskWorker = null; maintenance = false; send('task-progress', null); queue.checkSchedule(); syncTrayState(); }
}
function captureNormalBounds(win: BrowserWindow) {
  if (win.isDestroyed() || win.isMaximized() || win.isMinimized() || win.isFullScreen()) return;
  const bounds = win.getNormalBounds();
  normalWindowBounds = {
    x: bounds.x,
    y: bounds.y,
    width: Math.max(MIN_WINDOW_WIDTH, bounds.width),
    height: Math.max(MIN_WINDOW_HEIGHT, bounds.height),
  };
}
function buildCurrentWindowState(win: BrowserWindow): WindowBounds {
  const maximized = win.isMaximized();
  if (!maximized && !win.isMinimized() && !win.isFullScreen()) captureNormalBounds(win);
  const base = normalWindowBounds ?? sanitizeWindowState(win.getNormalBounds());
  return {
    ...(base.x !== undefined && base.y !== undefined ? { x: base.x, y: base.y } : {}),
    width: Math.max(MIN_WINDOW_WIDTH, base.width),
    height: Math.max(MIN_WINDOW_HEIGHT, base.height),
    maximized,
  };
}
function flushWindowState(win: BrowserWindow | null = mainWindow) {
  if (windowStateSaveTimer) {
    clearTimeout(windowStateSaveTimer);
    windowStateSaveTimer = null;
  }
  if (!win || win.isDestroyed()) return;
  try { writeJson(WINDOW_STATE_PATH, buildCurrentWindowState(win)); }
  catch (error) { reportMainError('Falha ao salvar estado da janela', error); }
}
function scheduleWindowStateSave() {
  if (windowStateSaveTimer) clearTimeout(windowStateSaveTimer);
  windowStateSaveTimer = setTimeout(() => {
    windowStateSaveTimer = null;
    flushWindowState();
  }, 250);
  windowStateSaveTimer.unref();
}
function restoreWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (process.env.LAUDA_TEST_HIDE !== '1') {
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  }
}
function destroyTray() {
  if (!tray) return;
  tray.destroy();
  tray = null;
}
function requestQuitFromTray() {
  forceQuitRequested = true;
  if (mainWindow && !mainWindow.isDestroyed()) {
    const needsConfirm = maintenance || schedulingEdit || queue.busy || (videoEditorDirty && !mainWindow.webContents.isCrashed());
    if (needsConfirm) restoreWindow();
    mainWindow.close();
    return;
  }
  app.quit();
}
function ensureTray() {
  if (tray) return;
  const iconPath = path.join(APP_ROOT, 'assets', 'lauda.ico');
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon.isEmpty() ? iconPath : icon);
  tray.on('click', () => restoreWindow());
  tray.on('double-click', () => restoreWindow());
}
function syncTrayState() {
  let minimizeToTray = false;
  try { minimizeToTray = prefs().minimize_to_tray === true; }
  catch { minimizeToTray = false; }
  if (!minimizeToTray) {
    destroyTray();
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible() && process.env.LAUDA_TEST_HIDE !== '1') {
      restoreWindow();
    }
    return;
  }
  if (!app.isReady()) return;
  ensureTray();
  if (!tray) return;
  const menuState = buildTrayMenuState(queue.snapshot(), watchFolders.snapshot());
  tray.setToolTip(menuState.tooltip);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir Lauda', click: () => restoreWindow() },
    { type: 'separator' },
    { label: menuState.statusLabel, enabled: false },
    {
      label: menuState.toggleLabel,
      enabled: menuState.toggleAction !== null && !maintenance && !schedulingEdit,
      click: () => {
        try {
          if (menuState.toggleAction === 'pause') {
            if (!schedulingEdit) queue.pauseQueue();
          } else if (menuState.toggleAction === 'resume') {
            if (!maintenance && !schedulingEdit) queue.start();
          }
        } catch (error) {
          reportMainError('Ação da bandeja', error);
        } finally {
          syncTrayState();
        }
      },
    },
    { type: 'separator' },
    { label: 'Sair', click: () => requestQuitFromTray() },
  ]));
}
function createWindow() {
  let savedWindow: unknown = null;
  try { savedWindow = readJson(WINDOW_STATE_PATH, null); } catch { savedWindow = null; }
  const allWorkAreas = screen.getAllDisplays().map(d => d.workArea);
  const primaryWorkArea = screen.getPrimaryDisplay().workArea;
  const rawState = sanitizeWindowState(savedWindow);
  const matchedWorkArea = rawState.x !== undefined && rawState.y !== undefined
    ? screen.getDisplayMatching({ x: rawState.x, y: rawState.y, width: rawState.width, height: rawState.height }).workArea
    : undefined;
  const bounds = resolveWindowBounds(savedWindow, allWorkAreas, primaryWorkArea, matchedWorkArea);
  const showWindow = process.env.LAUDA_TEST_HIDE !== '1';
  mainWindow = new BrowserWindow({ show: showWindow, width: bounds.width, height: bounds.height,
    ...(bounds.x !== undefined && bounds.y !== undefined ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: MIN_WINDOW_WIDTH, minHeight: MIN_WINDOW_HEIGHT, title: 'Lauda Local', autoHideMenuBar: true,
    icon: path.join(APP_ROOT, 'assets', 'lauda.ico'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0F1218' : '#F4F6FA',
    webPreferences: { preload: path.join(APP_ROOT, 'dist/electron/preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  normalWindowBounds = bounds.x !== undefined && bounds.y !== undefined
    ? { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
    : { width: bounds.width, height: bounds.height };
  captureNormalBounds(mainWindow);
  if (bounds.maximized && showWindow) mainWindow.maximize();
  mainWindow.on('resize', () => { if (!mainWindow || mainWindow.isDestroyed()) return; captureNormalBounds(mainWindow); scheduleWindowStateSave(); });
  mainWindow.on('move', () => { if (!mainWindow || mainWindow.isDestroyed()) return; captureNormalBounds(mainWindow); scheduleWindowStateSave(); });
  mainWindow.on('maximize', () => { if (!mainWindow || mainWindow.isDestroyed()) return; scheduleWindowStateSave(); });
  mainWindow.on('unmaximize', () => { if (!mainWindow || mainWindow.isDestroyed()) return; captureNormalBounds(mainWindow); scheduleWindowStateSave(); });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return;
    haltAllWork('Falha no processo de renderização', new Error(`Renderer encerrou (${details.reason})`));
  });
  mainWindow.webContents.on('did-finish-load', () => { syncWindowProgressBar(); setTimeout(() => { for (const issue of [...storageIssues, ...(startupFailure ? [startupFailure] : [])]) send('queue-error', issue); if (scheduleReconciliation && scheduleReconciliation.status !== 'ok') send('schedule-reconciliation', scheduleReconciliation); }, 500); });
  mainWindow.webContents.on('will-navigate', event => event.preventDefault());
  mainWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  mainWindow.on('close', event => {
    flushWindowState(mainWindow);
    if (quitAfterWork) {
      if (queue.busy) event.preventDefault();
      return;
    }
    let minimizeToTray = false;
    try { minimizeToTray = prefs().minimize_to_tray === true; } catch { minimizeToTray = false; }
    if (shouldMinimizeToTrayOnClose({
      minimizeToTray,
      forceQuit: forceQuitRequested,
      quitAfterWork,
      queue: queue.snapshot(),
      watchFolders: watchFolders.snapshot(),
    })) {
      event.preventDefault();
      ensureTray();
      syncTrayState();
      mainWindow?.hide();
      return;
    }
    if (maintenance || schedulingEdit || queue.busy || (videoEditorDirty && !mainWindow!.webContents.isCrashed())) {
      event.preventDefault();
      restoreWindow();
      if (!mainWindow!.webContents.isCrashed()) {
        const snap = queue.snapshot();
        const activeName = snap.items.find(item => item.id === snap.activeId)?.name || null;
        send('confirm-close-request', { queueBusy: queue.busy, maintenance, schedulingEdit, activeName, editorDirty: videoEditorDirty });
        return;
      }
      if (maintenance || schedulingEdit) { forceQuitRequested = false; dialog.showMessageBoxSync(mainWindow!, { type: 'info', message: 'Aguarde a operação em andamento antes de fechar o Lauda.' }); return; }
      const answer = dialog.showMessageBoxSync(mainWindow!, { type: 'question', message: 'Há um arquivo em processamento.', detail: 'Fechar cancela o arquivo atual. A fila e os pontos de retomada serão preservados.', buttons: ['Continuar trabalhando', 'Cancelar e fechar'], defaultId: 0, cancelId: 0 });
      if (answer === 1) { quitAfterWork = true; queue.shutdown(); }
      else { forceQuitRequested = false; }
    }
  });
  mainWindow.on('closed', () => { cancelAllOutputScans(); videoEditorDirty = false; rendererMediaReady = false; mainWindow = null; });
  if (DEV_URL) void mainWindow.loadURL(DEV_URL); else void mainWindow.loadFile(path.join(APP_ROOT, 'dist/renderer/index.html'));
}
app.on('second-instance', (_event, argv, workingDirectory, additionalData) => {
  restoreWindow();
  if (shouldTriggerScheduleOnSecondInstance({
    argv,
    currentProfileDir: USER_DIR,
    activeScheduleId: queue.snapshot().schedule?.id,
    startupFailure,
    additionalData,
  })) {
    queue.checkSchedule();
  }
  void handleLaunchMedia(argv, workingDirectory, additionalData);
});
void app.whenReady().then(() => {
  initialLaunchMediaPromise = handleLaunchMedia(process.argv, process.cwd());
  createWindow();
  syncTrayState();
  if (!startupFailure) { queue.activateScheduling(); initialReconciliation = runReconciliation('check'); watchFolders.start(); syncTrayState(); }
  powerMonitor.on('resume', () => { if (!startupFailure) { queue.checkSchedule(); void runReconciliation('check'); } });
  powerMonitor.on('on-ac', () => { if (!startupFailure) queue.checkSchedule(); });
  powerMonitor.on('on-battery', () => { if (!startupFailure) queue.checkSchedule(); });
});
function haltAllWork(label: string, error: unknown) {
  watchFolders.dispose();
  queue.halt();
  queuePersistence.flush(false);
  reportMainError(label, error);
  send('queue-changed', queue.snapshot());
  for (const child of backendProcesses) void terminateTree(child);
}
app.on('before-quit', () => {
  forceQuitRequested = true;
  flushWindowState();
});
let quittingCleaned = false;
app.on('will-quit', event => {
  destroyTray();
  watchFolders.dispose();
  cancelAllOutputScans();
  void mediaStreamServer.close();
  queuePersistence.flush(false);
  queuePersistence.dispose();
  queue.dispose();
  if (quittingCleaned || backendProcesses.size === 0) return;
  event.preventDefault();
  quittingCleaned = true;
  const children = [...backendProcesses];
  void Promise.race([
    Promise.allSettled(children.map(child => terminateTree(child))),
    new Promise(resolve => setTimeout(resolve, 10000)),
  ]).finally(() => app.quit());
});
process.on('uncaughtException', error => haltAllWork('Exceção no processo principal', error));
process.on('unhandledRejection', error => haltAllWork('Rejeição no processo principal', error));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    destroyTray();
    watchFolders.dispose();
    cancelAllOutputScans();
    void mediaStreamServer.close();
    queuePersistence.flush(false);
    queuePersistence.dispose();
    queue.dispose();
    for (const child of backendProcesses) terminateTreeSync(child);
    app.exit(0);
  });
}
process.on('exit', () => { for (const child of backendProcesses) terminateTreeSync(child); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (!BrowserWindow.getAllWindows().length && ownInstance) createWindow(); });
handle('select-file', async filters => {
  const parsedFilters = parseDialogFilters(filters);
  const result = await dialog.showOpenDialog(mainWindow!, { properties: ['openFile'], filters: parsedFilters || mediaFilters });
  return result.canceled ? null : result.filePaths[0];
});
handle('select-files', async () => {
  const result = await dialog.showOpenDialog(mainWindow!, { properties: ['openFile', 'multiSelections'], filters: mediaFilters });
  return result.canceled ? [] : result.filePaths;
});
handle('select-folder', async () => { const result = await dialog.showOpenDialog(mainWindow!, { properties: ['openDirectory'] }); return result.canceled ? null : result.filePaths[0]; });
handle('media-from-paths', (paths, rawOptions) => collectMedia(paths, parseMediaFromPathsOptions(rawOptions)));
handle('consume-launch-media', async () => {
  await initialLaunchMediaPromise;
  rendererMediaReady = true;
  const out = pendingLaunchMedia;
  pendingLaunchMedia = [];
  return out;
});
handle('get-media-info', readMediaInfo);
handle('get-prefs', prefs); handle('save-prefs', savePrefs);
handle('get-watch-folders', () => watchFolders.snapshot());
handle('add-watch-folder', async raw => {
  const request = parseWatchFolderRequest(raw);
  const saved = prefs();
  const options = captureOutputPlan(parseOptions({
    ...saved.options, limits: saved.limits, ollama_model: saved.ollama_model, ollama_think: saved.ollama_think,
    ...request.options, input_path: request.folder,
    output_dir: request.options.output_dir || saved.options.output_dir || OUTPUT_DIR,
  }));
  if (options.project_snapshot) {
    options.project_snapshot = projectSnapshot(parseProjectLibrary(readJson(path.join(USER_DIR, 'projects.json'), { version: 1, projects: [] })), options.project_snapshot.id);
    if (options.project_snapshot.meeting_preset_id) options.meeting_preset = meetingSnapshot(parseVoiceLibrary(readJson(path.join(USER_DIR, 'voice_profiles.json'), { version: 1, people: [], presets: [] })), options.project_snapshot.meeting_preset_id);
  }
  return watchFolders.add(request, options);
});
handle('set-watch-folder-enabled', (id, enabled) => watchFolders.setEnabled(parseJobId(id), parseBoolean(enabled, 'enabled')));
handle('remove-watch-folder', id => watchFolders.remove(parseJobId(id)));
handle('get-history', () => historyItems(readJson(HISTORY_PATH, [])));
handle('clear-history', () => { idle(); writeJson(HISTORY_PATH, []); return true; });
handle('set-history-retention', rawRequest => {
  const { limit, applyNow } = parseHistoryRetentionRequest(rawRequest);
  if (applyNow) idle();
  savePrefs({ history_max_entries: limit });
  if (!applyNow) {
    const current = readJson(HISTORY_PATH, []);
    return { limit, removed: 0, total: Array.isArray(current) ? current.length : 0 };
  }
  let removed = 0;
  const updated = updateJson(HISTORY_PATH, [], raw => {
    if (!Array.isArray(raw)) throw new Error(`Histórico inválido: ${HISTORY_PATH}`);
    const kept = applyHistoryRetention(raw, limit);
    removed = Math.max(0, raw.length - kept.length);
    return kept;
  });
  return { limit, removed, total: Array.isArray(updated) ? updated.length : 0 };
});
handle('export-history', async rawPath => {
  let targetPath: string;
  if (rawPath !== undefined && rawPath !== null) {
    targetPath = parseAbsolutePath(rawPath, 'filePath');
  } else {
    const defaultName = `lauda-historico-${new Date().toISOString().slice(0, 10)}.json`;
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: 'Exportar histórico de trabalhos',
      defaultPath: path.join(defaultDocumentsDir(), defaultName),
      filters: [{ name: 'Arquivo JSON', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    targetPath = result.filePath;
  }
  const current = readJson(HISTORY_PATH, []);
  const retention = normalizeHistoryRetention(prefs().history_max_entries);
  const exported = writeHistoryExportFile(targetPath, current, retention);
  return { canceled: false, ...exported };
});
handle('preview-history-import', async rawPath => {
  let sourcePath: string;
  if (rawPath !== undefined && rawPath !== null) {
    sourcePath = parseAbsolutePath(rawPath, 'filePath');
  } else {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Selecionar histórico exportado',
      properties: ['openFile'],
      filters: [{ name: 'Arquivo JSON', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    sourcePath = result.filePaths[0];
  }
  const current = readJson(HISTORY_PATH, []);
  const retention = normalizeHistoryRetention(prefs().history_max_entries);
  return { canceled: false, preview: buildHistoryImportPreview(current, sourcePath, retention) };
});
handle('import-history', rawRequest => {
  idle();
  const { filePath, mode } = parseHistoryImportRequest(rawRequest);
  const parsed = readHistoryImportFile(filePath);
  const retention = normalizeHistoryRetention(prefs().history_max_entries);
  let plan = { nextEntries: [] as Record<string, any>[], added: 0, duplicates: 0, trimmed: 0 };
  updateJson(HISTORY_PATH, [], raw => {
    if (!Array.isArray(raw)) throw new Error(`Histórico inválido: ${HISTORY_PATH}`);
    plan = mergeOrReplaceHistory(raw, parsed.entries, mode, retention);
    return plan.nextEntries;
  });
  return summarizeHistoryImportResult(mode, parsed.entries.length, plan, retention);
});
handle('list-checkpoints', () => listCheckpoints(CHECKPOINTS_DIR, activeQueueSourcePaths()));
handle('preview-delete-checkpoints', rawKeys => previewDeleteCheckpoints(CHECKPOINTS_DIR, parseCheckpointKeys(rawKeys), activeQueueSourcePaths()));
handle('delete-checkpoints', rawKeys => {
  idle();
  return deleteCheckpoints(CHECKPOINTS_DIR, parseCheckpointKeys(rawKeys));
});
handle('get-hardware-info', options => info('hardware', options === undefined ? {} : parseOptions(options, true)));
handle('list-ollama-models', () => info('models'));
handle('list-model-catalog', options => info('model-catalog', options === undefined ? {} : parseOptions(options, true)));
async function scanOutputs(dir: unknown, rawOptions: unknown, grouped = false) {
  const targetDir = absolute(dir);
  scannedOutputDirs.add(targetDir);
  const options = parseOutputFilesOptions(rawOptions);
  const scanKey = options?.scanKey || '__default__';
  outputScans.get(scanKey)?.abort();
  const controller = new AbortController();
  outputScans.set(scanKey, controller);
  try {
    const files = await outputFilesAsync(targetDir, { signal: controller.signal, extensions: options?.extensions });
    if (!grouped) return files;
    const works = groupOutputWorks(files, historyItems(readJson(HISTORY_PATH, [])));
    return await hydrateWorkProjectsAsync(works, { signal: controller.signal });
  } catch (error: any) {
    if (error?.name === 'AbortError' || controller.signal.aborted) return [];
    throw error;
  } finally {
    if (outputScans.get(scanKey) === controller) outputScans.delete(scanKey);
  }
}
handle('get-output-files', (dir, options) => scanOutputs(dir, options));
handle('get-output-works', (dir, options) => scanOutputs(dir, options, true));
handle('cancel-output-files', rawKey => {
  const key = parseScanKey(rawKey) || '__default__';
  outputScans.get(key)?.abort();
  outputScans.delete(key);
});
handle('read-output-summary', (file, options) => readOutputSummaryAsync(absolute(file), parseOutputSummaryOptions(options)));
function collectKnownWorkRoots({ includeDefaultDir = true } = {}): string[] {
  const roots = new Set<string>(includeDefaultDir ? [OUTPUT_DIR] : []);
  const addRoot = (candidate: unknown) => {
    if (typeof candidate === 'string' && candidate.trim() && path.isAbsolute(candidate)) {
      roots.add(path.resolve(candidate));
    }
  };
  try { addRoot(prefs().options?.output_dir); } catch { /* ignore */ }
  for (const dir of scannedOutputDirs) addRoot(dir);
  try {
    for (const item of historyItems(readJson(HISTORY_PATH, []))) {
      addRoot(item.output_dir);
      if (typeof item.report_path === 'string' && path.isAbsolute(item.report_path)) addRoot(path.dirname(item.report_path));
      if (typeof item.transcript_path === 'string' && path.isAbsolute(item.transcript_path)) addRoot(path.dirname(item.transcript_path));
    }
  } catch { /* ignore */ }
  for (const item of queue.snapshot().items) {
    addRoot(item.options?.output_dir);
    if (item.outputs) {
      for (const outputPath of Object.values(item.outputs)) {
        if (typeof outputPath === 'string' && path.isAbsolute(outputPath)) addRoot(path.dirname(outputPath));
      }
    }
  }
  if (roots.size === 0) roots.add(OUTPUT_DIR);
  return [...roots];
}
function collectSearchRoots(): string[] {
  return collectKnownWorkRoots({ includeDefaultDir: process.env.LAUDA_TEST_HIDE !== '1' });
}
handle('read-audio-clip', raw => {
  const req = parseAudioClipRequest(raw);
  return extractAudioClip(req.dataPath, req.start, req.end, { isPackaged: app.isPackaged, resourcesPath: process.resourcesPath });
});
handle('read-voice-sample', async raw => {
  const sourcePath = parseVoiceSampleRequest(raw);
  try { return await extractVoiceSample(sourcePath, { isPackaged: app.isPackaged, resourcesPath: process.resourcesPath }); }
  catch (error) {
    // Arquivo ilegível é esperado aqui: o diálogo explica e o texto do ffmpeg fica só no log.
    logMainError(MAIN_LOG_PATH, 'Prévia da amostra de voz', error);
    return null;
  }
});
handle('open-media-stream', async raw => {
  const req = parseOpenMediaStreamRequest(raw);
  const knownRoots = collectKnownWorkRoots();
  if (req.artifactPath) {
    if (!isKnownWorkArtifactPath(req.artifactPath, knownRoots, req.dataPath)) {
      throw new Error('Acesso negado: o vídeo legendado não pertence a um trabalho conhecido.');
    }
    return mediaStreamServer.registerMedia(req.artifactPath);
  }
  const dataPath = req.dataPath!;
  if (!isKnownWorkDataPath(dataPath, knownRoots)) {
    throw new Error('Acesso negado: o arquivo não pertence a um trabalho conhecido.');
  }
  const mediaPath = await resolveMediaSourceForData(dataPath);
  if (!mediaPath) {
    return { ok: false, error: 'Arquivo de mídia original não encontrado no disco.' };
  }
  return mediaStreamServer.registerMedia(mediaPath);
});
handle('preview-delete-work', raw => {
  const req = parseWorkDeleteRequest(raw);
  const plan = buildWorkDeletePlan(req, collectKnownWorkRoots(), historyItems(readJson(HISTORY_PATH, [])));
  return {
    workId: plan.workId,
    title: plan.title,
    targetKind: plan.targetKind,
    trashPaths: plan.trashPaths,
    embeddedOriginal: plan.embeddedOriginal,
    externalOriginalPath: plan.externalOriginalPath,
  };
});
handle('delete-work', async raw => {
  const req = parseWorkDeleteRequest(raw);
  return executeWorkDelete(req, {
    knownRoots: collectKnownWorkRoots(),
    historyEntries: historyItems(readJson(HISTORY_PATH, [])),
    activeQueueItems: queue.snapshot().items,
    trashItem: targetPath => shell.trashItem(targetPath),
    unregisterMediaPath: targetPath => mediaStreamServer.unregisterPath(targetPath),
    updateHistory: updater => updateJson(HISTORY_PATH, [], updater),
    removeFromSearchIndex: async (dataPaths, outputDirs) => {
      const res = await info('search-remove', { data_paths: dataPaths, output_dirs: outputDirs });
      return typeof res?.removed === 'number' ? res.removed : 0;
    },
  });
});
handle('get-ask-history', raw => {
  const dataPath = parseMediaStreamRequest(raw);
  if (!isKnownWorkDataPath(dataPath, collectKnownWorkRoots())) {
    throw new Error('Selecione um trabalho conhecido.');
  }
  return readAskHistory(dataPath);
});
handle('clear-ask-history', raw => {
  const dataPath = parseMediaStreamRequest(raw);
  if (!isKnownWorkDataPath(dataPath, collectKnownWorkRoots())) {
    throw new Error('Selecione um trabalho conhecido.');
  }
  return clearAskHistory(dataPath);
});
handle('read-file', file => fs.promises.readFile(absolute(file), 'utf8'));
handle('open-path', async file => (await shell.openPath(absolute(file))) === '');
handle('reveal-path', file => shell.showItemInFolder(absolute(file)));
handle('get-queue', () => queue.snapshot());
handle('enqueue-jobs', (jobs: unknown) => {
  if (maintenance) throw new Error('Aguarde a operação em andamento.');
  if (!Array.isArray(jobs) || jobs.length === 0 || jobs.length > 1000) throw new Error('Fila inválida.');
  if (queue.snapshot().items.length + jobs.length > 10_000) throw new Error('A fila atingiu o limite máximo de itens.');
  const saved = prefs();
  const prepared = jobs.map(rawOption => {
    const cleanOption = parseOptions(rawOption, true);
    const options = { ...saved.options, limits: saved.limits, ollama_model: saved.ollama_model, ollama_think: saved.ollama_think, ...cleanOption };
    options.input_path = absolute(options.input_path); options.output_dir = absolute(options.output_dir || saved.options.output_dir || OUTPUT_DIR);
    // Plano explícito do pedido vence o das preferências; sem nenhum, migra os write_*.
    if (cleanOption.output_plan === undefined && (['write_txt', 'write_transcript', 'write_json', 'write_srt', 'write_vtt'] as const).some(key => key in cleanOption)) delete options.output_plan;
    return captureOutputPlan(parseOptions(options) as JobOptions);
  });
  return queue.enqueue(prepared);
});
handle('start-queue', () => { if (maintenance) throw new Error('Aguarde a operação em andamento.'); return queue.start(); });
handle('pause-queue', () => { if (schedulingEdit) throw new Error('Aguarde o agendamento terminar.'); return queue.pauseQueue(); });
handle('reorder-queue', ids => queue.reorderPending(parseReorderIds(ids)));
handle('cancel-queue-schedule', () => { if (schedulingEdit) throw new Error('Aguarde o agendamento terminar.'); return queue.cancelSchedule(); });
handle('get-schedule-reconciliation', () => scheduleReconciliation ?? initialReconciliation ?? runReconciliation('check'));
handle('reconcile-schedule', action => runReconciliation(parseScheduleReconcileAction(action)));
handle('schedule-queue', async (rawOptions: unknown) => {
  if (maintenance || schedulingEdit) throw new Error('Aguarde a operação em andamento.');
  const options = parseScheduleRequest(rawOptions);
  let schedule = queue.planSchedule(options.startsAt, options.launchWhenClosed, options.wakeComputer, options);
  schedulingEdit = true;
  try {
    if (schedule.launchWhenClosed) schedule = await windowsScheduler.register(schedule);
    try {
      const nextState = queue.setSchedule(schedule);
      void runReconciliation('check');
      return nextState;
    }
    catch (error) {
      if (schedule.taskName) {
        try { await windowsScheduler.remove(schedule.taskName); }
        catch (cleanup) { throw new Error(`Agendamento não confirmado: ${String(error)}. Também falhou a remoção da tarefa recém-criada: ${String(cleanup)}`); }
      }
      throw error;
    }
  } finally { schedulingEdit = false; queue.checkSchedule(); }
});
handle('pause-job', paused => { if (schedulingEdit) throw new Error('Aguarde o agendamento terminar.'); return queue.pause(parseBoolean(paused, 'paused')); }); handle('cancel-job', () => queue.cancel()); handle('stop-queue', () => { if (schedulingEdit) throw new Error('Aguarde o agendamento terminar.'); return queue.stop(); });
handle('remove-job', id => queue.remove(parseJobId(id))); handle('clear-finished', () => queue.clearFinished());
handle('update-job-speakers', (id, patch) => {
  const parsed = parseUpdateSpeakersPayload(id, patch);
  return queue.updateSpeakers(parsed.id, parsed.patch);
});
handle('video-editor-dirty', dirty => { videoEditorDirty = parseBoolean(dirty, 'dirty'); });
handle('confirm-close', allowClose => {
  if (!parseBoolean(allowClose, 'allowClose')) {
    forceQuitRequested = false;
    return;
  }
  if (maintenance || schedulingEdit) return;
  videoEditorDirty = false;
  forceQuitRequested = true;
  if (queue.busy) {
    quitAfterWork = true;
    queue.shutdown();
  } else {
    mainWindow?.close();
  }
});
handle('run-task', task);
handle('open-ollama-download', () => shell.openExternal('https://ollama.com/download'));
handle('get-voice-profiles', async () => (await info('voices')).library);
handle('get-projects', async () => (await info('projects')).library);
handle('get-summary-templates', async () => (await info('summary-templates')).library);
handle('global-search', async raw => {
  const req = parseGlobalSearchRequest(raw);
  const extraRoot = typeof req.output_dir === 'string' && req.output_dir ? [req.output_dir] : [];
  const roots = [...new Set([...collectSearchRoots(), ...extraRoot])];
  return info('search', { ...req, roots });
});
handle('get-topic-map', async raw => info('topic-map', parseTopicMapFilter(raw)));
const timelineWorkers = new Map<string, { cancel(): void }>();
handle('video-action', async raw => {
  const payload = parseVideoActionPayload(raw);
  if (payload.op === 'cancel-timeline') {
    const worker = timelineWorkers.get(String(payload.request_id));
    worker?.cancel();
    timelineWorkers.delete(String(payload.request_id));
    return { ok: true };
  }
  if (payload.op === 'timeline-data') {
    const id = String(payload.request_id);
    const dataPath = String(payload.data_path);
    if (!isKnownWorkDataPath(dataPath, collectKnownWorkRoots())) throw new Error('Selecione um trabalho conhecido.');
    if (timelineWorkers.has(id) || timelineWorkers.size >= 2) throw new Error('Aguarde a preparação da timeline.');
    // Reserve before awaiting filesystem IO so cancellation also covers source resolution.
    let cancelled = false;
    let worker: ReturnType<typeof startBackend> | undefined;
    const reservation = { cancel: () => { cancelled = true; worker?.control('cancel'); } };
    timelineWorkers.set(id, reservation);
    let timeout: NodeJS.Timeout | undefined;
    try {
      const mediaPath = await resolveMediaSourceForData(dataPath);
      if (cancelled) return { ok: false, cancelled: true };
      if (!mediaPath) throw new Error('Vídeo original indisponível.');
      let value: any;
      worker = startBackend('video', { ...payload, media_path: mediaPath }, event => { value = event; });
      timeout = setTimeout(() => worker?.control('cancel'), 610000);
      await worker.done;
      if (cancelled) return { ok: false, cancelled: true };
      if (!value || value.t === 'error') throw new Error(value?.message || 'A timeline não respondeu.');
      return value;
    } catch (error) {
      if (cancelled) return { ok: false, cancelled: true };
      throw error;
    } finally {
      clearTimeout(timeout);
      if (timelineWorkers.get(id) === reservation) timelineWorkers.delete(id);
    }
  }
  if (payload.op !== 'editor-frame') return info('video', payload);
  const dataPath = String(payload.data_path);
  if (!isKnownWorkDataPath(dataPath, collectKnownWorkRoots())) throw new Error('Selecione um trabalho conhecido.');
  const mediaPath = await resolveMediaSourceForData(dataPath);
  if (!mediaPath) throw new Error('Vídeo original indisponível.');
  return info('video', { ...payload, op: 'preview', media_path: mediaPath, render_frame: true });
});
handle('cancel-task', () => {
  if (taskWorker?.action === 'export-video-clip') return taskWorker.worker.requestCancel();
  if (taskWorker && (taskWorker.action === 'start-ollama' || taskWorker.action === 'install-model' || taskWorker.action === 'pull-model' || taskWorker.action === 'uninstall-model' || taskWorker.action === 'rename-job' || taskWorker.action === 'plan-migration' || taskWorker.action === 'map-topics' || taskWorker.action === 'ask-transcript' || taskWorker.action === 'regenerate-summary' || taskWorker.action === 'translate-subtitles')) {
    const activeWorker = taskWorker;
    activeWorker.cancelled = true;
    activeWorker.worker.requestCancel();
    const forceTimer = setTimeout(() => {
      if (taskWorker === activeWorker) void terminateTree(activeWorker.worker.process);
    }, 3000);
    forceTimer.unref();
    return true;
  }
  if (!taskWorker || !['benchmark', 'plan-migration'].includes(taskWorker.action)) return false;
  taskWorker.cancelled = true;
  void terminateTree(taskWorker.worker.process);
  return true;
});
handle('copy-text', (text: unknown) => { clipboard.writeText(parseCopyText(text)); });
handle('open-logs-folder', async () => { const folder = path.join(USER_DIR, 'logs'); fs.mkdirSync(folder, { recursive: true }); return (await shell.openPath(folder)) === ''; });
handle('get-logs', rawCursor => readLogsSnapshotAsync(path.join(USER_DIR, 'logs'), parseLogCursor(rawCursor)));
handle('export-log', async rawRequest => {
  const request = parseLogExportRequest(rawRequest);
  const result = await dialog.showSaveDialog({
    title: 'Exportar log para arquivo',
    defaultPath: logExportName(request.source),
    filters: [{ name: 'Registro de log', extensions: ['log'] }, { name: 'Arquivo de texto', extensions: ['txt'] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  await writeLogExportAsync(path.join(USER_DIR, 'logs'), result.filePath, request);
  return { canceled: false, filePath: result.filePath };
});
handle('export-project-dossier', async rawRequest => {
  const request = parseProjectDossierExportRequest(rawRequest);
  let projectName = request.projectId;
  try {
    const lib = parseProjectLibrary(readJson(path.join(USER_DIR, 'projects.json'), { version: 1, projects: [] }));
    const found = lib.projects.find(p => p.id === request.projectId);
    if (found?.name) projectName = found.name;
  } catch { /* fallback to id if projects.json unreadable */ }
  const safeSlug = projectName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'projeto';
  const defaultName = `dossie-${safeSlug}-${new Date().toISOString().slice(0, 10)}.${request.format}`;
  const filterByFmt: Record<'md' | 'docx' | 'pdf', { name: string; extensions: string[] }> = {
    md: { name: 'Documento Markdown', extensions: ['md'] },
    docx: { name: 'Documento Word', extensions: ['docx'] },
    pdf: { name: 'Documento PDF', extensions: ['pdf'] },
  };
  const extraRoot = request.outputDir ? [request.outputDir] : [];
  const query = {
    project_id: request.projectId,
    format: request.format,
    date_from: request.dateFrom || null,
    date_to: request.dateTo || null,
    roots: [...new Set([...collectSearchRoots(), ...extraRoot])],
  };
  let targetPath = request.filePath;
  if (!targetPath) {
    // Confere antes de pedir o destino, para não fazer escolher uma pasta à toa.
    const check = await info('project-dossier', { ...query, check_only: true });
    if (check?.empty) return { ok: true, empty: true, workCount: 0 };
    const saveOpts = {
      title: 'Exportar Dossiê do Projeto',
      defaultPath: path.join(defaultDocumentsDir(), defaultName),
      filters: [filterByFmt[request.format]],
    };
    const dialogResult = mainWindow ? await dialog.showSaveDialog(mainWindow, saveOpts) : await dialog.showSaveDialog(saveOpts);
    if (dialogResult.canceled || !dialogResult.filePath) {
      return { ok: true, canceled: true };
    }
    targetPath = dialogResult.filePath;
  }
  const res = await info('project-dossier', { ...query, target_path: targetPath });
  if (res?.empty) return { ok: true, empty: true, workCount: 0 };
  return {
    ok: Boolean(res?.ok),
    canceled: false,
    filePath: typeof res?.file_path === 'string' ? res.file_path : targetPath,
    format: request.format,
    projectId: typeof res?.project_id === 'string' ? res.project_id : request.projectId,
    projectName: typeof res?.project_name === 'string' ? res.project_name : projectName,
    workCount: typeof res?.work_count === 'number' ? res.work_count : 0,
    actionCount: typeof res?.action_count === 'number' ? res.action_count : 0,
    mentionCount: typeof res?.mention_count === 'number' ? res.mention_count : 0,
    message: typeof res?.message === 'string' ? res.message : undefined,
  };
});
}
