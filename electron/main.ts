import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { spawn, ChildProcess } from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { historyItems, mergePrefs, outputFiles } from './storage.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const USER_DIR = path.join(os.homedir(), '.lauda');
const PREFS_PATH = path.join(USER_DIR, 'ui.json');
const HISTORY_PATH = path.join(USER_DIR, 'history.json');
const OUTPUT_DIR = path.join(os.homedir(), 'Documents', 'Lauda-Transcrições');
const DEV_URL = process.env.VITE_DEV_SERVER_URL || (process.argv.includes('--dev') ? 'http://localhost:5173' : undefined);
let mainWindow: BrowserWindow | null = null;
let currentWorker: ChildProcess | null = null;

function getPythonPath(): string {
  for (const parts of [['Scripts', 'python.exe'], ['bin', 'python']]) {
    const binary = path.join(ROOT_DIR, '.venv', ...parts);
    if (fs.existsSync(binary)) return binary;
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}
function readJson(filePath: string, fallback: any): any {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }
  catch { return fallback; }
}
function prefs() {
  return mergePrefs({ theme: 'escuro', options: { output_dir: OUTPUT_DIR } }, readJson(PREFS_PATH, {}));
}
function savePrefs(patch: any): boolean {
  const next = mergePrefs(prefs(), patch);
  fs.mkdirSync(USER_DIR, { recursive: true });
  fs.writeFileSync(`${PREFS_PATH}.tmp`, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(`${PREFS_PATH}.tmp`, PREFS_PATH);
  return true;
}
function send(channel: string, value: any) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, value);
}
function pythonInfo(action: string): Promise<any> {
  return new Promise(resolve => {
    const proc = spawn(getPythonPath(), ['-m', 'lauda.electron_bridge', action], {
      cwd: ROOT_DIR, windowsHide: true, env: { ...process.env, PYTHONUTF8: '1' },
    });
    let output = '';
    let errors = '';
    const timer = setTimeout(() => {
      proc.kill();
      resolve({ error: 'O diagnóstico excedeu o tempo de espera.', models: [], available: false });
    }, 60000);
    proc.stdout.on('data', chunk => { output += chunk.toString('utf8'); });
    proc.stderr.on('data', chunk => { errors += chunk.toString('utf8'); });
    proc.on('error', err => { clearTimeout(timer); resolve({ error: err.message, models: [], available: false }); });
    proc.on('close', () => {
      clearTimeout(timer);
      try { resolve(JSON.parse(output.trim())); }
      catch { resolve({ error: errors.trim() || 'Resposta inválida do Python.', models: [], available: false }); }
    });
  });
}
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200, height: 800, minWidth: 960, minHeight: 640,
    title: 'Lauda Local', autoHideMenuBar: true, backgroundColor: '#0F1218',
    webPreferences: {
      preload: path.join(ROOT_DIR, 'dist/electron/preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', event => event.preventDefault());
  mainWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  if (DEV_URL) void mainWindow.loadURL(DEV_URL);
  else void mainWindow.loadFile(path.join(ROOT_DIR, 'dist/renderer/index.html'));
}
app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('before-quit', () => { currentWorker?.stdin?.write('cancel\n'); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

ipcMain.handle('select-file', async (_, filters) => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: filters || [{ name: 'Áudio e vídeo', extensions: ['mp4', 'mkv', 'avi', 'mov', 'webm', 'mp3', 'wav', 'm4a', 'flac', 'ogg'] }, { name: 'Todos', extensions: ['*'] }],
  });
  return result.canceled ? null : result.filePaths[0];
});
ipcMain.handle('select-folder', async () => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
  return result.canceled ? null : result.filePaths[0];
});
ipcMain.handle('get-prefs', () => prefs());
ipcMain.handle('save-prefs', (_, patch) => savePrefs(patch));
ipcMain.handle('get-history', () => historyItems(readJson(HISTORY_PATH, [])));
ipcMain.handle('clear-history', () => {
  fs.mkdirSync(USER_DIR, { recursive: true });
  fs.writeFileSync(HISTORY_PATH, '[]', 'utf8');
  return true;
});
ipcMain.handle('get-hardware-info', () => pythonInfo('hardware'));
ipcMain.handle('list-ollama-models', () => pythonInfo('models'));
ipcMain.handle('get-output-files', (_, dirPath) => outputFiles(dirPath));
ipcMain.handle('read-file', (_, filePath) => {
  try { return fs.readFileSync(filePath, 'utf8'); } catch { return ''; }
});
ipcMain.handle('open-path', async (_, targetPath) => targetPath ? (await shell.openPath(targetPath)) === '' : false);
ipcMain.handle('get-logs', () => {
  const read = (name: string) => {
    try { return fs.readFileSync(path.join(USER_DIR, 'logs', name), 'utf8'); } catch { return ''; }
  };
  return { appLog: read('lauda.log'), workerLog: read('lauda-worker.log') };
});
ipcMain.handle('cancel-job', () => new Promise<boolean>(resolve => {
  const worker = currentWorker;
  if (!worker) { resolve(false); return; }
  worker.once('close', () => resolve(true));
  worker.stdin?.write('cancel\n');
}));
ipcMain.handle('run-job', (_, options) => {
  if (currentWorker) return { success: false, error: 'Um trabalho já está em andamento.' };
  const saved = prefs();
  const jobOptions = {
    ...options, output_dir: options.output_dir || saved.options.output_dir,
    limits: saved.limits,
    ollama_model: saved.ollama_model || process.env.OLLAMA_MODEL || 'qwen3:14b',
  };
  if (saved.ollama_think) jobOptions.ollama_think = saved.ollama_think;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-job-'));
  const jobFile = path.join(tempDir, 'job.json');
  fs.writeFileSync(jobFile, JSON.stringify(jobOptions), 'utf8');
  const proc = spawn(getPythonPath(), ['-m', 'lauda.electron_bridge', 'run', jobFile], {
    cwd: ROOT_DIR, windowsHide: true,
    env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONUTF8: '1' },
  });
  currentWorker = proc;
  let terminalEvent = false;
  let errors = '';
  const lines = readline.createInterface({ input: proc.stdout });
  proc.stderr.on('data', chunk => { errors = (errors + chunk.toString('utf8')).slice(-8000); });
  lines.on('line', line => {
    try {
      const event = JSON.parse(line);
      if (event.t === 'progress') send('job-progress', event);
      else if (['done', 'error', 'cancelled'].includes(event.t)) {
        terminalEvent = true;
        if (event.t !== 'cancelled') send(`job-${event.t}`, event);
      }
    } catch { /* Bibliotecas nativas podem imprimir fora do protocolo. */ }
  });
  proc.on('error', err => {
    terminalEvent = true;
    send('job-error', { message: `Não foi possível iniciar o Python: ${err.message}` });
  });
  proc.on('close', code => {
    if (currentWorker === proc) currentWorker = null;
    lines.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (!terminalEvent) send('job-error', { message: errors.trim() || `Processo encerrado sem resultado (código ${code}).` });
  });
  savePrefs({ options: { output_dir: jobOptions.output_dir } });
  return { success: true };
});
