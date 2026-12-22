import { parseSubtitlePreferences } from './subtitle-preferences.js';
import path from 'node:path';
import { MAX_SPEAKER_HINTS, MAX_SPEAKER_HINT_LENGTH } from './speaker-hints.js';
import { parseMeetingPreset, parseVoiceLibrary, parseVoiceTask } from './voices.js';
import { VOICE_SAMPLE_EXTENSIONS } from './voice-sample.js';
import { parseProjectLibrary, parseProjectSnapshot, parseProjectTask } from './projects.js';
import { parseSummaryTemplate, parseSummaryTemplateLibrary, parseSummaryTemplateTask } from './summary-templates.js';
import { parseSubtitleTranslation, parseTranslationTask } from './subtitle-translation.js';
import { normalizeOutputPlan, parseDeliveries } from './output-plan.js';
import { JOB_OUTCOMES } from './job-outcome.js';
import { normalizeCueStyle, normalizeVideoStyle } from './video-style.js';
import type { DownloadLimitsConfig, HistoryImportMode, JobOptions, LogCursor, LogCursorEntry, MeetingPreset, ModelKind, OpenMediaStreamRequest, OutputFilesQueryOptions, Preferences, ProgressMeta, ProjectDossierExportRequest, ProjectDossierFormat, QueueStore, QueueItem, QueueSchedule, QueueScheduleOptions, QueueScheduleRequest, ResourceLimits, ScheduleReconcileAction, TaskAction, TaskResult, WorkDeleteRequest, WorkerEvent } from './contracts.js';
import { normalizeCheckpointKeys } from './checkpoints.js';
import { normalizeHistoryRetention } from './history-store.js';
import { formatLocalTimeOfDay, MAX_IDLE_MINUTES, normalizeDaysOfWeek, parseTimeOfDay } from './schedule-rules.js';

const MAX_OPTIONS_BYTES = 500_000;
const MAX_TRANSCRIPT_EDIT_BYTES = 10_000_000;
const MAX_STORE_BYTES = 10_000_000;
const MAX_EVENT_BYTES = 500_000;
const MAX_TASK_EVENT_BYTES = 2_000_000;
const MAX_COPY_TEXT_CHARS = 10_000_000;

const MODEL_CHOICES = new Set(['tiny', 'base', 'small', 'medium', 'large-v3', 'large-v3-turbo', 'distil-large-v3']);
const OPTION_STRINGS = new Set(['input_path', 'output_dir', 'model', 'language', 'device', 'compute_type', 'initial_prompt', 'diarize_backend', 'models_dir', 'ollama_host', 'ollama_model', 'ollama_fallback_model', 'ollama_topic_model', 'ollama_think', 'summary_style', 'subtitle_density', 'ollama_device', 'processing_profile', 'postprocess_from']);
const OPTION_BOOLEANS = new Set(['diarize', 'force_num_speakers', 'visual', 'summarize', 'auto_title', 'ai_file_naming', 'create_zip', 'move_original', 'vad', 'word_timestamps', 'write_txt', 'write_transcript', 'write_json', 'write_srt', 'write_vtt', 'condition_on_previous_text', 'ollama_allow_fallback', 'ollama_unload']);
const OPTION_RANGES: Record<string, [number, number]> = {
  beam_size: [1, 20],
  temperature: [0, 2],
  batch_size: [0, 32],
  cpu_threads: [0, 1024],
  num_speakers: [1, 128],
  min_speakers: [1, 128],
  max_speakers: [1, 128],
  speaker_threshold: [0, 1],
  asr_chunk_seconds: [0, 300],
  asr_review_logprob: [-10, 0],
  asr_review_no_speech: [0, 1],
  asr_review_compression: [1, 10],
  ollama_num_ctx: [0, 131_072],
  ollama_timeout: [0, 14_400],
  ollama_title_timeout: [1, 1800],
  ollama_retries: [0, 2],
};
const OPTION_ENUMS: Record<string, string[]> = {
  device: ['auto', 'cpu', 'cuda', 'vulkan'],
  compute_type: ['auto', 'int8', 'int8_float16', 'int8_float32', 'float16', 'float32'],
  diarize_backend: ['auto', 'pyannote', 'ecapa'],
  subtitle_density: ['curta', 'equilibrada', 'longa'],
  ollama_think: ['off', 'low', 'medium', 'high', 'max'],
  summary_style: ['executivo', 'ata', 'aula'],
  ollama_device: ['auto', 'cpu'],
  processing_profile: ['auto', 'cpu_only'],
};
const ALLOWED_OPTION_KEYS = new Set<string>([...OPTION_STRINGS, ...OPTION_BOOLEANS, ...Object.keys(OPTION_RANGES), 'limits', 'hf_token']);
OPTION_STRINGS.add('asr_review_model');
OPTION_BOOLEANS.add('asr_second_pass');
ALLOWED_OPTION_KEYS.add('asr_review_model');
ALLOWED_OPTION_KEYS.add('asr_second_pass');
ALLOWED_OPTION_KEYS.add('meeting_preset');
ALLOWED_OPTION_KEYS.add('project_snapshot');
ALLOWED_OPTION_KEYS.add('summary_template');
ALLOWED_OPTION_KEYS.add('subtitle_translation');
ALLOWED_OPTION_KEYS.add('asr_translate');
OPTION_BOOLEANS.add('asr_translate');
ALLOWED_OPTION_KEYS.add('speaker_hints');
ALLOWED_OPTION_KEYS.add('output_plan');
ALLOWED_OPTION_KEYS.add('video_style');
OPTION_BOOLEANS.add('retry_outputs');
ALLOWED_OPTION_KEYS.add('retry_outputs');
OPTION_BOOLEANS.add('retry_video');
ALLOWED_OPTION_KEYS.add('retry_video');
const ALLOWED_LIMIT_KEYS = new Set(['cpu_percent', 'ram_percent', 'gpu_percent', 'vram_percent']);
const ALLOWED_DOWNLOAD_LIMIT_KEYS = new Set(['max_mb_per_sec', 'min_free_gb', 'max_retries']);
const ALLOWED_MODEL_KINDS = new Set<ModelKind>(['asr-ctranslate2', 'asr-onnx', 'asr-vulkan', 'diarize-ecapa', 'diarize-pyannote', 'ollama']);
const ONNX_MODEL_CHOICES = new Set(['tiny', 'base', 'small', 'large-v3-turbo']);
const ALLOWED_PREF_KEYS = new Set(['ui_mode', 'theme', 'options', 'limits', 'download_limits', 'ollama_model', 'ollama_think', 'open_folder', 'history_max_entries', 'meeting_preset_id', 'project_id', 'notify_on_complete', 'minimize_to_tray']);
const LEGACY_DISK_PREF_KEYS = new Set([...ALLOWED_PREF_KEYS, 'job', 'gpu_bench']);
const ALLOWED_STORE_KEYS = new Set(['version', 'items', 'paused', 'schedule', 'watchReceipts']);
const ALLOWED_ITEM_KEYS = new Set(['id', 'name', 'options', 'status', 'stage', 'fraction', 'message', 'outcome', 'outputs', 'deliveries', 'startedAt', 'finishedAt', 'progressMeta']);
const ALLOWED_PROGRESS_META_KEYS = new Set(['substage', 'indeterminate', 'audio_pos', 'audio_total', 'speed_x', 'engine_label']);
const ALLOWED_SCHEDULE_REQUEST_KEYS = new Set([
  'startsAt', 'launchWhenClosed', 'wakeComputer',
  'recurrence', 'daysOfWeek', 'localStartTime', 'windowEndTime',
  'pauseAtWindowEnd', 'requireAcPower', 'requireIdle', 'idleMinutes', 'pauseWhenConditionsLost',
]);
const ALLOWED_SCHEDULE_KEYS = new Set([...ALLOWED_SCHEDULE_REQUEST_KEYS, 'id', 'taskName', 'activeWindowEndAt']);
const ALLOWED_EVENT_KEYS = new Set(['t', 'stage', 'fraction', 'message', 'kind', 'outcome', 'result', 'deliveries', 'substage', 'indeterminate', 'audio_pos', 'audio_total', 'speed_x', 'engine_label']);
const ALLOWED_TASK_ACTIONS = new Set<TaskAction>(['start-ollama', 'backfill', 'benchmark', 'pull-model', 'install-model', 'uninstall-model', 'plan-migration', 'apply-migration', 'edit-transcript', 'voice-profiles', 'projects', 'rename-job', 'export-video-clip', 'map-topics', 'ask-transcript', 'summary-templates', 'regenerate-summary', 'translate-subtitles']);
const ALLOWED_TASK_PAYLOAD_KEYS: Record<TaskAction, Set<string>> = {
  'start-ollama': new Set(),
  'voice-profiles': new Set(['operation', 'id', 'name', 'person_ids', 'data_path', 'source_path', 'expected_segments', 'confirmed', 'subtitle_preferences']),
  projects: new Set(['operation', 'id', 'name', 'description', 'keywords', 'replacements', 'meeting_preset_id', 'data_path', 'project_id']),
  backfill: new Set(['output_dir', 'data_path', 'formats', 'density']),
  benchmark: new Set(['options']),
  'pull-model': new Set(['model', 'options', 'download_limits']),
  'install-model': new Set(['kind', 'model', 'options', 'download_limits']),
  'uninstall-model': new Set(['kind', 'model', 'options']),
  'plan-migration': new Set(['old_root', 'new_root', 'media_dirs', 'auto_title', 'move_original', 'options']),
  'apply-migration': new Set(['planToken']),
  'edit-transcript': new Set(['subtitle_cues', 'expected_revision', 'data_path', 'expected_segment_count', 'edits', 'speaker_renames', 'include_vtt', 'density']),
  'rename-job': new Set(['data_path', 'title', 'use_ai', 'options']),
  'export-video-clip': new Set(['data_path', 'subtitle_cues', 'name', 'output_dir', 'margin', 'burn_subtitles', 'video_style', 'density']),
  'map-topics': new Set(['topic_model', 'force', 'options', 'output_dir']),
  'summary-templates': new Set(['operation', 'id', 'name', 'description', 'instructions']),
  'regenerate-summary': new Set(['data_path', 'summary_style', 'summary_template']),
  'translate-subtitles': new Set(['data_path', 'language', 'mode', 'formats']),
  'ask-transcript': new Set(['data_path', 'question', 'model', 'history']),
};

