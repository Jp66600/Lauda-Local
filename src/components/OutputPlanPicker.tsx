import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AlignLeft,
  Braces,
  Captions,
  Clapperboard,
  ClipboardList,
  Database,
  FileCheck2,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FileType2,
  Film,
  Globe,
  HelpCircle,
} from 'lucide-react';
import type { Density, JobOptions, OutputDelivery, OutputPlanEntry, SpeechGrouping, VideoProfileInfo } from '../types';
import { DENSITIES, entryId, entryLabel, legacyFlags, normalizeOutputPlan, OUTPUT_CATALOG, PLAN_ORDER, planFromLegacy, planWarnings } from '../../electron/output-plan';
import { buttonClass, fieldClass, iconButtonClass, Toggle } from '../desktop';

const DENSITY_LABELS: Record<Density, string> = { curta: 'Dinâmico / Redes (19 CPS)', equilibrada: 'Padrão Vídeo (16 CPS)', longa: 'Leitura Calma (13 CPS)' };
const ORDER = PLAN_ORDER;

interface FormatMeta {
  title: string;
  summary: string;
  whenToUse: string;
  icon: React.ElementType;
}

const FORMAT_META: Record<string, FormatMeta> = {
  'report.txt': {
    title: 'Relatório técnico com diagnóstico e tempos',
    summary: 'Documento com metadados da gravação, diagnóstico, resumo e transcrição com tempos — ideal para registro técnico e auditoria.',
    whenToUse: 'Use quando precisar dos dados do processamento (modelo, duração e diagnóstico) junto com a transcrição. Para ler só o texto falado, prefira Texto corrido.',
    icon: ClipboardList,
  },
  'transcript.txt': {
    title: 'Texto corrido simples',
    summary: 'Apenas o texto falado em parágrafos limpos, sem horários nem cabeçalhos — ótimo para ler rápido, copiar ou colar em outros textos.',
    whenToUse: 'Indicado para leitura direta e cópia do conteúdo falado. Se quiser saber quem falou e em que horário, escolha uma opção de Falas com horários e falantes.',
    icon: AlignLeft,
  },
  'subtitles.srt': {
    title: 'Legendas universais (SRT)',
    summary: 'Compatível com quase todos os players de vídeo (VLC, Windows), YouTube, redes sociais e editores como Premiere ou CapCut.',
    whenToUse: 'Escolha SRT na maioria dos casos: é o formato de legenda mais aceito em players locais, YouTube e softwares de edição. Prefira VTT apenas para publicação web HTML5.',
    icon: Captions,
  },
  'subtitles.vtt': {
    title: 'Legendas para web e HTML5 (VTT)',
    summary: 'Formato padrão de navegadores, plataformas de cursos online (EAD) e players embutidos em páginas da internet.',
    whenToUse: 'Escolha VTT quando for publicar o vídeo em sites, LMS ou players WebVTT/HTML5. Para reprodutores de computador ou YouTube, SRT costuma ser suficiente.',
    icon: Globe,
  },
  'data.json': {
    title: 'Pacote completo para sistemas (JSON)',
    summary: 'Exporta todos os dados estruturados (segmentos, tempos exatos, resumo e metadados) para integrações, scripts e automações.',
    whenToUse: 'Voltado a desenvolvedores e ferramentas externas que consomem JSON completo. Não precisa marcar para leitura comum — o Lauda já guarda o histórico internamente.',
    icon: Database,
  },
  'speech.txt': {
    title: 'Falas em texto simples (TXT)',
    summary: 'Leitura simples e universal com horário e identificação de quem falou; abre no Bloco de Notas e em qualquer celular ou computador.',
    whenToUse: 'Melhor escolha leve para ler a conversa por falante sem depender de Word, Excel ou leitor de PDF.',
    icon: FileText,
  },
  'speech.md': {
    title: 'Falas em Markdown (MD)',
    summary: 'Texto estruturado com títulos e marcadores — pronto para colar no Notion, Obsidian, GitHub ou wikis de documentação.',
    whenToUse: 'Escolha MD se você centraliza atas, notas de reunião ou conhecimento em ferramentas que entendem Markdown.',
    icon: FileCode2,
  },
  'speech.json': {
    title: 'Falas estruturadas para automação (JSON)',
    summary: 'Lista limpa de falas, horários e falantes em JSON para integrar reuniões e entrevistas com sistemas, bots ou planilhas automatizadas.',
    whenToUse: 'Entrega apenas a conversa estruturada (respeitando as opções de falantes e horários), mais enxuta que Dados estruturados completos.',
    icon: Braces,
  },
  'speech.csv': {
    title: 'Planilha de falas (CSV)',
    summary: 'Tabela organizada em colunas (horário, falante e fala) para abrir direto no Excel, LibreOffice Calc ou Google Sheets.',
    whenToUse: 'Ideal quando você precisa filtrar falas por pessoa, buscar termos em tabela ou somar tempos em planilhas.',
    icon: FileSpreadsheet,
  },
  'speech.docx': {
    title: 'Documento editável (DOCX)',
    summary: 'Documento formatado para abrir, revisar, comentar e ajustar livremente no Microsoft Word ou Google Docs.',
    whenToUse: 'Escolha DOCX quando for editar a ata, acrescentar observações ou aplicar o papel timbrado da empresa antes de enviar.',
    icon: FileType2,
  },
  'speech.pdf': {
    title: 'Documento pronto para envio e impressão (PDF)',
    summary: 'Layout fechado e legível para compartilhar por e-mail, WhatsApp ou imprimir sem risco de desalinhamento.',
    whenToUse: 'Melhor opção para entrega final de atas e relatórios prontos para leitura em qualquer tela.',
    icon: FileCheck2,
  },
  'video.mp4': {
    title: 'Vídeo legendado compatível com tudo (MP4)',
    summary: 'Máxima compatibilidade em celulares, WhatsApp, redes sociais, navegadores e TVs; cria uma cópia nova mantendo o original intacto.',
    whenToUse: 'Escolha MP4 na grande maioria dos casos. O arquivo original nunca é alterado; o Lauda gera uma cópia com as legendas gravadas na imagem.',
    icon: Film,
  },
  'video.mkv': {
    title: 'Vídeo legendado para arquivamento (MKV)',
    summary: 'Contêiner flexível recomendado para acervo local e players de computador (como VLC) preservando faixas e qualidade.',
    whenToUse: 'Escolha MKV para guardar no computador ou abrir em players desktop. Para enviar no WhatsApp, celular ou web, prefira MP4.',
    icon: Clapperboard,
  },
};

