export type Density = 'curta' | 'equilibrada' | 'longa';
export type ThinkLevel = 'off' | 'low' | 'medium' | 'high' | 'max';
export type SummaryStyle = 'executivo' | 'ata' | 'aula';
import type { SubtitleTranslationRequest, SubtitleTranslationStatus } from './subtitle-translation.js';
/** RUN-73: instruções de resumo escritas pelo usuário. */
export interface SummaryTemplate { id: string; name: string; description: string; instructions: string }
export interface SummaryTemplateLibrary { version: 1; templates: SummaryTemplate[] }
export type SpeechGrouping = 'grouped' | 'exact';
export interface ResourceLimits { cpu_percent: number; ram_percent: number; gpu_percent: number; vram_percent: number }
export interface JobOptions {
  input_path: string; output_dir: string; model: string; language: string | null;
  device: string; compute_type: string; beam_size: number; temperature: number;
  diarize: boolean; num_speakers?: number | null; min_speakers?: number | null; max_speakers?: number | null;
  force_num_speakers?: boolean;
  speaker_threshold?: number; diarize_backend?: string; summarize: boolean; summary_style?: SummaryStyle; visual: boolean;
  subtitle_density: Density; initial_prompt?: string; vad?: boolean; word_timestamps?: boolean;
  batch_size?: number; condition_on_previous_text?: boolean; write_txt?: boolean; write_transcript?: boolean;
  write_json?: boolean; write_srt?: boolean; write_vtt?: boolean; auto_title?: boolean;
  ai_file_naming?: boolean; create_zip?: boolean; move_original?: boolean;
  ollama_model?: string; ollama_fallback_model?: string; ollama_topic_model?: string; ollama_host?: string; ollama_think?: ThinkLevel;
  processing_profile?: 'auto' | 'cpu_only'; ollama_device?: 'auto' | 'cpu'; cpu_threads?: number;
  ollama_num_ctx?: number; ollama_timeout?: number; ollama_title_timeout?: number; ollama_retries?: number;
  ollama_allow_fallback?: boolean; ollama_unload?: boolean; postprocess_from?: string; asr_chunk_seconds?: number;
  limits?: ResourceLimits; models_dir?: string;
  asr_second_pass?: boolean; asr_review_model?: string; asr_review_logprob?: number;
  asr_review_no_speech?: number; asr_review_compression?: number;
  meeting_preset?: MeetingPreset | null;
  /** RUN-43: snapshot imutável do projeto selecionado no momento do enfileiramento. */
  project_snapshot?: ProjectSnapshot | null;
  /** RUN-73: cópia do template capturada ao enfileirar; substitui summary_style. */
  summary_template?: SummaryTemplate | null;
  /** RUN-74: traduz as legendas depois da transcrição, com a IA de texto. */
  subtitle_translation?: SubtitleTranslationRequest | null;
  /** RUN-74: tarefa translate do Whisper; a transcrição já sai em inglês. */
  asr_translate?: boolean;
  /** RUN-36: nomes esperados por arquivo individual (entra no contexto ASR/resumo). */
  speaker_hints?: string[] | null;
  /** RUN-31: 1 a N entregas; sem ele, o plano nasce dos write_* (migração). */
  output_plan?: OutputPlanEntry[] | null;
  /** RUN-33: estilo das legendas gravadas em vídeo. */
  video_style?: VideoSubtitleStyle | null;
  /** Com postprocess_from: regrava só as entregas do plano que faltaram. */
  retry_outputs?: boolean;
  /** Com postprocess_from: regrava somente a saída de vídeo legendado. */
  retry_video?: boolean;
}
export type OutputContent = 'report' | 'transcript' | 'subtitles' | 'data' | 'speech' | 'video';
export interface OutputPlanEntry { content: OutputContent; format: string; options: { density?: Density; times?: boolean; speakers?: boolean; grouping?: SpeechGrouping; include_summary?: boolean; profile?: string } }
export interface VideoSubtitleStyle {
  position: 'bottom' | 'middle' | 'top';
  alignment: 'left' | 'center' | 'right';
  margin_x_pct: number;
  margin_y_pct: number;
  font_family: string;
  bold: boolean;
  italic: boolean;
  font_size: number;
  min_font_size: number;
  text_color: string;
  outline_color: string;
  outline_width: number;
  shadow_color: string;
  shadow_depth: number;
  bg_color: string;
  bg_opacity: number;
  box_padding: number;
  line_spacing: number;
  letter_spacing: number;
  max_lines: number;
  show_speaker: boolean;
}
export interface VideoProfileInfo {
  id: string;
  format: string;
  label: string;
  description: string;
  video_codec: string;
  audio_codec: string;
  hardware: boolean;
  available: boolean;
  reason: string;
}
export interface VideoPreset {
  id: string;
  name: string;
  builtin?: boolean;
  style: VideoSubtitleStyle;
}
export interface VideoCapabilities {
  ffmpeg?: string;
  version?: string | null;
  has_ass_filter: boolean;
  has_subtitles_filter?: boolean;
  fonts: string[];
  has_fonts: boolean;
  ready: boolean;
  profiles: VideoProfileInfo[];
}
export interface VideoPreviewResult {
  ok: boolean;
  fits: boolean;
  error: string;
  audio_only: boolean;
  needs_reencode: boolean;
  estimated_bytes: number | null;
  geometry: {
    display_width: number;
    display_height: number;
    coded_width: number;
    coded_height: number;
    rotation: number;
    sar: number;
  };
  safe_rect: [number, number, number, number];
  requested_font_family: string;
  resolved_font_family: string;
  font_substituted: boolean;
  requested_font_size_px: number;
  min_legible_font_size_px: number;
  effective_font_size_px: number;
  warnings: string[];
  cues: {
    start: number;
    end: number;
    lines: string[];
    line_widths: number[];
    font_size_px: number;
    line_positions: [number, number][];
    box_rect: [number, number, number, number];
  }[];
  preview_png?: string | null;
  capabilities?: VideoCapabilities;
  profile?: VideoProfileInfo | null;
}
export type DeliveryState = 'done' | 'failed' | 'skipped' | 'pending' | 'cancelled';
export interface OutputDelivery { id: string; content?: string; format?: string; label?: string; status: DeliveryState; path?: string; error?: string }
export interface SubtitlePreferences { max_words?: number; target_cps?: number }
export interface VoicePerson { speech_rhythm?: { mean_cps: number; m2: number; samples: number }; subtitle_preferences?: SubtitlePreferences; id: string; name: string; embedding: number[] | null; samples: number; model: string }
export interface MeetingPreset { id: string; name: string; participants: VoicePerson[] }
export interface VoiceLibrary { version: 1; people: VoicePerson[]; presets: { id: string; name: string; person_ids: string[] }[] }
export interface VoiceMatch { speaker: string; person_id: string | null; name: string | null; similarity: number; status: 'confirmed' | 'suggestion' | 'guest'; label: string; reviewed_name?: string | null; review_status?: 'accepted' | 'corrected' | 'mixed' }
export interface ProjectReplacement { wrong: string; right: string }
export interface ProjectEntry {
  id: string;
  name: string;
  description: string;
  keywords: string[];
  replacements: ProjectReplacement[];
  meeting_preset_id: string | null;
}
export type ProjectSnapshot = ProjectEntry;
export interface ProjectLibrary { version: 1; projects: ProjectEntry[] }
export interface ProjectMentionOccurrence {
  segment_index: number;
  segment_id?: number;
  start: number;
  end: number;
  speaker: string | null;
  count: number;
  excerpt: string;
}
export interface ProjectKeywordMention {
  keyword: string;
  count: number;
  timestamps: number[];
  occurrences: ProjectMentionOccurrence[];
}
export interface DownloadLimitsConfig {
  max_mb_per_sec: number;
  min_free_gb: number;
  max_retries: number;
}
export type ModelKind = 'asr-ctranslate2' | 'asr-onnx' | 'asr-vulkan' | 'diarize-ecapa' | 'diarize-pyannote' | 'ollama';
export interface AsrModelVariant {
  kind: 'asr-ctranslate2' | 'asr-onnx' | 'asr-vulkan';
  repo: string;
  installed: boolean;
  size_bytes: number;
  est_size_gb: number;
  path: string;
  supported?: boolean;
}
export interface AsrCatalogEntry {
  id: string;
  description: string;
  recommended: boolean;
  expected_device: 'cuda' | 'directml' | 'vulkan' | 'cpu';
  device_badge: string;
  est_ram_gb: number;
  est_vram_gb: number;
  reason: string;
  ctranslate2: AsrModelVariant;
  onnx: AsrModelVariant & { supported: boolean };
  vulkan?: AsrModelVariant & { supported: boolean };
  gpu_state?: 'ready' | 'setup_required' | 'cpu_only';
  gpu_action?: string;
}
export interface DiarizationCatalogEntry {
  id: 'ecapa' | 'pyannote';
  kind: 'diarize-ecapa' | 'diarize-pyannote';
  name: string;
  repo: string;
  installed: boolean;
  size_bytes: number;
  est_size_gb: number;
  requires_token: boolean;
  has_token: boolean;
  runtime_available: boolean;
  path: string;
  description: string;
}
export interface OllamaInstalledModel {
  name: string;
  size_bytes: number | null;
  modified_at: string;
  parameter_size: string;
  quantization_level: string;
}
export interface OllamaServiceState {
  status_code?: 'ready' | 'service_stopped' | 'not_installed' | 'unreachable_external' | 'timeout' | 'invalid_endpoint' | 'api_error';
  binary_found?: boolean;
  binary_path?: string | null;
  can_start_local?: boolean;
  user_message?: string;
  technical_detail?: string;
}
export interface ModelCatalogResponse {
  models_dir: string;
  offline: boolean;
  disk: { free_bytes: number | null; total_bytes: number | null; used_bytes: number };
  asr: AsrCatalogEntry[];
  diarization: DiarizationCatalogEntry[];
  ollama: OllamaServiceState & {
    available: boolean;
    host: string;
    local: boolean;
    reason: string;
    installed_models: OllamaInstalledModel[];
    recommendations?: OllamaRecommendations | null;
  };
}
export interface Preferences {
  ui_mode?: 'simple' | 'advanced';
  theme: 'auto' | 'claro' | 'escuro'; options: Partial<JobOptions>; limits: ResourceLimits;
  download_limits?: DownloadLimitsConfig;
  ollama_model?: string; ollama_think?: ThinkLevel; open_folder?: boolean;
  history_max_entries?: number;
  /** Último preset escolhido; o snapshot com vetores só existe no item da fila. */
  meeting_preset_id?: string;
  /** RUN-43: último projeto escolhido; o snapshot imutável fica no item da fila. */
  project_id?: string;
  /** RUN-36: notificação nativa do Windows ao concluir/falhar trabalho. */
  notify_on_complete?: boolean;
  /** RUN-69: minimizar para a bandeja do Windows ao fechar quando houver fila ou pastas monitoradas. */
  minimize_to_tray?: boolean;
  [key: string]: unknown;
}
export interface EnvironmentCheck {
  item: string; required: boolean; ok: boolean; path?: string | null; version?: string | null;
  reason?: string; fix?: string; free_bytes?: number;
}
export interface EnvironmentReport {
  ready: boolean; checks: EnvironmentCheck[]; ollama?: Record<string, any>;
}
export interface AsrModelCompatibility {
  model: string;
  expected_device: 'cuda' | 'directml' | 'vulkan' | 'cpu';
  engine: 'ctranslate2' | 'onnx' | 'vulkan';
  device_badge: string;
  gpu_compatible: boolean;
  directml_capable: boolean;
  has_onnx_build: boolean;
  est_ram_gb: number;
  est_vram_gb: number;
  ram_sufficient: boolean;
  vram_sufficient: boolean;
  installed: boolean;
  local_state: 'instalado' | 'download necessário';
  reason_code: string;
  reason: string;
  gpu_state?: 'ready' | 'setup_required' | 'cpu_only';
  gpu_action?: string;
  vulkan_supported?: boolean;
  vulkan_installed?: boolean;
  vulkan_vram_gb?: number | null;
}
export interface AsrCompatibilityReport {
  recommended_model: string;
  recommended_reason: string;
  gpu_recommended_model: string | null;
  gpu_label: string | null;
  gpu_vendor: string | null;
  gpu_vram_gb: number | null;
  has_cuda: boolean;
  directml_available: boolean;
  directml_reason?: string;
  vulkan_available?: boolean;
  models: AsrModelCompatibility[];
}
export interface OllamaCatalogEntry {
  model: string;
  size_gb: number;
  runtime_gb: number;
  fit: 'Cabe na VRAM' | 'Misto GPU+RAM' | 'CPU';
  recommended: boolean;
  primary_recommended: boolean;
  installed: boolean;
  summary: string;
  warning: string;
}
export interface OllamaRecommendations {
  recommended_model: string;
  gpu_name: string | null;
  vram_gb: number | null;
  ram_gb: number | null;
  cpu_only: boolean;
  endpoint_local: boolean;
  current_model: string;
  current_fit: string;
  current_warning: string;
  catalog: OllamaCatalogEntry[];
}
export interface HardwareInfo {
  cpu_count: number; ram_gb: number | null; primary_gpu: string | null;
  gpus: { name: string; vram_gb: number | null; vendor: string }[];
  level: string; headline: string; advice: string[];
  findings: { item: string; value: string; level: string; note: string }[];
  presets: { key: string; label: string; blurb: string; limits: ResourceLimits }[];
  environment?: EnvironmentReport;
  directml_available: boolean; bench: Record<string, unknown>; error?: string;
  asr_compatibility?: AsrCompatibilityReport;
  ollama_recommendations?: OllamaRecommendations;
}
export interface OutputFileEntry { path: string; name: string; type: string; relativePath?: string; modifiedAt?: string }
export interface OutputWork {
  id: string; title: string; dataPath?: string; date?: string; duration?: number;
  status: string; outcome?: string; artifacts: OutputFileEntry[]; history?: HistoryItem;
  projectId?: string | null; projectName?: string | null;
}
export interface OutputFilesQueryOptions { extensions?: string[]; scanKey?: string }
export interface OutputSpeechWord { start: number; end: number; word: string; probability?: number | null }
export interface EditableSubtitle { subtitle_preferences?: SubtitlePreferences; id: number; start: number; end: number; text: string; speaker: string | null; style_override: Partial<VideoSubtitleStyle> }
export interface OutputSpeechSegment { subtitle_preferences?: SubtitlePreferences; style_override?: Partial<VideoSubtitleStyle>; id?: number; start: number; end: number; text: string; speaker?: string | null; words?: OutputSpeechWord[] }
export interface OutputDiarizationSummary {
  available: boolean;
  speaker_count: number | null;
  expected_speakers: number | null;
  expected_min_speakers: number | null;
  expected_max_speakers: number | null;
  detected_speakers: number | null;
  applied_speakers: number | null;
  forced_speakers: boolean;
  divergence_detected: boolean;
  divergence_reason: string | null;
}
export interface OutputDataSummary {
  revision?: string;
  videoStyle?: VideoSubtitleStyle;
  isVideo?: boolean;
  subtitleDensity?: Density;
  title?: string;
  file_stem?: string;
  duration?: number;
  language?: string;
  createdAt?: string;
  summary?: { available: boolean; summary: string; topics: string[]; action_items: string[]; quotes: string[]; style?: string; template_name?: string };
  warnings?: string[];
  segments: OutputSpeechSegment[];
  zip?: string;
  diarization?: OutputDiarizationSummary;
  mediaPath?: string;
  mediaAvailable?: boolean;
  hasVtt?: boolean;
  hasVideoOutput?: boolean;
  videoPlanEntries?: OutputPlanEntry[];
  asrReviews?: AsrReview[];
  voiceMatches?: VoiceMatch[];
  project?: ProjectSnapshot | null;
  projectMentions?: ProjectKeywordMention[];
  /** Idioma do texto quando o Whisper já traduziu o áudio (asr_translate). */
  textLanguage?: string;
  translations?: SubtitleTranslationStatus[];
  /** Arquivos gravados pela tradução (chaves `translation.*` de outputs). */
  translatedFiles?: string[];
}
export interface AsrReview {
  segment_index: number; start: number; end: number; reasons: string[];
  pass1: { text: string }; pass2: { text: string } | null;
  delta_avg_logprob: number | null; status: string; error?: string;
}
export interface AudioClipResult {
  ok: boolean;
  mimeType: string;
  bytes: Uint8Array;
  start: number;
  end: number;
  duration: number;
  mediaPath: string;
}
export interface MediaStreamResult {
  ok: boolean;
  url?: string;
  mimeType?: string;
  isVideo?: boolean;
  fileName?: string;
  mediaPath?: string;
  error?: string;
}
export interface OpenMediaStreamRequest {
  dataPath?: string;
  artifactPath?: string;
}
export interface WorkDeleteRequest {
  workId: string;
  dataPath?: string;
  artifactPaths?: string[];
  historyFinishedAt?: string;
  historyInputPath?: string;
  historyDataPath?: string;
  historyReportPath?: string;
  preserveOriginal?: boolean;
}
export interface WorkDeletePreview {
  workId: string;
  title: string;
  targetKind: 'folder' | 'files' | 'history-only';
  trashPaths: string[];
  embeddedOriginal: {
    path: string;
    name: string;
    movedIntoWork: boolean;
    preserveDestinationDir: string;
  } | null;
  externalOriginalPath: string | null;
}
export interface WorkDeleteResult {
  ok: boolean;
  deletedPaths: string[];
  preservedOriginalPath?: string | null;
  removedHistoryCount: number;
  removedIndexCount: number;
  error?: string;
}
export interface TranscriptSegmentEdit {
  index: number;
  id?: number;
  text?: string;
  speaker?: string | null;
}
export interface EditTranscriptPayload {
  data_path: string;
  expected_segment_count?: number;
  edits?: TranscriptSegmentEdit[];
  speaker_renames?: Record<string, string | null>;
  include_vtt?: boolean;
  density?: Density;
}
export interface LogCursorEntry { offset: number; ino: number; birthtimeMs: number }
export interface LogCursor { lauda?: LogCursorEntry | null; main?: LogCursorEntry | null; worker?: LogCursorEntry | null }
export interface LogPosition { firstLine: number; truncated: boolean }
export type LogExportRequest = { source: 'worker' | 'app'; scope: 'filtered'; text: string }
  | { source: 'worker' | 'app'; scope: 'complete' };