function cloneDefined<T extends Record<string, any>>(data: T): T {
  const out: Record<string, any> = {};
  for (const [key, val] of Object.entries(data)) {
    if (val !== undefined) out[key] = structuredClone(val);
  }
  return out as T;
}

function object(value: unknown, label = 'Objeto inválido.'): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label);
  return value as Record<string, any>;
}

function assertMaxJsonBytes(value: unknown, maxBytes: number, message: string): void {
  let encoded: string;
  try { encoded = JSON.stringify(value) ?? ''; }
  catch { throw new Error(message); }
  if (encoded.length > maxBytes) throw new Error(message);
}

function assertKnownKeys(data: Record<string, any>, allowed: Set<string>, label: string): void {
  for (const key of Object.keys(data)) {
    if (!allowed.has(key)) throw new Error(`Campo desconhecido em ${label}: ${key}`);
  }
}

function string(value: unknown, key: string, max = 8192, { nonEmpty = false, singleLine = false } = {}): string {
  if (typeof value !== 'string' || value.length > max || value.includes('\0')) throw new Error(`Texto inválido: ${key}`);
  if (singleLine && /[\r\n]/.test(value)) throw new Error(`Texto inválido: ${key}`);
  if (nonEmpty && !value.trim()) throw new Error(`Texto obrigatório: ${key}`);
  return value;
}

export function parseAbsolutePath(value: unknown, key = 'caminho'): string {
  const text = string(value, key, 4096, { nonEmpty: true, singleLine: true });
  if (!path.isAbsolute(text)) throw new Error(`Caminho completo obrigatório: ${key}`);
  return path.resolve(text);
}

export function parseBoolean(value: unknown, key: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`Booleano inválido: ${key}`);
  return value;
}

export function parseWatchFolderRequest(value: unknown): import('./contracts.js').WatchFolderRequest {
  const data = object(value, 'Regra de pasta inválida.');
  assertMaxJsonBytes(data, MAX_OPTIONS_BYTES, 'Regra excede o tamanho permitido.');
  assertKnownKeys(data, new Set(['folder', 'recursive', 'goal', 'options', 'autoStart', 'includeExisting', 'confirmExisting', 'stabilitySeconds']), 'pasta monitorada');
  const folder = parseAbsolutePath(data.folder);
  if (/^[\\/]{2}/.test(folder)) throw new Error('Escolha uma pasta local, sem caminho de rede.');
  if (!['meeting', 'subtitles', 'quick', 'technical', 'custom'].includes(data.goal)) throw new Error('Objetivo inválido.');
  for (const key of ['recursive', 'autoStart', 'includeExisting']) parseBoolean(data[key], key);
  if (data.confirmExisting !== undefined) parseBoolean(data.confirmExisting, 'confirmExisting');
  if (data.includeExisting && data.confirmExisting !== true) throw new Error('Confirme a inclusão dos arquivos existentes.');
  if (!Number.isInteger(data.stabilitySeconds) || data.stabilitySeconds < 5 || data.stabilitySeconds > 300) throw new Error('Estabilidade deve ser de 5 a 300 segundos.');
  const options = parseOptions(data.options, true);
  if (options.postprocess_from || options.retry_outputs || options.retry_video) throw new Error('Use opções de um novo trabalho.');
  return { folder, recursive: data.recursive, goal: data.goal, options, autoStart: data.autoStart, includeExisting: data.includeExisting, stabilitySeconds: data.stabilitySeconds };
}

function parseLimits(value: unknown): ResourceLimits {
  const limits = object(value, 'Limites inválidos.');
  assertKnownKeys(limits, ALLOWED_LIMIT_KEYS, 'limites');
  for (const key of ALLOWED_LIMIT_KEYS) {
    const num = limits[key];
    const min = key === 'gpu_percent' ? 0 : 10;
    if (typeof num !== 'number' || !Number.isInteger(num) || num < min || num > 100) {
      throw new Error(`Limite inválido: ${key}`);
    }
  }
  return structuredClone(limits) as ResourceLimits;
}

export function parseDownloadLimits(value: unknown): DownloadLimitsConfig {
  const limits = object(value, 'Limites de download inválidos.');
  assertKnownKeys(limits, ALLOWED_DOWNLOAD_LIMIT_KEYS, 'limites de download');
  const maxMbps = limits.max_mb_per_sec ?? 0;
  const minFreeGb = limits.min_free_gb ?? 1;
  const maxRetries = limits.max_retries ?? 2;
  if (typeof maxMbps !== 'number' || !Number.isFinite(maxMbps) || maxMbps < 0 || maxMbps > 10_000) {
    throw new Error('Limite de velocidade inválido (0 a 10000 MB/s).');
  }
  if (typeof minFreeGb !== 'number' || !Number.isFinite(minFreeGb) || minFreeGb < 0 || minFreeGb > 1000) {
    throw new Error('Espaço mínimo livre inválido (0 a 1000 GB).');
  }
  if (typeof maxRetries !== 'number' || !Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 5) {
    throw new Error('Número máximo de tentativas inválido (0 a 5).');
  }
  return { max_mb_per_sec: maxMbps, min_free_gb: minFreeGb, max_retries: maxRetries };
}

function parseOutputsMap(value: unknown, label: string): Record<string, string> {
  const outputs = object(value, `Mapa inválido: ${label}`);
  const entries = Object.entries(outputs);
  if (entries.length > 64) throw new Error(`Mapa excede o limite: ${label}`);
  for (const [k, v] of entries) {
    string(k, `${label}.chave`, 128, { nonEmpty: true, singleLine: true });
    string(v, label, 4096, { singleLine: true });
  }
  return structuredClone(outputs) as Record<string, string>;
}

export function parseSpeakerHints(value: unknown): string[] | null {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length > MAX_SPEAKER_HINTS) throw new Error('Lista de falantes esperados inválida.');
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const entry of value) {
    const raw = string(entry, 'speaker_hints[]', MAX_SPEAKER_HINT_LENGTH, { singleLine: true }).trim();
    if (!raw) continue;
    const key = raw.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      cleaned.push(raw);
    }
  }
  return cleaned.length > 0 ? cleaned : null;
}

function parseProgressMeta(value: unknown): ProgressMeta {
  const data = object(value, 'Metadados de progresso inválidos.');
  assertKnownKeys(data, ALLOWED_PROGRESS_META_KEYS, 'progressMeta');
  const out: ProgressMeta = {};
  if (data.substage !== undefined) out.substage = string(data.substage, 'substage', 128, { nonEmpty: true, singleLine: true });
  if (data.indeterminate !== undefined) out.indeterminate = parseBoolean(data.indeterminate, 'indeterminate');
  for (const numKey of ['audio_pos', 'audio_total', 'speed_x'] as const) {
    const raw = data[numKey];
    if (raw !== undefined) {
      if (raw === null) out[numKey] = null;
      else if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) out[numKey] = raw;
      else throw new Error(`Número inválido em progresso: ${numKey}`);
    }
  }
  if (data.engine_label !== undefined) {
    out.engine_label = data.engine_label === null ? null : string(data.engine_label, 'engine_label', 256, { singleLine: true });
  }
  return out;
}

