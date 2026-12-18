import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  HistoryExportBundle,
  HistoryImportMode,
  HistoryImportPreview,
  HistoryImportResult,
} from './contracts.js';

export const DEFAULT_HISTORY_RETENTION = 60;
export const HISTORY_RETENTION_MIN = 1;
export const HISTORY_RETENTION_MAX = 5000;
export const HISTORY_EXPORT_FORMAT = 'lauda-history';
export const HISTORY_EXPORT_VERSION = 1;
const MAX_IMPORT_FILE_BYTES = 20_000_000;

const KNOWN_ENTRY_FIELDS = new Set([
  'finished_at', 'file_name', 'subject', 'input_path', 'output_dir',
  'report_path', 'transcript_path', 'data_path', 'status', 'detail', 'duration',
  'model', 'device', 'realtime_factor', 'coverage', 'gaps',
  'gap_seconds', 'failures', 'summarized', 'confidence',
  'name', 'path', 'processed_at', 'duration_seconds',
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function normalizeHistoryRetention(value: unknown): number {
  if (value === undefined) return DEFAULT_HISTORY_RETENTION;
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Error('Limite de retenção do histórico deve ser um número inteiro.');
  }
  if (value !== 0 && (value < HISTORY_RETENTION_MIN || value > HISTORY_RETENTION_MAX)) {
    throw new Error(
      `Limite de retenção inválido (${value}): use 0 (sem limite) ou entre ${HISTORY_RETENTION_MIN} e ${HISTORY_RETENTION_MAX}.`,
    );
  }
  return value;
}

export function applyHistoryRetention<T>(entries: T[], limit: number): T[] {
  const valid = normalizeHistoryRetention(limit);
  if (valid === 0) return [...entries];
  return entries.slice(-valid);
}

function sanitizeImportedRecord(raw: unknown): Record<string, any> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Entrada inválida no arquivo de histórico.');
  }
  const source = raw as Record<string, unknown>;
  const keys = Object.keys(source);
  if (!keys.some(key => KNOWN_ENTRY_FIELDS.has(key))) {
    throw new Error('Entrada do histórico sem campos reconhecíveis.');
  }
  const clean: Record<string, any> = {};
  for (const key of keys) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    clean[key] = structuredClone(source[key]);
  }
  if (!clean.file_name && typeof clean.name === 'string') clean.file_name = clean.name;
  if (!clean.input_path && typeof clean.path === 'string') clean.input_path = clean.path;
  if (!clean.finished_at && typeof clean.processed_at === 'string') clean.finished_at = clean.processed_at;
  if (clean.duration === undefined && typeof clean.duration_seconds === 'number') {
    clean.duration = clean.duration_seconds;
  }
  return clean;
}

export function entryIdentity(entry: Record<string, any>): string {
  return [
    String(entry.finished_at || entry.processed_at || ''),
    String(entry.file_name || entry.name || ''),
    String(entry.input_path || entry.path || ''),
    String(entry.status || ''),
    String(entry.detail || ''),
  ].join('\0');
}

export function buildHistoryExportBundle(
  rawEntries: unknown,
  retentionLimit: number,
  now = new Date(),
): HistoryExportBundle {
  const entries = Array.isArray(rawEntries)
    ? rawEntries.filter(item => item && typeof item === 'object' && !Array.isArray(item)).map(item => structuredClone(item))
    : [];
  return {
    format: HISTORY_EXPORT_FORMAT,
    version: HISTORY_EXPORT_VERSION,
    exported_at: now.toISOString(),
    retention_limit: normalizeHistoryRetention(retentionLimit),
    entries,
  };
}

