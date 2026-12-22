import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { parseInfoResult, parseOptions, parsePreferences, parseTaskEvent, parseTaskPayload } from '../dist/electron/validation.js';
import { parseSummaryTemplateLibrary } from '../dist/electron/summary-templates.js';
import { readOutputSummaryAsync } from '../dist/electron/storage.js';
import { JobQueue } from '../dist/electron/jobs.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(path.join(root, 'build'), { recursive: true });
const compiled = mkdtempSync(path.join(root, 'build', 'summary-templates-ui-test-'));
await esbuild.build({
  entryPoints: ['src/components/SummaryTemplatesPanel.tsx', 'src/components/SummaryStyleSelect.tsx', 'src/components/meetingMinutes.ts', 'src/summaryTemplates.ts', 'src/desktop.tsx'].map(file => path.join(root, file)),
  outdir: compiled, bundle: true, splitting: true, format: 'esm', platform: 'node', jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'], outExtension: { '.js': '.mjs' }, logLevel: 'silent',
});
const load = file => import(pathToFileURL(path.join(compiled, file)).href);
const { SummaryTemplatesPanel } = await load('components/SummaryTemplatesPanel.mjs');
const { SummaryStyleSelect } = await load('components/SummaryStyleSelect.mjs');
const minutes = await load('components/meetingMinutes.mjs');
const model = await load('summaryTemplates.mjs');
const { Desktop, defaults } = await load('desktop.mjs');
test.after(() => rmSync(compiled, { recursive: true, force: true }));

const template = (extra = {}) => ({ id: 't1', name: 'Entrevista', description: 'Dores', instructions: 'Liste as dores.\nCite a frase.', ...extra });
const library = (...templates) => ({ version: 1, templates });
const render = (element, queue = {}) => renderToStaticMarkup(React.createElement(Desktop.Provider, { value: {
  prefs: defaults, queue: { items: [], running: false, paused: false, activeId: null, ...queue }, reconciliation: null, task: null, outputDir: '',
  save: async () => {}, error: () => {}, notify: () => {}, runTask: async () => ({ ok: true }), reconcileSchedule: async () => ({}),
} }, element));

test('GI-77: banco de templates recusa campos extras, IDs e nomes repetidos ou embutidos', () => {
  assert.deepEqual(parseSummaryTemplateLibrary(library(template())), library(template()));
  for (const bad of [
    library(template(), template({ name: 'Outro' })),
    library(template(), template({ id: 't2', name: 'ENTREVISTA' })),
    library(template({ name: 'Ata de reunião' })),
    library(template({ extra: true })), library(template({ instructions: '  ' })), library(template({ instructions: 'x'.repeat(4001) })),
    { version: 2, templates: [] }, { version: 1 }, [],
  ]) assert.throws(() => parseSummaryTemplateLibrary(bad));
  assert.throws(() => parseInfoResult('summary-templates', { library: { version: 9, templates: [] } }));
  assert.doesNotThrow(() => parseInfoResult('summary-templates', { library: library(template()) }));
});

test('GI-77: IPC valida operações de template e regeração', () => {
  const dataPath = path.resolve('x/.lauda/a.data.json');
  assert.deepEqual(parseTaskPayload('summary-templates', { operation: 'save-template', name: ' Entrevista ', instructions: 'a\r\nb' }).payload,
    { operation: 'save-template', name: 'Entrevista', description: '', instructions: 'a\nb' });
  assert.deepEqual(parseTaskPayload('summary-templates', { operation: 'delete-template', id: 't1' }).payload, { operation: 'delete-template', id: 't1' });
  for (const bad of [{ operation: 'delete-template' }, { operation: 'delete-template', id: 't1', name: 'x' }, { operation: 'outra' }, { operation: 'save-template', name: 'x' }]) {
    assert.throws(() => parseTaskPayload('summary-templates', bad));
  }
  assert.deepEqual(parseTaskPayload('regenerate-summary', { data_path: dataPath, summary_style: 'ata', summary_template: null }).payload,
    { data_path: dataPath, summary_style: 'ata', summary_template: null });
  assert.deepEqual(parseTaskPayload('regenerate-summary', { data_path: dataPath, summary_template: template() }).payload.summary_template, template());
  for (const bad of [{ data_path: 'a.data.json' }, { data_path: path.resolve('a.txt') }, { data_path: dataPath, summary_style: 'x' }, { data_path: dataPath, options: {} }, { data_path: dataPath, summary_template: { id: 't1' } }]) {
    assert.throws(() => parseTaskPayload('regenerate-summary', bad));
  }
  assert.throws(() => parseTaskEvent({ t: 'task-done', result: { ok: true, summary_template_library: { version: 1, templates: [{}] } } }));
});