export function parseOptions(value: unknown, partial = false, { allowOllamaHostReset = false } = {}): JobOptions {
  const data = object(value, 'Opções inválidas.');
  assertMaxJsonBytes(data, MAX_OPTIONS_BYTES, 'Opções excedem o tamanho permitido.');
  assertKnownKeys(data, ALLOWED_OPTION_KEYS, 'opções');
  if (data.meeting_preset != null) parseMeetingPreset(data.meeting_preset);
  if (data.project_snapshot != null) parseProjectSnapshot(data.project_snapshot);
  if (data.summary_template != null) parseSummaryTemplate(data.summary_template);
  if (data.subtitle_translation != null) parseSubtitleTranslation(data.subtitle_translation);
  if (data.speaker_hints !== undefined) parseSpeakerHints(data.speaker_hints);
  if (data.video_style != null) normalizeVideoStyle(data.video_style);
  if (data.output_plan != null) normalizeOutputPlan(data.output_plan, OPTION_ENUMS.subtitle_density.includes(data.subtitle_density) ? data.subtitle_density : 'equilibrada');

  for (const [key, val] of Object.entries(data)) {
    if (val === undefined) continue;
    if (key === 'hf_token') throw new Error('HF_TOKEN deve vir do ambiente.');
    if (OPTION_STRINGS.has(key) && !(val === null && (key === 'language' || key === 'initial_prompt'))) {
      const max = key === 'initial_prompt' ? 8192 : ['input_path', 'output_dir', 'models_dir', 'postprocess_from', 'model'].includes(key) ? 4096 : key === 'ollama_host' ? 2048 : 256;
      string(val, key, max, { singleLine: key !== 'initial_prompt' });
    }
    if (OPTION_BOOLEANS.has(key)) parseBoolean(val, key);
    if (key in OPTION_RANGES && !(val === null && (key === 'num_speakers' || key === 'min_speakers' || key === 'max_speakers'))) {
      const [min, max] = OPTION_RANGES[key];
      const allowFloat = key === 'temperature' || key === 'speaker_threshold' || key.startsWith('asr_review_');
      if (typeof val !== 'number' || !Number.isFinite(val) || val < min || val > max || (!allowFloat && !Number.isInteger(val))) {
        throw new Error(`Número inválido: ${key}`);
      }
    }
  }

  for (const key of ['input_path', 'output_dir', 'models_dir', 'postprocess_from']) {
    if (data[key] !== undefined) parseAbsolutePath(data[key], key);
  }
  if (data.model !== undefined) {
    if (!MODEL_CHOICES.has(data.model) && !path.isAbsolute(data.model)) {
      throw new Error(`Modelo inválido: ${data.model}`);
    }
  }
  if (data.asr_review_model && !MODEL_CHOICES.has(data.asr_review_model) && !path.isAbsolute(data.asr_review_model)) {
    throw new Error('Modelo da segunda passada inválido.');
  }
  if (data.ollama_model !== undefined) {
    if (!data.ollama_model || /\s/.test(data.ollama_model)) throw new Error('Modelo Ollama inválido: ollama_model');
  }
  if (data.ollama_fallback_model !== undefined) {
    if (/\s/.test(data.ollama_fallback_model)) throw new Error('Modelo reserva inválido: ollama_fallback_model');
  }
  if (data.ollama_topic_model !== undefined) {
    if (/\s/.test(data.ollama_topic_model)) throw new Error('Modelo de texto inválido: ollama_topic_model');
  }
  if (typeof data.min_speakers === 'number' && typeof data.max_speakers === 'number' && data.min_speakers > data.max_speakers) {
    throw new Error('min_speakers não pode ser maior que max_speakers.');
  }
  if (data.ollama_num_ctx > 0 && data.ollama_num_ctx < 512) throw new Error('Contexto mínimo: 512 tokens.');
  if (data.asr_chunk_seconds > 0 && data.asr_chunk_seconds < 30) throw new Error('Janela ASR mínima: 30 segundos.');
  if (!partial && (!data.input_path || !data.output_dir)) throw new Error('Entrada e saída obrigatórias.');

  for (const [key, choices] of Object.entries(OPTION_ENUMS)) {
    if (data[key] !== undefined && !choices.includes(data[key])) throw new Error(`Opção inválida: ${key}`);
  }
  if (data.ollama_host !== undefined && !(allowOllamaHostReset && data.ollama_host === '')) {
    let url: URL;
    try { url = new URL(data.ollama_host); }
    catch { throw new Error('Endpoint Ollama inválido.'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname || url.search || url.hash) {
      throw new Error('Endpoint Ollama inválido.');
    }
  }
  if (data.limits !== undefined) parseLimits(data.limits);
  const out = cloneDefined(data) as JobOptions;
  if (out.speaker_hints !== undefined) out.speaker_hints = parseSpeakerHints(out.speaker_hints);
  return out;
}

export function parsePreferences(value: unknown, { allowLegacyDiskKeys = false } = {}): Preferences {
  const data = object(value, 'Preferências inválidas.');
  assertMaxJsonBytes(data, MAX_OPTIONS_BYTES, 'Preferências excedem o tamanho permitido.');
  assertKnownKeys(data, allowLegacyDiskKeys ? LEGACY_DISK_PREF_KEYS : ALLOWED_PREF_KEYS, 'preferências');
  if (data.theme !== undefined && !['auto', 'claro', 'escuro'].includes(data.theme)) throw new Error('Tema inválido.');
  if (data.ui_mode !== undefined && !['simple', 'advanced'].includes(data.ui_mode)) throw new Error('Modo de visualização inválido.');
  if (data.open_folder !== undefined) parseBoolean(data.open_folder, 'open_folder');
  if (data.notify_on_complete !== undefined) parseBoolean(data.notify_on_complete, 'notify_on_complete');
  if (data.minimize_to_tray !== undefined) parseBoolean(data.minimize_to_tray, 'minimize_to_tray');
  if (data.download_limits !== undefined) parseDownloadLimits(data.download_limits);
  if (data.history_max_entries !== undefined) normalizeHistoryRetention(data.history_max_entries);
  if (data.meeting_preset_id !== undefined) string(data.meeting_preset_id, 'meeting_preset_id', 128, { singleLine: true });
  if (data.project_id !== undefined) string(data.project_id, 'project_id', 128, { singleLine: true });
  const options = data.options === undefined ? undefined : parseOptions(data.options, true, { allowOllamaHostReset: !allowLegacyDiskKeys });
  if (allowLegacyDiskKeys) {
    if (data.job !== undefined) object(data.job, 'Preferências legadas (job) inválidas.');
    if (data.gpu_bench !== undefined) object(data.gpu_bench, 'Medição de GPU (gpu_bench) inválida.');
  }
  parseOptions(Object.fromEntries(Object.entries(data).filter(([k]) => ['limits', 'ollama_model', 'ollama_think'].includes(k))), true);
  const clean = cloneDefined(data);
  if (options !== undefined) clean.options = options;
  return clean as Preferences;
}

function parseScheduleOptions(data: Record<string, any>, startsAtMs: number): QueueScheduleOptions {
  const out: QueueScheduleOptions = {};
  if (data.recurrence !== undefined) {
    if (!['once', 'daily', 'weekly'].includes(data.recurrence)) throw new Error('Recorrência de agendamento inválida.');
    out.recurrence = data.recurrence;
  }
  if (data.daysOfWeek !== undefined) {
    out.daysOfWeek = normalizeDaysOfWeek(data.daysOfWeek);
  }
  if ((out.recurrence ?? 'once') === 'weekly' && (!out.daysOfWeek || out.daysOfWeek.length === 0)) {
    throw new Error('Escolha ao menos um dia da semana para o agendamento semanal.');
  }
  if (data.localStartTime !== undefined) {
    const raw = string(data.localStartTime, 'localStartTime', 16, { nonEmpty: true, singleLine: true });
    if (!parseTimeOfDay(raw)) throw new Error('Horário inicial local inválido.');
    out.localStartTime = raw;
  }
  if (data.windowEndTime !== undefined) {
    if (data.windowEndTime === null) {
      out.windowEndTime = null;
    } else {
      const raw = string(data.windowEndTime, 'windowEndTime', 16, { nonEmpty: true, singleLine: true });
      if (!parseTimeOfDay(raw)) throw new Error('Horário de encerramento da janela inválido.');
      const effectiveStart = out.localStartTime ?? formatLocalTimeOfDay(startsAtMs);
      if (raw === effectiveStart) throw new Error('O fim da janela não pode ser igual ao horário de início.');
      out.windowEndTime = raw;
    }
  }
  if (data.pauseAtWindowEnd !== undefined) out.pauseAtWindowEnd = parseBoolean(data.pauseAtWindowEnd, 'pauseAtWindowEnd');
  if (data.requireAcPower !== undefined) out.requireAcPower = parseBoolean(data.requireAcPower, 'requireAcPower');
  if (data.requireIdle !== undefined) out.requireIdle = parseBoolean(data.requireIdle, 'requireIdle');
  if (data.idleMinutes !== undefined) {
    if (typeof data.idleMinutes !== 'number' || !Number.isInteger(data.idleMinutes) || data.idleMinutes < 1 || data.idleMinutes > MAX_IDLE_MINUTES) {
      throw new Error(`Tempo de ociosidade inválido (1 a ${MAX_IDLE_MINUTES} minutos).`);
    }
    out.idleMinutes = data.idleMinutes;
  }
  if (data.pauseWhenConditionsLost !== undefined) out.pauseWhenConditionsLost = parseBoolean(data.pauseWhenConditionsLost, 'pauseWhenConditionsLost');
  return out;
}

function parseScheduleObject(value: unknown): QueueSchedule {
  const schedule = object(value, 'Agendamento inválido.');
  assertKnownKeys(schedule, ALLOWED_SCHEDULE_KEYS, 'agendamento');
  string(schedule.id, 'schedule.id', 128, { nonEmpty: true, singleLine: true });
  string(schedule.startsAt, 'schedule.startsAt', 128, { nonEmpty: true, singleLine: true });
  const startsAtMs = Date.parse(schedule.startsAt);
  if (!Number.isFinite(startsAtMs)) throw new Error('Agendamento inválido.');
  parseBoolean(schedule.launchWhenClosed, 'schedule.launchWhenClosed');
  parseBoolean(schedule.wakeComputer, 'schedule.wakeComputer');
  if (schedule.taskName !== undefined) string(schedule.taskName, 'schedule.taskName', 256, { nonEmpty: true, singleLine: true });
  if (schedule.activeWindowEndAt !== undefined && schedule.activeWindowEndAt !== null) {
    string(schedule.activeWindowEndAt, 'schedule.activeWindowEndAt', 128, { nonEmpty: true, singleLine: true });
    if (!Number.isFinite(Date.parse(schedule.activeWindowEndAt))) throw new Error('Fim da janela ativa inválido.');
  }
  const extra = parseScheduleOptions(schedule, startsAtMs);
  return {
    id: schedule.id,
    startsAt: schedule.startsAt,
    launchWhenClosed: schedule.launchWhenClosed,
    wakeComputer: schedule.wakeComputer,
    ...(schedule.taskName !== undefined ? { taskName: schedule.taskName } : {}),
    ...(schedule.activeWindowEndAt !== undefined ? { activeWindowEndAt: schedule.activeWindowEndAt } : {}),
    ...extra,
  };
}

export function migrateStore(value: unknown): { store: QueueStore; migrated: boolean } {
  assertMaxJsonBytes(value, MAX_STORE_BYTES, 'Fila excede o tamanho permitido.');
  const legacy = Array.isArray(value);
  const data = legacy ? { version: 2, items: value, paused: false, schedule: null } : object(value, 'Formato da fila inválido ou versão desconhecida.');
  assertKnownKeys(data, ALLOWED_STORE_KEYS, 'fila');
  if (data.version !== 2 || !Array.isArray(data.items) || data.items.length > 10_000 || typeof data.paused !== 'boolean') {
    throw new Error('Formato da fila inválido ou versão desconhecida.');
  }
  const ids = new Set<string>();
  const items: QueueItem[] = [];
  for (const rawItem of data.items) {
    const item = object(rawItem, 'Item de fila inválido.');
    assertKnownKeys(item, ALLOWED_ITEM_KEYS, 'item da fila');
    string(item.id, 'id', 128, { nonEmpty: true, singleLine: true });
    if (ids.has(item.id)) throw new Error('Identificador de fila ausente ou duplicado.');
    ids.add(item.id);
    string(item.name, 'name', 1024, { nonEmpty: true, singleLine: true });
    string(item.stage, 'stage', 128, { singleLine: true });
    string(item.message, 'message', 100_000);
    if (typeof item.fraction !== 'number' || !Number.isFinite(item.fraction) || item.fraction < 0 || item.fraction > 1) {
      throw new Error('Progresso persistido inválido.');
    }
    if (item.outputs !== undefined) parseOutputsMap(item.outputs, 'outputs');
    if (item.deliveries !== undefined) parseDeliveries(item.deliveries, 'item.deliveries');
    if (item.outcome !== undefined && !JOB_OUTCOMES.includes(item.outcome)) throw new Error('Desfecho da fila inválido.');
    if (item.startedAt !== undefined && item.startedAt !== null && (typeof item.startedAt !== 'number' || !Number.isFinite(item.startedAt) || item.startedAt < 0)) {
      throw new Error('startedAt inválido.');
    }
    if (item.finishedAt !== undefined && item.finishedAt !== null && (typeof item.finishedAt !== 'number' || !Number.isFinite(item.finishedAt) || item.finishedAt < 0)) {
      throw new Error('finishedAt inválido.');
    }
    if (item.progressMeta !== undefined) parseProgressMeta(item.progressMeta);
    parseOptions(item.options);
    if (!['pending', 'running', 'paused', 'done', 'error', 'cancelled'].includes(item.status)) {
      throw new Error('Status da fila inválido.');
    }
    items.push(structuredClone(item) as QueueItem);
  }
  const schedule = data.schedule === null ? null : parseScheduleObject(data.schedule);
  if (data.watchReceipts !== undefined && (!Array.isArray(data.watchReceipts) || data.watchReceipts.length > 50_000 || data.watchReceipts.some((key: unknown) => typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)))) {
    throw new Error('Histórico de pastas monitoradas inválido.');
  }
  return { store: { version: 2, items, paused: data.paused, schedule, ...(data.watchReceipts ? { watchReceipts: [...new Set<string>(data.watchReceipts)] } : {}) }, migrated: legacy };
}

