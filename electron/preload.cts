import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { LaudaAPI } from './contracts.js';
function subscribe(channel: string, callback: (data: any) => void) {
  const listener = (_event: unknown, data: any) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}
const api: LaudaAPI = {
  getVoiceProfiles: () => ipcRenderer.invoke('get-voice-profiles'),
  videoAction: payload => ipcRenderer.invoke('video-action', payload),
  getPathForFile: file => webUtils.getPathForFile(file),
  selectFile: filters => ipcRenderer.invoke('select-file', filters),
  selectFiles: () => ipcRenderer.invoke('select-files'), selectFolder: () => ipcRenderer.invoke('select-folder'),
  mediaFromPaths: paths => ipcRenderer.invoke('media-from-paths', paths),
  getMediaInfo: paths => ipcRenderer.invoke('get-media-info', paths),
  getHardwareInfo: options => ipcRenderer.invoke('get-hardware-info', options), getPrefs: () => ipcRenderer.invoke('get-prefs'),
  savePrefs: prefs => ipcRenderer.invoke('save-prefs', prefs), getHistory: () => ipcRenderer.invoke('get-history'),
  clearHistory: () => ipcRenderer.invoke('clear-history'),
  setHistoryRetention: (limit, applyNow = false) => ipcRenderer.invoke('set-history-retention', { limit, applyNow }),
  exportHistory: filePath => ipcRenderer.invoke('export-history', filePath),
  previewHistoryImport: filePath => ipcRenderer.invoke('preview-history-import', filePath),
  importHistory: (filePath, mode) => ipcRenderer.invoke('import-history', { filePath, mode }),
  listCheckpoints: () => ipcRenderer.invoke('list-checkpoints'),
  previewDeleteCheckpoints: keys => ipcRenderer.invoke('preview-delete-checkpoints', keys),
  deleteCheckpoints: keys => ipcRenderer.invoke('delete-checkpoints', keys),
  getOutputFiles: (dir, options) => ipcRenderer.invoke('get-output-files', dir, options),
  cancelOutputFiles: scanKey => ipcRenderer.invoke('cancel-output-files', scanKey),
  readOutputSummary: dataPath => ipcRenderer.invoke('read-output-summary', dataPath),
  readAudioClip: (dataPath, start, end) => ipcRenderer.invoke('read-audio-clip', { dataPath, start, end }),
  readFile: file => ipcRenderer.invoke('read-file', file), openPath: file => ipcRenderer.invoke('open-path', file),
  revealPath: file => ipcRenderer.invoke('reveal-path', file), getLogs: cursor => ipcRenderer.invoke('get-logs', cursor),
  openLogsFolder: () => ipcRenderer.invoke('open-logs-folder'),
  copyText: text => ipcRenderer.invoke('copy-text', text),
  listOllamaModels: () => ipcRenderer.invoke('list-ollama-models'),
  getQueue: () => ipcRenderer.invoke('get-queue'), enqueueJobs: options => ipcRenderer.invoke('enqueue-jobs', options),
  startQueue: () => ipcRenderer.invoke('start-queue'), pauseJob: paused => ipcRenderer.invoke('pause-job', paused),
  pauseQueue: () => ipcRenderer.invoke('pause-queue'), reorderQueue: ids => ipcRenderer.invoke('reorder-queue', ids),
  scheduleQueue: options => ipcRenderer.invoke('schedule-queue', options),
  cancelQueueSchedule: () => ipcRenderer.invoke('cancel-queue-schedule'),
  getScheduleReconciliation: () => ipcRenderer.invoke('get-schedule-reconciliation'),
  reconcileSchedule: action => ipcRenderer.invoke('reconcile-schedule', action),
  onScheduleReconciliation: callback => subscribe('schedule-reconciliation', callback),
  cancelJob: () => ipcRenderer.invoke('cancel-job'), stopQueue: () => ipcRenderer.invoke('stop-queue'),
  removeJob: id => ipcRenderer.invoke('remove-job', id), clearFinished: () => ipcRenderer.invoke('clear-finished'),
  onQueueChanged: callback => subscribe('queue-changed', callback),
  onQueueError: callback => subscribe('queue-error', callback),
  runTask: (action, payload) => ipcRenderer.invoke('run-task', action, payload),
  cancelTask: () => ipcRenderer.invoke('cancel-task'),
  onTaskProgress: callback => subscribe('task-progress', callback),
};
contextBridge.exposeInMainWorld('laudaAPI', api);
