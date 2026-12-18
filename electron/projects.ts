import path from 'node:path';
import type {
  ProjectEntry,
  ProjectKeywordMention,
  ProjectLibrary,
  ProjectReplacement,
  ProjectSnapshot,
} from './contracts.js';

const MAX_PROJECTS = 256;
const MAX_KEYWORDS = 200;
const MAX_REPLACEMENTS = 200;

function record(value: any, keys: string[], label = 'Dados de projeto inválidos.'): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new Error(label);
  }
  return value;
}

function cleanText(value: unknown, label: string, max = 128, required = true): string {
  if (typeof value !== 'string' || value.length > max || /[\x00-\x1f]/.test(value)) {
    throw new Error(`${label} inválido.`);
  }
  const trimmed = value.trim();
  if (required && !trimmed) {
    throw new Error(`${label} é obrigatório.`);
  }
  return trimmed;
}

function cleanDescription(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > 1000 || value.includes('\0')) {
    throw new Error('Descrição do projeto inválida.');
  }
  return value.trim();
}

export function normalizeKeywords(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_KEYWORDS) {
    throw new Error(`Keywords precisam ser uma lista com até ${MAX_KEYWORDS} itens.`);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of value) {
    const kw = cleanText(raw, 'Keyword', 128, false);
    if (kw && !seen.has(kw.toLocaleLowerCase())) {
      seen.add(kw.toLocaleLowerCase());
      out.push(kw);
    }
  }
  return out;
}

export function normalizeReplacements(value: unknown): ProjectReplacement[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_REPLACEMENTS) {
    throw new Error(`Pares de correção precisam ter até ${MAX_REPLACEMENTS} itens.`);
  }
  const seen = new Set<string>();
  const out: ProjectReplacement[] = [];
  for (const raw of value) {
    const pair = record(raw, ['wrong', 'right'], 'Par de correção inválido.');
    const wrong = cleanText(pair.wrong, 'Termo errado', 128, true);
    const right = cleanText(pair.right, 'Termo certo', 128, true);
    const key = wrong.toLocaleLowerCase();
    if (seen.has(key)) throw new Error(`Termo de correção duplicado: ${wrong}`);
    seen.add(key);
    out.push({ wrong, right });
  }
  return out;
}

export function parseProjectSnapshot(value: unknown): ProjectSnapshot {
  const data = record(value, ['id', 'name', 'description', 'keywords', 'replacements', 'meeting_preset_id'], 'Projeto inválido.');
  const id = cleanText(data.id, 'ID do projeto', 128, true);
  const name = cleanText(data.name, 'Nome do projeto', 128, true);
  const description = cleanDescription(data.description);
  const keywords = normalizeKeywords(data.keywords);
  const replacements = normalizeReplacements(data.replacements);
  let meeting_preset_id: string | null = null;
  if (data.meeting_preset_id !== undefined && data.meeting_preset_id !== null && data.meeting_preset_id !== '') {
    meeting_preset_id = cleanText(data.meeting_preset_id, 'Preset vinculado', 128, true);
  }
  return { id, name, description, keywords, replacements, meeting_preset_id };
}

export function parseProjectLibrary(value: unknown): ProjectLibrary {
  const data = record(value, ['version', 'projects'], 'Banco de projetos incompatível.');
  if (data.version !== 1 || !Array.isArray(data.projects) || data.projects.length > MAX_PROJECTS) {
    throw new Error('Banco de projetos incompatível.');
  }
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const projects: ProjectEntry[] = [];
  for (const raw of data.projects) {
    const proj = parseProjectSnapshot(raw);
    const nameKey = proj.name.toLocaleLowerCase();
    if (seenIds.has(proj.id)) throw new Error('Projeto duplicado por ID.');
    if (seenNames.has(nameKey)) throw new Error(`Já existe um projeto chamado "${proj.name}".`);
    seenIds.add(proj.id);
    seenNames.add(nameKey);
    projects.push(proj);
  }
  return { version: 1, projects };
}

export function projectSnapshot(library: ProjectLibrary, id: string): ProjectSnapshot {
  const bank = parseProjectLibrary(library);
  const found = bank.projects.find(p => p.id === id);
  if (!found) throw new Error('Projeto removido. Atualize a lista antes de enfileirar.');
  return structuredClone(found);
}

