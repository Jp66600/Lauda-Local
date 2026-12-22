import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Socket } from 'node:net';
import { withoutLanguageSuffix } from './subtitle-translation.js';
import type { MediaStreamResult } from './contracts.js';

export const MEDIA_MIME_TYPES: Record<string, string> = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.wma': 'audio/x-ms-wma',
  '.aiff': 'audio/aiff',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg',
  '.wmv': 'video/x-ms-wmv',
  '.ts': 'video/mp2t',
};

const VIDEO_EXTENSIONS = new Set(['.mp4', '.m4v', '.mkv', '.webm', '.mov', '.avi', '.mpg', '.mpeg', '.wmv', '.ts']);
const MAX_REGISTERED_MEDIA = 256;

interface RegisteredMedia {
  id: string;
  filePath: string;
  mimeType: string;
  isVideo: boolean;
  fileName: string;
}

export function isVideoMediaPath(filePath: string): boolean {
  return VIDEO_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function normalizeForComparison(target: string): string {
  const resolved = path.resolve(target);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function safeRealpath(target: string): string | null {
  try {
    return fs.realpathSync(target);
  } catch {
    return null;
  }
}

export function isPathInsideDir(targetPath: string, rootDir: string): boolean {
  if (!targetPath || !rootDir || !path.isAbsolute(targetPath) || !path.isAbsolute(rootDir)) return false;
  const realRoot = safeRealpath(rootDir);
  const realTarget = safeRealpath(targetPath);
  if (!realRoot || !realTarget) return false;
  const normalizedRoot = normalizeForComparison(realRoot);
  const normalizedTarget = normalizeForComparison(realTarget);
  const rel = path.relative(normalizedRoot, normalizedTarget);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function outputWorkKeyNormalized(filePath: string): string {
  const dir = path.dirname(filePath);
  const baseDirName = path.basename(dir);
  const parent = baseDirName === '.arquivos' || baseDirName === '.lauda' ? path.dirname(dir) : dir;
  const stem = path
    .basename(filePath)
    .replace(/(?:\.(?:report|transcript|falas|dados|data|legendado))?\.(?:txt|srt|vtt|json|docx|pdf|md|csv|mp4|mkv|zip)$/i, '');
  return normalizeForComparison(path.join(parent, stem));
}

export function isKnownWorkDataPath(dataPath: string, knownRoots: Iterable<string>): boolean {
  if (!dataPath || !path.isAbsolute(dataPath) || !dataPath.toLowerCase().endsWith('.data.json')) {
    return false;
  }
  try {
    const stat = fs.lstatSync(dataPath);
    if (stat.isSymbolicLink() || !stat.isFile()) return false;
  } catch {
    return false;
  }
  for (const root of knownRoots) {
    if (isPathInsideDir(dataPath, root)) return true;
  }
  return false;
}

export function isKnownWorkArtifactPath(
  artifactPath: string,
  knownRoots: Iterable<string>,
  dataPath?: string,
): boolean {
  if (!artifactPath || !path.isAbsolute(artifactPath) || !/\.legendado\.(mp4|mkv)$/i.test(artifactPath)) {
    return false;
  }
  try {
    const stat = fs.lstatSync(artifactPath);
    if (stat.isSymbolicLink() || !stat.isFile()) return false;
  } catch {
    return false;
  }
  if (dataPath) {
    if (!isKnownWorkDataPath(dataPath, knownRoots)) return false;
    const dataDir = path.dirname(dataPath);
    const metaName = path.basename(dataDir).toLowerCase();
    const workDir = metaName === '.lauda' || metaName === '.arquivos' ? path.dirname(dataDir) : dataDir;
    if (!isPathInsideDir(artifactPath, workDir)) return false;
    if (metaName !== '.lauda') {
      const artifactKey = outputWorkKeyNormalized(artifactPath);
      const workKey = outputWorkKeyNormalized(dataPath);
      return artifactKey === workKey || withoutLanguageSuffix(artifactKey) === workKey;
    }
    return true;
  }
  for (const root of knownRoots) {
    if (isPathInsideDir(artifactPath, root)) return true;
  }
  return false;
}

export type ParsedByteRange = { start: number; end: number } | 'invalid';

export function parseRangeHeader(headerValue: string, totalSize: number): ParsedByteRange | null {
  const trimmed = headerValue.trim();
  if (!trimmed) return null;
  if (totalSize <= 0) return 'invalid';
  const match = /^bytes=(\d*)-(\d*)$/i.exec(trimmed);
  if (!match) return 'invalid';
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return 'invalid';

  if (!rawStart) {
    const suffixLength = Number(rawEnd);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return 'invalid';
    const start = Math.max(0, totalSize - suffixLength);
    return { start, end: totalSize - 1 };
  }

  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) return 'invalid';

  if (!rawEnd) {
    return { start, end: totalSize - 1 };
  }

  const requestedEnd = Number(rawEnd);
  if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) return 'invalid';
  return { start, end: Math.min(totalSize - 1, requestedEnd) };
}

function timingSafeTokenEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export class MediaStreamServer {
  readonly token: string;
  private server: http.Server | null = null;
  private port: number | null = null;
  private startPromise: Promise<number> | null = null;
  private readonly sockets = new Set<Socket>();
  private readonly mediaById = new Map<string, RegisteredMedia>();
  private readonly idByPath = new Map<string, string>();

  constructor(token = crypto.randomBytes(32).toString('hex')) {
    this.token = token;
  }

  async start(): Promise<number> {
    if (this.port !== null) return this.port;
    if (this.startPromise) return this.startPromise;

    this.startPromise = new Promise<number>((resolve, reject) => {
      const server = http.createServer((req, res) => {
        void this.handleRequest(req, res);
      });
      server.on('connection', socket => {
        this.sockets.add(socket);
        socket.once('close', () => this.sockets.delete(socket));
      });
      server.once('error', error => {
        this.startPromise = null;
        reject(error);
      });
      server.listen(0, '127.0.0.1', () => {
        const address = server.address() as AddressInfo | null;
        if (!address || typeof address.port !== 'number') {
          reject(new Error('Falha ao abrir porta local de mídia.'));
          return;
        }
        this.server = server;
        this.port = address.port;
        resolve(address.port);
      });
    });

    return this.startPromise;
  }

  async registerMedia(filePath: string): Promise<MediaStreamResult> {
    if (!filePath || !path.isAbsolute(filePath)) {
      throw new Error('Caminho de mídia inválido.');
    }
    const lstat = await fs.promises.lstat(filePath);
    if (lstat.isSymbolicLink() || !lstat.isFile()) {
      throw new Error('Acesso negado: o arquivo de mídia não é um arquivo regular.');
    }
    const realPath = await fs.promises.realpath(filePath);
    const ext = path.extname(realPath).toLowerCase();
    const mimeType = MEDIA_MIME_TYPES[ext];
    if (!mimeType) {
      throw new Error(`Formato de mídia não suportado para streaming local (${ext || 'desconhecido'}).`);
    }

    const port = await this.start();
    const pathKey = normalizeForComparison(realPath);
    let mediaId = this.idByPath.get(pathKey);
    if (!mediaId || !this.mediaById.has(mediaId)) {
      mediaId = crypto.randomBytes(16).toString('hex');
      const entry: RegisteredMedia = {
        id: mediaId,
        filePath: realPath,
        mimeType,
        isVideo: isVideoMediaPath(realPath),
        fileName: path.basename(realPath),
      };
      if (this.mediaById.size >= MAX_REGISTERED_MEDIA) {
        const oldestKey = this.mediaById.keys().next().value;
        if (oldestKey) {
          const oldEntry = this.mediaById.get(oldestKey);
          if (oldEntry) this.idByPath.delete(normalizeForComparison(oldEntry.filePath));
          this.mediaById.delete(oldestKey);
        }
      }
      this.mediaById.set(mediaId, entry);
      this.idByPath.set(pathKey, mediaId);
    }

    const entry = this.mediaById.get(mediaId)!;
    return {
      ok: true,
      url: `http://127.0.0.1:${port}/media/${entry.id}?token=${this.token}`,
      mimeType: entry.mimeType,
      isVideo: entry.isVideo,
      fileName: entry.fileName,
      mediaPath: entry.filePath,
    };
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    let url: URL;
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    const headerToken = typeof req.headers['x-lauda-token'] === 'string' ? req.headers['x-lauda-token'] : '';
    const queryToken = url.searchParams.get('token') || '';
    const suppliedToken = headerToken || queryToken;
    if (!suppliedToken || !timingSafeTokenEqual(suppliedToken, this.token)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    const match = /^\/media\/([a-f0-9]{16,64})$/i.exec(url.pathname);
    if (!match) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const entry = this.mediaById.get(match[1].toLowerCase()) ?? this.mediaById.get(match[1]);
    if (!entry) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    let stat: fs.Stats;
    try {
      const lstat = await fs.promises.lstat(entry.filePath);
      if (lstat.isSymbolicLink() || !lstat.isFile()) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      stat = lstat;
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const totalSize = stat.size;
    const rawRange = typeof req.headers.range === 'string' ? req.headers.range : undefined;

    if (rawRange !== undefined) {
      const parsed = parseRangeHeader(rawRange, totalSize);
      if (parsed === 'invalid') {
        res.writeHead(416, {
          'Content-Range': `bytes */${totalSize}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
        });
        res.end();
        return;
      }
      if (parsed) {
        const chunkLength = parsed.end - parsed.start + 1;
        res.writeHead(206, {
          'Content-Range': `bytes ${parsed.start}-${parsed.end}/${totalSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(chunkLength),
          'Content-Type': entry.mimeType,
          'Cache-Control': 'no-store',
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        this.streamFile(entry.filePath, res, { start: parsed.start, end: parsed.end });
        return;
      }
    }

    res.writeHead(200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': String(totalSize),
      'Content-Type': entry.mimeType,
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    this.streamFile(entry.filePath, res);
  }

  private streamFile(filePath: string, res: http.ServerResponse, range?: { start: number; end: number }): void {
    const stream = fs.createReadStream(filePath, range);
    const cleanup = () => {
      if (!stream.destroyed) stream.destroy();
    };
    res.once('close', cleanup);
    stream.once('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      if (!res.writableEnded) res.end();
      cleanup();
    });
    stream.pipe(res);
  }

  unregisterPath(targetPath: string): void {
    const resolved = safeRealpath(targetPath) ?? path.resolve(targetPath);
    const normTarget = normalizeForComparison(resolved);
    for (const [id, entry] of this.mediaById.entries()) {
      const normEntry = normalizeForComparison(entry.filePath);
      const rel = path.relative(normTarget, normEntry);
      if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
        this.mediaById.delete(id);
        this.idByPath.delete(normEntry);
      }
    }
  }

  async close(): Promise<void> {
    this.mediaById.clear();
    this.idByPath.clear();
    for (const socket of this.sockets) {
      socket.destroy();
    }
    this.sockets.clear();
    const server = this.server;
    this.server = null;
    this.port = null;
    this.startPromise = null;
    if (!server) return;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}
