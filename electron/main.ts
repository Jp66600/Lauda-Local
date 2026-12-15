import { app, BrowserWindow, dialog, ipcMain, shell, nativeTheme, clipboard, powerMonitor } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { historyItems, mergePrefs, outputFiles } from './storage.js';
import { JobQueue } from './jobs.js';
import { WindowsQueueScheduler } from './windows-scheduler.js';
import type { JobOptions, Preferences, QueueItem, QueueStore, QueueSchedule, TaskAction, TaskResult, WorkerEvent } from './contracts.js';

const SOURCE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const APP_ROOT = app.isPackaged ? app.getAppPath() : SOURCE_ROOT;
const ROOT_DIR = app.isPackaged ? path.dirname(process.execPath) : SOURCE_ROOT;
const profileArgument = process.argv.find(arg => arg.startsWith('--lauda-profile-dir='))?.slice('--lauda-profile-dir='.length);
const USER_DIR = path.resolve(profileArgument || process.env.LAUDA_PROFILE_DIR || path.join(os.homedir(), '.lauda'));
const PREFS_PATH = path.join(USER_DIR, 'ui.json');
const QUEUE_PATH = path.join(USER_DIR, 'electron-queue.json');
const HISTORY_PATH = path.join(USER_DIR, 'history.json');
const OUTPUT_DIR = path.join(app.getPath('documents'), 'Lauda-Transcrições');
const DEV_URL = !app.isPackaged && process.argv.includes('--dev') ? 'http://localhost:5173' : undefined;
if (process.env.LAUDA_TEST_USER_DATA) app.setPath('userData', process.env.LAUDA_TEST_USER_DATA);
let mainWindow: BrowserWindow | null = null;
let maintenance = false;
let quitAfterWork = false;
let taskWorker: { worker: ReturnType<typeof startBackend>; action: TaskAction; cancelled: boolean } | null = null;
const migrationPlans = new Map<string, unknown>();
const DEFAULT_LIMITS = { cpu_percent: 60, ram_percent: 50, gpu_percent: 60, vram_percent: 80 };
const mediaSuffixes = new Set(['.wav','.mp3','.m4a','.aac','.flac','.ogg','.opus','.wma','.aiff','.mp4','.mkv','.webm','.mov','.avi','.m4v','.mpg','.mpeg','.wmv','.ts']);
const mediaFilters = [{ name: 'Áudio e vídeo', extensions: [...mediaSuffixes].map(ext => ext.slice(1)) }, { name: 'Todos', extensions: ['*'] }];
const windowsScheduler = new WindowsQueueScheduler(USER_DIR, process.execPath, [...(app.isPackaged ? [] : [APP_ROOT]), `--lauda-profile-dir=${USER_DIR}`], ROOT_DIR);
const queueFile = readJson(QUEUE_PATH, []);
const restoredQueue: QueueItem[] | QueueStore = Array.isArray(queueFile) || queueFile?.version === 2 ? queueFile : [];
let previousSchedule: QueueSchedule | null = !Array.isArray(restoredQueue) ? restoredQueue.schedule || null : null;
let schedulingEdit = false;
let backupLegacyQueue = Array.isArray(queueFile) && fs.existsSync(QUEUE_PATH);

