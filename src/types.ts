import type { LaudaAPI } from '../electron/contracts';
export type { OllamaServiceState } from '../electron/contracts';
export type { TranscriptChatMessage, TranscriptAnswer, TranscriptChatTurn } from '../electron/contracts';
export type { VoicePerson, VoiceLibrary, MeetingPreset, VoiceMatch } from '../electron/contracts';
export type { ProjectReplacement, ProjectEntry, ProjectSnapshot, ProjectLibrary, ProjectMentionOccurrence, ProjectKeywordMention, ProjectDossierFormat, ProjectDossierExportRequest, ProjectDossierExportResult } from '../electron/contracts';
export type { EnvironmentCheck, EnvironmentReport } from '../electron/contracts';
export type { AsrModelCompatibility, AsrCompatibilityReport, OllamaCatalogEntry, OllamaRecommendations } from '../electron/contracts';
export type { DownloadLimitsConfig, ModelKind, AsrModelVariant, AsrCatalogEntry, DiarizationCatalogEntry, OllamaInstalledModel, ModelCatalogResponse } from '../electron/contracts';
export type { OutputPlanEntry, OutputDelivery, OutputContent, DeliveryState } from '../electron/contracts';
export type { VideoSubtitleStyle, VideoProfileInfo, VideoPreset, VideoCapabilities, VideoPreviewResult } from '../electron/contracts';
export type { OutputWork, JobOptions, ResourceLimits, Preferences, HardwareInfo, OutputFileEntry, OutputFilesQueryOptions, OutputSpeechWord, OutputSpeechSegment, OutputDiarizationSummary, OutputDataSummary, AudioClipResult, MediaStreamResult, OpenMediaStreamRequest, WorkDeleteRequest, WorkDeletePreview, WorkDeleteResult, TranscriptSegmentEdit, EditTranscriptPayload, LogCursor, LogCursorEntry, LogsResponse, HistoryItem, HistoryImportMode, HistoryImportPreview, HistoryImportResult, HistoryRetentionResult, CheckpointEntry, CheckpointListResponse, CheckpointDeletePreview, CheckpointDeleteResult, ProgressMeta, CloseConfirmationRequest, OpenJobResultTarget, QueueState, QueueItem, QueueSchedule, QueueScheduleOptions, QueueScheduleRequest, ScheduleRecurrence, ScheduleWeekday, ScheduleWaitReason, QueueControlState, ScheduleReconciliation, ScheduleReconciliationStatus, ScheduleReconcileAction, TaskAction, TaskProgress, TaskResult, Density, ThinkLevel, SummaryStyle, SummaryTemplate, SummaryTemplateLibrary, SpeechGrouping, SearchHighlightPart, GlobalSearchHit, GlobalSearchRequest, GlobalSearchResponse, TopicMention, TopicGroup, TopicMapResponse } from '../electron/contracts';
declare global { interface Window { laudaAPI?: LaudaAPI } }
export type PageKey = 'results' | 'video' | 'job' | 'report' | 'log' | 'transcript' | 'subtitles' | 'files' | 'limits' | 'settings' | 'help';
export type { LogPosition, LogExportRequest, LogExportResult } from '../electron/contracts';
export interface ProgressState { isProcessing: boolean; stage: string; fraction: number; message: string; error?: string; doneResult?: string }
