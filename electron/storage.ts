import fs from 'node:fs';
import path from 'node:path';
import { parseVoiceMatches } from './voices.js';
import type { OutputDataSummary, OutputDiarizationSummary, OutputFileEntry, OutputSpeechSegment } from './contracts.js';

const OUTPUT_FILE_PATTERN = /\.(txt|srt|vtt|json)$/i;

function createAbortError(): Error {
  const error = new Error('Leitura de arquivos cancelada.');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw createAbortError();
}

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
      else if (entry.isFile() && OUTPUT_FILE_PATTERN.test(entry.name)) {
        files.push({ path: filePath, name: entry.name, type: path.extname(entry.name).slice(1), relativePath: path.relative(root, filePath) });
      }
    }
  }
  visit(root);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

export async function outputFilesAsync(
  root: string,
  options: { signal?: AbortSignal; extensions?: string[] } = {},
): Promise<OutputFileEntry[]> {
  const { signal, extensions } = options;
  throwIfAborted(signal);
  if (!root) return [];
  try {
    await fs.promises.access(root);
  } catch (error: any) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const normalizedExts = extensions?.length ? extensions.map(ext => ext.toLowerCase()) : null;
  const files: OutputFileEntry[] = [];
  const stack: string[] = [root];
  let visitedDirs = 0;

  while (stack.length > 0) {
    throwIfAborted(signal);
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (error: any) {
      if (error?.code === 'ENOENT' && dir !== root) continue;
      throw error;
    }
    for (const entry of entries) {
      // Não segue links simbólicos para fora da pasta de resultados.
      if (entry.isSymbolicLink()) continue;
      const filePath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(filePath);
        continue;
      }
      if (!entry.isFile() || !OUTPUT_FILE_PATTERN.test(entry.name)) continue;
      if (normalizedExts) {
        const lowerName = entry.name.toLowerCase();
        if (!normalizedExts.some(ext => lowerName.endsWith(ext))) continue;
      }
      files.push({
        path: filePath,
        name: entry.name,
        type: path.extname(entry.name).slice(1),
        relativePath: path.relative(root, filePath),
      });
    }
    visitedDirs++;
    if (visitedDirs % 32 === 0) {
      await new Promise<void>(resolve => setImmediate(resolve));
    }
  }

  throwIfAborted(signal);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

function optNullableInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

export function normalizeOutputDiarization(raw: unknown): OutputDiarizationSummary | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const data = raw as Record<string, unknown>;
  return {
    available: Boolean(data.available),
    speaker_count: optNullableInt(data.speaker_count),
    expected_speakers: optNullableInt(data.expected_speakers),
    expected_min_speakers: optNullableInt(data.expected_min_speakers),
    expected_max_speakers: optNullableInt(data.expected_max_speakers),
    detected_speakers: optNullableInt(data.detected_speakers),
    applied_speakers: optNullableInt(data.applied_speakers),
    forced_speakers: Boolean(data.forced_speakers),
    divergence_detected: Boolean(data.divergence_detected),
    divergence_reason: typeof data.divergence_reason === 'string' ? data.divergence_reason : null,
  };
}

async function existingRegularFile(candidate: unknown): Promise<string | null> {
  if (typeof candidate !== 'string' || !candidate.trim() || !path.isAbsolute(candidate)) return null;
  try {
    const stat = await fs.promises.lstat(candidate);
    if (!stat.isSymbolicLink() && stat.isFile()) return candidate;
  } catch {
    return null;
  }
  return null;
}

export async function readOutputSummaryAsync(dataPath: string): Promise<OutputDataSummary | null> {
  try {
    const raw = await fs.promises.readFile(dataPath, 'utf8');
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    const segments: OutputSpeechSegment[] = Array.isArray(data.segments)
      ? data.segments
          .filter((seg: any) => seg && typeof seg === 'object' && typeof seg.text === 'string')
          .map((seg: any) => ({
            ...(typeof seg.id === 'number' && Number.isInteger(seg.id) && seg.id >= 0 ? { id: seg.id } : {}),
            start: typeof seg.start === 'number' && Number.isFinite(seg.start) ? seg.start : 0,
            end: typeof seg.end === 'number' && Number.isFinite(seg.end) ? seg.end : 0,
            text: seg.text,
            ...(typeof seg.speaker === 'string' || seg.speaker === null ? { speaker: seg.speaker } : {}),
          }))
      : [];
    const zip = typeof data.outputs?.zip === 'string' ? data.outputs.zip : '';
    const diarization = normalizeOutputDiarization(data.diarization);
    const declaredMedia = [data.outputs?.original, data.source?.path].find(
      (entry): entry is string => typeof entry === 'string' && entry.trim().length > 0,
    );
    const summary: OutputDataSummary = diarization ? { segments, zip, diarization } : { segments, zip };
    const voiceMatches = parseVoiceMatches(data.diarization?.voice_matches);
    if (voiceMatches.length) summary.voiceMatches = voiceMatches;
    if (Array.isArray(data.asr_reviews)) summary.asrReviews = data.asr_reviews.filter((item: any) =>
      item && Number.isInteger(item.segment_index) && Number.isFinite(item.start) && Number.isFinite(item.end)
      && Array.isArray(item.reasons) && item.reasons.every((reason: unknown) => typeof reason === 'string')
      && typeof item.pass1?.text === 'string' && (item.pass2 == null || typeof item.pass2.text === 'string')
      && typeof item.status === 'string' && (item.error == null || typeof item.error === 'string')
      && (item.delta_avg_logprob == null || Number.isFinite(item.delta_avg_logprob))
    );
    if (declaredMedia) {
      const existingMedia =
        (await existingRegularFile(data.outputs?.original)) ||
        (await existingRegularFile(data.source?.path));
      summary.mediaPath = existingMedia || declaredMedia;
      summary.mediaAvailable = Boolean(existingMedia);
    }
    if (typeof data.outputs?.vtt === 'string' && data.outputs.vtt.trim().length > 0) {
      summary.hasVtt = true;
    }
    const planEntries = Array.isArray(data.processing?.effective_options?.output_plan)
      ? data.processing.effective_options.output_plan.filter((entry: any) => entry && entry.content === 'video')
      : [];
    if (planEntries.length) {
      summary.videoPlanEntries = planEntries;
    }
    if (
      planEntries.length > 0 ||
      (data.outputs && Object.keys(data.outputs).some(k => k.startsWith('video.')))
    ) {
      summary.hasVideoOutput = true;
    }
    return summary;
  } catch {
    return null;
  }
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
