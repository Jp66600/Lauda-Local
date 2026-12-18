// Plano de saídas esperadas (RUN-31 / GI-35 + RUN-32 / GI-36 + RUN-33 / GI-37).
// Espelha src/lauda/outputs.py: mesmo catálogo, validação e migração.
import type { Density, DeliveryState, JobOptions, OutputContent, OutputDelivery, OutputPlanEntry, SpeechGrouping } from './contracts.js';
import { AUDIO_ONLY_EXTENSIONS, KNOWN_VIDEO_PROFILE_IDS } from './video-style.js';

export interface OutputCatalogItem {
  content: OutputContent;
  label: string;
  description: string;
  formats: string[];
  /** Opções próprias desta entrega. */
  options: ('density' | 'times' | 'speakers' | 'grouping' | 'include_summary' | 'profile')[];
  /** `speech`: precisa de fala transcrita; `video`: precisa de vídeo na entrada. */
  requires: ('speech' | 'video')[];
  available: boolean;
  reason?: string;
  /** Formatos ainda não entregues de um conteúdo disponível. */
  plannedFormats?: Record<string, string>;
}

export const OUTPUT_CATALOG: OutputCatalogItem[] = [
  { content: 'report', label: 'Laudo técnico', description: 'Relatório completo: fonte, processamento, diagnóstico, resumo e transcrição com tempos.', formats: ['txt'], options: [], requires: [], available: true },
  { content: 'transcript', label: 'Texto corrido', description: 'Só o texto transcrito, sem tempos nem cabeçalhos.', formats: ['txt'], options: [], requires: [], available: true },
  { content: 'subtitles', label: 'Legendas', description: 'Legenda sincronizada para players (SRT) ou páginas web (VTT).', formats: ['srt', 'vtt'], options: ['density'], requires: ['speech'], available: true },
  { content: 'data', label: 'Dados estruturados', description: 'Resultado completo em JSON, para outras ferramentas.', formats: ['json'], options: [], requires: [], available: true },
  { content: 'speech', label: 'Falas com horários e falantes', description: 'Reunião fala a fala: horário, falante e texto de cada trecho (sem inventar identidades).', formats: ['txt', 'md', 'json', 'csv', 'docx', 'pdf'], options: ['times', 'speakers', 'grouping', 'include_summary'], requires: ['speech'], available: true },
  { content: 'video', label: 'Vídeo com legenda gravada', description: 'Cópia do vídeo original com legendas gravadas na imagem, preservando áudio, proporção e o original.', formats: ['mp4', 'mkv'], options: ['density', 'profile'], requires: ['speech', 'video'], available: true },
];

export const DENSITIES: Density[] = ['curta', 'equilibrada', 'longa'];
export const SPEECH_GROUPINGS: SpeechGrouping[] = ['grouped', 'exact'];
export const SPEECH_FORMATS = ['txt', 'md', 'json', 'csv', 'docx', 'pdf'];
export const VIDEO_FORMATS = ['mp4', 'mkv'];
export const PLAN_ORDER = [
  'report.txt',
  'transcript.txt',
  ...SPEECH_FORMATS.map(format => `speech.${format}`),
  'subtitles.srt',
  'subtitles.vtt',
  ...VIDEO_FORMATS.map(format => `video.${format}`),
  'data.json',
];
const LEGACY_FLAGS: Record<string, 'write_txt' | 'write_transcript' | 'write_json' | 'write_srt' | 'write_vtt'> = {
  'report.txt': 'write_txt', 'transcript.txt': 'write_transcript', 'data.json': 'write_json',
  'subtitles.srt': 'write_srt', 'subtitles.vtt': 'write_vtt',
};
const LEGACY_DEFAULTS = { write_txt: true, write_transcript: true, write_json: true, write_srt: true, write_vtt: false };
export const NEW_PROFILE_DEFAULT_PLAN: OutputPlanEntry[] = [
  { content: 'transcript', format: 'txt', options: {} },
  { content: 'subtitles', format: 'srt', options: { density: 'equilibrada' } },
];
export const DELIVERY_STATES: DeliveryState[] = ['done', 'failed', 'skipped', 'pending', 'cancelled'];
export const MAX_PLAN_ENTRIES = PLAN_ORDER.length;

export function entryId(entry: Pick<OutputPlanEntry, 'content' | 'format'>): string { return `${entry.content}.${entry.format}`; }

export function entryLabel(entry: Pick<OutputPlanEntry, 'content' | 'format'> | string): string {
  const id = typeof entry === 'string' ? entry : entryId(entry);
  const [content, format = ''] = id.split('.');
  const meta = OUTPUT_CATALOG.find(item => item.content === content);
  return `${meta?.label ?? content} (${format.toUpperCase()})`;
}

