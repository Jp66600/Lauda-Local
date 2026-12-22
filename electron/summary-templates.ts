import type { SummaryTemplate, SummaryTemplateLibrary } from './contracts.js';

const MAX_TEMPLATES = 128;
export const MAX_TEMPLATE_INSTRUCTIONS = 4000;
const FIELDS = ['id', 'name', 'description', 'instructions'];
const BUILTIN_NAMES = ['resumo executivo', 'ata de reunião', 'aula / estudo'];

function record(value: any, keys: string[], label: string): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new Error(label);
  }
  return value;
}

function line(value: unknown, label: string, max: number, required = true): string {
  if (typeof value !== 'string' || value.length > max || /[\x00-\x1f]/.test(value)) throw new Error(`${label} inválido.`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new Error(`${label} é obrigatório.`);
  return trimmed;
}

function instructionsText(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_TEMPLATE_INSTRUCTIONS || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) {
    throw new Error(`Instruções do template inválidas (até ${MAX_TEMPLATE_INSTRUCTIONS} caracteres).`);
  }
  const text = value.replace(/\r\n/g, '\n').trim();
  if (!text) throw new Error('Informe as instruções do template.');
  return text;
}

export function parseSummaryTemplate(value: unknown): SummaryTemplate {
  const data = record(value, FIELDS, 'Template de resumo inválido.');
  return {
    id: line(data.id, 'ID do template', 128),
    name: line(data.name, 'Nome do template', 128),
    description: line(data.description, 'Descrição do template', 300, false),
    instructions: instructionsText(data.instructions),
  };
}

export function parseSummaryTemplateLibrary(value: unknown): SummaryTemplateLibrary {
  const data = record(value, ['version', 'templates'], 'Banco de templates de resumo incompatível.');
  if (data.version !== 1 || !Array.isArray(data.templates) || data.templates.length > MAX_TEMPLATES) {
    throw new Error('Banco de templates de resumo incompatível.');
  }
  const ids = new Set<string>();
  const names = new Set<string>(BUILTIN_NAMES);
  const templates = data.templates.map((raw: unknown) => {
    const template = parseSummaryTemplate(raw);
    const key = template.name.toLocaleLowerCase('pt-BR');
    if (ids.has(template.id)) throw new Error('Template de resumo duplicado por ID.');
    if (names.has(key)) throw new Error(`Já existe um estilo de resumo chamado "${template.name}".`);
    ids.add(template.id);
    names.add(key);
    return template;
  });
  return { version: 1, templates };
}

export function parseSummaryTemplateTask(value: unknown): Record<string, unknown> {
  const data = record(value, ['operation', ...FIELDS], 'Operação de template inválida.');
  if (data.operation === 'save-template') {
    return {
      operation: 'save-template',
      ...(data.id !== undefined && data.id !== '' ? { id: line(data.id, 'ID do template', 128) } : {}),
      name: line(data.name, 'Nome do template', 128),
      description: line(data.description ?? '', 'Descrição do template', 300, false),
      instructions: instructionsText(data.instructions),
    };
  }
  if (data.operation === 'delete-template') {
    record(data, ['operation', 'id'], 'Operação de template inválida.');
    return { operation: 'delete-template', id: line(data.id, 'ID do template', 128) };
  }
  throw new Error('Operação de template inválida.');
}