export function parseProjectTask(value: unknown): Record<string, unknown> {
  const data = record(value, ['operation', 'id', 'name', 'description', 'keywords', 'replacements', 'meeting_preset_id', 'data_path', 'project_id'], 'Operação de projeto inválida.');
  const keys: Record<string, string[]> = {
    'save-project': ['operation', 'id', 'name', 'description', 'keywords', 'replacements', 'meeting_preset_id'],
    'delete-project': ['operation', 'id'],
    'assign-job-project': ['operation', 'data_path', 'project_id'],
  };
  if (typeof data.operation !== 'string' || !Object.hasOwn(keys, data.operation)) {
    throw new Error('Operação de projeto inválida.');
  }
  record(data, keys[data.operation], 'Operação de projeto inválida.');
  if (data.operation === 'save-project') {
    const out: Record<string, unknown> = {
      operation: 'save-project',
      name: cleanText(data.name, 'Nome do projeto', 128, true),
      description: cleanDescription(data.description),
      keywords: normalizeKeywords(data.keywords),
      replacements: normalizeReplacements(data.replacements),
      meeting_preset_id: data.meeting_preset_id === undefined || data.meeting_preset_id === null || data.meeting_preset_id === ''
        ? null
        : cleanText(data.meeting_preset_id, 'Preset vinculado', 128, true),
    };
    if (data.id !== undefined && data.id !== '') {
      out.id = cleanText(data.id, 'ID do projeto', 128, true);
    }
    return out;
  }
  if (data.operation === 'delete-project') {
    return {
      operation: 'delete-project',
      id: cleanText(data.id, 'ID do projeto', 128, true),
    };
  }
  const rawPath = data.data_path;
  if (typeof rawPath !== 'string' || !rawPath.trim() || rawPath.length > 4096 || /[\x00-\x1f]/.test(rawPath) || !path.isAbsolute(rawPath)) {
    throw new Error('Caminho do arquivo .data.json inválido.');
  }
  if (!rawPath.toLowerCase().endsWith('.data.json')) {
    throw new Error('Resultado .data.json obrigatório.');
  }
  const projectId = data.project_id === undefined || data.project_id === null || data.project_id === ''
    ? null
    : cleanText(data.project_id, 'ID do projeto', 128, true);
  return {
    operation: 'assign-job-project',
    data_path: path.resolve(rawPath),
    project_id: projectId,
  };
}

export function parseProjectMentions(value: unknown): ProjectKeywordMention[] {
  if (!Array.isArray(value) || value.length > MAX_KEYWORDS) return [];
  const out: ProjectKeywordMention[] = [];
  for (const item of value) {
    if (
      !item || typeof item !== 'object' ||
      typeof item.keyword !== 'string' || !item.keyword.trim() ||
      typeof item.count !== 'number' || !Number.isInteger(item.count) || item.count < 0
    ) {
      continue;
    }
    const timestamps = Array.isArray(item.timestamps)
      ? item.timestamps.filter((t: unknown): t is number => typeof t === 'number' && Number.isFinite(t) && t >= 0)
      : [];
    const occurrences = Array.isArray(item.occurrences)
      ? item.occurrences
          .filter((occ: any) =>
            occ && typeof occ === 'object' &&
            typeof occ.segment_index === 'number' && Number.isInteger(occ.segment_index) && occ.segment_index >= 0 &&
            typeof occ.start === 'number' && Number.isFinite(occ.start) && occ.start >= 0 &&
            typeof occ.end === 'number' && Number.isFinite(occ.end) && occ.end >= occ.start &&
            typeof occ.excerpt === 'string'
          )
          .map((occ: any) => ({
            segment_index: occ.segment_index,
            ...(typeof occ.segment_id === 'number' ? { segment_id: occ.segment_id } : {}),
            start: occ.start,
            end: occ.end,
            speaker: typeof occ.speaker === 'string' ? occ.speaker : null,
            count: typeof occ.count === 'number' && Number.isInteger(occ.count) ? occ.count : 1,
            excerpt: occ.excerpt,
          }))
      : [];
    out.push({ keyword: item.keyword, count: item.count, timestamps, occurrences });
  }
  return out;
}