test('GI-77: a fila guarda uma cópia do template e opções inválidas são recusadas', () => {
  const options = { input_path: path.resolve('a.wav'), output_dir: path.resolve('saida'), model: 'small', summarize: true, summary_template: template() };
  assert.deepEqual(parseOptions(options).summary_template, template());
  assert.throws(() => parseOptions({ ...options, summary_template: { name: 'x' } }));
  assert.doesNotThrow(() => parsePreferences({ options: { summary_template: null } }));
  const queue = new JobQueue(() => ({ done: new Promise(() => {}), cancel() {}, pause() {}, resume() {} }), () => {});
  const source = template();
  queue.enqueue([{ ...options, summary_template: source }]);
  source.instructions = 'mudou depois';
  const first = queue.snapshot().items[0];
  assert.equal(first.options.summary_template.instructions, template().instructions);
  first.options.summary_template.instructions = 'mudou na cópia';
  assert.equal(queue.snapshot().items[0].options.summary_template.instructions, template().instructions);
  queue.dispose();
});

test('GI-77: seletor traduz estilo embutido, template e template excluído', () => {
  const bank = library(template());
  assert.equal(model.styleChoice('ata', null), 'ata');
  assert.equal(model.styleChoice('ata', template()), 'template:t1');
  assert.deepEqual(model.resolveStyleChoice('aula', bank), { summary_style: 'aula', summary_template: null });
  const picked = model.resolveStyleChoice('template:t1', bank);
  assert.deepEqual(picked.summary_template, template());
  assert.notEqual(picked.summary_template, bank.templates[0]);
  assert.throws(() => model.resolveStyleChoice('template:t1', library()), /excluído/);
  const html = render(React.createElement(SummaryStyleSelect, { label: 'Estilo', value: 'template:t1', library: library(), missing: template(), onChange() {} }));
  assert.match(html, /<option value="template:t1" disabled="" selected="">Entrevista \(excluído\)<\/option>/);
});

test('GI-77: painel mantém estilos do Lauda somente leitura e a ata usa o nome do template', () => {
  const html = render(React.createElement(SummaryTemplatesPanel));
  for (const name of ['Resumo executivo', 'Ata de reunião', 'Aula / Estudo']) {
    assert.match(html, new RegExp(`aria-label="Duplicar ${name}"`));
    assert.doesNotMatch(html, new RegExp(`aria-label="(?:Editar|Excluir) ${name}"`));
  }
  assert.match(render(React.createElement(SummaryTemplatesPanel), { running: true, activeId: 'x' }), /Aguarde a fila terminar/);
  const summary = { available: true, summary: 'Texto', topics: [], action_items: [], quotes: [], style: 'personalizado', template_name: 'Entrevista' };
  assert.match(minutes.buildMeetingMinutesMarkdown({ title: 'T', summary }), /## Entrevista/);
  assert.equal(minutes.summaryStyleLabel({ ...summary, style: 'ata', template_name: undefined }), 'Ata de reunião');
});

test('GI-77: resumo lido do disco informa o template usado', async () => {
  const file = path.join(compiled, 'a.data.json');
  writeFileSync(file, JSON.stringify({ segments: [], outputs: {}, summary: { available: true, summary: 'x', style: 'personalizado', template_name: 'Entrevista' } }));
  assert.equal((await readOutputSummaryAsync(file)).summary.template_name, 'Entrevista');
});