export function parseStore(value: unknown): QueueItem[] | QueueStore {
  const { store, migrated } = migrateStore(value);
  return migrated ? store.items : store;
}

export function parseEvent(value: unknown): WorkerEvent {
  const data = object(value, 'Evento do worker inválido.');
  assertMaxJsonBytes(data, MAX_EVENT_BYTES, 'Evento do worker excede o tamanho permitido.');
  assertKnownKeys(data, ALLOWED_EVENT_KEYS, 'evento');
  if (!['progress', 'state', 'outputs', 'done', 'error', 'cancelled'].includes(data.t)) throw new Error('Evento do worker inválido.');
  if (data.stage !== undefined) string(data.stage, 'stage', 128, { nonEmpty: true, singleLine: true });
  if (data.fraction !== undefined && (typeof data.fraction !== 'number' || !Number.isFinite(data.fraction) || data.fraction < 0 || data.fraction > 1)) {
    throw new Error('Progresso inválido.');
  }
  if (data.message !== undefined) string(data.message, 'message', 100_000);
  if (data.substage !== undefined) string(data.substage, 'substage', 128, { nonEmpty: true, singleLine: true });
  if (data.indeterminate !== undefined) parseBoolean(data.indeterminate, 'indeterminate');
  for (const numKey of ['audio_pos', 'audio_total', 'speed_x'] as const) {
    if (data[numKey] !== undefined && data[numKey] !== null) {
      if (typeof data[numKey] !== 'number' || !Number.isFinite(data[numKey]) || data[numKey] < 0) {
        throw new Error(`Número inválido no evento: ${numKey}`);
      }
    }
  }
  if (data.engine_label !== undefined && data.engine_label !== null) {
    string(data.engine_label, 'engine_label', 256, { singleLine: true });
  }
  if (data.t === 'state') {
    if (!['pausado', 'retomado', 'pausa_falhou', 'retoma_falhou', 'cancelado_local', 'travou', 'reiniciando', 'desistiu'].includes(data.kind)) throw new Error('Estado do worker inválido.');
  } else if (data.kind !== undefined) {
    string(data.kind, 'kind', 128, { nonEmpty: true, singleLine: true });
  }
  if (data.outcome !== undefined && ((data.t !== 'done' && data.t !== 'error') || !JOB_OUTCOMES.includes(data.outcome))) throw new Error('Desfecho do worker inválido.');
  if (data.t === 'done' || data.t === 'outputs' || (data.t === 'error' && data.result !== undefined)) parseOutputsMap(data.result, 'result');
  if (data.deliveries !== undefined) {
    if (data.t !== 'done' && data.t !== 'outputs' && data.t !== 'error') throw new Error('Evento do worker inválido.');
    parseDeliveries(data.deliveries, 'evento');
  }
  return structuredClone(data) as WorkerEvent;
}

export function parseTaskEvent(value: unknown): Record<string, any> {
  const data = object(value, 'Evento de manutenção inválido.');
  assertMaxJsonBytes(data, MAX_TASK_EVENT_BYTES, 'Evento de manutenção excede o tamanho permitido.');
  if (!['task-progress', 'task-done', 'error'].includes(data.t)) throw new Error('Evento de manutenção inválido.');
  if (data.t === 'task-progress') {
    assertKnownKeys(
      data,
      new Set(['t', 'fraction', 'message', 'downloaded_bytes', 'total_bytes', 'speed_bps', 'eta_seconds', 'indeterminate', 'substage', 'audio_pos', 'audio_total', 'speed_x', 'engine_label']),
      'evento de progresso de manutenção',
    );
    if (data.fraction !== undefined && data.fraction !== null && (typeof data.fraction !== 'number' || !Number.isFinite(data.fraction) || data.fraction < 0 || data.fraction > 1)) {
      throw new Error('Progresso de manutenção inválido.');
    }
    if (data.message !== undefined) string(data.message, 'message', 100_000);
    for (const byteKey of ['downloaded_bytes', 'total_bytes', 'speed_bps', 'eta_seconds'] as const) {
      if (data[byteKey] !== undefined && data[byteKey] !== null) {
        if (typeof data[byteKey] !== 'number' || !Number.isFinite(data[byteKey]) || data[byteKey] < 0) {
          throw new Error(`Métrica de progresso inválida: ${byteKey}`);
        }
      }
    }
  if (data.substage !== undefined) string(data.substage, 'substage', 128, { nonEmpty: true, singleLine: true });
  if (data.indeterminate !== undefined) parseBoolean(data.indeterminate, 'indeterminate');
  for (const numKey of ['audio_pos', 'audio_total', 'speed_x'] as const) {
    if (data[numKey] !== undefined && data[numKey] !== null) {
      if (typeof data[numKey] !== 'number' || !Number.isFinite(data[numKey]) || data[numKey] < 0) {
        throw new Error(`Número inválido no evento: ${numKey}`);
      }
    }
  }
  if (data.engine_label !== undefined && data.engine_label !== null) {
    string(data.engine_label, 'engine_label', 256, { singleLine: true });
  }
  } else if (data.t === 'task-done') {
    assertKnownKeys(data, new Set(['t', 'result']), 'resultado de manutenção');
    const result = object(data.result, 'Resultado de manutenção inválido.') as TaskResult;
    parseBoolean(result.ok, 'result.ok');
    if (result.library !== undefined) parseVoiceLibrary(result.library);
    if (result.project_library !== undefined) parseProjectLibrary(result.project_library);
    if (result.summary_template_library !== undefined) parseSummaryTemplateLibrary(result.summary_template_library);
  } else {
    assertKnownKeys(data, new Set(['t', 'message', 'kind']), 'erro de manutenção');
    if (data.message !== undefined) string(data.message, 'message', 100_000);
  if (data.substage !== undefined) string(data.substage, 'substage', 128, { nonEmpty: true, singleLine: true });
  if (data.indeterminate !== undefined) parseBoolean(data.indeterminate, 'indeterminate');
  for (const numKey of ['audio_pos', 'audio_total', 'speed_x'] as const) {
    if (data[numKey] !== undefined && data[numKey] !== null) {
      if (typeof data[numKey] !== 'number' || !Number.isFinite(data[numKey]) || data[numKey] < 0) {
        throw new Error(`Número inválido no evento: ${numKey}`);
      }
    }
  }
  if (data.engine_label !== undefined && data.engine_label !== null) {
    string(data.engine_label, 'engine_label', 256, { singleLine: true });
  }
    if (data.kind !== undefined) string(data.kind, 'kind', 128, { nonEmpty: true, singleLine: true });
  }
  return structuredClone(data);
}

function parseOllamaServiceState(raw: unknown, local: boolean, available: boolean) {
  const data = object(raw, 'Estado do serviço Ollama inválido.');
  if (data.status_code === undefined) return;
  if (!['ready', 'service_stopped', 'not_installed', 'unreachable_external', 'timeout', 'invalid_endpoint', 'api_error'].includes(data.status_code)) throw new Error('Estado Ollama desconhecido.');
  parseBoolean(data.binary_found, 'binary_found');
  parseBoolean(data.can_start_local, 'can_start_local');
  string(data.user_message, 'user_message', 8192, { nonEmpty: true });
  string(data.technical_detail, 'technical_detail', 8192);
  if (data.binary_path !== null) string(data.binary_path, 'binary_path', 4096, { nonEmpty: true, singleLine: true });
  if ((!local && (data.binary_found || data.binary_path || data.can_start_local)) ||
      (data.can_start_local && (available || data.status_code !== 'service_stopped' || !data.binary_found || !data.binary_path)) ||
      (data.status_code === 'ready') !== available) throw new Error('Estado Ollama inconsistente.');
}

