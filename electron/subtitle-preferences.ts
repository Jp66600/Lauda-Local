import type { SubtitlePreferences } from './contracts.js';

export function parseSubtitlePreferences(raw: unknown): SubtitlePreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Preferências de legenda inválidas.');
  const data = raw as Record<string, unknown>;
  if (Object.keys(data).some(key => !['max_words', 'target_cps'].includes(key))) throw new Error('Campo de preferência de legenda desconhecido.');
  const result: SubtitlePreferences = {};
  for (const key of ['max_words', 'target_cps'] as const) {
    const value = data[key];
    if (value === undefined) continue;
    const [min, max] = key === 'max_words' ? [1, 60] : [5, 40];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (key === 'max_words' && !Number.isInteger(value))) throw new Error(`Valor inválido para ${key}.`);
    result[key] = value;
  }
  return result;
}
