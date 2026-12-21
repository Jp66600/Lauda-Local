import React, { useId } from 'react';
import type { Density, JobOptions, OutputDelivery, OutputPlanEntry, SpeechGrouping, VideoProfileInfo } from '../types';
import { DENSITIES, entryId, entryLabel, legacyFlags, normalizeOutputPlan, OUTPUT_CATALOG, PLAN_ORDER, planFromLegacy, planWarnings } from '../../electron/output-plan';
import { buttonClass, fieldClass, Toggle } from '../desktop';

const DENSITY_LABELS: Record<Density, string> = { curta: 'Dinâmico / Redes (19 CPS)', equilibrada: 'Padrão Vídeo (16 CPS)', longa: 'Leitura Calma (13 CPS)' };
const ORDER = PLAN_ORDER;

const FALLBACK_VIDEO_PROFILES: VideoProfileInfo[] = [
  { id: 'auto', format: 'any', label: 'Automático (H.264 compatível)', description: '', video_codec: 'libx264', audio_codec: 'aac', hardware: false, available: true, reason: '' },
  { id: 'mp4_h264', format: 'mp4', label: 'MP4 — H.264 + AAC', description: '', video_codec: 'libx264', audio_codec: 'aac', hardware: false, available: true, reason: '' },
  { id: 'mp4_h264_hq', format: 'mp4', label: 'MP4 — H.264 Alta qualidade', description: '', video_codec: 'libx264', audio_codec: 'aac', hardware: false, available: true, reason: '' },
  { id: 'mp4_hevc', format: 'mp4', label: 'MP4 — H.265 / HEVC', description: '', video_codec: 'libx265', audio_codec: 'aac', hardware: false, available: true, reason: '' },
  { id: 'mkv_h264', format: 'mkv', label: 'MKV — H.264', description: '', video_codec: 'libx264', audio_codec: 'copy', hardware: false, available: true, reason: '' },
  { id: 'mkv_hevc', format: 'mkv', label: 'MKV — H.265 / HEVC', description: '', video_codec: 'libx265', audio_codec: 'copy', hardware: false, available: true, reason: '' },
];

/** Plano do formulário: o explícito, ou o migrado dos write_* antigos. Pode estar vazio. */
export function formPlan(form: Partial<JobOptions>): OutputPlanEntry[] {
  if (!Array.isArray(form.output_plan)) return planFromLegacy(form);
  if (form.output_plan.length === 0) return [];
  // Preferências podem guardar entregas sem `options`; a UI sempre trabalha com o plano canônico.
  try { return normalizeOutputPlan(form.output_plan, form.subtitle_density); }
  catch { return form.output_plan.filter(entry => entry && typeof entry === 'object').map(entry => ({ ...entry, options: { ...(entry.options ?? {}) } })); }
}

/** Aplica um plano ao formulário, mantendo write_* e subtitle_density coerentes. */
export function withPlan<T extends Partial<JobOptions>>(form: T, plan: OutputPlanEntry[]): T {
  const sorted = [...plan].sort((a, b) => ORDER.indexOf(entryId(a)) - ORDER.indexOf(entryId(b)));
  const density = sorted.find(entry => entry.content === 'subtitles' || entry.content === 'video')?.options.density;
  return { ...form, ...legacyFlags(sorted), output_plan: sorted, ...(density ? { subtitle_density: density } : {}) };
}

export function describeEntry(entry: OutputPlanEntry): string {
  const density = entry.options.density ? ` — ${DENSITY_LABELS[entry.options.density].toLowerCase()}` : '';
  const profile = entry.content === 'video' && entry.options.profile && entry.options.profile !== 'auto'
    ? ` (${entry.options.profile})`
    : '';
  const speech = entry.content === 'speech'
    ? ` — ${[
        entry.options.times !== false && 'horários',
        entry.options.speakers !== false && 'falantes',
        entry.options.grouping === 'exact' ? 'por trecho exato' : 'turnos agrupados',
        entry.options.include_summary === false ? 'sem resumo no topo' : null,
      ].filter(Boolean).join(', ') || 'só o texto'}`
    : '';
  return `${entryLabel(entry)}${density}${profile}${speech}`;
}

