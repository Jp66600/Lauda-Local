import fs from 'node:fs/promises';
import path from 'node:path';
import type { MediaInputInfo } from './contracts.js';
import { parseMediaPaths } from './validation.js';

const audioExtensions = new Set(['.mp3', '.wav', '.m4a', '.flac', '.aac', '.ogg', '.opus', '.wma', '.aiff', '.aif']);

/** Consulta leve: sem decodificar mídia, iniciar Python ou bloquear o processo principal. */
export async function readMediaInfo(raw: unknown): Promise<MediaInputInfo[]> {
  const paths = parseMediaPaths(raw);
  const result: MediaInputInfo[] = [];
  // Limita a concorrência ao selecionar pastas grandes.
  for (let offset = 0; offset < paths.length; offset += 32) {
    result.push(...await Promise.all(paths.slice(offset, offset + 32).map(async (filePath): Promise<MediaInputInfo> => {
      const kind = audioExtensions.has(path.extname(filePath).toLowerCase()) ? 'Áudio' : 'Vídeo';
      try {
        const stat = await fs.stat(filePath);
        return { path: filePath, kind, sizeBytes: stat.isFile() ? stat.size : null };
      } catch { return { path: filePath, kind, sizeBytes: null }; }
    })));
  }
  return result;
}
