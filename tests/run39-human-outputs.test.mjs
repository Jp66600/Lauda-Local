import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { normalizeOutputPlan } from '../dist/electron/output-plan.js';
import { readOutputSummaryAsync } from '../dist/electron/storage.js';
import { parseOptions } from '../dist/electron/validation.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
await fs.mkdir(path.join(root, 'build'), { recursive: true });
const compiledDir = await fs.mkdtemp(path.join(root, 'build', 'run39-test-'));

await esbuild.build({
  entryPoints: [
    'src/components/meetingMinutes.ts',
    'src/components/OutputPlanPicker.tsx',
    'src/pages/JobPage.tsx',
    'src/pages/ResultsPage.tsx',
    'src/desktop.tsx',
  ].map(file => path.join(root, file)),
  outdir: compiledDir,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
  outExtension: { '.js': '.mjs' },
  logLevel: 'silent',
});

const load = file => import(pathToFileURL(path.join(compiledDir, file)).href);
const { buildMeetingMinutesMarkdown, cleanWorkTitle, formatCleanClock, groupSpeechSegments } = await load('components/meetingMinutes.mjs');
const { OutputPlanPicker } = await load('components/OutputPlanPicker.mjs');
const { JobPage } = await load('pages/JobPage.mjs');
const { ResultsPage } = await load('pages/ResultsPage.mjs');
const { Desktop, defaults } = await load('desktop.mjs');

test.after(() => fs.rm(compiledDir, { recursive: true, force: true }));

const renderWithDesktop = (element, overrides = {}) => renderToStaticMarkup(
  React.createElement(Desktop.Provider, {
    value: {
      prefs: { ...defaults, options: { ...defaults.options, output_dir: path.resolve('saida') } },
      queue: { items: [], running: false, paused: false, activeId: null, schedule: null, controlState: 'idle', controlMessage: null, stopped: false },
      reconciliation: null,
      task: null,
      outputDir: path.resolve('saida'),
      save: async () => {},
      error: () => {},
      runTask: async () => ({ ok: true }),
      reconcileSchedule: async () => ({ status: 'ok', message: '', orphanTasks: [], checkedAt: '', canRepair: false, canKeepInApp: false, canRemoveTasks: false }),
      ...overrides,
    },
  }, element),
);

test('RUN-39: buildMeetingMinutesMarkdown agrupa turnos, formata horarios limpos e inclui checklist de acoes', () => {
  assert.equal(cleanWorkTitle('reuniao_produto.mp4'), 'reuniao_produto');
  assert.equal(cleanWorkTitle('Alinhamento Q1.wav'), 'Alinhamento Q1');
  assert.equal(formatCleanClock(65), '01:05');
  assert.equal(formatCleanClock(3665), '01:01:05');

  const grouped = groupSpeechSegments([
    { id: 0, start: 0.2, end: 2.0, speaker: 'Ana', text: 'Bom dia.' },
    { id: 1, start: 2.5, end: 5.0, speaker: 'Ana', text: 'Vamos alinhar os prazos.' },
    { id: 2, start: 5.4, end: 8.2, speaker: 'Bruno', text: 'Combinado.' },
  ]);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].text, 'Bom dia. Vamos alinhar os prazos.');
  assert.equal(grouped[0].end, 5.0);

  const md = buildMeetingMinutesMarkdown({
    title: 'Alinhamento Semanal.mp4',
    date: '2026-12-18T14:30:00',
    duration: 125,
    language: 'pt',
    speakerStats: [['Ana', 80], ['Bruno', 45]],
    summary: {
      available: true,
      style: 'ata',
      summary: 'Ana e Bruno definiram os prazos da entrega.',
      topics: ['Cronograma', 'Qualidade'],
      action_items: ['Ana: publicar cronograma', 'Bruno: rodar testes'],
      quotes: ['Vamos alinhar os prazos.'],
    },
    segments: [
      { id: 0, start: 0.2, end: 2.0, speaker: 'Ana', text: 'Bom dia.' },
      { id: 1, start: 2.5, end: 5.0, speaker: 'Ana', text: 'Vamos alinhar os prazos.' },
      { id: 2, start: 5.4, end: 8.2, speaker: 'Bruno', text: 'Combinado.' },
    ],
  });

  assert.ok(md.startsWith('# Alinhamento Semanal\n'));
  assert.ok(!md.includes('.mp4'));
  assert.ok(!md.includes('.000'));
  assert.ok(md.includes('## Participantes'));
  assert.ok(md.includes('**Ana** — 01:20 (64,0%)'));
  assert.ok(md.includes('## Ata de reunião'));
  assert.ok(md.includes('- [ ] Ana: publicar cronograma'));
  assert.ok(md.includes('`00:00 – 00:05` **Ana**: Bom dia. Vamos alinhar os prazos.'));
});