/** Valida e devolve uma cópia canônica do plano; recusa vazio, duplicado, planejado e incompatível. */
export function normalizeOutputPlan(raw: unknown, defaultDensity: Density = 'equilibrada'): OutputPlanEntry[] {
  if (!Array.isArray(raw)) throw new Error('Plano de saídas inválido: esperado uma lista.');
  if (raw.length === 0) throw new Error('Escolha ao menos uma saída para o processamento.');
  if (raw.length > MAX_PLAN_ENTRIES) throw new Error(`Plano de saídas excede ${MAX_PLAN_ENTRIES} entregas.`);
  const seen = new Set<string>();
  const plan: OutputPlanEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).some(key => !['content', 'format', 'options'].includes(key))) {
      throw new Error('Entrega inválida no plano de saídas.');
    }
    const { content, format } = item as Record<string, unknown>;
    if (typeof content !== 'string' || typeof format !== 'string') throw new Error('Entrega inválida no plano de saídas.');
    const meta = OUTPUT_CATALOG.find(entry => entry.content === content);
    if (!meta) throw new Error(`Conteúdo de saída desconhecido: ${content}.`);
    if (!meta.available) throw new Error(`${meta.label}: ${meta.reason}`);
    if (meta.plannedFormats?.[format]) throw new Error(`${meta.label} em ${format.toUpperCase()}: ${meta.plannedFormats[format]}`);
    if (!meta.formats.includes(format)) throw new Error(`${meta.label} não tem o formato ${format}.`);
    const id = `${content}.${format}`;
    if (seen.has(id)) throw new Error(`Saída repetida no plano: ${entryLabel(id)}.`);
    seen.add(id);
    const rawOptions = (item as Record<string, unknown>).options ?? {};
    if (!rawOptions || typeof rawOptions !== 'object' || Array.isArray(rawOptions) || Object.keys(rawOptions).some(key => !(meta.options as string[]).includes(key))) {
      throw new Error(`Opções inválidas para ${entryLabel(id)}.`);
    }
    const options: OutputPlanEntry['options'] = {};
    if (meta.options.includes('density')) {
      const density = (rawOptions as Record<string, unknown>).density ?? defaultDensity;
      if (!DENSITIES.includes(density as Density)) throw new Error(`Densidade de legenda inválida em ${labelWithId(id)}.`);
      options.density = density as Density;
    }
    if (meta.options.includes('profile')) {
      const rawProfile = (rawOptions as Record<string, unknown>).profile ?? 'auto';
      if (typeof rawProfile !== 'string' || !rawProfile.trim()) {
        throw new Error(`Perfil de vídeo inválido em ${entryLabel(id)}.`);
      }
      const cleanProfile = rawProfile.trim();
      const validPrefix = cleanProfile === 'auto' || cleanProfile.startsWith(`${format}_`);
      if (!validPrefix || (!(KNOWN_VIDEO_PROFILE_IDS as readonly string[]).includes(cleanProfile) && !cleanProfile.startsWith(`${format}_h264_`))) {
        throw new Error(`Perfil de vídeo inválido ou incompatível com ${format.toUpperCase()}: ${cleanProfile}.`);
      }
      options.profile = cleanProfile;
    }
    if (meta.options.includes('grouping')) {
      const grouping = (rawOptions as Record<string, unknown>).grouping ?? 'grouped';
      if (!SPEECH_GROUPINGS.includes(grouping as SpeechGrouping)) throw new Error(`Agrupamento inválido em ${entryLabel(id)}.`);
      options.grouping = grouping as SpeechGrouping;
    }
    for (const flag of ['times', 'speakers', 'include_summary'] as const) {
      if (!meta.options.includes(flag)) continue;
      const value = (rawOptions as Record<string, unknown>)[flag] ?? true;
      if (typeof value !== 'boolean') throw new Error(`Opção ${flag} inválida em ${entryLabel(id)}.`);
      options[flag] = value;
    }
    plan.push({ content: content as OutputContent, format, options });
  }
  return plan.sort((a, b) => PLAN_ORDER.indexOf(entryId(a)) - PLAN_ORDER.indexOf(entryId(b)));
}

function labelWithId(id: string): string {
  return entryLabel(id);
}