export interface LogExportResult { canceled: boolean; filePath?: string }
export interface LogsResponse {
  appLog: string;
  workerLog: string;
  cursor?: LogCursor;
  changed?: boolean;
  appReset?: boolean;
  workerReset?: boolean;
  laudaReset?: boolean;
  mainReset?: boolean;
  laudaDelta?: string;
  mainDelta?: string;
  workerDelta?: string;
  positions?: { lauda: LogPosition; main: LogPosition; worker: LogPosition };
}
export interface HistoryItem {
  name: string; path: string; output_dir: string; processed_at: string; duration_seconds?: number;
  language?: string; model: string; device: string; status: string; detail?: string;
  coverage?: number; confidence?: number; realtime_factor?: number; report_path?: string; transcript_path?: string; data_path?: string;
  project_id?: string; project_name?: string; outcome?: string;
}
export type HistoryImportMode = 'merge' | 'replace';
export interface HistoryExportBundle {
  format: 'lauda-history';
  version: 1;
  exported_at: string;
  retention_limit: number;
  entries: Record<string, any>[];
}
export interface HistoryImportPreview {
  filePath: string;
  format: 'lauda-history-v1' | 'raw-array';
  exportedAt: string | null;
  sourceRetentionLimit: number | null;
  totalInFile: number;
  currentCount: number;
  retentionLimit: number;
  mergeNewCount: number;
  mergeDuplicateCount: number;
  mergeResultCount: number;
  mergeTrimmedCount: number;
  replaceResultCount: number;
  replaceTrimmedCount: number;
  sampleNames: string[];
}
export interface HistoryImportResult {
  mode: HistoryImportMode;
  totalInFile: number;
  added: number;
  duplicates: number;
  trimmed: number;
  total: number;
  retentionLimit: number;
}
export interface HistoryRetentionResult {
  limit: number;
  removed: number;
  total: number;
}
export interface CheckpointEntry {
  key: string;
  directory: string;
  sourceName: string;
  sourcePath: string;
  stage: string;
  model: string;
  device: string;
  segmentsCount: number;
  attempts: number;
  savedAt: string;
  ageSeconds: number;
  expired: boolean;
  corrupted: boolean;
  sizeBytes: number;
  fileCount: number;
  hasWav: boolean;
  wavBytes: number;
  hasAsrWindows: boolean;
  files: string[];
  inActiveQueue: boolean;
}
export interface CheckpointListResponse {
  root: string;
  totalBytes: number;
  expiredCount: number;
  items: CheckpointEntry[];
}
export interface CheckpointDeletePreview {
  root: string;
  keys: string[];
  missingKeys: string[];
  items: CheckpointEntry[];
  totalBytes: number;
  inQueueCount: number;
  preservedNote: string;
}
export interface CheckpointDeleteResult {
  deletedKeys: string[];
  freedBytes: number;
  missingKeys: string[];
  errors: string[];
}
export interface ProgressMeta {
  substage?: string;
  indeterminate?: boolean;
  audio_pos?: number | null;
  audio_total?: number | null;
  speed_x?: number | null;
  engine_label?: string | null;
}
/** Desfecho de um item terminado; `transcription_failed` acompanha sempre o status `error`. */
export type JobOutcome = 'ok' | 'warnings' | 'transcription_failed';