export function parseInfoResult(action: string, value: unknown): Record<string, any> {
  const data = object(value, `Resposta inválida de ${action}.`);
  assertMaxJsonBytes(data, MAX_TASK_EVENT_BYTES, `Resposta de ${action} excede o tamanho permitido.`);
  if (data.t === 'error') return data;
  if (action === 'voices') parseVoiceLibrary(data.library);
  if (action === 'projects') parseProjectLibrary(data.library);
  if (action === 'summary-templates') parseSummaryTemplateLibrary(data.library);
  if (action === 'search-remove') {
    parseBoolean(data.ok, 'ok');
    if (typeof data.removed !== 'number' || !Number.isInteger(data.removed) || data.removed < 0) {
      throw new Error('Contagem inválida em search-remove.');
    }
  }
  if (action === 'video') return data;
  if (action === 'models') {
    if (!Array.isArray(data.models) || typeof data.available !== 'boolean') {
      throw new Error('Resposta inválida da listagem de modelos.');
    }
    for (const name of data.models) string(name, 'models[]', 256, { nonEmpty: true, singleLine: true });
    if (data.diagnosis !== undefined) {
      const diagnosis = object(data.diagnosis, 'Diagnóstico Ollama inválido.');
      const endpoint = object(diagnosis.endpoint, 'Destino Ollama inválido.');
      string(endpoint.host, 'endpoint.host', 2048, { nonEmpty: true, singleLine: true });
      parseBoolean(endpoint.local, 'endpoint.local');
      if (!['loopback', 'externo'].includes(endpoint.scope)) throw new Error('Escopo Ollama inválido.');
      parseBoolean(diagnosis.available, 'diagnosis.available');
      parseOllamaServiceState(diagnosis, endpoint.local, diagnosis.available);
      if (!Array.isArray(diagnosis.loaded) || !Array.isArray(diagnosis.models)) throw new Error('Modelos do diagnóstico inválidos.');
      for (const item of diagnosis.loaded) object(item, 'Modelo carregado inválido.');
    }
  } else if (action === 'model-catalog') {
    string(data.models_dir, 'models_dir', 4096, { nonEmpty: true, singleLine: true });
    if (!Array.isArray(data.asr) || !Array.isArray(data.diarization) || typeof data.ollama !== 'object' || !data.ollama) {
      throw new Error('Resposta inválida do catálogo de modelos.');
    }
    parseOllamaServiceState(data.ollama, data.ollama.local, data.ollama.available);
  } else if (action === 'hardware') {
    if (typeof data.cpu_count !== 'number' || !Number.isFinite(data.cpu_count)) {
      throw new Error('Resposta inválida do diagnóstico de hardware.');
    }
    if (data.environment !== undefined) {
      const environment = object(data.environment, 'Verificação do ambiente inválida.');
      parseBoolean(environment.ready, 'environment.ready');
      if (!Array.isArray(environment.checks) || environment.checks.length > 100) throw new Error('Itens do ambiente inválidos.');
      for (const rawCheck of environment.checks) {
        const check = object(rawCheck, 'Item do ambiente inválido.');
        string(check.item, 'check.item', 256, { nonEmpty: true, singleLine: true });
        parseBoolean(check.required, 'check.required'); parseBoolean(check.ok, 'check.ok');
        for (const key of ['path', 'version', 'reason', 'fix']) if (check[key] !== undefined && check[key] !== null) string(check[key], `check.${key}`, 100_000);
        if (check.free_bytes !== undefined && (typeof check.free_bytes !== 'number' || !Number.isFinite(check.free_bytes) || check.free_bytes < 0)) throw new Error('Espaço livre inválido.');
      }
    }
  }
  return data;
}

export function parseScheduleRequest(value: unknown): QueueScheduleRequest {
  const data = object(value, 'Agendamento inválido.');
  assertKnownKeys(data, ALLOWED_SCHEDULE_REQUEST_KEYS, 'agendamento');
  string(data.startsAt, 'startsAt', 128, { nonEmpty: true, singleLine: true });
  const startsAtMs = Date.parse(data.startsAt);
  if (!Number.isFinite(startsAtMs)) throw new Error('Horário de agendamento inválido.');
  parseBoolean(data.launchWhenClosed, 'launchWhenClosed');
  parseBoolean(data.wakeComputer, 'wakeComputer');
  const extra = parseScheduleOptions(data, startsAtMs);
  return {
    startsAt: data.startsAt,
    launchWhenClosed: data.launchWhenClosed,
    wakeComputer: data.wakeComputer,
    ...extra,
  };
}

export function parseScheduleReconcileAction(value: unknown): ScheduleReconcileAction {
  if (value === undefined) return 'check';
  if (typeof value !== 'string' || !['check', 'repair', 'keep-in-app', 'remove-orphans'].includes(value)) {
    throw new Error('Ação de reconciliação de agendamento inválida.');
  }
  return value as ScheduleReconcileAction;
}

function parseSubtitleCues(rawCues: unknown, allowOverlap = false) {
  if (!Array.isArray(rawCues) || rawCues.length > 50_000) throw new Error('Lista de legendas inválida.');
  let previousBoundary = 0;
  const ids = new Set<number>();
  const fields = new Set(['id', 'start', 'end', 'text', 'speaker', 'style_override', 'subtitle_preferences']);
  return rawCues.map(raw => {
    const cue = object(raw, 'Legenda inválida.');
    assertKnownKeys(cue, fields, 'legenda');
    if (!Number.isSafeInteger(cue.id) || cue.id < 0 || ids.has(cue.id)) throw new Error('ID de legenda inválido.');
    if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.start < previousBoundary ||
        cue.end <= cue.start || (!allowOverlap && cue.end - cue.start < 0.019999)) {
      throw new Error('Tempos de legenda inválidos ou sobrepostos.');
    }
    previousBoundary = allowOverlap ? cue.start : cue.end;
    ids.add(cue.id);
    return {
      id: cue.id, start: cue.start, end: cue.end,
      text: string(cue.text, 'texto', 32768, { nonEmpty: true }),
      speaker: cue.speaker == null ? null : string(cue.speaker, 'falante', 128, { singleLine: true }),
      style_override: normalizeCueStyle(cue.style_override ?? {}),
      ...(cue.subtitle_preferences !== undefined ? { subtitle_preferences: parseSubtitlePreferences(cue.subtitle_preferences) } : {}),
    };
  });
}

function parseClipName(raw: unknown): string {
  const name = string(raw, 'nome do clipe', 128, { nonEmpty: true, singleLine: true }).trim().replace(/\.mp4$/i, '');
  const reserved = /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\s*\.|$)/i;
  if (!name || /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name) || reserved.test(name)) {
    throw new Error('Escolha um nome de arquivo MP4 válido.');
  }
  return name + '.mp4';
}

