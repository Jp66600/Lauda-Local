/** RUN-74: idiomas, modos e formatos da tradução de legendas (espelha src/lauda/translate.py). */
export const TRANSLATION_LANGUAGES = {
  en: 'Inglês', pt: 'Português (Brasil)', es: 'Espanhol', fr: 'Francês',
  de: 'Alemão', it: 'Italiano', nl: 'Holandês', pl: 'Polonês',
} as const;
export type TranslationLanguage = keyof typeof TRANSLATION_LANGUAGES;
export type TranslationMode = 'translated' | 'bilingual';
export type TranslationFormat = 'srt' | 'vtt' | 'txt' | 'mp4';
/** Tradução pedida em Novo trabalho, feita depois da transcrição. */
export interface SubtitleTranslationRequest { language: TranslationLanguage; mode: TranslationMode }
/** Estado de uma tradução guardada no trabalho. */
export interface SubtitleTranslationStatus {
  language: string; source_language?: string; translated: number; total: number;
  /** A transcrição mudou depois da tradução. */
  stale: boolean;
}

const MODES: readonly string[] = ['translated', 'bilingual'];
const FORMATS: readonly string[] = ['srt', 'vtt', 'txt', 'mp4'];

function language(value: unknown): TranslationLanguage {
  if (typeof value !== 'string' || !Object.hasOwn(TRANSLATION_LANGUAGES, value)) throw new Error('Idioma de destino não suportado.');
  return value as TranslationLanguage;
}

function mode(value: unknown): TranslationMode {
  if (typeof value !== 'string' || !MODES.includes(value)) throw new Error('Modo de tradução inválido.');
  return value as TranslationMode;
}

export function parseSubtitleTranslation(raw: unknown): SubtitleTranslationRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Tradução das legendas inválida.');
  const data = raw as Record<string, unknown>;
  if (Object.keys(data).some(key => key !== 'language' && key !== 'mode')) throw new Error('Campo desconhecido na tradução das legendas.');
  return { language: language(data.language), mode: mode(data.mode) };
}

export function parseTranslationTask(payload: Record<string, unknown>): { language: TranslationLanguage; mode: TranslationMode; formats: TranslationFormat[] } {
  const formats = payload.formats ?? ['srt'];
  if (!Array.isArray(formats) || !formats.length || new Set(formats).size !== formats.length || formats.some(item => !FORMATS.includes(item))) {
    throw new Error('Escolha ao menos um formato para a tradução.');
  }
  return { language: language(payload.language), mode: mode(payload.mode ?? 'translated'), formats: [...formats] as TranslationFormat[] };
}

/** Lê o resumo das traduções do .data.json; entradas malformadas são ignoradas. */
export function readTranslationStatus(raw: unknown): SubtitleTranslationStatus[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap(item => {
    if (!item || typeof item !== 'object' || typeof item.language !== 'string' || !Array.isArray(item.cues)) return [];
    return [{
      language: item.language,
      ...(typeof item.source_language === 'string' ? { source_language: item.source_language } : {}),
      translated: item.cues.filter((cue: { text?: unknown } | null) => typeof cue?.text === 'string' && cue.text).length,
      total: item.cues.length,
      stale: item.stale === true,
    }];
  });
}

/** Sufixo de idioma de `<nome>.en.srt` / `<nome>.pt-en.srt`; o nome-base é o que vem antes. */
const LANGUAGE_SUFFIX = /\.(?:[a-z]{2,3}|orig)(?:-[a-z]{2})?$/;

export function withoutLanguageSuffix(stem: string): string | null {
  return LANGUAGE_SUFFIX.test(stem) ? stem.replace(LANGUAGE_SUFFIX, '') || null : null;
}