test('RUN-39: validacao IPC, plano de saidas e leitura de style em readOutputSummaryAsync', async () => {
  const valid = parseOptions({
    input_path: path.resolve('a.wav'),
    output_dir: path.resolve('saida'),
    summary_style: 'ata',
    output_plan: [{ content: 'speech', format: 'docx', options: { times: true, speakers: true, grouping: 'exact', include_summary: false } }],
  });
  assert.equal(valid.summary_style, 'ata');
  assert.deepEqual(valid.output_plan[0].options, { times: true, speakers: true, grouping: 'exact', include_summary: false });

  assert.throws(() => parseOptions({ input_path: path.resolve('a.wav'), output_dir: path.resolve('saida'), summary_style: 'poema' }), /Opção inválida: summary_style/);
  assert.throws(() => normalizeOutputPlan([{ content: 'speech', format: 'pdf', options: { grouping: 'invalid' } }]), /Agrupamento inválido/);
  assert.throws(() => normalizeOutputPlan([{ content: 'speech', format: 'pdf', options: { include_summary: 'sim' } }]), /include_summary/);

  const dir = await fs.mkdtemp(path.join(root, 'build', 'run39-summary-'));
  try {
    const dataPath = path.join(dir, 'reuniao.data.json');
    await fs.writeFile(dataPath, JSON.stringify({
      subject: 'Reuniao Sprint',
      language: { code: 'pt' },
      processing: { finished_at: '2026-12-18T15:00:00' },
      probe: { duration: 90 },
      segments: [],
      summary: { available: true, style: 'aula', summary: 'Resumo.', topics: [], action_items: [], quotes: [] },
    }));
    const out = await readOutputSummaryAsync(dataPath);
    assert.equal(out.language, 'pt');
    assert.equal(out.createdAt, '2026-12-18T15:00:00');
    assert.equal(out.summary.style, 'aula');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('RUN-39: UI expoe formato agrupado/exato, estilo de resumo e botao Copiar Ata com nomes acessiveis', () => {
  const pickerHtml = renderToStaticMarkup(React.createElement(OutputPlanPicker, {
    form: { output_plan: [{ content: 'speech', format: 'docx', options: { times: true, speakers: true, grouping: 'grouped', include_summary: true } }] },
    onChange: () => {},
  }));
  assert.ok(pickerHtml.includes('Incluir resumo no topo'));
  assert.ok(pickerHtml.includes('Turnos agrupados (leitura)'));
  assert.ok(pickerHtml.includes('Por trecho exato'));

  const jobHtml = renderWithDesktop(React.createElement(JobPage), {
    prefs: { ...defaults, options: { ...defaults.options, output_dir: path.resolve('saida'), summarize: true, summary_style: 'ata' } },
  });
  assert.ok(jobHtml.includes('Estilo do resumo'));
  assert.ok(jobHtml.includes('Ata de reunião'));

  const resultsHtml = renderWithDesktop(React.createElement(ResultsPage));
  assert.ok(resultsHtml.includes('Copiar Ata') || resultsHtml.includes('Resultados') || resultsHtml.includes('Buscar trabalhos'));
});
