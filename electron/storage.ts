import fs from 'node:fs';
import path from 'node:path';
import type { OutputFileEntry } from './contracts.js';

export function mergePrefs(current: any, patch: any) {
  return {
    ...current, ...patch,
    options: { ...current.options, ...patch.options },
    limits: { ...current.limits, ...patch.limits },
  };
}

export function outputFiles(root: string): OutputFileEntry[] {
  if (!root || !fs.existsSync(root)) return [];
  const files: OutputFileEntry[] = [];
  function visit(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const filePath = path.join(dir, entry.name);
      // Não segue links para fora da pasta de resultados.
      if (entry.isDirectory()) visit(filePath);
      else if (entry.isFile() && /\.(txt|srt|vtt|json)$/i.test(entry.name)) {
        files.push({ path: filePath, name: entry.name, type: path.extname(entry.name).slice(1), relativePath: path.relative(root, filePath) });
      }
    }
  }
  visit(root);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

export function historyItems(raw: unknown): any[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(item => item && typeof item === 'object').map(item => ({
    ...item,
    name: item.subject || item.file_name || item.name || '',
    path: item.input_path || item.path || '',
    processed_at: item.finished_at || item.processed_at || '',
    duration_seconds: item.duration ?? item.duration_seconds,
  }));
}