export function parseTaskPayload(action: unknown, rawPayload: unknown): { action: TaskAction; payload: Record<string, unknown> } {
  if (typeof action !== 'string' || !ALLOWED_TASK_ACTIONS.has(action as TaskAction)) {
    throw new Error('Operação inválida.');
  }
  const typedAction = action as TaskAction;
  const payload = object(rawPayload, 'Payload da operação inválido.');
  const maxBytes = typedAction === 'edit-transcript' || typedAction === 'export-video-clip' ? MAX_TRANSCRIPT_EDIT_BYTES : MAX_OPTIONS_BYTES;
  assertMaxJsonBytes(payload, maxBytes, 'Payload da operação excede o tamanho permitido.');
  assertKnownKeys(payload, ALLOWED_TASK_PAYLOAD_KEYS[typedAction], `operação ${typedAction}`);
  if (typedAction === 'start-ollama') return { action: typedAction, payload: {} };
  if (typedAction === 'voice-profiles') return { action: typedAction, payload: parseVoiceTask(payload) };
  if (typedAction === 'projects') return { action: typedAction, payload: parseProjectTask(payload) };
  if (typedAction === 'summary-templates') return { action: typedAction, payload: parseSummaryTemplateTask(payload) };
  if (typedAction === 'translate-subtitles') {
    return { action: typedAction, payload: { data_path: parseMediaStreamRequest(payload.data_path), ...parseTranslationTask(payload) } };
  }
  if (typedAction === 'regenerate-summary') {
    const style = payload.summary_style ?? 'executivo';
    if (!OPTION_ENUMS.summary_style.includes(style)) throw new Error('Estilo de resumo inválido.');
    return { action: typedAction, payload: {
      data_path: parseMediaStreamRequest(payload.data_path),
      summary_style: style,
      summary_template: payload.summary_template == null ? null : parseSummaryTemplate(payload.summary_template),
    } };
  }

  if (typedAction === 'ask-transcript') {
    const out: Record<string, unknown> = {
      data_path: parseMediaStreamRequest(payload.data_path),
      question: string(payload.question, 'pergunta', 2000, { nonEmpty: true }).trim(),
    };
    if (!out.question) throw new Error('Informe uma pergunta.');
    if (payload.model !== undefined) {
      const model = string(payload.model, 'modelo', 256, { nonEmpty: true, singleLine: true }).trim();
      if (!model || /\s/.test(model)) throw new Error('Modelo de texto inválido.');
      out.model = model;
    }
    if (payload.history !== undefined) {
      if (!Array.isArray(payload.history) || payload.history.length > 8) throw new Error('Histórico deve conter no máximo 8 mensagens.');
      out.history = payload.history.map(raw => {
        const message = object(raw, 'Mensagem de histórico inválida.');
        assertKnownKeys(message, new Set(['role', 'content']), 'mensagem');
        if (!['user', 'assistant'].includes(message.role)) throw new Error('Papel de mensagem inválido.');
        return { role: message.role, content: string(message.content, 'mensagem', 4000, { nonEmpty: true }) };
      });
    }
    return { action: typedAction, payload: out };
  }

  if (typedAction === 'export-video-clip') {
    const dataPath = parseMediaStreamRequest(payload.data_path);
    const cues = parseSubtitleCues(payload.subtitle_cues, true);
    if (!cues.length) throw new Error('Selecione pelo menos uma legenda.');
    if (typeof payload.margin !== 'number' || !Number.isFinite(payload.margin) || payload.margin < 0 || payload.margin > 10) {
      throw new Error('A margem do clipe deve estar entre 0 e 10 segundos.');
    }
    if (payload.density !== undefined && !OPTION_ENUMS.subtitle_density.includes(payload.density)) throw new Error('Densidade de legenda inválida.');
    return { action: typedAction, payload: {
      data_path: dataPath,
      subtitle_cues: cues,
      name: parseClipName(payload.name),
      margin: payload.margin,
      burn_subtitles: parseBoolean(payload.burn_subtitles, 'burn_subtitles'),
      ...(payload.output_dir !== undefined ? { output_dir: parseAbsolutePath(payload.output_dir, 'output_dir') } : {}),
      ...(payload.video_style !== undefined ? { video_style: normalizeVideoStyle(payload.video_style) } : {}),
      ...(payload.density !== undefined ? { density: payload.density } : {}),
    } };
  }

  if (typedAction === 'map-topics') {
    const out: Record<string, unknown> = {};
    if (payload.topic_model !== undefined) {
      const m = string(payload.topic_model, 'topic_model', 256, { singleLine: true }).trim();
      if (/\s/.test(m)) throw new Error('Nome de modelo dedicado inválido.');
      if (m) out.topic_model = m;
    }
    if (payload.force !== undefined) out.force = parseBoolean(payload.force, 'force');
    if (payload.options !== undefined) out.options = parseOptions(payload.options, true);
    if (payload.output_dir !== undefined && payload.output_dir !== '') out.output_dir = parseAbsolutePath(payload.output_dir, 'output_dir');
    return { action: typedAction, payload: out };
  }

  if (typedAction === 'rename-job') {
    const dataPath = parseAbsolutePath(payload.data_path, 'data_path');
    if (!dataPath.toLowerCase().endsWith('.data.json')) {
      throw new Error('Caminho inválido: esperado arquivo .data.json.');
    }
    const out: Record<string, unknown> = { data_path: dataPath };
    if (payload.use_ai !== undefined) out.use_ai = parseBoolean(payload.use_ai, 'use_ai');
    if (payload.title !== undefined) {
      out.title = string(payload.title, 'title', 256, { singleLine: true }).trim();
    }
    if (!out.use_ai && (!out.title || typeof out.title !== 'string')) {
      throw new Error('Informe um título ou solicite geração por IA.');
    }
    if (payload.options !== undefined) out.options = parseOptions(payload.options, true);
    return { action: typedAction, payload: out };
  }

  if (typedAction === 'backfill') {
    const out: Record<string, unknown> = { output_dir: parseAbsolutePath(payload.output_dir, 'output_dir') };
    if (payload.data_path !== undefined) out.data_path = parseAbsolutePath(payload.data_path, 'data_path');
    if (payload.formats !== undefined) {
      if (!Array.isArray(payload.formats) || payload.formats.length === 0 || payload.formats.length > 2) {
        throw new Error('Escolha SRT, VTT ou os dois formatos.');
      }
      const seen = new Set<string>();
      for (const fmt of payload.formats) {
        if (fmt !== 'srt' && fmt !== 'vtt') throw new Error('Formato de legenda inválido.');
        seen.add(fmt);
      }
      out.formats = [...seen];
    }
    if (payload.density !== undefined) {
      if (!OPTION_ENUMS.subtitle_density.includes(payload.density)) throw new Error('Densidade de legenda inválida.');
      out.density = payload.density;
    }
    return { action: typedAction, payload: out };
  }

  if (typedAction === 'benchmark') {
    return { action: typedAction, payload: { options: parseOptions(payload.options, false) } };
  }

  if (typedAction === 'pull-model') {
    const model = string(payload.model, 'model', 256, { nonEmpty: true, singleLine: true }).trim();
    if (/\s/.test(model)) throw new Error('Nome de modelo Ollama inválido.');
    const out: Record<string, unknown> = { model };
    if (payload.options !== undefined) out.options = parseOptions(payload.options, true);
    if (payload.download_limits !== undefined) out.download_limits = parseDownloadLimits(payload.download_limits);
    return { action: typedAction, payload: out };
  }

  if (typedAction === 'install-model' || typedAction === 'uninstall-model') {
    const kind = string(payload.kind, 'kind', 64, { nonEmpty: true, singleLine: true }).trim() as ModelKind;
    if (!ALLOWED_MODEL_KINDS.has(kind)) throw new Error(`Tipo de modelo inválido: ${kind}`);
    const model = string(payload.model, 'model', 256, { nonEmpty: true, singleLine: true }).trim();
    if (/\s/.test(model)) throw new Error(`Nome de modelo inválido: ${model}`);
    if (kind === 'asr-ctranslate2' && !MODEL_CHOICES.has(model)) throw new Error(`Modelo Whisper inválido: ${model}`);
    if (kind === 'asr-onnx' && !ONNX_MODEL_CHOICES.has(model)) throw new Error(`Modelo ONNX inválido: ${model}`);
    if (kind === 'asr-vulkan' && !['tiny', 'small', 'medium', 'large-v3-turbo', 'large-v3'].includes(model)) throw new Error(`Modelo Vulkan inválido: ${model}`);
    if (kind === 'diarize-ecapa' && model !== 'ecapa') throw new Error(`Modelo ECAPA inválido: ${model}`);
    if (kind === 'diarize-pyannote' && model !== 'pyannote') throw new Error(`Modelo pyannote inválido: ${model}`);
    const out: Record<string, unknown> = { kind, model };
    if (payload.options !== undefined) out.options = parseOptions(payload.options, true);
    if (typedAction === 'install-model' && payload.download_limits !== undefined) {
      out.download_limits = parseDownloadLimits(payload.download_limits);
    }
    return { action: typedAction, payload: out };
  }

  if (typedAction === 'plan-migration') {
    const oldRoot = parseAbsolutePath(payload.old_root, 'old_root');
    const newRoot = parseAbsolutePath(payload.new_root, 'new_root');
    if (oldRoot === newRoot) throw new Error('Escolha uma pasta antiga e um destino diferente.');
    const out: Record<string, unknown> = { old_root: oldRoot, new_root: newRoot };
    if (payload.media_dirs !== undefined) {
      if (!Array.isArray(payload.media_dirs) || payload.media_dirs.length > 256) throw new Error('Lista de pastas de mídia inválida.');
      out.media_dirs = payload.media_dirs.map(entry => parseAbsolutePath(entry, 'media_dirs[]'));
    }
    if (payload.auto_title !== undefined) out.auto_title = parseBoolean(payload.auto_title, 'auto_title');
    if (payload.move_original !== undefined) out.move_original = parseBoolean(payload.move_original, 'move_original');
    if (payload.options !== undefined) out.options = parseOptions(payload.options, true);
    return { action: typedAction, payload: out };
  }

  if (typedAction === 'edit-transcript') {
    const dataPath = parseAbsolutePath(payload.data_path, 'data_path');
    if (!dataPath.toLowerCase().endsWith('.data.json')) {
      throw new Error('Caminho inválido: esperado arquivo .data.json.');
    }
    const out: Record<string, unknown> = { data_path: dataPath };
    if (payload.subtitle_cues !== undefined) {
      const revision = string(payload.expected_revision, 'expected_revision', 64);
      if (!/^[a-f0-9]{64}$/.test(revision)) throw new Error('Revisão inválida.');
      out.subtitle_cues = parseSubtitleCues(payload.subtitle_cues);
      out.expected_revision = revision;
    }
    if (payload.expected_segment_count !== undefined) {
      if (
        typeof payload.expected_segment_count !== 'number' ||
        !Number.isInteger(payload.expected_segment_count) ||
        payload.expected_segment_count < 0
      ) {
        throw new Error('expected_segment_count inválido.');
      }
      out.expected_segment_count = payload.expected_segment_count;
    }
    if (payload.include_vtt !== undefined) {
      out.include_vtt = parseBoolean(payload.include_vtt, 'include_vtt');
    }
    if (payload.density !== undefined) {
      if (!OPTION_ENUMS.subtitle_density.includes(payload.density)) throw new Error('Densidade de legenda inválida.');
      out.density = payload.density;
    }
    if (payload.speaker_renames !== undefined) {
      const renames = object(payload.speaker_renames, 'speaker_renames inválido.');
      const entries = Object.entries(renames);
      if (entries.length > 512) throw new Error('speaker_renames excede o limite de entradas.');
      const cleanRenames: Record<string, string | null> = {};
      for (const [oldName, nextName] of entries) {
        string(oldName, 'speaker_renames.chave', 128, { nonEmpty: true, singleLine: true });
        if (nextName === null) cleanRenames[oldName] = null;
        else cleanRenames[oldName] = string(nextName, `speaker_renames[${oldName}]`, 128, { singleLine: true });
      }
      out.speaker_renames = cleanRenames;
    }
    if (payload.edits !== undefined) {
      if (!Array.isArray(payload.edits) || payload.edits.length > 50_000) {
        throw new Error('Lista de edições inválida.');
      }
      const allowedEditKeys = new Set(['index', 'id', 'text', 'speaker']);
      out.edits = payload.edits.map((rawEntry, pos) => {
        const entry = object(rawEntry, `edits[${pos}] inválido.`);
        assertKnownKeys(entry, allowedEditKeys, `edits[${pos}]`);
        if (typeof entry.index !== 'number' || !Number.isInteger(entry.index) || entry.index < 0) {
          throw new Error(`edits[${pos}].index inválido.`);
        }
        const hasText = entry.text !== undefined;
        const hasSpeaker = entry.speaker !== undefined;
        if (!hasText && !hasSpeaker) {
          throw new Error(`edits[${pos}] precisa alterar text ou speaker.`);
        }
        const clean: Record<string, unknown> = { index: entry.index };
        if (entry.id !== undefined) {
          if (typeof entry.id !== 'number' || !Number.isInteger(entry.id) || entry.id < 0) {
            throw new Error(`edits[${pos}].id inválido.`);
          }
          clean.id = entry.id;
        }
        if (hasText) clean.text = string(entry.text, `edits[${pos}].text`, 32768);
        if (hasSpeaker) {
          clean.speaker = entry.speaker === null ? null : string(entry.speaker, `edits[${pos}].speaker`, 128, { singleLine: true });
        }
        return clean;
      });
    }
    return { action: typedAction, payload: out };
  }

  const planToken = string(payload.planToken, 'planToken', 128, { nonEmpty: true, singleLine: true });
  return { action: typedAction, payload: { planToken } };
}

export function parseAudioClipRequest(rawValue: unknown): { dataPath: string; start: number; end: number } {
  const data = object(rawValue, 'Pedido de áudio inválido.');
  assertKnownKeys(data, new Set(['dataPath', 'start', 'end']), 'read-audio-clip');
  const dataPath = parseAbsolutePath(data.dataPath, 'dataPath');
  if (!dataPath.toLowerCase().endsWith('.data.json')) {
    throw new Error('Caminho inválido: esperado arquivo .data.json.');
  }
  const start = data.start;
  const end = data.end;
  if (typeof start !== 'number' || !Number.isFinite(start) || start < 0) {
    throw new Error('Tempo inicial inválido para reprodução.');
  }
  if (typeof end !== 'number' || !Number.isFinite(end) || end <= start) {
    throw new Error('Tempo final inválido para reprodução.');
  }
  return { dataPath, start, end };
}