function readJson(file: string, fallback: unknown): any { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(`${file}.tmp`, file);
}
function prefs(): Preferences {
  const saved = readJson(PREFS_PATH, {});
  return mergePrefs({ theme: 'auto', limits: DEFAULT_LIMITS, options: { output_dir: OUTPUT_DIR } }, saved && typeof saved === 'object' ? saved : {});
}
function savePrefs(patch: Partial<Preferences>) { writeJson(PREFS_PATH, mergePrefs(prefs(), patch)); return true; }
function send(channel: string, value: unknown) { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, value); }
function backendCommand(action: string, file?: string): [string, string[]] {
  const packaged = path.join(process.resourcesPath, 'backend', 'lauda-worker.exe');
  if (app.isPackaged) {
    if (!fs.existsSync(packaged)) throw new Error('O motor Python não está no pacote. Reinstale o Lauda completo.');
    return [packaged, ['--bridge', action, ...(file ? [file] : [])]];
  }
  const python = process.env.LAUDA_PYTHON || [path.join(ROOT_DIR, '.venv/Scripts/python.exe'), path.join(ROOT_DIR, '.venv/bin/python')].find(fs.existsSync) || (process.platform === 'win32' ? 'python' : 'python3');
  return [python, ['-m', 'lauda.electron_bridge', action, ...(file ? [file] : [])]];
}
function startBackend(action: string, payload: unknown, event: (value: any) => void) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-electron-'));
  const file = path.join(temporary, 'request.json');
  fs.writeFileSync(file, JSON.stringify(payload), 'utf8');
  let command: string, args: string[];
  try { [command, args] = backendCommand(action, file); }
  catch (error) { fs.rmSync(temporary, { recursive: true, force: true }); throw error; }
  const proc = spawn(command, args, {
    cwd: ROOT_DIR, windowsHide: true,
    env: { ...process.env, PYTHONUTF8: '1', PYTHONUNBUFFERED: '1', LAUDA_PROFILE_DIR: USER_DIR, LAUDA_LOG_DIR: path.join(USER_DIR, 'logs'),
      LAUDA_MODELS_DIR: process.env.LAUDA_MODELS_DIR || (app.isPackaged ? path.join(USER_DIR, 'models') : path.join(ROOT_DIR, 'models')) },
  });
  let errors = '';
  proc.stdout.setEncoding('utf8'); proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', chunk => { errors = (errors + chunk).slice(-8000); });
  proc.stdin.on('error', () => { /* O processo pode ter terminado antes do controle. */ });
  const lines = readline.createInterface({ input: proc.stdout });
  lines.on('line', line => { try { event(JSON.parse(line)); } catch { /* Saída nativa fora do protocolo. */ } });
  const done = new Promise<void>((resolve, reject) => {
    proc.once('error', error => { event({ t: 'error', message: `Não foi possível iniciar o motor: ${error.message}` }); });
    proc.once('close', code => {
      lines.close(); fs.rmSync(temporary, { recursive: true, force: true });
      if (code && code !== 0) reject(new Error(errors.trim() || `O motor encerrou com código ${code}.`));
      else resolve();
    });
  });
  return { control: (command: 'pause' | 'resume' | 'cancel') => { if (proc.stdin.writable) proc.stdin.write(`${command}\n`); }, done, process: proc };
}
const queue = new JobQueue((options, event) => startBackend('run', options, value => {
  event(value as WorkerEvent);
  if (value.t === 'done' && prefs().open_folder && value.result?.zip) void shell.openPath(path.dirname(value.result.zip));
}), state => {
  if (backupLegacyQueue) {
    fs.copyFileSync(QUEUE_PATH, path.join(USER_DIR, `electron-queue.v1-${Date.now()}.backup.json`));
    backupLegacyQueue = false;
  }
  writeJson(QUEUE_PATH, queue.persisted());
  if (previousSchedule?.taskName && previousSchedule.id !== state.schedule?.id) {
    void windowsScheduler.remove(previousSchedule.taskName).catch(error => send('queue-error', String(error)));
  }
  previousSchedule = state.schedule;
  send('queue-changed', state);
  if (quitAfterWork && !queue.busy) app.quit();
}, restoredQueue, { canStart: () => !maintenance && !schedulingEdit && !quitAfterWork });
function idle() { if (queue.busy || (queue.snapshot().running && !queue.snapshot().paused) || maintenance || schedulingEdit) throw new Error('Aguarde o trabalho ou a operação em andamento.'); }
function handle(channel: string, fn: (...args: any[]) => any) {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: any[]) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) throw new Error('Origem IPC não autorizada.');
    return fn(...args);
  });
}
function absolute(value: unknown): string { if (typeof value !== 'string' || !path.isAbsolute(value)) throw new Error('Caminho inválido.'); return path.resolve(value); }
function collectMedia(paths: string[]): string[] {
  const results = new Set<string>();
  function visit(entry: string, explicit = false) {
    const file = absolute(entry), stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) return;
    if (stat.isDirectory()) { for (const child of fs.readdirSync(file)) visit(path.join(file, child)); }
    else if (stat.isFile() && (explicit || mediaSuffixes.has(path.extname(file).toLowerCase()))) results.add(file);
  }
  for (const entry of paths) visit(entry, true);
  return [...results].sort();
}
async function info(action: string) {
  let value: any = null;
  const worker = startBackend(action, prefs().options, event => { value = event; });
  const timeout = setTimeout(() => worker.process.kill(), 60000);
  try { await worker.done; if (!value || value.t === 'error') throw new Error(value?.message || 'O motor não respondeu.'); return value; }
  finally { clearTimeout(timeout); }
}
async function task(action: TaskAction, payload: Record<string, unknown>): Promise<TaskResult> {
  idle();
  if (!['backfill','benchmark','pull-model','plan-migration','apply-migration'].includes(action)) throw new Error('Operação inválida.');
  maintenance = true;
  let result: TaskResult = { ok: false, error: 'A operação encerrou sem resultado.' };
  let received = false;
  let planToken: string | undefined;
  try {
    if (action === 'apply-migration') {
      planToken = String(payload.planToken || '');
      const plan = migrationPlans.get(planToken);
      if (!plan) throw new Error('Gere uma prévia nesta sessão antes de aplicar.');
      payload = { plan };
    }
    const worker = startBackend('task', { action, payload }, event => {
      if (event.t === 'task-progress') send('task-progress', { action, fraction: event.fraction ?? null, message: event.message });
      if (event.t === 'task-done') { result = event.result; received = true; }
      if (event.t === 'error') { result = { ok: false, error: event.message }; received = true; }
    });
    taskWorker = { worker, action, cancelled: false };
    const deadline = setTimeout(() => worker.process.kill(), 2 * 60 * 60 * 1000);
    try { await worker.done; } finally { clearTimeout(deadline); }
    if (action === 'plan-migration' && result.plan) {
      migrationPlans.clear();
      const token = randomUUID(); migrationPlans.set(token, result.plan);
      const { plan: _privatePlan, ...publicResult } = result;
      return { ...publicResult, planToken: token };
    }
    if (planToken) migrationPlans.delete(planToken);
    return result;
  } catch (error) { return taskWorker?.cancelled ? { ok: false, cancelled: true, message: 'Operação cancelada.' } : received ? result : { ok: false, error: String(error) }; }
  finally { taskWorker = null; maintenance = false; send('task-progress', null); queue.checkSchedule(); }
}
function createWindow() {
  mainWindow = new BrowserWindow({ width: 1280, height: 860, minWidth: 960, minHeight: 680, title: 'Lauda Local', autoHideMenuBar: true,
    icon: path.join(APP_ROOT, 'assets', 'lauda.ico'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0F1218' : '#F4F6FA',
    webPreferences: { preload: path.join(APP_ROOT, 'dist/electron/preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', event => event.preventDefault());
  mainWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  mainWindow.on('close', event => {
    if (maintenance || schedulingEdit) { event.preventDefault(); dialog.showMessageBoxSync(mainWindow!, { type: 'info', message: 'Aguarde a operação em andamento antes de fechar o Lauda.' }); return; }
    if (queue.busy && !quitAfterWork) {
      event.preventDefault();
      const answer = dialog.showMessageBoxSync(mainWindow!, { type: 'question', message: 'Há um arquivo em processamento.', detail: 'Fechar cancela o arquivo atual. A fila e os pontos de retomada serão preservados.', buttons: ['Continuar trabalhando', 'Cancelar e fechar'], defaultId: 0, cancelId: 0 });
      if (answer === 1) { quitAfterWork = true; queue.shutdown(); }
    }
  });
  if (DEV_URL) void mainWindow.loadURL(DEV_URL); else void mainWindow.loadFile(path.join(APP_ROOT, 'dist/renderer/index.html'));
}
const ownInstance = app.requestSingleInstanceLock();
if (!ownInstance) app.quit();
else {
  app.on('second-instance', (_event, argv) => {
    mainWindow?.restore(); mainWindow?.show(); mainWindow?.focus();
    const token = argv.find(arg => arg.startsWith('--run-scheduled-queue='))?.split('=')[1];
    if (token && queue.snapshot().schedule?.id === token) queue.checkSchedule();
  });
  void app.whenReady().then(() => { createWindow(); queue.activateScheduling(); powerMonitor.on('resume', () => queue.checkSchedule()); });
}
app.on('will-quit', () => queue.dispose());
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (!BrowserWindow.getAllWindows().length && ownInstance) createWindow(); });
handle('select-file', async filters => {
  const result = await dialog.showOpenDialog(mainWindow!, { properties: ['openFile'], filters: filters || mediaFilters });
  return result.canceled ? null : result.filePaths[0];
});
handle('select-files', async () => {
  const result = await dialog.showOpenDialog(mainWindow!, { properties: ['openFile', 'multiSelections'], filters: mediaFilters });
  return result.canceled ? [] : result.filePaths;
});
handle('select-folder', async () => { const result = await dialog.showOpenDialog(mainWindow!, { properties: ['openDirectory'] }); return result.canceled ? null : result.filePaths[0]; });
handle('media-from-paths', collectMedia);
handle('get-prefs', prefs); handle('save-prefs', savePrefs);
handle('get-history', () => historyItems(readJson(HISTORY_PATH, [])));
handle('clear-history', () => { idle(); writeJson(HISTORY_PATH, []); return true; });
handle('get-hardware-info', () => info('hardware')); handle('list-ollama-models', () => info('models'));
handle('get-output-files', dir => outputFiles(absolute(dir)));
handle('read-file', file => fs.readFileSync(absolute(file), 'utf8'));
handle('open-path', async file => (await shell.openPath(absolute(file))) === '');
handle('reveal-path', file => shell.showItemInFolder(absolute(file)));
handle('get-queue', () => queue.snapshot());
handle('enqueue-jobs', (jobs: JobOptions[]) => {
  if (maintenance) throw new Error('Aguarde a operação em andamento.');
  if (!Array.isArray(jobs) || jobs.length > 1000) throw new Error('Fila inválida.');
  const saved = prefs();
  const prepared = jobs.map(option => {
    const options = { ...saved.options, limits: saved.limits, ollama_model: saved.ollama_model, ollama_think: saved.ollama_think, ...option };
    delete (options as any).hf_token;
    options.input_path = absolute(options.input_path); options.output_dir = absolute(options.output_dir || saved.options.output_dir || OUTPUT_DIR);
    return options as JobOptions;
  });
  return queue.enqueue(prepared);
});
handle('start-queue', () => { if (maintenance) throw new Error('Aguarde a operação em andamento.'); return queue.start(); });
handle('pause-queue', () => { if (schedulingEdit) throw new Error('Aguarde o agendamento terminar.'); return queue.pauseQueue(); });
handle('reorder-queue', ids => queue.reorderPending(ids));
handle('cancel-queue-schedule', () => { if (schedulingEdit) throw new Error('Aguarde o agendamento terminar.'); return queue.cancelSchedule(); });
handle('schedule-queue', async (options: { startsAt: string; launchWhenClosed: boolean; wakeComputer: boolean }) => {
  if (maintenance || schedulingEdit) throw new Error('Aguarde a operação em andamento.');
  let schedule = queue.planSchedule(options.startsAt, Boolean(options.launchWhenClosed), Boolean(options.wakeComputer));
  schedulingEdit = true;
  try {
    if (schedule.launchWhenClosed) schedule = await windowsScheduler.register(schedule);
    try { return queue.setSchedule(schedule); }
    catch (error) { if (schedule.taskName) await windowsScheduler.remove(schedule.taskName); throw error; }
  } finally { schedulingEdit = false; queue.checkSchedule(); }
});
handle('pause-job', paused => { if (schedulingEdit) throw new Error('Aguarde o agendamento terminar.'); return queue.pause(Boolean(paused)); }); handle('cancel-job', () => queue.cancel()); handle('stop-queue', () => { if (schedulingEdit) throw new Error('Aguarde o agendamento terminar.'); return queue.stop(); });
handle('remove-job', id => queue.remove(String(id))); handle('clear-finished', () => queue.clearFinished());
handle('run-task', task);
handle('cancel-task', () => {
  if (!taskWorker || !['pull-model', 'benchmark', 'plan-migration'].includes(taskWorker.action)) return false;
  taskWorker.cancelled = true;
  const child = taskWorker.worker.process;
  if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/F', '/T', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' });
  else child.kill();
  return true;
});
handle('copy-text', (text: unknown) => { if (typeof text !== 'string') throw new Error('Texto inválido.'); clipboard.writeText(text); });
handle('open-logs-folder', async () => { const folder = path.join(USER_DIR, 'logs'); fs.mkdirSync(folder, { recursive: true }); return (await shell.openPath(folder)) === ''; });
handle('get-logs', () => {
  const read = (name: string) => { try { return fs.readFileSync(path.join(USER_DIR, 'logs', name), 'utf8').slice(-2_000_000); } catch { return ''; } };
  return { appLog: read('lauda.log'), workerLog: read('lauda-worker.log') };
});