export const OutputPlanPicker: React.FC<{
  form: Partial<JobOptions>;
  onChange(plan: OutputPlanEntry[]): void;
  onToggleZip?(value: boolean): void;
  videoProfiles?: VideoProfileInfo[];
  selectedFiles?: string[];
  compact?: boolean;
  title?: string;
  onEnableFeature?(feature: 'diarize' | 'summarize'): void;
  videoSettings?: React.ReactNode;
}> = ({ form, onChange, onToggleZip, videoProfiles, selectedFiles = [], compact = false, title = 'Saídas esperadas', onEnableFeature, videoSettings }) => {
  const plan = formPlan(form);
  const ids = new Set(plan.map(entryId));
  const summaryId = useId();
  const errorId = useId();
  const warnings = planWarnings(plan, form, selectedFiles);
  const defaultDensity = (form.subtitle_density as Density) || 'equilibrada';
  const profilesPool = videoProfiles?.length ? videoProfiles : FALLBACK_VIDEO_PROFILES;

  const toggle = (content: OutputPlanEntry['content'], format: string, checked: boolean) => {
    const others = plan.filter(entry => entryId(entry) !== `${content}.${format}`);
    const sibling = plan.find(entry => entry.content === 'speech');
    const options =
      content === 'subtitles'
        ? { density: defaultDensity }
        : content === 'video'
          ? { density: defaultDensity, profile: 'auto' }
          : content === 'speech'
            ? { times: sibling?.options.times ?? true, speakers: sibling?.options.speakers ?? true, grouping: sibling?.options.grouping ?? 'grouped', include_summary: sibling?.options.include_summary ?? true }
            : {};
    onChange(checked ? [...others, { content, format, options }] : others);
  };
  const setSpeechFlag = (flag: 'times' | 'speakers' | 'include_summary', value: boolean) => onChange(plan.map(entry => entry.content === 'speech' ? { ...entry, options: { ...entry.options, [flag]: value } } : entry));
  const setSpeechGrouping = (grouping: SpeechGrouping) => onChange(plan.map(entry => entry.content === 'speech' ? { ...entry, options: { ...entry.options, grouping } } : entry));
  const speechEntry = plan.find(entry => entry.content === 'speech');
  const setDensity = (id: string, density: Density) => onChange(plan.map(entry => entryId(entry) === id ? { ...entry, options: { ...entry.options, density } } : entry));
  const setProfile = (id: string, profile: string) => onChange(plan.map(entry => entryId(entry) === id ? { ...entry, options: { ...entry.options, profile } } : entry));

  return <fieldset className="space-y-3" aria-describedby={`${summaryId}${plan.length ? '' : ` ${errorId}`}`}>
    <legend className="mb-1 text-sm font-bold">{title}</legend>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-[11px] text-lauda-inkSoft">Saídas esperadas: marque um ou mais formatos, de forma independente.</p>
      <button type="button" className={buttonClass} disabled={!plan.length} onClick={() => onChange([])}>Limpar seleção</button>
    </div>
    <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${compact ? 'xl:grid-cols-3' : ''}`}>
      {OUTPUT_CATALOG.map(item => {
        const descId = `${summaryId}-${item.content}`;
        return <fieldset key={item.content} aria-describedby={descId} className={`rounded-lg border border-lauda-line p-3 ${item.available ? '' : 'opacity-70'}`}>
          <legend className="px-1 text-xs font-semibold">{item.label}{!item.available && <span className="ml-1 font-normal text-lauda-inkSoft">(planejado)</span>}</legend>
          <p id={descId} className={compact ? 'visually-hidden' : 'mb-2 text-[11px] text-lauda-inkSoft'}>{item.description}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
            {item.formats.map(format => {
              const id = `${item.content}.${format}`;
              const checked = ids.has(id);
              const entry = plan.find(e => entryId(e) === id);
              const formatProfiles = item.content === 'video'
                ? profilesPool.filter(p => p.available && (p.format === 'any' || p.format === format))
                : [];
              return <div key={format} className="flex flex-wrap items-center gap-2">
                <label className="flex min-h-6 items-center gap-2">
                  <input type="checkbox" className="h-4 w-4 accent-teal-600" disabled={!item.available} checked={item.available && checked}
                    aria-label={`${item.label} em ${format.toUpperCase()}${item.available ? '' : ' (planejado, indisponível)'}`}
                    onChange={event => toggle(item.content, format, event.target.checked)} />
                  {format.toUpperCase()}
                </label>
                {item.options.includes('density') && checked && <select
                  aria-label={item.content === 'video' ? `Tamanho das legendas no vídeo ${format.toUpperCase()}` : `Tamanho das legendas ${format.toUpperCase()}`}
                  className={`${fieldClass} !w-auto !py-1 !text-xs`}
                  value={entry?.options.density ?? defaultDensity}
                  onChange={event => setDensity(id, event.target.value as Density)}>
                  {DENSITIES.map(value => <option key={value} value={value}>{DENSITY_LABELS[value]}</option>)}
                </select>}
                {item.options.includes('profile') && checked && formatProfiles.length > 0 && <select
                  aria-label={`Perfil de vídeo ${format.toUpperCase()}`}
                  className={`${fieldClass} !w-auto !py-1 !text-xs`}
                  value={entry?.options.profile ?? 'auto'}
                  onChange={event => setProfile(id, event.target.value)}>
                  {formatProfiles.map(prof => <option key={prof.id} value={prof.id}>{prof.label}</option>)}
                </select>}
              </div>;
            })}
            {Object.entries(item.plannedFormats ?? {}).map(([format, reason]) => <label key={format} className="flex min-h-6 items-center gap-2 opacity-70" title={reason}>
              <input type="checkbox" className="h-4 w-4" disabled checked={false} aria-label={`${item.label} em ${format.toUpperCase()} (planejado, indisponível)`} />{format.toUpperCase()} (planejado)
            </label>)}
          </div>
          {item.content === 'speech' && speechEntry && <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            <label className="flex min-h-6 items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-teal-600" checked={speechEntry.options.times !== false} onChange={event => setSpeechFlag('times', event.target.checked)} />Incluir horários</label>
            <label className="flex min-h-6 items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-teal-600" checked={speechEntry.options.speakers !== false} onChange={event => setSpeechFlag('speakers', event.target.checked)} />Incluir falantes</label>
            <label className="flex min-h-6 items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-teal-600" checked={speechEntry.options.include_summary !== false} onChange={event => setSpeechFlag('include_summary', event.target.checked)} />Incluir resumo no topo</label>
            <label className="flex min-h-6 items-center gap-2">
              <span>Formato:</span>
              <select
                aria-label="Agrupamento das falas"
                className={`${fieldClass} !w-auto !py-1 !text-xs`}
                value={speechEntry.options.grouping ?? 'grouped'}
                onChange={event => setSpeechGrouping(event.target.value as SpeechGrouping)}>
                <option value="grouped">Turnos agrupados (leitura)</option>
                <option value="exact">Por trecho exato</option>
              </select>
            </label>
          </div>}
          {item.content === 'speech' && speechEntry && <div className="mt-2 space-y-2 text-[11px] text-lauda-inkSoft" role="status">
            {speechEntry.options.speakers !== false && !form.diarize && <p>Identificar quem fala está desligado; os nomes de falantes não serão identificados.
              {onEnableFeature && <button type="button" className={`${buttonClass} ml-2`} onClick={() => onEnableFeature('diarize')}>Ativar identificação de falantes</button>}
            </p>}
            {speechEntry.options.include_summary !== false && !form.summarize && <p>Resumo com Ollama está desligado; não haverá resumo no topo.
              {onEnableFeature && <button type="button" className={`${buttonClass} ml-2`} onClick={() => onEnableFeature('summarize')}>Ativar resumo com Ollama</button>}
            </p>}
          </div>}
          {item.content === 'video' && plan.some(entry => entry.content === 'video') && videoSettings}
        </fieldset>;
      })}
    </div>
    <div id={summaryId} role="status" className="rounded-lg bg-lauda-surface p-3 text-xs">
      <p className="font-semibold">O que será gerado ({plan.length} {plan.length === 1 ? 'entrega' : 'entregas'})</p>
      <p>{plan.length} {plan.length === 1 ? 'saída selecionada' : 'saídas selecionadas'}</p>
      {plan.length > 0 ? <ul className="mt-1 list-disc pl-5">{[...plan].sort((a, b) => ORDER.indexOf(entryId(a)) - ORDER.indexOf(entryId(b))).map(entry => <li key={entryId(entry)}>{describeEntry(entry)}</li>)}</ul> : null}
      <details className="mt-1 text-[11px] text-lauda-inkSoft"><summary className="min-h-6 cursor-pointer">Sobre a pasta e o ZIP</summary><p>As entregas escolhidas ficam visíveis diretamente dentro da pasta do trabalho em Lauda-Transcrições. Metadados internos ficam isolados na subpasta .lauda, e o pacote .zip só é criado quando solicitado.</p></details>
    </div>
    {onToggleZip && <Toggle label="Criar também pacote .zip" checked={!!form.create_zip} onChange={onToggleZip} hint="Opcional para envio ou arquivamento; por padrão os arquivos já ficam visíveis diretamente na pasta do trabalho." />}
    {plan.length === 0 && <p id={errorId} role="alert" className="text-xs font-semibold text-lauda-danger">Escolha ao menos uma saída para processar.</p>}
    {warnings.length > 0 && <ul className="list-disc pl-5 text-[11px] text-lauda-inkSoft">{warnings.map(text => <li key={text}>{text}</li>)}</ul>}
  </fieldset>;
};

export const DeliveryList: React.FC<{ deliveries: OutputDelivery[]; name: string; onReveal(path: string): void }> = ({ deliveries, name, onReveal }) => {
  const stateLabel: Record<OutputDelivery['status'], string> = { done: 'concluída', failed: 'falhou', skipped: 'sem conteúdo', pending: 'aguardando', cancelled: 'cancelada' };
  return <ul aria-label={`Saídas de ${name}`} className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
    {deliveries.map(item => <li key={item.id} className={item.status === 'failed' ? 'text-lauda-danger' : 'text-lauda-inkSoft'}>
      {item.status === 'done' && item.path
        ? <button type="button" className="underline decoration-dotted min-h-6" aria-label={`Mostrar ${item.label ?? entryLabel(item.id)} de ${name}`} title={item.path} onClick={() => onReveal(item.path!)}>{item.label ?? entryLabel(item.id)}: {stateLabel[item.status]}</button>
        : <span title={item.error}>{item.label ?? entryLabel(item.id)}: {stateLabel[item.status]}{item.error ? ` — ${item.error}` : ''}</span>}
    </li>)}
  </ul>;
};