export function parseVoiceSampleRequest(rawValue: unknown): string {
  const data = object(rawValue, 'Pedido de amostra inválido.');
  assertKnownKeys(data, new Set(['sourcePath']), 'read-voice-sample');
  const sourcePath = parseAbsolutePath(data.sourcePath, 'sourcePath');
  if (!VOICE_SAMPLE_EXTENSIONS.includes(path.extname(sourcePath).slice(1).toLowerCase())) {
    throw new Error('Escolha um arquivo de áudio ou vídeo para a amostra de voz.');
  }
  return sourcePath;
}

export function parseMediaStreamRequest(rawValue: unknown): string {
  const rawPath =
    rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue) && 'dataPath' in rawValue
      ? (rawValue as { dataPath: unknown }).dataPath
      : rawValue;
  const dataPath = parseAbsolutePath(rawPath, 'dataPath');
  if (!dataPath.toLowerCase().endsWith('.data.json')) {
    throw new Error('Caminho inválido: esperado arquivo .data.json.');
  }
  return dataPath;
}

export function parseOpenMediaStreamRequest(rawValue: unknown): OpenMediaStreamRequest {
  if (rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue) && 'artifactPath' in rawValue) {
    const data = rawValue as Record<string, unknown>;
    assertKnownKeys(data, new Set(['dataPath', 'artifactPath']), 'open-media-stream');
    if (data.artifactPath !== undefined) {
      const artifactPath = parseAbsolutePath(data.artifactPath, 'artifactPath');
      if (!/\.legendado\.(mp4|mkv)$/i.test(artifactPath)) {
        throw new Error('Caminho inválido: esperado vídeo legendado (.legendado.mp4 ou .legendado.mkv).');
      }
      const out: OpenMediaStreamRequest = { artifactPath };
      if (data.dataPath !== undefined && data.dataPath !== '') {
        out.dataPath = parseMediaStreamRequest(data.dataPath);
      }
      return out;
    }
  }
  return { dataPath: parseMediaStreamRequest(rawValue) };
}

export function parseWorkDeleteRequest(rawValue: unknown): WorkDeleteRequest {
  const data = object(rawValue, 'Pedido de exclusão de trabalho inválido.');
  assertKnownKeys(
    data,
    new Set([
      'workId',
      'dataPath',
      'artifactPaths',
      'historyFinishedAt',
      'historyInputPath',
      'historyDataPath',
      'historyReportPath',
      'preserveOriginal',
    ]),
    'exclusão de trabalho',
  );
  const out: WorkDeleteRequest = {
    workId: string(data.workId, 'workId', 4096, { nonEmpty: true, singleLine: true }),
  };
  if (data.dataPath !== undefined && data.dataPath !== '') {
    out.dataPath = parseMediaStreamRequest(data.dataPath);
  }
  if (data.artifactPaths !== undefined) {
    if (!Array.isArray(data.artifactPaths) || data.artifactPaths.length > 256) {
      throw new Error('Lista de arquivos do trabalho inválida.');
    }
    out.artifactPaths = data.artifactPaths.map((entry, idx) => parseAbsolutePath(entry, `artifactPaths[${idx}]`));
  }
  if (data.historyFinishedAt !== undefined) {
    out.historyFinishedAt = string(data.historyFinishedAt, 'historyFinishedAt', 128, { singleLine: true });
  }
  if (data.historyInputPath !== undefined) {
    out.historyInputPath = string(data.historyInputPath, 'historyInputPath', 4096, { singleLine: true });
  }
  if (data.historyDataPath !== undefined) {
    out.historyDataPath = string(data.historyDataPath, 'historyDataPath', 4096, { singleLine: true });
  }
  if (data.historyReportPath !== undefined) {
    out.historyReportPath = string(data.historyReportPath, 'historyReportPath', 4096, { singleLine: true });
  }
  if (data.preserveOriginal !== undefined) {
    out.preserveOriginal = parseBoolean(data.preserveOriginal, 'preserveOriginal');
  }
  return out;
}

export function parseOutputSummaryOptions(rawValue: unknown): { includeWords?: boolean; editor?: boolean } | undefined {
  if (rawValue === undefined) return undefined;
  const data = object(rawValue, 'Opções de leitura de resumo inválidas.');
  assertKnownKeys(data, new Set(['includeWords','editor']), 'opções de resumo');
  const out: { includeWords?: boolean; editor?: boolean } = {};
  if (data.editor !== undefined) out.editor = parseBoolean(data.editor, 'editor');
  if (data.includeWords !== undefined) {
    out.includeWords = parseBoolean(data.includeWords, 'includeWords');
  }
  return out;
}

export function parseMediaPaths(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 10_000) throw new Error('Lista de caminhos inválida.');
  return value.map(entry => parseAbsolutePath(entry, 'paths[]'));
}

export function parseMediaFromPathsOptions(rawValue: unknown): { requireMediaExtension?: boolean } | undefined {
  if (rawValue === undefined) return undefined;
  const data = object(rawValue, 'Opções de leitura de mídia inválidas.');
  assertKnownKeys(data, new Set(['requireMediaExtension']), 'opções de leitura de mídia');
  const out: { requireMediaExtension?: boolean } = {};
  if (data.requireMediaExtension !== undefined) {
    out.requireMediaExtension = parseBoolean(data.requireMediaExtension, 'requireMediaExtension');
  }
  return out;
}

export function parseDialogFilters(value: unknown): { name: string; extensions: string[] }[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 32) throw new Error('Filtros de arquivo inválidos.');
  return value.map(entry => {
    const item = object(entry, 'Filtro de arquivo inválido.');
    assertKnownKeys(item, new Set(['name', 'extensions']), 'filtro de arquivo');
    const name = string(item.name, 'filters[].name', 128, { nonEmpty: true, singleLine: true });
    if (!Array.isArray(item.extensions) || item.extensions.length === 0 || item.extensions.length > 128) {
      throw new Error('Extensões de filtro inválidas.');
    }
    const extensions = item.extensions.map((ext: unknown) => {
      const clean = string(ext, 'filters[].extensions[]', 32, { nonEmpty: true, singleLine: true });
      if (clean !== '*' && !/^[a-zA-Z0-9_-]+$/.test(clean)) throw new Error(`Extensão inválida: ${clean}`);
      return clean;
    });
    return { name, extensions };
  });
}

export function parseJobId(value: unknown): string {
  return string(value, 'id', 128, { nonEmpty: true, singleLine: true });
}

export function parseReorderIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 10_000) throw new Error('Lista de reordenação inválida.');
  return value.map(id => parseJobId(id));
}

export function parseCopyText(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_COPY_TEXT_CHARS) throw new Error('Texto inválido.');
  return value;
}

export const MAX_LOG_EXPORT_BYTES = 4 * 1024 * 1024;

export function parseLogExportRequest(value: unknown): import('./contracts.js').LogExportRequest {
  const data = object(value, 'Exportação de log inválida.');
  assertKnownKeys(data, new Set(['source', 'scope', 'text']), 'exportação de log');
  if (data.source !== 'worker' && data.source !== 'app') throw new Error('Fonte de log inválida.');
  if (data.scope === 'complete') {
    if (data.text !== undefined) throw new Error('O arquivo completo é lido diretamente da fonte.');
    return { source: data.source, scope: 'complete' };
  }
  if (data.scope !== 'filtered' || typeof data.text !== 'string'
    || Buffer.byteLength(data.text, 'utf8') > MAX_LOG_EXPORT_BYTES) {
    throw new Error('Conteúdo de exportação inválido ou acima de 4 MiB.');
  }
  return { source: data.source, scope: 'filtered', text: data.text };
}

export function parseOutputFilesOptions(value: unknown): OutputFilesQueryOptions | undefined {
  if (value === undefined) return undefined;
  const data = object(value, 'Opções de listagem inválidas.');
  assertKnownKeys(data, new Set(['extensions', 'scanKey']), 'opções de listagem');
  const out: OutputFilesQueryOptions = {};
  if (data.extensions !== undefined) {
    if (!Array.isArray(data.extensions) || data.extensions.length > 32) throw new Error('Extensões inválidas.');
    out.extensions = data.extensions.map(ext => {
      const clean = string(ext, 'extensions[]', 32, { nonEmpty: true, singleLine: true });
      if (!/^\.[a-zA-Z0-9._-]+$/.test(clean)) throw new Error(`Extensão inválida: ${clean}`);
      return clean.toLowerCase();
    });
  }
  if (data.scanKey !== undefined) {
    out.scanKey = string(data.scanKey, 'scanKey', 128, { nonEmpty: true, singleLine: true });
  }
  return out;
}

export function parseScanKey(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  return string(value, 'scanKey', 128, { nonEmpty: true, singleLine: true });
}

function parseLogCursorEntry(value: unknown, key: string): LogCursorEntry | null | undefined {
  if (value === undefined || value === null) return value;
  const data = object(value, `Cursor de log inválido: ${key}`);
  assertKnownKeys(data, new Set(['offset', 'ino', 'birthtimeMs']), `cursor.${key}`);
  for (const field of ['offset', 'ino', 'birthtimeMs'] as const) {
    const num = data[field];
    if (typeof num !== 'number' || !Number.isFinite(num) || num < 0) {
      throw new Error(`Cursor de log inválido: ${key}.${field}`);
    }
  }
  return { offset: data.offset, ino: data.ino, birthtimeMs: data.birthtimeMs };
}

export function parseLogCursor(value: unknown): LogCursor | undefined {
  if (value === undefined) return undefined;
  const data = object(value, 'Cursor de log inválido.');
  assertKnownKeys(data, new Set(['lauda', 'main', 'worker']), 'cursor de log');
  return {
    lauda: parseLogCursorEntry(data.lauda, 'lauda'),
    main: parseLogCursorEntry(data.main, 'main'),
    worker: parseLogCursorEntry(data.worker, 'worker'),
  };
}

export function parseHistoryRetentionRequest(value: unknown): { limit: number; applyNow: boolean } {
  const data = object(value, 'Política de retenção inválida.');
  assertKnownKeys(data, new Set(['limit', 'applyNow']), 'retenção do histórico');
  if (data.limit === undefined) throw new Error('Informe o limite de retenção.');
  const limit = normalizeHistoryRetention(data.limit);
  const applyNow = data.applyNow === undefined ? false : parseBoolean(data.applyNow, 'applyNow');
  return { limit, applyNow };
}

