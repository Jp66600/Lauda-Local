import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { AudioClipResult } from './contracts.js';
import { VOICE_SAMPLE_SECONDS } from './voice-sample.js';

export const MAX_AUDIO_CLIP_SECONDS = 300;
const MAX_CLIP_BYTES = 32 * 1024 * 1024;
const CLIP_TIMEOUT_MS = 20_000;

export interface LocateFfmpegOptions {
  isPackaged?: boolean;
  resourcesPath?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  existsSync?: (target: string) => boolean;
}

function exeName(name: string, platform: NodeJS.Platform): string {
  return platform === 'win32' ? `${name}.exe` : name;
}

function expandWinEnv(template: string, env: NodeJS.ProcessEnv): string {
  return template.replace(/%([^%]+)%/g, (_m, key) => env[key] || '');
}

export function locateFfmpeg(options: LocateFfmpegOptions = {}): string | null {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const existsSync = options.existsSync ?? fs.existsSync;
  const bin = exeName('ffmpeg', platform);

  const override = env.LAUDA_FFMPEG?.trim();
  if (override && existsSync(override)) return override;

  if (options.isPackaged && options.resourcesPath) {
    const packaged = [
      path.join(options.resourcesPath, 'ffmpeg', bin),
      path.join(options.resourcesPath, 'backend', '_internal', bin),
    ].find(existsSync);
    if (packaged) return packaged;
  }

  const pathVar = env.PATH || env.Path || '';
  for (const dir of pathVar.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, bin);
    if (existsSync(candidate)) return candidate;
  }

  const candidates =
    platform === 'win32'
      ? [
          'C:\\ffmpeg\\bin',
          'C:\\Program Files\\ffmpeg\\bin',
          'C:\\ProgramData\\chocolatey\\bin',
          expandWinEnv('%LOCALAPPDATA%\\Microsoft\\WinGet\\Links', env),
          expandWinEnv('%USERPROFILE%\\scoop\\shims', env),
        ]
      : ['/usr/bin', '/usr/local/bin', '/opt/homebrew/bin', '/snap/bin'];

  for (const dir of candidates) {
    if (!dir) continue;
    const candidate = path.join(dir, bin);
    if (existsSync(candidate)) return candidate;
  }

  if (platform === 'win32') {
    const wingetPkgs = expandWinEnv('%LOCALAPPDATA%\\Microsoft\\WinGet\\Packages', env);
    if (wingetPkgs && existsSync(wingetPkgs)) {
      try {
        for (const pkg of fs.readdirSync(wingetPkgs)) {
          if (!/ffmpeg/i.test(pkg)) continue;
          const pkgDir = path.join(wingetPkgs, pkg);
          for (const sub of fs.readdirSync(pkgDir)) {
            const candidate = path.join(pkgDir, sub, 'bin', bin);
            if (existsSync(candidate)) return candidate;
          }
        }
      } catch {
        // Ignora pastas sem permissão.
      }
    }
  }
  return null;
}

export async function resolveMediaSourceForData(dataPath: string): Promise<string | null> {
  const raw = await fs.promises.readFile(dataPath, 'utf8');
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object') return null;
  const candidates = [parsed.outputs?.original, parsed.source?.path].filter(
    (item): item is string => typeof item === 'string' && item.trim().length > 0 && path.isAbsolute(item),
  );
  for (const candidate of candidates) {
    try {
      const stat = await fs.promises.lstat(candidate);
      if (!stat.isSymbolicLink() && stat.isFile()) return path.resolve(candidate);
    } catch {
      // Tenta o próximo candidato.
    }
  }
  return null;
}

