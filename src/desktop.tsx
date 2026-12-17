import React, { createContext, useContext } from 'react';
import type { Preferences, QueueState, ScheduleReconcileAction, ScheduleReconciliation, TaskAction, TaskProgress, TaskResult } from './types';
export const defaults: Preferences = { theme: 'auto', limits: { cpu_percent: 60, ram_percent: 50, gpu_percent: 60, vram_percent: 80 }, options: { output_dir: '', model: 'small', language: 'auto', device: 'auto', compute_type: 'auto', beam_size: 5, temperature: 0, diarize: false, summarize: false, visual: false, subtitle_density: 'equilibrada', vad: true, word_timestamps: false, batch_size: 0, write_txt: true, write_transcript: true, write_json: true, write_srt: true, write_vtt: false, auto_title: true, move_original: false } };
export interface DesktopContext {
  prefs: Preferences; queue: QueueState; reconciliation: ScheduleReconciliation | null; task: TaskProgress | null; outputDir: string;
  save(patch: Partial<Preferences>): Promise<void>; error(error: unknown): void;
  runTask(action: TaskAction, payload: Record<string, unknown>): Promise<TaskResult>;
  reconcileSchedule(action?: ScheduleReconcileAction): Promise<ScheduleReconciliation>;
}
export const Desktop = createContext<DesktopContext>(null!);
export const useDesktop = () => useContext(Desktop);
export const api = () => { if (!window.laudaAPI) throw new Error('Abra pelo aplicativo Lauda Local para acessar os arquivos e o motor local.'); return window.laudaAPI; };
export const fieldClass = 'w-full rounded-lg border border-lauda-line bg-lauda-field px-3 py-2 text-sm text-lauda-ink outline-none focus:ring-2 focus:ring-lauda-accent/40';
export const buttonClass = 'inline-flex items-center justify-center gap-2 rounded-lg border border-lauda-line bg-lauda-button px-3 py-2 text-xs font-semibold text-lauda-ink hover:bg-lauda-buttonActive disabled:opacity-40 disabled:cursor-not-allowed';
export const primaryClass = `${buttonClass} !bg-lauda-primary !text-lauda-primaryText hover:!bg-lauda-primaryActive`;
export const cardClass = 'rounded-xl border border-lauda-line bg-lauda-paper p-5 space-y-4';
export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) { return <label className="block space-y-1.5 text-xs font-semibold text-lauda-ink">{label}{children}{hint && <span className="block text-[11px] font-normal text-lauda-inkSoft">{hint}</span>}</label>; }
export function Toggle({ label, checked, onChange, hint, disabled }: { label: string; checked: boolean; onChange(value: boolean): void; hint?: string; disabled?: boolean }) { return <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-lauda-line bg-lauda-surface p-3 text-xs"><input type="checkbox" className="mt-0.5 accent-teal-600" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} /><span className="font-semibold">{label}{hint && <span className="mt-1 block text-[11px] font-normal text-lauda-inkSoft">{hint}</span>}</span></label>; }