export function parseHistoryImportRequest(value: unknown): { filePath: string; mode: HistoryImportMode } {
  const data = object(value, 'Solicitação de importação inválida.');
  assertKnownKeys(data, new Set(['filePath', 'mode']), 'importação do histórico');
  const filePath = parseAbsolutePath(data.filePath, 'filePath');
  if (data.mode !== 'merge' && data.mode !== 'replace') {
    throw new Error('Modo de importação inválido: use merge ou replace.');
  }
  return { filePath, mode: data.mode };
}

export function parseCheckpointKeys(value: unknown): string[] {
  return normalizeCheckpointKeys(value);
}

export function parseVideoActionPayload(raw: unknown): Record<string, unknown> {
  const data = object(raw, 'Pedido de vídeo inválido.');
  assertMaxJsonBytes(data, MAX_OPTIONS_BYTES, 'Pedido de vídeo excede o tamanho permitido.');
  const allowed = new Set([
    'op', 'style', 'width', 'height', 'rotation', 'sar', 'sample_text', 'sample_speaker',
    'media_path', 'data_path', 'frame_seconds', 'cue_start', 'cue_end', 'density', 'profile_id', 'output_format', 'render_frame',
    'id', 'name', 'file_path', 'current_style',
    'request_id', 'kind',
  ]);
  assertKnownKeys(data, allowed, 'video-action');
  const op = string(data.op, 'op', 64, { nonEmpty: true, singleLine: true });
  if (!['timeline-data', 'cancel-timeline', 'editor-frame', 'capabilities', 'preview', 'list-presets', 'save-preset', 'delete-preset', 'import-template'].includes(op)) {
    throw new Error(`Operação de vídeo inválida: ${op}.`);
  }
  const out: Record<string, unknown> = { op };
  if (op === 'timeline-data' || op === 'cancel-timeline') {
    assertKnownKeys(data, new Set(['op', 'data_path', 'request_id', 'kind']), 'timeline');
    out.request_id = string(data.request_id, 'request_id', 96, { nonEmpty: true, singleLine: true });
    if (op === 'timeline-data') {
      out.data_path = parseMediaStreamRequest(data.data_path);
      if (data.kind !== 'waveform' && data.kind !== 'thumbnails') throw new Error('Referência de timeline inválida.');
      out.kind = data.kind;
    }
    return out;
  }
  if (op === 'editor-frame') {
    out.data_path = parseMediaStreamRequest(data.data_path);
    if (typeof data.frame_seconds !== 'number' || !Number.isFinite(data.frame_seconds) || data.frame_seconds < 0) throw new Error('Tempo de prévia inválido.');
    if (typeof data.cue_start !== 'number' || typeof data.cue_end !== 'number' ||
        !Number.isFinite(data.cue_start) || !Number.isFinite(data.cue_end) ||
        data.cue_start < 0 || data.cue_end <= data.cue_start || data.frame_seconds < data.cue_start || data.frame_seconds >= data.cue_end) throw new Error('Quadro fora da legenda ativa.');
    out.frame_seconds = data.frame_seconds;
    out.cue_start = data.cue_start;
    out.cue_end = data.cue_end;
  }
  if (data.style !== undefined && data.style !== null) out.style = normalizeVideoStyle(data.style);
  if (data.current_style !== undefined && data.current_style !== null) out.current_style = normalizeVideoStyle(data.current_style);
  if (data.width !== undefined) {
    if (typeof data.width !== 'number' || !Number.isInteger(data.width) || data.width < 120 || data.width > 7680) {
      throw new Error('Largura de prévia inválida.');
    }
    out.width = data.width;
  }
  if (data.height !== undefined) {
    if (typeof data.height !== 'number' || !Number.isInteger(data.height) || data.height < 120 || data.height > 7680) {
      throw new Error('Altura de prévia inválida.');
    }
    out.height = data.height;
  }
  if (data.rotation !== undefined) {
    if (typeof data.rotation !== 'number' || !Number.isInteger(data.rotation) || ![0, 90, 180, 270].includes(((data.rotation % 360) + 360) % 360)) {
      throw new Error('Rotação de prévia inválida.');
    }
    out.rotation = data.rotation;
  }
  if (data.sar !== undefined && data.sar !== null) out.sar = string(data.sar, 'sar', 32, { singleLine: true });
  if (data.sample_text !== undefined && data.sample_text !== null) out.sample_text = string(data.sample_text, 'sample_text', 4096);
  if (data.sample_speaker !== undefined && data.sample_speaker !== null) out.sample_speaker = string(data.sample_speaker, 'sample_speaker', 128, { singleLine: true });
  if (data.media_path !== undefined && data.media_path !== null && data.media_path !== '') out.media_path = parseAbsolutePath(data.media_path, 'media_path');
  if (data.density !== undefined) {
    if (!OPTION_ENUMS.subtitle_density.includes(data.density)) throw new Error('Densidade inválida.');
    out.density = data.density;
  }
  if (data.profile_id !== undefined) out.profile_id = string(data.profile_id, 'profile_id', 64, { nonEmpty: true, singleLine: true });
  if (data.output_format !== undefined) {
    if (!['mp4', 'mkv'].includes(data.output_format)) throw new Error('Formato de vídeo inválido.');
    out.output_format = data.output_format;
  }
  if (data.render_frame !== undefined) out.render_frame = parseBoolean(data.render_frame, 'render_frame');
  if (data.id !== undefined) out.id = string(data.id, 'id', 128, { nonEmpty: true, singleLine: true });
  if (data.name !== undefined) out.name = string(data.name, 'name', 80, { nonEmpty: true, singleLine: true });
  if (data.file_path !== undefined) out.file_path = parseAbsolutePath(data.file_path, 'file_path');
  return out;
}

export function parseUpdateSpeakersPayload(
  rawId: unknown,
  rawPatch: unknown,
): { id: string; patch: { speaker_hints?: string[] | null; meeting_preset?: MeetingPreset | null } } {
  const id = string(rawId, 'id', 128, { nonEmpty: true, singleLine: true });
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Identificador de trabalho inválido.');
  const data = object(rawPatch, 'Atualização de falantes inválida.');
  assertKnownKeys(data, new Set(['speaker_hints', 'meeting_preset']), 'falantes do item');
  const patch: { speaker_hints?: string[] | null; meeting_preset?: MeetingPreset | null } = {};
  if ('speaker_hints' in data) patch.speaker_hints = parseSpeakerHints(data.speaker_hints);
  if ('meeting_preset' in data) {
    patch.meeting_preset = data.meeting_preset == null ? null : parseMeetingPreset(data.meeting_preset) as MeetingPreset;
  }
  return { id, patch };
}

export function parseGlobalSearchRequest(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  const data = object(raw, 'Consulta de busca global inválida.');
  assertKnownKeys(data, new Set(['query', 'project_id', 'speaker', 'date_from', 'date_to', 'limit', 'refresh', 'output_dir']), 'busca global');
  const out: Record<string, unknown> = {};
  if (data.query !== undefined) out.query = string(data.query, 'query', 512, { singleLine: true });
  if (data.project_id !== undefined) out.project_id = string(data.project_id, 'project_id', 128, { singleLine: true });
  if (data.speaker !== undefined) out.speaker = string(data.speaker, 'speaker', 128, { singleLine: true });
  for (const dateKey of ['date_from', 'date_to'] as const) {
    if (data[dateKey] !== undefined && data[dateKey] !== '') {
      const d = string(data[dateKey], dateKey, 32, { singleLine: true }).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`Data inválida em ${dateKey} (use AAAA-MM-DD).`);
      out[dateKey] = d;
    }
  }
  if (data.limit !== undefined) {
    if (typeof data.limit !== 'number' || !Number.isInteger(data.limit) || data.limit < 1 || data.limit > 200) {
      throw new Error('Limite de busca inválido (1 a 200).');
    }
    out.limit = data.limit;
  }
  if (data.refresh !== undefined) out.refresh = parseBoolean(data.refresh, 'refresh');
  if (data.output_dir !== undefined && data.output_dir !== '') out.output_dir = parseAbsolutePath(data.output_dir, 'output_dir');
  return out;
}

export function parseTopicMapFilter(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  const data = object(raw, 'Filtro de mapa temático inválido.');
  assertKnownKeys(data, new Set(['project_id', 'query']), 'mapa temático');
  const out: Record<string, unknown> = {};
  if (data.project_id !== undefined) out.project_id = string(data.project_id, 'project_id', 128, { singleLine: true });
  if (data.query !== undefined) out.query = string(data.query, 'query', 256, { singleLine: true });
  return out;
}

function isValidCalendarDay(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

export function parseProjectDossierExportRequest(raw: unknown): ProjectDossierExportRequest {
  const data = object(raw, 'Pedido de exportação do dossiê inválido.');
  assertKnownKeys(data, new Set(['projectId', 'format', 'dateFrom', 'dateTo', 'outputDir', 'filePath']), 'dossiê do projeto');
  const projectId = string(data.projectId, 'projectId', 128, { nonEmpty: true, singleLine: true }).trim();
  const format = string(data.format, 'format', 16, { nonEmpty: true, singleLine: true }) as ProjectDossierFormat;
  if (!['md', 'docx', 'pdf'].includes(format)) {
    throw new Error('Formato de dossiê inválido (use md, docx ou pdf).');
  }
  const out: ProjectDossierExportRequest = { projectId, format };
  for (const key of ['dateFrom', 'dateTo'] as const) {
    if (data[key] !== undefined && data[key] !== null && data[key] !== '') {
      const clean = string(data[key], key, 32, { singleLine: true }).trim();
      if (!isValidCalendarDay(clean)) {
        throw new Error(`Data inválida em ${key} (use AAAA-MM-DD).`);
      }
      out[key] = clean;
    }
  }
  if (out.dateFrom && out.dateTo && out.dateFrom > out.dateTo) {
    throw new Error('A data inicial não pode ser posterior à data final.');
  }
  if (data.outputDir !== undefined && data.outputDir !== null && data.outputDir !== '') {
    out.outputDir = parseAbsolutePath(data.outputDir, 'outputDir');
  }
  if (data.filePath !== undefined && data.filePath !== null && data.filePath !== '') {
    out.filePath = parseAbsolutePath(data.filePath, 'filePath');
  }
  return out;
}