export function slicePcmWav(wavBuffer: Buffer, startSeconds: number, endSeconds: number): Buffer | null {
  if (wavBuffer.length < 44) return null;
  if (wavBuffer.toString('ascii', 0, 4) !== 'RIFF' || wavBuffer.toString('ascii', 8, 12) !== 'WAVE') {
    return null;
  }
  let offset = 12;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let blockAlign = 0;
  let bitsPerSample = 0;
  let dataStart = -1;
  let dataSize = 0;

  while (offset + 8 <= wavBuffer.length) {
    const chunkId = wavBuffer.toString('ascii', offset, offset + 4);
    const chunkSize = wavBuffer.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    const bodyEnd = Math.min(wavBuffer.length, bodyStart + chunkSize);
    if (chunkId === 'fmt ' && chunkSize >= 16 && bodyStart + 16 <= wavBuffer.length) {
      audioFormat = wavBuffer.readUInt16LE(bodyStart);
      channels = wavBuffer.readUInt16LE(bodyStart + 2);
      sampleRate = wavBuffer.readUInt32LE(bodyStart + 4);
      blockAlign = wavBuffer.readUInt16LE(bodyStart + 12);
      bitsPerSample = wavBuffer.readUInt16LE(bodyStart + 14);
    } else if (chunkId === 'data') {
      dataStart = bodyStart;
      dataSize = Math.max(0, bodyEnd - bodyStart);
      break;
    }
    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (audioFormat !== 1 || channels <= 0 || sampleRate <= 0 || blockAlign <= 0 || bitsPerSample <= 0 || dataStart < 0) {
    return null;
  }

  const totalFrames = Math.floor(dataSize / blockAlign);
  const startFrame = Math.max(0, Math.min(totalFrames, Math.floor(startSeconds * sampleRate)));
  const endFrame = Math.max(startFrame, Math.min(totalFrames, Math.ceil(endSeconds * sampleRate)));
  const sliceBytes = (endFrame - startFrame) * blockAlign;
  if (sliceBytes <= 0) return null;

  const byteRate = sampleRate * blockAlign;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + sliceBytes, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(sliceBytes, 40);

  const sliceStart = dataStart + startFrame * blockAlign;
  const sliceEnd = sliceStart + sliceBytes;
  return Buffer.concat([header, wavBuffer.subarray(sliceStart, sliceEnd)]);
}

function runFfmpegClip(ffmpegBin: string, mediaPath: string, start: number, duration: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const args = [
      '-hide_banner',
      '-nostdin',
      '-loglevel', 'error',
      '-ss', start.toFixed(3),
      '-i', mediaPath,
      '-t', duration.toFixed(3),
      '-vn', '-sn', '-dn',
      '-ac', '1',
      '-ar', '22050',
      '-acodec', 'pcm_s16le',
      '-f', 'wav',
      'pipe:1',
    ];
    const proc = spawn(ffmpegBin, args, { windowsHide: true });
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      proc.kill();
      reject(new Error('Tempo limite excedido ao extrair trecho de áudio.'));
    }, CLIP_TIMEOUT_MS);

    proc.stdout.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_CLIP_BYTES) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          proc.kill();
          reject(new Error('O trecho de áudio excedeu o limite de memória do player.'));
        }
        return;
      }
      chunks.push(chunk);
    });
    proc.stderr.on('data', (chunk: Buffer | string) => {
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    proc.once('error', error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    proc.once('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const output = Buffer.concat(chunks);
      if (code !== 0 || output.length <= 44) {
        reject(new Error(stderr.trim() || 'Não foi possível extrair o trecho de áudio selecionado.'));
        return;
      }
      resolve(output);
    });
  });
}

export async function extractAudioClip(
  dataPath: string,
  start: number,
  end: number,
  options: LocateFfmpegOptions = {},
): Promise<AudioClipResult> {
  if (!dataPath.toLowerCase().endsWith('.data.json')) {
    throw new Error('Caminho inválido: esperado arquivo .data.json.');
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
    throw new Error('Intervalo de tempo inválido para reprodução.');
  }
  const duration = Math.min(MAX_AUDIO_CLIP_SECONDS, end - start);
  const mediaPath = await resolveMediaSourceForData(dataPath);
  if (!mediaPath) {
    throw new Error('Arquivo de mídia original não encontrado no disco.');
  }
  return clipFromMedia(mediaPath, start, duration, options);
}

/** Prévia da amostra de voz: só o trecho inicial que o aprendizado usa, sem gravar nada em disco. */
export async function extractVoiceSample(sourcePath: string, options: LocateFfmpegOptions = {}): Promise<AudioClipResult> {
  const stat = await fs.promises.lstat(sourcePath).catch(() => null);
  if (!stat?.isFile()) throw new Error('Arquivo da amostra não encontrado.');
  return clipFromMedia(path.resolve(sourcePath), 0, VOICE_SAMPLE_SECONDS, options);
}

async function clipFromMedia(mediaPath: string, start: number, duration: number, options: LocateFfmpegOptions): Promise<AudioClipResult> {
  const clampedEnd = start + duration;
  const ffmpegBin = locateFfmpeg(options);
  let wavBuffer: Buffer | null = null;
  if (ffmpegBin) {
    wavBuffer = await runFfmpegClip(ffmpegBin, mediaPath, start, duration);
  } else if (mediaPath.toLowerCase().endsWith('.wav')) {
    const raw = await fs.promises.readFile(mediaPath);
    wavBuffer = slicePcmWav(raw, start, clampedEnd);
  }

  if (!wavBuffer || wavBuffer.length <= 44) {
    throw new Error(
      ffmpegBin
        ? 'O trecho selecionado não produziu áudio reproduzível.'
        : 'ffmpeg não encontrado para extrair o trecho de áudio.',
    );
  }

  return {
    ok: true,
    mimeType: 'audio/wav',
    bytes: new Uint8Array(wavBuffer),
    start,
    end: clampedEnd,
    duration,
    mediaPath,
  };
}