/** Plano equivalente aos campos write_* (mesmos padrões do Python). */
export function planFromLegacy(options: Partial<JobOptions>): OutputPlanEntry[] {
  const density = DENSITIES.includes(options.subtitle_density as Density) ? options.subtitle_density as Density : 'equilibrada';
  return PLAN_ORDER.filter(id => {
    const flag = LEGACY_FLAGS[id];
    return flag ? (options[flag] ?? LEGACY_DEFAULTS[flag]) === true : false;
  }).map(id => {
    const [content, format] = id.split('.') as [OutputContent, string];
    return { content, format, options: content === 'subtitles' ? { density } : {} };
  });
}

export function legacyFlags(plan: OutputPlanEntry[]): Pick<JobOptions, 'write_txt' | 'write_transcript' | 'write_json' | 'write_srt' | 'write_vtt'> {
  const ids = new Set(plan.map(entryId));
  return Object.fromEntries(Object.entries(LEGACY_FLAGS).map(([id, flag]) => [flag, ids.has(id)])) as any;
}

/** Plano efetivo de um conjunto de opções (explícito ou migrado), sem validar vazio. */
export function effectivePlan(options: Partial<JobOptions>): OutputPlanEntry[] {
  return options.output_plan !== undefined && options.output_plan !== null
    ? normalizeOutputPlan(options.output_plan, options.subtitle_density)
    : planFromLegacy(options);
}

/** Captura o plano completo no item da fila: plano canônico + write_* espelhados. */
export function captureOutputPlan<T extends Partial<JobOptions>>(options: T): T {
  const plan = effectivePlan(options);
  if (plan.length === 0) throw new Error('Escolha ao menos uma saída para o processamento.');
  return { ...options, ...legacyFlags(plan), output_plan: structuredClone(plan) };
}

/** Avisos de compatibilidade de cada entrega com as opções atuais (não impedem). */
export function planWarnings(plan: OutputPlanEntry[], options: Partial<JobOptions>, selectedFiles: string[] = []): string[] {
  const warnings: string[] = [];
  if (plan.some(entry => entry.content === 'subtitles')) {
    warnings.push('Legendas só saem quando houver fala transcrita; sem fala, a entrega fica como "sem conteúdo".');
    if (!options.diarize) warnings.push('Sem diarização, as legendas não indicam quem fala.');
  }
  if (plan.some(entry => entry.content === 'video')) {
    warnings.push('Vídeo com legenda gravada exige recodificação da imagem e entrada com faixa de vídeo (arquivos apenas de áudio são pulados com explicação, sem gerar vídeo).');
    const audioFiles = selectedFiles.filter(file => {
      const dot = file.lastIndexOf('.');
      return dot >= 0 && AUDIO_ONLY_EXTENSIONS.has(file.slice(dot).toLowerCase());
    });
    if (audioFiles.length > 0) {
      warnings.push(`Atenção: ${audioFiles.length} arquivo(s) selecionado(s) parecem ser apenas de áudio e não gerarão vídeo legendado.`);
    }
  }
  return warnings;
}

export function parseDeliveries(value: unknown, label = 'deliveries'): OutputDelivery[] {
  if (!Array.isArray(value) || value.length > MAX_PLAN_ENTRIES * 4) throw new Error(`Entregas inválidas: ${label}`);
  return value.map(raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`Entrega inválida: ${label}`);
    const item = raw as Record<string, unknown>;
    for (const [key, val] of Object.entries(item)) {
      if (!['id', 'content', 'format', 'label', 'status', 'path', 'error'].includes(key)) throw new Error(`Campo desconhecido em ${label}: ${key}`);
      if (typeof val !== 'string' || val.length > 4096 || val.includes('\0')) throw new Error(`Entrega inválida: ${label}.${key}`);
    }
    if (!item.id || !DELIVERY_STATES.includes(item.status as DeliveryState)) throw new Error(`Entrega inválida: ${label}`);
    return { ...item } as unknown as OutputDelivery;
  });
}

/** Estado inicial das entregas de um item recém-enfileirado. */
export function pendingDeliveries(plan: OutputPlanEntry[]): OutputDelivery[] {
  return plan.map(entry => ({ id: entryId(entry), content: entry.content, format: entry.format, label: entryLabel(entry), status: 'pending' }));
}

/** Fecha as entregas não concluídas quando o item termina em erro ou cancelamento. */
export function settleDeliveries(deliveries: OutputDelivery[] | undefined, status: 'failed' | 'cancelled'): OutputDelivery[] | undefined {
  return deliveries?.map(item => item.status === 'pending' ? { ...item, status } : item);
}

export function missingDeliveries(deliveries: OutputDelivery[] | undefined): OutputDelivery[] {
  return (deliveries ?? []).filter(item => item.status === 'failed' || item.status === 'cancelled' || item.status === 'pending');
}
