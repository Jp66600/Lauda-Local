export type Density = 'curta' | 'equilibrada' | 'longa';
export type ThinkLevel = 'off' | 'low' | 'medium' | 'high' | 'max';
export interface ResourceLimits { cpu_percent: number; ram_percent: number; gpu_percent: number; vram_percent: number }
export interface JobOptions {
  input_path: string; output_dir: string; model: string; language: string | null;
  device: string; compute_type: string; beam_size: number; temperature: number;
  diarize: boolean; num_speakers?: number | null; min_speakers?: number | null; max_speakers?: number | null;
  speaker_threshold?: number; diarize_backend?: string; summarize: boolean; visual: boolean;
  subtitle_density: Density; initial_prompt?: string; vad?: boolean; word_timestamps?: boolean;
  batch_size?: number; condition_on_previous_text?: boolean; write_txt?: boolean; write_transcript?: boolean;
  write_json?: boolean; write_srt?: boolean; write_vtt?: boolean; auto_title?: boolean; move_original?: boolean;
  ollama_model?: string; ollama_fallback_model?: string; ollama_host?: string; ollama_think?: ThinkLevel;
  processing_profile?: 'auto' | 'cpu_only'; ollama_device?: 'auto' | 'cpu'; cpu_threads?: number;
  ollama_num_ctx?: number; ollama_timeout?: number; ollama_title_timeout?: number; ollama_retries?: number;
  ollama_allow_fallback?: boolean; ollama_unload?: boolean; postprocess_from?: string; asr_chunk_seconds?: number;
  limits?: ResourceLimits; models_dir?: string;
}
export interface Preferences {
  theme: 'auto' | 'claro' | 'escuro'; options: Partial<JobOptions>; limits: ResourceLimits;
  ollama_model?: string; ollama_think?: ThinkLevel; open_folder?: boolean;
  [key: string]: unknown;
}
export interface EnvironmentCheck {
  item: string; required: boolean; ok: boolean; path?: string | null; version?: string | null;
  reason?: string; fix?: string; free_bytes?: number;
}
export interface EnvironmentReport {
  ready: boolean; checks: EnvironmentCheck[]; ollama?: Record<string, any>;
}
export interface HardwareInfo {
  cpu_count: number; ram_gb: number | null; primary_gpu: string | null;
  gpus: { name: string; vram_gb: number | null; vendor: string }[];
  level: string; headline: string; advice: string[];
  findings: { item: string; value: string; level: string; note: string }[];
  presets: { key: string; label: string; blurb: string; limits: ResourceLimits }[];
  environment?: EnvironmentReport;
  directml_available: boolean; bench: Record<string, unknown>; error?: string;
}
export interface OutputFileEntry { path: string; name: string; type: string; relativePath?: string }
export interface OutputFilesQueryOptions { extensions?: string[]; scanKey?: string }
export interface OutputSpeechSegment { start: number; end: number; text: string; speaker?: string | null }
export interface OutputDataSummary { segments: OutputSpeechSegment[]; zip?: string }
export interface LogCursorEntry { offset: number; ino: number; birthtimeMs: number }
export interface LogCursor { lauda?: LogCursorEntry | null; main?: LogCursorEntry | null; worker?: LogCursorEntry | null }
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
}
export interface HistoryItem {
  name: string; path: string; output_dir: string; processed_at: string; duration_seconds?: number;
  language?: string; model: string; device: string; status: string; detail?: string;
  coverage?: number; confidence?: number; realtime_factor?: number; report_path?: string; transcript_path?: string;
}
export interface WorkerEvent { t: string; stage?: string; fraction?: number; message?: string; kind?: string; result?: Record<string, string> }
export type JobStatus = 'pending' | 'running' | 'paused' | 'done' | 'error' | 'cancelled';
export interface QueueItem { id: string; name: string; options: JobOptions; status: JobStatus; stage: string; fraction: number; message: string; outputs?: Record<string, string> }
export interface QueueSchedule { id: string; startsAt: string; launchWhenClosed: boolean; wakeComputer: boolean; taskName?: string }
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
export interface QueueStore { version: 2; items: QueueItem[]; paused: boolean; schedule: QueueSchedule | null }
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
}
export type TaskAction = 'backfill' | 'benchmark' | 'pull-model' | 'plan-migration' | 'apply-migration';
export interface TaskProgress { action: TaskAction; fraction: number | null; message: string }
export interface TaskResult { ok: boolean; error?: string; [key: string]: unknown }
export interface LaudaAPI {
  getPathForFile(file: File): string;
  selectFile(filters?: { name: string; extensions: string[] }[]): Promise<string | null>;
  selectFiles(): Promise<string[]>; selectFolder(): Promise<string | null>; mediaFromPaths(paths: string[]): Promise<string[]>;
  getHardwareInfo(options?: Partial<JobOptions>): Promise<HardwareInfo>; getPrefs(): Promise<Preferences>; savePrefs(prefs: Partial<Preferences>): Promise<boolean>;
  getHistory(): Promise<HistoryItem[]>; clearHistory(): Promise<boolean>;
  getOutputFiles(dirPath: string, options?: OutputFilesQueryOptions): Promise<OutputFileEntry[]>;
  cancelOutputFiles?(scanKey?: string): Promise<void>;
  readOutputSummary?(dataPath: string): Promise<OutputDataSummary | null>;
  readFile(filePath: string): Promise<string>; openPath(path: string): Promise<boolean>; revealPath(path: string): Promise<void>;
  getQueue(): Promise<QueueState>; enqueueJobs(options: JobOptions[]): Promise<QueueState>; startQueue(): Promise<QueueState>;
  pauseQueue(): Promise<QueueState>; reorderQueue(ids: string[]): Promise<QueueState>;
  scheduleQueue(options: { startsAt: string; launchWhenClosed: boolean; wakeComputer: boolean }): Promise<QueueState>;
  cancelQueueSchedule(): Promise<QueueState>;
  getScheduleReconciliation(): Promise<ScheduleReconciliation | null>;
  reconcileSchedule(action?: ScheduleReconcileAction): Promise<ScheduleReconciliation>;
  onScheduleReconciliation(callback: (state: ScheduleReconciliation | null) => void): () => void;
  pauseJob(paused: boolean): Promise<boolean>; cancelJob(): Promise<boolean>; stopQueue(): Promise<QueueState>;
  removeJob(id: string): Promise<QueueState>; clearFinished(): Promise<QueueState>;
  onQueueChanged(callback: (state: QueueState) => void): () => void;
  onQueueError(callback: (message: string) => void): () => void;
  runTask(action: TaskAction, payload: Record<string, unknown>): Promise<TaskResult>;
  cancelTask(): Promise<boolean>;
  onTaskProgress(callback: (progress: TaskProgress | null) => void): () => void;
  getLogs(cursor?: LogCursor): Promise<LogsResponse>;
  openLogsFolder(): Promise<boolean>;
  copyText(text: string): Promise<void>;
  listOllamaModels(): Promise<{ models: string[]; available: boolean; reason?: string; diagnosis?: Record<string, any> }>;
}
