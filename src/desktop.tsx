import React, { createContext, useContext, useId } from 'react';
import { NEW_PROFILE_DEFAULT_PLAN } from '../electron/output-plan';
import type { OpenJobResultTarget, PageKey, Preferences, QueueState, ScheduleReconcileAction, ScheduleReconciliation, TaskAction, TaskProgress, TaskResult } from './types';
export const defaults: Preferences = { ui_mode: 'simple', theme: 'auto', notify_on_complete: true, minimize_to_tray: false, limits: { cpu_percent: 60, ram_percent: 50, gpu_percent: 60, vram_percent: 80 }, download_limits: { max_mb_per_sec: 0, min_free_gb: 1, max_retries: 2 }, options: { output_dir: '', model: 'small', language: 'auto', device: 'auto', compute_type: 'auto', beam_size: 5, temperature: 0, diarize: false, summarize: false, summary_style: 'executivo', visual: false, subtitle_density: 'equilibrada', vad: true, word_timestamps: false, batch_size: 0, write_txt: false, write_transcript: true, write_json: false, write_srt: true, write_vtt: false, output_plan: structuredClone(NEW_PROFILE_DEFAULT_PLAN), auto_title: false, ai_file_naming: false, create_zip: false, move_original: false } };
export interface DesktopContext {
  prefs: Preferences; queue: QueueState; reconciliation: ScheduleReconciliation | null; task: TaskProgress | null; outputDir: string;
  save(patch: Partial<Preferences>): Promise<void>; error(error: unknown): void;
  notify(message: React.ReactNode): void;
  runTask(action: TaskAction, payload: Record<string, unknown>): Promise<TaskResult>;
  reconcileSchedule(action?: ScheduleReconcileAction): Promise<ScheduleReconciliation>;
  navigate?: (page: PageKey) => void;
  openSettings?: (tab: 'general' | 'ollama' | 'models' | 'projects') => void;
  openResult?: (target: OpenJobResultTarget) => void;
  openGlobalSearch?: (tab?: 'search' | 'topics') => void;
  requestedResult?: (OpenJobResultTarget & { token: number }) | null;
  focusQueueToken?: number;
  requestFocusQueue?: () => void;
  incomingMedia?: { token: number; paths: string[] } | null;
  clearIncomingMedia?: (token: number) => void;
}
export const Desktop = createContext<DesktopContext>(null!);
export const useDesktop = () => useContext(Desktop);
export const api = () => { if (!window.laudaAPI) throw new Error('Abra pelo aplicativo Lauda Local para acessar os arquivos e o motor local.'); return window.laudaAPI; };
export const fieldClass = 'w-full rounded-lg border border-lauda-line bg-lauda-field px-3 py-2 text-sm text-lauda-ink focus:border-lauda-accent focus:ring-2 focus:ring-lauda-accent/30';
export const buttonClass = 'inline-flex min-h-8 items-center justify-center gap-2 rounded-lg border border-lauda-line bg-lauda-button px-3 py-1.5 text-xs font-semibold text-lauda-ink hover:bg-lauda-buttonActive disabled:opacity-40 disabled:cursor-not-allowed';
export const iconButtonClass = 'inline-flex min-h-7 min-w-7 shrink-0 items-center justify-center rounded-lg border border-transparent p-1.5 text-lauda-inkSoft hover:border-lauda-line hover:bg-lauda-button hover:text-lauda-ink disabled:opacity-40 disabled:cursor-not-allowed';
export const primaryClass = `${buttonClass} !bg-lauda-primary !text-lauda-primaryText hover:!bg-lauda-primaryActive`;
export const dangerClass = `${buttonClass} !border-lauda-dangerSolid !bg-lauda-dangerSolid !text-white hover:!opacity-90`;
export const cardClass = 'rounded-xl border border-lauda-line bg-lauda-paper p-5 space-y-4';

function isNativeControl(node: React.ReactNode): node is React.ReactElement<Record<string, unknown>, 'input' | 'select' | 'textarea'> {
  return React.isValidElement(node) && typeof node.type === 'string' && ['input', 'select', 'textarea'].includes(node.type);
}

export function Field({
  label,
  hint,
  inputId,
  hintId: externalHintId,
  children,
}: {
  label: React.ReactNode;
  hint?: string;
  inputId?: string;
  hintId?: string;
  children: React.ReactNode;
}) {
  const generatedId = useId();
  const generatedHintId = useId();
  const hintId = hint ? (externalHintId || generatedHintId) : undefined;

  if (isNativeControl(children)) {
    const resolvedId = typeof children.props.id === 'string' && children.props.id ? children.props.id : (inputId || generatedId);
    const existingDescribedBy = typeof children.props['aria-describedby'] === 'string' ? children.props['aria-describedby'] : undefined;
    const describedBy = [existingDescribedBy, hintId].filter(Boolean).join(' ') || undefined;
    return (
      <div className="space-y-1.5 text-xs">
        <label htmlFor={resolvedId} className="block font-semibold text-lauda-ink">
          {label}
        </label>
        {React.cloneElement(children, {
          id: resolvedId,
          ...(describedBy ? { 'aria-describedby': describedBy } : {}),
        })}
        {hint && (
          <p id={hintId} className="text-[11px] font-normal text-lauda-inkSoft">
            {hint}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-1.5 text-xs">
      <label htmlFor={inputId} className="block font-semibold text-lauda-ink">
        {label}
      </label>
      {children}
      {hint && (
        <p id={hintId} className="text-[11px] font-normal text-lauda-inkSoft">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Toggle({
  label,
  checked,
  onChange,
  hint,
  disabled,
}: {
  label: React.ReactNode;
  checked: boolean;
  onChange(value: boolean): void;
  hint?: string;
  disabled?: boolean;
}) {
  const inputId = useId();
  const hintId = useId();
  return (
    <div className="flex items-start gap-3 rounded-lg border border-lauda-line bg-lauda-surface p-3 text-xs focus-within:border-lauda-accent">
      <input
        id={inputId}
        type="checkbox"
        className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-teal-600"
        checked={checked}
        disabled={disabled}
        aria-describedby={hint ? hintId : undefined}
        onChange={event => onChange(event.target.checked)}
      />
      <div className="min-w-0 flex-1">
        <label htmlFor={inputId} className="block cursor-pointer font-semibold text-lauda-ink">
          {label}
        </label>
        {hint && (
          <p id={hintId} className="mt-1 text-[11px] font-normal text-lauda-inkSoft">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}