export interface WorkerEvent {
  t: string;
  outcome?: JobOutcome;
  stage?: string;
  fraction?: number;
  message?: string;
  kind?: string;
  result?: Record<string, string>;
  deliveries?: OutputDelivery[];
  substage?: string;
  indeterminate?: boolean;
  audio_pos?: number | null;
  audio_total?: number | null;
  speed_x?: number | null;
  engine_label?: string | null;
}
export type JobStatus = 'pending' | 'running' | 'paused' | 'done' | 'error' | 'cancelled';
export interface QueueItem {
  id: string;
  name: string;
  options: JobOptions;
  status: JobStatus;
  stage: string;
  fraction: number;
  message: string;
  outcome?: JobOutcome;
  outputs?: Record<string, string>;
  deliveries?: OutputDelivery[];
  startedAt?: number | null;
  finishedAt?: number | null;
  progressMeta?: ProgressMeta;
}
export interface CloseConfirmationRequest {
  queueBusy: boolean;
  maintenance: boolean;
  schedulingEdit: boolean;
  activeName: string | null;
  editorDirty?: boolean;
}
export interface OpenJobResultTarget {
  itemId?: string;
  dataPath?: string;
  filePath?: string;
  outputDir?: string;
  page?: 'video' | 'job' | 'report' | 'log' | 'transcript' | 'subtitles' | 'files' | 'limits' | 'settings' | 'help';
  seekSeconds?: number;
}
export type ScheduleRecurrence = 'once' | 'daily' | 'weekly';
export type ScheduleWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type ScheduleWaitReason = 'time' | 'maintenance' | 'battery' | 'idle' | 'outside-window';
export interface QueueScheduleOptions {
  recurrence?: ScheduleRecurrence;
  daysOfWeek?: ScheduleWeekday[];
  localStartTime?: string;
  windowEndTime?: string | null;
  pauseAtWindowEnd?: boolean;
  requireAcPower?: boolean;
  requireIdle?: boolean;
  idleMinutes?: number;
  pauseWhenConditionsLost?: boolean;
}
export interface QueueScheduleRequest extends QueueScheduleOptions {
  startsAt: string;
  launchWhenClosed: boolean;
  wakeComputer: boolean;
}
export interface QueueSchedule extends QueueScheduleRequest {
  id: string;
  taskName?: string;
  activeWindowEndAt?: string | null;
}
export type ScheduleReconciliationStatus = 'ok' | 'missing-task' | 'stale-target' | 'time-mismatch' | 'orphan-tasks' | 'error';
export type ScheduleReconcileAction = 'check' | 'repair' | 'keep-in-app' | 'remove-orphans';
export interface ScheduleReconciliation {
  status: ScheduleReconciliationStatus;
  message: string;
  nativeError?: string;
  taskName?: string;
  registeredCommand?: string;
  currentCommand?: string;
  orphanTasks: string[];
  checkedAt: string;
  canRepair: boolean;
  canKeepInApp: boolean;
  canRemoveTasks: boolean;
}
export interface QueueStore { version: 2; items: QueueItem[]; paused: boolean; schedule: QueueSchedule | null; watchReceipts?: string[] }