export function writeHistoryExportFile(
  filePath: string,
  rawEntries: unknown,
  retentionLimit: number,
): { filePath: string; count: number; retentionLimit: number } {
  const target = path.resolve(filePath);
  if (fs.existsSync(target)) {
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink() || stat.isDirectory()) {
      throw new Error('O destino da exportação deve ser um arquivo comum.');
    }
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const bundle = buildHistoryExportBundle(rawEntries, retentionLimit);
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    const fd = fs.openSync(temporary, 'wx');
    try {
      fs.writeFileSync(fd, JSON.stringify(bundle, null, 2), 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporary, target);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  return { filePath: target, count: bundle.entries.length, retentionLimit: bundle.retention_limit };
}

export interface ParsedHistoryImport {
  format: 'lauda-history-v1' | 'raw-array';
  exportedAt: string | null;
  sourceRetentionLimit: number | null;
  entries: Record<string, any>[];
}

export function parseHistoryImportPayload(raw: unknown): ParsedHistoryImport {
  let format: 'lauda-history-v1' | 'raw-array';
  let exportedAt: string | null = null;
  let sourceRetentionLimit: number | null = null;
  let rawEntries: unknown[];

  if (Array.isArray(raw)) {
    format = 'raw-array';
    rawEntries = raw;
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (obj.format !== undefined && obj.format !== HISTORY_EXPORT_FORMAT) {
      throw new Error(`Formato de histórico não suportado: ${String(obj.format)}`);
    }
    if (obj.format === HISTORY_EXPORT_FORMAT && obj.version !== HISTORY_EXPORT_VERSION) {
      throw new Error(`Versão de exportação não suportada: ${String(obj.version)}`);
    }
    if (!Array.isArray(obj.entries)) {
      throw new Error('Arquivo de histórico sem lista "entries".');
    }
    format = 'lauda-history-v1';
    exportedAt = typeof obj.exported_at === 'string' ? obj.exported_at : null;
    sourceRetentionLimit =
      typeof obj.retention_limit === 'number' && Number.isInteger(obj.retention_limit)
        ? obj.retention_limit
        : null;
    rawEntries = obj.entries;
  } else {
    throw new Error('Arquivo de histórico inválido: esperado objeto ou lista JSON.');
  }

  return {
    format,
    exportedAt,
    sourceRetentionLimit,
    entries: rawEntries.map(sanitizeImportedRecord),
  };
}

export function readHistoryImportFile(filePath: string): ParsedHistoryImport {
  const target = path.resolve(filePath);
  const stat = fs.lstatSync(target);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error('Selecione um arquivo JSON comum para importar o histórico.');
  }
  if (stat.size > MAX_IMPORT_FILE_BYTES) {
    throw new Error('Arquivo de histórico excede o limite de 20 MB.');
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(target));
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`Arquivo JSON de histórico inválido: ${error instanceof Error ? error.message : String(error)}`);
  }
  return parseHistoryImportPayload(parsed);
}

export function mergeOrReplaceHistory(
  currentRaw: unknown,
  incomingEntries: Record<string, any>[],
  mode: HistoryImportMode,
  retentionLimit: number,
): { nextEntries: Record<string, any>[]; added: number; duplicates: number; trimmed: number } {
  const current = Array.isArray(currentRaw)
    ? currentRaw.filter(item => item && typeof item === 'object' && !Array.isArray(item)).map(item => structuredClone(item))
    : [];
  const limit = normalizeHistoryRetention(retentionLimit);
  let combined: Record<string, any>[];
  let added = 0;
  let duplicates = 0;

  if (mode === 'replace') {
    combined = incomingEntries.map(item => structuredClone(item));
    added = combined.length;
  } else {
    const seen = new Set(current.map(entryIdentity));
    combined = [...current];
    for (const item of incomingEntries) {
      const key = entryIdentity(item);
      if (seen.has(key)) {
        duplicates++;
      } else {
        seen.add(key);
        combined.push(structuredClone(item));
        added++;
      }
    }
    combined.sort((a, b) =>
      String(a.finished_at || a.processed_at || '').localeCompare(String(b.finished_at || b.processed_at || '')),
    );
  }

  const nextEntries = applyHistoryRetention(combined, limit);
  const trimmed = Math.max(0, combined.length - nextEntries.length);
  return { nextEntries, added, duplicates, trimmed };
}

export function buildHistoryImportPreview(
  currentRaw: unknown,
  filePath: string,
  retentionLimit: number,
): HistoryImportPreview {
  const parsed = readHistoryImportFile(filePath);
  const current = Array.isArray(currentRaw)
    ? currentRaw.filter(item => item && typeof item === 'object' && !Array.isArray(item))
    : [];
  const limit = normalizeHistoryRetention(retentionLimit);
  const mergePlan = mergeOrReplaceHistory(current, parsed.entries, 'merge', limit);
  const replacePlan = mergeOrReplaceHistory(current, parsed.entries, 'replace', limit);
  const sampleNames = parsed.entries
    .slice(0, 6)
    .map(item => String(item.subject || item.file_name || item.name || item.input_path || 'Trabalho'));

  return {
    filePath: path.resolve(filePath),
    format: parsed.format,
    exportedAt: parsed.exportedAt,
    sourceRetentionLimit: parsed.sourceRetentionLimit,
    totalInFile: parsed.entries.length,
    currentCount: current.length,
    retentionLimit: limit,
    mergeNewCount: mergePlan.added,
    mergeDuplicateCount: mergePlan.duplicates,
    mergeResultCount: mergePlan.nextEntries.length,
    mergeTrimmedCount: mergePlan.trimmed,
    replaceResultCount: replacePlan.nextEntries.length,
    replaceTrimmedCount: replacePlan.trimmed,
    sampleNames,
  };
}

export function summarizeHistoryImportResult(
  mode: HistoryImportMode,
  totalInFile: number,
  plan: { nextEntries: Record<string, any>[]; added: number; duplicates: number; trimmed: number },
  retentionLimit: number,
): HistoryImportResult {
  return {
    mode,
    totalInFile,
    added: plan.added,
    duplicates: plan.duplicates,
    trimmed: plan.trimmed,
    total: plan.nextEntries.length,
    retentionLimit: normalizeHistoryRetention(retentionLimit),
  };
}
