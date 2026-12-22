import { parseSubtitlePreferences } from './subtitle-preferences.js';
import { createHash } from 'node:crypto';
import { normalizeCueStyle, normalizeVideoStyle } from './video-style.js';
import fs from 'node:fs';
import path from 'node:path';
import { dataTranscriptionFailure } from './job-outcome.js';
import { parseVoiceMatches } from './voices.js';
import { parseProjectMentions, parseProjectSnapshot } from './projects.js';
import { readTranslationStatus, withoutLanguageSuffix } from './subtitle-translation.js';
import type { OutputDataSummary, OutputDiarizationSummary, OutputFileEntry, OutputSpeechSegment, OutputSpeechWord, OutputWork, HistoryItem } from './contracts.js';

const OUTPUT_FILE_PATTERN = /\.(txt|srt|vtt|json|docx|pdf|md|csv|mp4|mkv|zip)$/i;

function isOutputFile(name: string): boolean {
  return OUTPUT_FILE_PATTERN.test(name) && (!/\.(mp4|mkv)$/i.test(name) || /\.legendado\.(mp4|mkv)$/i.test(name));
}

/** Cache do Editor de vídeo (forma de onda e miniaturas) é interno, não um resultado. */
function isInternalCacheDir(parent: string, name: string): boolean {
  return name.toLowerCase() === 'timeline' && path.basename(parent).toLowerCase() === '.lauda';
}

/** Histórico do "Pergunte à Transcrição" em `.lauda/` é estado interno da conversa. */
function isInternalLaudaMetaFile(dir: string, name: string): boolean {
  return path.basename(dir).toLowerCase() === '.lauda' && /\.ask\.json$/i.test(name);
}

function createAbortError(): Error {
  const error = new Error('Leitura de arquivos cancelada.');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw createAbortError();
}

export function mergePrefs(current: any, patch: any) {
  const hasDownloadLimits = current?.download_limits || patch?.download_limits;
  return {
    ...current, ...patch,
    options: { ...current.options, ...patch.options },
    limits: { ...current.limits, ...patch.limits },
    ...(hasDownloadLimits ? { download_limits: { ...current?.download_limits, ...patch?.download_limits } } : {}),
  };
}

