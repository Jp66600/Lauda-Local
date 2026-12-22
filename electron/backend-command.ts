import fs from 'node:fs';
import path from 'node:path';

export interface BackendCommandOptions {
  isPackaged: boolean;
  resourcesPath: string;
  rootDir: string;
  action: string;
  file?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  existsSync?: (target: string) => boolean;
}

export interface BackendEnvOptions {
  isPackaged: boolean;
  resourcesPath: string;
  appRoot: string;
  userDir: string;
  rootDir: string;
  parentPid: number;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  existsSync?: (target: string) => boolean;
}

export function resolveBackendCommand(opts: BackendCommandOptions): [string, string[]] {
  const platform = opts.platform ?? process.platform;
  const existsSync = opts.existsSync ?? fs.existsSync;
  const env = opts.env ?? process.env;
  if (opts.isPackaged) {
    const exeName = platform === 'win32' ? 'lauda-worker.exe' : 'lauda-worker';
    const packaged = path.join(opts.resourcesPath, 'backend', exeName);
    if (!existsSync(packaged)) {
      throw new Error('O motor Python não está no pacote. Reinstale o Lauda completo.');
    }
    return [packaged, ['--bridge', opts.action, ...(opts.file ? [opts.file] : [])]];
  }
  const python =
    env.LAUDA_PYTHON ||
    [path.join(opts.rootDir, '.venv/Scripts/python.exe'), path.join(opts.rootDir, '.venv/bin/python')].find(existsSync) ||
    (platform === 'win32' ? 'python' : 'python3');
  return [python, ['-m', 'lauda.electron_bridge', opts.action, ...(opts.file ? [opts.file] : [])]];
}

export function resolveBackendEnv(opts: BackendEnvOptions): NodeJS.ProcessEnv {
  const platform = opts.platform ?? process.platform;
  const existsSync = opts.existsSync ?? fs.existsSync;
  const env = opts.env ?? process.env;
  const exe = (name: string) => (platform === 'win32' ? `${name}.exe` : name);
  const next: NodeJS.ProcessEnv = {
    ...env,
    PYTHONUTF8: '1',
    PYTHONUNBUFFERED: '1',
    LAUDA_PARENT_PID: String(opts.parentPid),
    LAUDA_PROFILE_DIR: opts.userDir,
    LAUDA_LOG_DIR: path.join(opts.userDir, 'logs'),
    LAUDA_APP_ROOT: opts.appRoot,
    LAUDA_MODELS_DIR: env.LAUDA_MODELS_DIR || (opts.isPackaged ? path.join(opts.userDir, 'models') : path.join(opts.rootDir, 'models')),
  };
  if (opts.isPackaged) {
    if (!next.LAUDA_FFMPEG) {
      const ffmpeg = [
        path.join(opts.resourcesPath, 'ffmpeg', exe('ffmpeg')),
        path.join(opts.resourcesPath, 'backend', '_internal', exe('ffmpeg')),
      ].find(existsSync);
      if (ffmpeg) next.LAUDA_FFMPEG = ffmpeg;
    }
    if (!next.LAUDA_WHISPER_CPP) {
      const vulkan = path.join(opts.resourcesPath, 'whisper.cpp', exe('whisper-cli'));
      if (existsSync(vulkan)) next.LAUDA_WHISPER_CPP = vulkan;
    }
    if (!next.LAUDA_FFPROBE) {
      const ffprobe = [
        path.join(opts.resourcesPath, 'ffmpeg', exe('ffprobe')),
        path.join(opts.resourcesPath, 'backend', '_internal', exe('ffprobe')),
      ].find(existsSync);
      if (ffprobe) next.LAUDA_FFPROBE = ffprobe;
    }
  }
  return next;
}
