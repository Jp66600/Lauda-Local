import { parseSubtitlePreferences } from './subtitle-preferences.js';
import path from 'node:path';
import type { MeetingPreset, VoiceLibrary, VoiceMatch } from './contracts.js';

const model = 'speechbrain/spkrec-ecapa-voxceleb';
function record(value: any, keys: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) throw new Error('Dados de voz inválidos.');
  return value;
}
function text(value: any) {
  if (typeof value !== 'string' || !value.trim() || value.length > 128 || /[\x00-\x1f]/.test(value)) throw new Error('Nome/identificador de voz inválido.');
  return value.trim();
}
export function parseMeetingPreset(value: unknown): MeetingPreset {
  const data = record(value, ['id', 'name', 'participants']);
  text(data.id); text(data.name);
  if (!Array.isArray(data.participants) || !data.participants.length || data.participants.length > 128) throw new Error('Escolha 1 a 128 participantes.');
  const ids = new Set(), names = new Set();
  for (const raw of data.participants) {
    const p = record(raw, ['id', 'name', 'embedding', 'samples', 'model', 'subtitle_preferences', 'speech_rhythm']);
    if (p.speech_rhythm !== undefined) {
      const rate = record(p.speech_rhythm, ['mean_cps','m2','samples']);
      if (typeof rate.mean_cps !== 'number' || !Number.isFinite(rate.mean_cps) || rate.mean_cps < .5 || rate.mean_cps > 100 || typeof rate.m2 !== 'number' || !Number.isFinite(rate.m2) || rate.m2 < 0 || rate.m2 > 100000000 || !Number.isInteger(rate.samples) || rate.samples < 1 || rate.samples > 10000) throw new Error('Histórico de ritmo inválido.');
    }
    if (p.subtitle_preferences !== undefined) parseSubtitlePreferences(p.subtitle_preferences);
    const id = text(p.id), name = text(p.name).toLocaleLowerCase();
    if (ids.has(id) || names.has(name) || p.model !== model || !Number.isInteger(p.samples) || p.samples < 0 || p.samples > 10000) throw new Error('Perfil duplicado ou inválido.');
    ids.add(id); names.add(name);
    if (p.embedding !== null) {
      if (!Array.isArray(p.embedding) || p.embedding.length !== 192 || p.embedding.some((v: any) => typeof v !== 'number' || !Number.isFinite(v))) throw new Error('Embedding ECAPA inválido.');
      const norm = Math.sqrt(p.embedding.reduce((sum: number, v: number) => sum + v*v, 0));
      if (Math.abs(norm - 1) > 0.0001) throw new Error('Embedding ECAPA precisa estar normalizado.');
    }
    if ((p.embedding === null) !== (p.samples === 0)) throw new Error('Amostras de voz inconsistentes.');
  }
  return structuredClone(data) as MeetingPreset;
}
export function parseVoiceLibrary(value: unknown): VoiceLibrary {
  const data = record(value, ['version', 'people', 'presets']);
  if (data.version !== 1 || !Array.isArray(data.people) || data.people.length > 128 || !Array.isArray(data.presets) || data.presets.length > 128) throw new Error('Banco de voz incompatível.');
  if (data.people.length) parseMeetingPreset({ id: 'library', name: 'library', participants: data.people });
  const ids = new Set(data.people.map((p: any) => p.id)), presetIds = new Set();
  for (const raw of data.presets) {
    const preset = record(raw, ['id', 'name', 'person_ids']);
    text(preset.id); text(preset.name);
    if (presetIds.has(preset.id) || !Array.isArray(preset.person_ids) || !preset.person_ids.length || preset.person_ids.length > 128 || new Set(preset.person_ids).size !== preset.person_ids.length || preset.person_ids.some((id: any) => !ids.has(id))) throw new Error('Participantes do preset inválidos.');
    presetIds.add(preset.id);
  }
  return structuredClone(data) as VoiceLibrary;
}
export function meetingSnapshot(library: VoiceLibrary, id: string): MeetingPreset {
  const bank = parseVoiceLibrary(library), preset = bank.presets.find(p => p.id === id);
  if (!preset) throw new Error('Preset removido. Atualize a lista antes de enfileirar.');
  return parseMeetingPreset({ id: preset.id, name: preset.name, participants: bank.people.filter(p => preset.person_ids.includes(p.id)) });
}
export function parseVoiceTask(value: unknown): Record<string, unknown> {
  const data = record(value, ['operation', 'id', 'name', 'person_ids', 'source_path', 'data_path', 'expected_segments', 'confirmed', 'subtitle_preferences']);
  const keys: Record<string, string[]> = {
    'save-person': ['operation','id','name','subtitle_preferences'], 'save-preset': ['operation','id','name','person_ids'],
    'delete-person': ['operation','id'], 'delete-preset': ['operation','id'],
    'learn-result': ['operation','id','data_path','expected_segments','confirmed'],
    'learn-sample': ['operation','id','source_path','confirmed'],
  };
  if (typeof data.operation !== 'string' || !Object.hasOwn(keys, data.operation)) throw new Error('Operação de voz inválida.');
  record(data, keys[data.operation]);
  if (data.id !== undefined) text(data.id);
  if (!data.operation.startsWith('save-') && !data.id) throw new Error('Pessoa/preset obrigatório.');
  if (data.operation.startsWith('save-')) text(data.name);
  if (data.subtitle_preferences !== undefined) parseSubtitlePreferences(data.subtitle_preferences);
  if (data.operation === 'save-preset' && (!Array.isArray(data.person_ids) || !data.person_ids.length || data.person_ids.length > 128 || new Set(data.person_ids).size !== data.person_ids.length)) throw new Error('Selecione participantes distintos.');
  if (data.person_ids) data.person_ids.forEach(text);
  if (data.operation.startsWith('learn-')) {
    if (data.confirmed !== true) throw new Error('Confirme a revisão da amostra.');
    const key = data.operation === 'learn-result' ? 'data_path' : 'source_path', file = data[key];
    if (typeof file !== 'string' || !file.trim() || file.length > 4096 || /[\x00-\x1f]/.test(file) || !path.isAbsolute(file)) throw new Error('Caminho de amostra inválido.');
    if (key === 'data_path' && !file.toLowerCase().endsWith('.data.json')) throw new Error('Resultado .data.json obrigatório.');
    if (key === 'data_path') {
      if (!Array.isArray(data.expected_segments) || !data.expected_segments.length || data.expected_segments.length > 20) throw new Error('Escolha 1 a 20 trechos.');
      let total = 0; const indices = new Set();
      for (const raw of data.expected_segments) {
        const segment = record(raw, ['index','start','end','text','speaker']);
        if (!Number.isInteger(segment.index) || segment.index < 0 || indices.has(segment.index) || typeof segment.start !== 'number' || !Number.isFinite(segment.start) || segment.start < 0 || typeof segment.end !== 'number' || !Number.isFinite(segment.end) || segment.end-segment.start < 0.6 || segment.end-segment.start > 30 || typeof segment.text !== 'string' || segment.text.length > 100_000) throw new Error('Trecho de voz inválido.');
        text(segment.speaker); indices.add(segment.index); total += segment.end-segment.start;
      }
      if (total > 60) throw new Error('Selecione até 60 segundos de fala.');
    }
  }
  return structuredClone(data);
}
export function parseVoiceMatches(value: unknown): VoiceMatch[] {
  if (!Array.isArray(value) || value.length > 512) return [];
  return value.filter((m: any) => m && typeof m.speaker === 'string' && typeof m.label === 'string' && (m.name === null || typeof m.name === 'string') && (m.person_id === null || typeof m.person_id === 'string') && typeof m.similarity === 'number' && Number.isFinite(m.similarity) && m.similarity >= -1 && m.similarity <= 1 && ['confirmed','suggestion','guest'].includes(m.status) && (m.reviewed_name == null || typeof m.reviewed_name === 'string') && (m.review_status === undefined || ['accepted','corrected','mixed'].includes(m.review_status))).map(m => structuredClone(m));
}