export interface WatchFolderRequest {
  folder: string; recursive: boolean; goal: string; options: Partial<JobOptions>;
  autoStart: boolean; includeExisting: boolean; confirmExisting?: boolean; stabilitySeconds: number;
}
export interface WatchFolderRule extends Omit<WatchFolderRequest, 'confirmExisting' | 'options'> {
  id: string; enabled: boolean; options: JobOptions; ignoredPaths: string[];
}
export interface WatchFolderStatus {
  rules: WatchFolderRule[]; active: number; scanning: boolean; error?: string;
  events: { at: string; message: string }[];
}
export type QueueControlState = 'idle' | 'pause-pending' | 'paused' | 'pause-failed' | 'resume-pending' | 'resume-failed';
export interface QueueState {
  items: QueueItem[];
  running: boolean;
  paused: boolean;
  activeId: string | null;
  schedule: QueueSchedule | null;
  controlState?: QueueControlState;
  controlMessage?: string | null;
  stopped?: boolean;
  scheduleWaitReason?: ScheduleWaitReason | null;
}
export interface VideoClipRequest {
  data_path: string;
  subtitle_cues: EditableSubtitle[];
  name: string;
  output_dir?: string;
  margin: number;
  burn_subtitles: boolean;
  video_style?: VideoSubtitleStyle;
  density?: JobOptions['subtitle_density'];
}
export type TaskAction = 'start-ollama' | 'backfill' | 'benchmark' | 'pull-model' | 'install-model' | 'uninstall-model' | 'plan-migration' | 'apply-migration' | 'edit-transcript' | 'voice-profiles' | 'projects' | 'rename-job' | 'export-video-clip' | 'map-topics' | 'ask-transcript' | 'summary-templates' | 'regenerate-summary' | 'translate-subtitles';