/** Formatos mostrados de início na visualização Simples; os demais ficam a um clique. */
const COMMON_FORMATS = new Set(['transcript.txt', 'subtitles.srt', 'speech.docx', 'speech.pdf', 'video.mp4']);

const FALLBACK_FORMAT_META: FormatMeta = {
  title: 'Formato de entrega',
  summary: 'Arquivo gerado a partir do processamento deste trabalho.',
  whenToUse: 'Marque para incluir este formato na pasta do trabalho.',
  icon: FileText,
};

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

function FormatRowToggletip({ label, whenToUse }: { label: string; whenToUse: string }) {
  const reactId = useId();
  const tipId = `output-tip-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const anchorName = `--${tipId}`;
  const tipRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const el = tipRef.current;
    if (!el) return;
    const sync = (event: Event) => {
      const nextState = (event as Event & { newState?: string }).newState;
      if (nextState === 'open' || nextState === 'closed') {
        setOpen(nextState === 'open');
      } else {
        setOpen(el.matches(':popover-open'));
      }
    };
    el.addEventListener('toggle', sync);
    return () => el.removeEventListener('toggle', sync);
  }, []);

  const handleFallbackClick = () => {
    const el = tipRef.current;
    if (!el || typeof el.showPopover === 'function') return;
    setOpen(prev => !prev);
  };

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        className={`${iconButtonClass} min-h-7 min-w-7 rounded-full border border-lauda-line/80 bg-lauda-paper text-lauda-inkSoft hover:text-lauda-ink`}
        aria-label={`Quando usar ${label}`}
        aria-expanded={open}
        aria-controls={tipId}
        style={{ anchorName } as React.CSSProperties}
        {...({ popovertarget: tipId, popovertargetaction: 'toggle' } as Record<string, unknown>)}
        onClick={handleFallbackClick}
      >
        <HelpCircle aria-hidden="true" size={15} />
      </button>
      <div
        ref={tipRef}
        id={tipId}
        role="tooltip"
        className={`lauda-toggletip rounded-xl border border-lauda-line bg-lauda-paper p-3 text-xs text-lauda-ink shadow-lg ${open ? ':popover-open' : ''}`}
        style={{ positionAnchor: anchorName } as React.CSSProperties}
        {...({ popover: 'auto' } as Record<string, unknown>)}
      >
        <p className="font-semibold text-lauda-ink">Quando usar {label}</p>
        <p className="mt-1 leading-relaxed text-lauda-inkSoft">{whenToUse}</p>
      </div>
    </div>
  );
}

export const OutputPlanPicker: React.FC<{
  form: Partial<JobOptions>;
  onChange(plan: OutputPlanEntry[]): void;
  onToggleZip?(value: boolean): void;
  videoProfiles?: VideoProfileInfo[];
  selectedFiles?: string[];
  compact?: boolean;
  limitFormats?: boolean;
  title?: string;
  onEnableFeature?(feature: 'diarize' | 'summarize'): void;
  videoSettings?: React.ReactNode;
}> = ({ form, onChange, onToggleZip, videoProfiles, selectedFiles = [], compact = false, limitFormats = false, title = 'Saídas esperadas', onEnableFeature, videoSettings }) => {
  const plan = formPlan(form);
  const ids = new Set(plan.map(entryId));
  const [showAll, setShowAll] = useState(false);
  // Um formato já marcado continua visível depois de desmarcado, para o foco não sumir.
  const [everSelected, setEverSelected] = useState<Set<string>>(() => new Set(ids));
  const planKey = [...ids].join('|');
  useEffect(() => {
    setEverSelected(old => [...ids].every(id => old.has(id)) ? old : new Set([...old, ...ids]));
  }, [planKey]);
  const isVisible = (id: string) => !limitFormats || showAll || COMMON_FORMATS.has(id) || ids.has(id) || everSelected.has(id);
  const optionalCount = ORDER.filter(id => !COMMON_FORMATS.has(id) && !ids.has(id) && !everSelected.has(id)).length;
  const groupsId = useId();
  const summaryId = useId();
  const errorId = useId();
  const groupPrefix = useId();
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

  return <fieldset className="min-w-0 space-y-3" aria-describedby={`${summaryId}${plan.length ? '' : ` ${errorId}`}`}>
    <legend className="mb-1 text-sm font-bold">{title}</legend>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-lauda-inkSoft">Marque um ou mais formatos.</p>
      <button type="button" className={buttonClass} disabled={!plan.length} onClick={() => onChange([])}>Limpar seleção</button>
    </div>
    <div id={groupsId} className="space-y-3">
      {OUTPUT_CATALOG.map(item => {
        const descId = `${summaryId}-${item.content}`;
        return <fieldset key={item.content} hidden={!item.formats.some(format => isVisible(`${item.content}.${format}`))} aria-describedby={descId} className={`min-w-0 rounded-lg border border-lauda-line bg-lauda-paper ${compact ? 'p-3' : 'p-4'} ${item.available ? '' : 'opacity-70'}`}>
          <legend className="px-1.5 text-xs font-bold text-lauda-ink">{item.label}{!item.available && <span className="ml-1 font-normal text-lauda-inkSoft">(planejado)</span>}</legend>
          <p id={descId} className="mb-1 text-xs text-lauda-inkSoft">{item.description}</p>
          <div className="divide-y divide-lauda-line">
            {item.formats.map(format => {
              const id = `${item.content}.${format}`;
              const checked = ids.has(id);
              const entry = plan.find(e => entryId(e) === id);
              const formatProfiles = item.content === 'video'
                ? profilesPool.filter(p => p.available && (p.format === 'any' || p.format === format))
                : [];
              const meta = FORMAT_META[id] ?? FALLBACK_FORMAT_META;
              const FormatIcon = meta.icon;
              const checkboxId = `${groupPrefix}-${item.content}-${format}`;
              const hintId = `${checkboxId}-hint`;
              const accessibleFormatLabel = `${item.label} em ${format.toUpperCase()}`;

              return <div key={format} data-output-row={id} hidden={!isVisible(id)} className={`px-2 py-3 transition-colors ${checked ? 'bg-lauda-accent/5' : ''}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 flex-wrap items-start gap-3 sm:flex-nowrap">
                    <label htmlFor={checkboxId} className="flex min-h-8 shrink-0 cursor-pointer items-center gap-2.5 pr-1">
                      <input
                        id={checkboxId}
                        type="checkbox"
                        className="h-4 w-4 shrink-0 cursor-pointer accent-teal-600"
                        disabled={!item.available}
                        checked={item.available && checked}
                        aria-label={`${accessibleFormatLabel}${item.available ? '' : ' (planejado, indisponível)'}`}
                        aria-describedby={hintId}
                        onChange={event => toggle(item.content, format, event.target.checked)}
                      />
                      <span
                        aria-hidden="true"
                        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                          checked
                            ? 'border-lauda-accent/60 bg-lauda-accent/15 text-lauda-accent'
                            : 'border-lauda-line bg-lauda-paper text-lauda-inkSoft'
                        }`}
                      >
                        <FormatIcon aria-hidden="true" size={16} />
                      </span>
                      <span className="w-12 rounded border border-lauda-line bg-lauda-paper py-0.5 text-center font-mono text-[11px] font-bold text-lauda-ink">
                        {format.toUpperCase()}
                      </span>
                    </label>
                    <div id={hintId} className="min-w-0 flex-1 space-y-0.5">
                      <p className="text-xs font-semibold text-lauda-ink">{meta.title}</p>
                      <p className="text-[11px] leading-relaxed text-lauda-inkSoft">{meta.summary}</p>
                    </div>
                  </div>
                  <FormatRowToggletip label={accessibleFormatLabel} whenToUse={meta.whenToUse} />
                </div>

                {checked && (item.options.includes('density') || (item.options.includes('profile') && formatProfiles.length > 0)) && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-3 border-t border-lauda-line/60 pt-2.5 sm:pl-10 text-xs">
                    {item.options.includes('density') && (
                      <label className="flex flex-wrap items-center gap-2 text-lauda-inkSoft">
                        <span className="font-medium text-lauda-ink">Tamanho das legendas</span>
                        <select
                          aria-label={item.content === 'video' ? `Tamanho das legendas no vídeo ${format.toUpperCase()}` : `Tamanho das legendas ${format.toUpperCase()}`}
                          className={`${fieldClass} !w-auto !py-1 !text-xs`}
                          value={entry?.options.density ?? defaultDensity}
                          onChange={event => setDensity(id, event.target.value as Density)}
                        >
                          {DENSITIES.map(value => <option key={value} value={value}>{DENSITY_LABELS[value]}</option>)}
                        </select>
                      </label>
                    )}
                    {item.options.includes('profile') && formatProfiles.length > 0 && (
                      <label className="flex flex-wrap items-center gap-2 text-lauda-inkSoft">
                        <span className="font-medium text-lauda-ink">Perfil de vídeo</span>
                        <select
                          aria-label={`Perfil de vídeo ${format.toUpperCase()}`}
                          className={`${fieldClass} !w-auto !py-1 !text-xs`}
                          value={entry?.options.profile ?? 'auto'}
                          onChange={event => setProfile(id, event.target.value)}
                        >
                          {formatProfiles.map(prof => <option key={prof.id} value={prof.id}>{prof.label}</option>)}
                        </select>
                      </label>
                    )}
                  </div>
                )}
              </div>;
            })}
            {Object.entries(item.plannedFormats ?? {}).map(([format, reason]) => (
              <div key={format} hidden={limitFormats && !showAll} className="px-2 py-3 opacity-70">
                <label className="flex min-h-6 items-center gap-2 text-xs">
                  <input type="checkbox" className="h-4 w-4" disabled checked={false} aria-label={`${item.label} em ${format.toUpperCase()} (planejado, indisponível)`} />
                  <span>{format.toUpperCase()} (planejado)</span>
                  <span className="text-[11px] text-lauda-inkSoft">{reason}</span>
                </label>
              </div>
            ))}
          </div>
          {item.content === 'speech' && speechEntry && <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-lauda-line/80 bg-lauda-surface/50 p-3 text-xs">
            <label className="flex min-h-7 cursor-pointer items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-teal-600" checked={speechEntry.options.times !== false} onChange={event => setSpeechFlag('times', event.target.checked)} />Incluir horários</label>
            <label className="flex min-h-7 cursor-pointer items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-teal-600" checked={speechEntry.options.speakers !== false} onChange={event => setSpeechFlag('speakers', event.target.checked)} />Incluir falantes</label>
            <label className="flex min-h-7 cursor-pointer items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-teal-600" checked={speechEntry.options.include_summary !== false} onChange={event => setSpeechFlag('include_summary', event.target.checked)} />Incluir resumo no topo</label>
            <label className="flex min-h-7 items-center gap-2">
              <span>Agrupamento</span>
              <select
                aria-label="Agrupamento das falas"
                className={`${fieldClass} !w-auto !py-1 !text-xs`}
                value={speechEntry.options.grouping ?? 'grouped'}
                onChange={event => setSpeechGrouping(event.target.value as SpeechGrouping)}
              >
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
          {videoSettings && item.content === 'video' && plan.some(entry => entry.content === 'video') && (
            <div className="mt-3 w-full min-w-0">{videoSettings}</div>
          )}
        </fieldset>;
      })}
    </div>
    {limitFormats && (showAll || optionalCount > 0) && <button type="button" className={buttonClass} aria-expanded={showAll} aria-controls={groupsId} onClick={() => setShowAll(value => !value)}>
      {showAll ? 'Mostrar só os mais usados' : `Mostrar mais ${optionalCount} ${optionalCount === 1 ? 'formato' : 'formatos'}`}
    </button>}
    <div id={summaryId} role="status" className="rounded-lg bg-lauda-surface p-3 text-xs">
      <p className="font-semibold">O que será gerado ({plan.length} {plan.length === 1 ? 'entrega' : 'entregas'})</p>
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