export function outputFiles(root: string): OutputFileEntry[] {
  if (!root || !fs.existsSync(root)) return [];
  const files: OutputFileEntry[] = [];
  function visit(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const filePath = path.join(dir, entry.name);
      // Não segue links para fora da pasta de resultados.
      if (entry.isDirectory()) { if (!isInternalCacheDir(dir, entry.name)) visit(filePath); }
      else if (entry.isFile() && isOutputFile(entry.name) && !isInternalLaudaMetaFile(dir, entry.name)) {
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
        if (!isInternalCacheDir(dir, entry.name)) stack.push(filePath);
        continue;
      }
      if (!entry.isFile() || !isOutputFile(entry.name) || isInternalLaudaMetaFile(dir, entry.name)) continue;
      if (normalizedExts) {
        const lowerName = entry.name.toLowerCase();
        if (!normalizedExts.some(ext => lowerName.endsWith(ext))) continue;
      }
      files.push({
        path: filePath,
        name: entry.name,
        type: path.extname(entry.name).slice(1),
        relativePath: path.relative(root, filePath),
        ...(/\.data\.json$/i.test(entry.name) ? { modifiedAt: (await fs.promises.stat(filePath)).mtime.toISOString() } : {}),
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

export async function readOutputSummaryAsync(
  dataPath: string,
  options: { includeWords?: boolean; editor?: boolean } = {},
): Promise<OutputDataSummary | null> {
  const includeWords = Boolean(options.includeWords);
  try {
    const raw = await fs.promises.readFile(dataPath, 'utf8');
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    const segments: OutputSpeechSegment[] = Array.isArray(data.segments)
      ? data.segments
          .filter((seg: any) => seg && typeof seg === 'object' && typeof seg.text === 'string')
          .map((seg: any) => {
            const words: OutputSpeechWord[] =
              includeWords && Array.isArray(seg.words)
                ? seg.words
                    .filter(
                      (word: any) =>
                        word &&
                        typeof word === 'object' &&
                        typeof word.word === 'string' &&
                        typeof word.start === 'number' &&
                        Number.isFinite(word.start) &&
                        typeof word.end === 'number' &&
                        Number.isFinite(word.end),
                    )
                    .map((word: any) => ({
                      start: word.start,
                      end: word.end,
                      word: word.word,
                      ...(typeof word.probability === 'number' && Number.isFinite(word.probability)
                        ? { probability: word.probability }
                        : {}),
                    }))
                : [];
            return {
              ...(typeof seg.id === 'number' && Number.isInteger(seg.id) && seg.id >= 0 ? { id: seg.id } : {}),
              start: typeof seg.start === 'number' && Number.isFinite(seg.start) ? seg.start : 0,
              end: typeof seg.end === 'number' && Number.isFinite(seg.end) ? seg.end : 0,
              text: seg.text,
              ...(typeof seg.speaker === 'string' || seg.speaker === null ? { speaker: seg.speaker } : {}),
              ...(words.length > 0 ? { words } : {}),
              ...(seg.subtitle_preferences ? { subtitle_preferences: parseSubtitlePreferences(seg.subtitle_preferences) } : {}),
              ...(seg.style_override ? { style_override: normalizeCueStyle(seg.style_override) } : {}),
            };
          })
      : [];
    const zip = typeof data.outputs?.zip === 'string' ? data.outputs.zip : '';
    const diarization = normalizeOutputDiarization(data.diarization);
    const declaredMedia = [data.outputs?.original, data.source?.path].find(
      (entry): entry is string => typeof entry === 'string' && entry.trim().length > 0,
    );
    const summary: OutputDataSummary = diarization ? { segments, zip, diarization } : { segments, zip };
    const isVideo = Boolean(data.probe?.has_video || (Array.isArray(data.probe?.video) && data.probe.video.some((stream: { nb_frames?: number }) => stream?.nb_frames !== 1)));
    if (isVideo || options.editor) summary.isVideo = isVideo;
    if (options.editor) {
      const effective = data.processing?.effective_options;
      summary.revision = createHash('sha256').update(raw).digest('hex');
      summary.videoStyle = normalizeVideoStyle(effective?.video_style);
      const density = effective?.subtitle_density;
      if (density === 'curta' || density === 'equilibrada' || density === 'longa') summary.subtitleDensity = density;
    }
    const voiceMatches = parseVoiceMatches(data.diarization?.voice_matches);
    if (voiceMatches.length) summary.voiceMatches = voiceMatches;
    if (data.project != null) {
      try {
        summary.project = parseProjectSnapshot(data.project);
      } catch {
        /* Ignora projeto malformado em resumo legado. */
      }
    }
    const projectMentions = parseProjectMentions(data.project_mentions);
    if (projectMentions.length) summary.projectMentions = projectMentions;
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
    if (typeof data.subject === 'string') summary.title = data.subject;
    if (typeof data.file_stem === 'string') summary.file_stem = data.file_stem;
    if (typeof data.probe?.duration === 'number') summary.duration = data.probe.duration;
    if (typeof data.language?.code === 'string' && data.language.code) summary.language = data.language.code;
    const createdAt = typeof data.processing?.finished_at === 'string' && data.processing.finished_at
      ? data.processing.finished_at
      : typeof data.source?.modified_at === 'string' && data.source.modified_at
        ? data.source.modified_at
        : '';
    if (createdAt) summary.createdAt = createdAt;
    if (data.summary && typeof data.summary === 'object') {
      const strings = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
      const style = typeof data.summary.style === 'string' && data.summary.style ? data.summary.style : undefined;
      summary.summary = { available: Boolean(data.summary.available), summary: typeof data.summary.summary === 'string' ? data.summary.summary : '', topics: strings(data.summary.topics), action_items: strings(data.summary.action_items), quotes: strings(data.summary.quotes), ...(style ? { style } : {}), ...(typeof data.summary.template_name === 'string' && data.summary.template_name ? { template_name: data.summary.template_name } : {}) };
    }
    if (data.processing?.effective_options?.asr_translate === true) summary.textLanguage = 'en';
    if (Array.isArray(data.translations) && data.translations.length) summary.translations = readTranslationStatus(data.translations);
    if (data.outputs && typeof data.outputs === 'object') {
      const translated = Object.entries(data.outputs).flatMap(([key, file]) => key.startsWith('translation.') && typeof file === 'string' ? [file] : []);
      if (translated.length) summary.translatedFiles = translated;
    }
    if (Array.isArray(data.partial_failures) && data.partial_failures.length) summary.warnings = data.partial_failures.filter((x: unknown): x is string => typeof x === 'string');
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

// One identity for direct (.lauda/) and legacy (.arquivos/) layouts; never merge equal stems in different folders.
export function outputWorkKey(file: string): string {
  const dir = path.dirname(file);
  const baseDirName = path.basename(dir);
  const parent = baseDirName === '.arquivos' || baseDirName === '.lauda' ? path.dirname(dir) : dir;
  const stem = path.basename(file).replace(/(?:\.(?:report|transcript|falas|dados|data|legendado))?\.(?:txt|srt|vtt|json|docx|pdf|md|csv|mp4|mkv|zip)$/i, '');
  return path.join(parent, stem);
}
function subjectTitleFromFolderName(name: string): string {
  const clean = name.replace(/_\d{2}-\d{2}-\d{4}(?:-\d+)?$/, '');
  return /^[\d-]+$/.test(clean) ? clean : clean.replace(/-/g, ' ');
}
export function groupOutputWorks(files: OutputFileEntry[], history: HistoryItem[] = []): OutputWork[] {
  const laudaJobDirs = new Set<string>();
  for (const file of files) {
    const dir = path.dirname(file.path);
    if (path.basename(dir) === '.lauda' && /\.data\.json$/i.test(file.name)) {
      laudaJobDirs.add(path.dirname(dir));
    }
  }
  const keyForFile = (filePath: string): string => {
    const dir = path.dirname(filePath);
    const parent = path.basename(dir) === '.lauda' ? path.dirname(dir) : dir;
    if (laudaJobDirs.has(parent)) return parent;
    return outputWorkKey(filePath);
  };
  const works = new Map<string, OutputWork>();
  for (const file of files) {
    const id = keyForFile(file.path);
    let work = works.get(id);
    if (!work) {
      const defaultTitle = laudaJobDirs.has(id) ? subjectTitleFromFolderName(path.basename(id)) : path.basename(id);
      work = { id, title: defaultTitle, status: 'disponível', artifacts: [] };
      works.set(id, work);
    }
    work.artifacts.push(file);
    if (/\.data\.json$/i.test(file.name)) { work.dataPath = file.path; work.date = file.modifiedAt; }
  }
  // No layout antigo, `aula.en.srt` pertence a `aula` quando `aula.en` não é um trabalho próprio.
  for (const [id, work] of [...works]) {
    const stem = work.dataPath ? null : withoutLanguageSuffix(path.basename(id));
    const owner = stem ? works.get(path.join(path.dirname(id), stem)) : undefined;
    if (!owner?.dataPath) continue;
    owner.artifacts.push(...work.artifacts);
    works.delete(id);
  }
  for (const item of history) {
    const anchor = item.report_path || item.transcript_path;
    const byData = item.data_path ? [...works.values()].find(w => w.dataPath === item.data_path) : undefined;
    const byAnchor = !byData && anchor ? [...works.values()].find(w => w.artifacts.some(a => a.path === anchor)) : undefined;
    const sourceStem = path.parse(item.path || item.name || '').name;
    const candidates = !byData && !byAnchor && !anchor ? [...works.values()].filter(w => path.basename(w.id) === sourceStem && (!item.output_dir || w.id.startsWith(item.output_dir + path.sep))) : [];
    const id = byData ? byData.id : byAnchor ? byAnchor.id : anchor ? keyForFile(anchor) : candidates.length === 1 ? candidates[0].id : path.join(item.output_dir || '', item.name || item.path);
    const work = works.get(id) || { id, title: item.name, status: item.status, artifacts: [] };
    if (!work.history || item.processed_at > work.history.processed_at) {
      work.history = item; work.title = item.name || work.title;
      work.date = item.processed_at; work.duration = item.duration_seconds; work.status = item.status; work.outcome = item.outcome;
      if (item.project_id || item.project_name) {
        work.projectId = item.project_id || null;
        work.projectName = item.project_name || null;
      }
    }
    works.set(id, work);
  }
  return [...works.values()].sort((a,b) => (b.date || '').localeCompare(a.date || '') || a.title.localeCompare(b.title));
}

export async function hydrateWorkProjectsAsync(
  works: OutputWork[],
  options: { signal?: AbortSignal } = {},
): Promise<OutputWork[]> {
  let processed = 0;
  for (const work of works) {
    throwIfAborted(options.signal);
    if (!work.dataPath) continue;
    try {
      const raw = await fs.promises.readFile(work.dataPath, 'utf8');
      const data = JSON.parse(raw);
      if (data && typeof data === 'object') {
        // Históricos antigos registravam "ok" mesmo sem transcrição.
        if (dataTranscriptionFailure(data)) { work.status = 'erro'; work.outcome = 'transcription_failed'; }
        if (data.project && typeof data.project === 'object' && typeof data.project.id === 'string' && typeof data.project.name === 'string') {
          work.projectId = data.project.id;
          work.projectName = data.project.name;
        } else if ('project' in data && data.project === null) {
          work.projectId = null;
          work.projectName = null;
        }
      }
    } catch {
      /* Mantém metadado do histórico se o JSON não puder ser lido. */
    }
    if (++processed % 25 === 0) {
      await new Promise<void>(resolve => setImmediate(resolve));
    }
  }
  return works;
}