export interface TranscriptChatMessage { role: 'user' | 'assistant'; content: string }
export interface TranscriptAnswer extends TaskResult {
  turn_id?: string;
  created_at?: string;
  answer?: string;
  model?: string;
  endpoint?: string;
  citations?: { timestamp: string; seconds: number }[];
  partial_context?: boolean;
  selected_segments?: number;
  total_segments?: number;
  context_tokens?: number;
  elapsed_seconds?: number;
}
export interface TranscriptChatTurn {
  id: string;
  question: string;
  created_at: string;
  result: TranscriptAnswer;
}
export interface SearchHighlightPart { text: string; match: boolean }
export interface GlobalSearchHit {
  kind: 'segment' | 'work';
  data_path: string;
  output_dir: string;
  work_title: string;
  created_at: string;
  date_day: string;
  duration_seconds: number | null;
  project_id: string;
  project_name: string;
  keywords: string[];
  segment_index: number;
  start: number;
  end: number;
  speaker: string | null;
  snippet_parts: SearchHighlightPart[];
  score: number;
}
export interface GlobalSearchRequest {
  query?: string;
  project_id?: string;
  speaker?: string;
  date_from?: string;
  date_to?: string;
  limit?: number;
  refresh?: boolean;
  output_dir?: string;
}
export interface GlobalSearchResponse {
  ok: boolean;
  query: string;
  elapsed_ms: number;
  indexed_works: number;
  facets: { projects: { id: string; name: string }[]; speakers: string[] };
  hits: GlobalSearchHit[];
  total_hits: number;
}
export interface TopicMention {
  data_path: string;
  output_dir: string;
  work_title: string;
  created_at: string;
  date_day: string;
  project_id: string;
  project_name: string;
  start: number;
  end: number;
  speaker: string | null;
  excerpt: string;
  summary: string;
  raw_topic: string;
}
export interface TopicGroup {
  topic: string;
  normalized_key: string;
  anchor_keyword: string | null;
  work_count: number;
  mention_count: number;
  projects: { id: string; name: string }[];
  mentions: TopicMention[];
}
export interface TopicMapResponse {
  ok: boolean;
  model: string;
  updated_at: string;
  works_count: number;
  topics_count: number;
  topics: TopicGroup[];
}
export type ProjectDossierFormat = 'md' | 'docx' | 'pdf';
export interface ProjectDossierExportRequest {
  projectId: string;
  format: ProjectDossierFormat;
  dateFrom?: string;
  dateTo?: string;
  outputDir?: string;
  filePath?: string;
}
export interface ProjectDossierExportResult {
  ok: boolean;
  canceled?: boolean;
  /** Nenhum trabalho no projeto ou no período: nada foi gravado. */
  empty?: boolean;
  filePath?: string;
  format?: ProjectDossierFormat;
  projectId?: string;
  projectName?: string;
  workCount?: number;
  actionCount?: number;
  mentionCount?: number;
  message?: string;
  error?: string;
}
export interface TaskProgress {
  action: TaskAction;
  fraction: number | null;
  message: string;
  downloaded_bytes?: number;
  total_bytes?: number;
  speed_bps?: number;
  eta_seconds?: number | null;
  indeterminate?: boolean;
}
export interface TaskResult { ok: boolean; error?: string; [key: string]: unknown }
export interface MediaInputInfo { path: string; kind: 'Áudio' | 'Vídeo'; sizeBytes: number | null }
export interface MediaFromPathsOptions { requireMediaExtension?: boolean }
export interface LaudaAPI {
  openOllamaDownload(): Promise<void>;
  getWatchFolders(): Promise<WatchFolderStatus>;
  onWatchFoldersChanged(callback: (status: WatchFolderStatus) => void): () => void;
  addWatchFolder(request: WatchFolderRequest): Promise<WatchFolderStatus>;
  setWatchFolderEnabled(id: string, enabled: boolean): Promise<WatchFolderStatus>;
  removeWatchFolder(id: string): Promise<WatchFolderStatus>;
  getMediaInfo(paths: string[]): Promise<MediaInputInfo[]>;
  getVoiceProfiles(): Promise<VoiceLibrary>;
  getProjects(): Promise<ProjectLibrary>;
  getSummaryTemplates?(): Promise<SummaryTemplateLibrary>;
  /** Includes cancellable timeline-data (request_id, data_path, kind) and cancel-timeline. */
  videoAction(payload: Record<string, unknown>): Promise<Record<string, any>>;
  getPathForFile(file: File): string;
  selectFile(filters?: { name: string; extensions: string[] }[]): Promise<string | null>;
  selectFiles(): Promise<string[]>; selectFolder(): Promise<string | null>; mediaFromPaths(paths: string[], options?: MediaFromPathsOptions): Promise<string[]>;
  getHardwareInfo(options?: Partial<JobOptions>): Promise<HardwareInfo>; getPrefs(): Promise<Preferences>; savePrefs(prefs: Partial<Preferences>): Promise<boolean>;
  getHistory(): Promise<HistoryItem[]>; clearHistory(): Promise<boolean>;
  setHistoryRetention(limit: number, applyNow?: boolean): Promise<HistoryRetentionResult>;
  exportHistory(filePath?: string): Promise<{ canceled: boolean; filePath?: string; count?: number; retentionLimit?: number }>;
  previewHistoryImport(filePath?: string): Promise<{ canceled: boolean; preview?: HistoryImportPreview }>;
  importHistory(filePath: string, mode: HistoryImportMode): Promise<HistoryImportResult>;
  listCheckpoints(): Promise<CheckpointListResponse>;
  previewDeleteCheckpoints(keys: string[]): Promise<CheckpointDeletePreview>;
  deleteCheckpoints(keys: string[]): Promise<CheckpointDeleteResult>;
  getOutputWorks(dirPath: string, options?: OutputFilesQueryOptions): Promise<OutputWork[]>;
  getOutputFiles(dirPath: string, options?: OutputFilesQueryOptions): Promise<OutputFileEntry[]>;
  cancelOutputFiles?(scanKey?: string): Promise<void>;
  readOutputSummary?(dataPath: string, options?: { includeWords?: boolean; editor?: boolean }): Promise<OutputDataSummary | null>;
  readAudioClip?(dataPath: string, start: number, end: number): Promise<AudioClipResult>;
  /** null: a amostra não pôde ser lida; o detalhe fica no log. */
  readVoiceSample?(sourcePath: string): Promise<AudioClipResult | null>;
  openMediaStream?(target: string | OpenMediaStreamRequest): Promise<MediaStreamResult>;
  previewDeleteWork?(request: WorkDeleteRequest): Promise<WorkDeletePreview>;
  deleteWork?(request: WorkDeleteRequest): Promise<WorkDeleteResult>;
  getAskHistory?(dataPath: string): Promise<TranscriptChatTurn[]>;
  clearAskHistory?(dataPath: string): Promise<boolean>;
  readFile(filePath: string): Promise<string>; openPath(path: string): Promise<boolean>; revealPath(path: string): Promise<void>;
  getQueue(): Promise<QueueState>; enqueueJobs(options: JobOptions[]): Promise<QueueState>; startQueue(): Promise<QueueState>;
  pauseQueue(): Promise<QueueState>; reorderQueue(ids: string[]): Promise<QueueState>;
  scheduleQueue(options: QueueScheduleRequest): Promise<QueueState>;
  cancelQueueSchedule(): Promise<QueueState>;
  getScheduleReconciliation(): Promise<ScheduleReconciliation | null>;
  reconcileSchedule(action?: ScheduleReconcileAction): Promise<ScheduleReconciliation>;
  onScheduleReconciliation(callback: (state: ScheduleReconciliation | null) => void): () => void;
  pauseJob(paused: boolean): Promise<boolean>; cancelJob(): Promise<boolean>; stopQueue(): Promise<QueueState>;
  removeJob(id: string): Promise<QueueState>; clearFinished(): Promise<QueueState>;
  updateJobSpeakers?(id: string, patch: { speaker_hints?: string[] | null; meeting_preset?: MeetingPreset | null }): Promise<QueueState>;
  setVideoEditorDirty?(dirty: boolean): Promise<void>;
  confirmClose?(allowClose: boolean): Promise<void>;
  onConfirmCloseRequest?(callback: (req: CloseConfirmationRequest) => void): () => void;
  onOpenJobResult?(callback: (target: OpenJobResultTarget) => void): () => void;
  consumeLaunchMedia?(): Promise<string[]>;
  onOpenMediaPaths?(callback: (paths: string[]) => void): () => void;
  onQueueChanged(callback: (state: QueueState) => void): () => void;
  onQueueError(callback: (message: string) => void): () => void;
  runTask(action: TaskAction, payload: Record<string, unknown>): Promise<TaskResult>;
  cancelTask(): Promise<boolean>;
  onTaskProgress(callback: (progress: TaskProgress | null) => void): () => void;
  getLogs(cursor?: LogCursor): Promise<LogsResponse>;
  exportLog(request: LogExportRequest): Promise<LogExportResult>;
  openLogsFolder(): Promise<boolean>;
  copyText(text: string): Promise<void>;
  listOllamaModels(): Promise<{ models: string[]; available: boolean; reason?: string; diagnosis?: Record<string, any> }>;
  listModelCatalog(options?: Partial<JobOptions>): Promise<ModelCatalogResponse>;
  globalSearch?(req?: GlobalSearchRequest): Promise<GlobalSearchResponse>;
  getTopicMap?(filter?: { project_id?: string; query?: string }): Promise<TopicMapResponse>;
  exportProjectDossier?(request: ProjectDossierExportRequest): Promise<ProjectDossierExportResult>;
}
