// RUN-38 / GI-42: entrega direta na pasta do trabalho, .lauda/, título curto por IA,
// ZIP opcional, defaults de novos perfis e retrocompatibilidade .arquivos/.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NEW_PROFILE_DEFAULT_PLAN } from '../dist/electron/output-plan.js';
import { groupOutputWorks, outputFilesAsync, outputWorkKey, readOutputSummaryAsync } from '../dist/electron/storage.js';
import { parseOptions, parseTaskPayload } from '../dist/electron/validation.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
const compiledDir = fs.mkdtempSync(path.join(root, 'build', 'run38-test-'));
await esbuild.build({
  entryPoints: [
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
const { OutputPlanPicker } = await load('components/OutputPlanPicker.mjs');
const { JobPage } = await load('pages/JobPage.mjs');
const { ResultsPage } = await load('pages/ResultsPage.mjs');
const { Desktop, defaults } = await load('desktop.mjs');
test.after(() => fs.rmSync(compiledDir, { recursive: true, force: true }));

const desktopValue = (prefs = defaults) => ({
  prefs,
  queue: { items: [], running: false, paused: false, activeId: null },
  reconciliation: null,
  task: null,
  outputDir: 'C:\\saida',
  save: async () => {},
  error: () => {},
  runTask: async () => ({ ok: true }),
  reconcileSchedule: async () => ({}),
});
const render = (element, prefs) => renderToStaticMarkup(React.createElement(Desktop.Provider, { value: desktopValue(prefs) }, element));

test('GI-42: defaults de novos perfis evitam Laudo técnico e Dados estruturados JSON', () => {
  const ids = NEW_PROFILE_DEFAULT_PLAN.map(entry => `${entry.content}.${entry.format}`);
  assert.deepEqual(ids, ['transcript.txt', 'subtitles.srt']);
  assert.deepEqual(defaults.options.output_plan.map(entry => `${entry.content}.${entry.format}`), ['transcript.txt', 'subtitles.srt']);
  assert.equal(defaults.options.write_txt, false);
  assert.equal(defaults.options.write_json, false);
  assert.equal(defaults.options.create_zip, false);
  assert.equal(defaults.options.ai_file_naming, false);
});

test('GI-42: validação IPC aceita ai_file_naming, create_zip e rename-job', () => {
  const parsed = parseOptions({
    input_path: path.resolve('a.mp4'),
    output_dir: path.resolve('saida'),
    ai_file_naming: true,
    create_zip: false,
  });
  assert.equal(parsed.ai_file_naming, true);
  assert.equal(parsed.create_zip, false);
  assert.throws(() => parseOptions({ input_path: path.resolve('a.mp4'), output_dir: path.resolve('saida'), ai_file_naming: 'sim' }), /Booleano/);

  const renameTask = parseTaskPayload('rename-job', { data_path: path.resolve('a.data.json'), title: 'Alinhamento Dashfull', use_ai: false });
  assert.equal(renameTask.action, 'rename-job');
  assert.equal(renameTask.payload.title, 'Alinhamento Dashfull');
  assert.throws(() => parseTaskPayload('rename-job', { data_path: path.resolve('a.data.json'), use_ai: false }), /Informe um título/);
});

test('GI-42: storage agrupa layout direto .lauda/ e layout legado .arquivos/ sem misturar', async () => {
  const rootDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'lauda-run38-storage-'));
  try {
    // 1) Trabalho novo em Lauda-Transcrições/<assunto>_<data>/ com .lauda/ e nomes legíveis por IA
    const jobDir = path.join(rootDir, 'Lauda-Transcrições', 'alinhamento_09-12-2026');
    const metaDir = path.join(jobDir, '.lauda');
    await fsp.mkdir(metaDir, { recursive: true });
    const dataPath = path.join(metaDir, 'Meeting_Recording.data.json');
    await fsp.writeFile(dataPath, JSON.stringify({
      subject: 'Alinhamento de entregas Dashfull e Lybber',
      file_stem: 'Alinhamento de entregas Dashfull e Lybber - 09-12-2026',
      probe: { duration: 42 },
      segments: [{ id: 0, start: 0, end: 2, text: 'Bom dia' }],
    }));
    await fsp.writeFile(path.join(jobDir, 'Alinhamento de entregas Dashfull e Lybber - 09-12-2026.docx'), 'docx');
    await fsp.writeFile(path.join(jobDir, 'Alinhamento de entregas Dashfull e Lybber - 09-12-2026.pdf'), 'pdf');
    await fsp.writeFile(path.join(jobDir, 'Alinhamento de entregas Dashfull e Lybber - 09-12-2026.srt'), '1\n00:00:00,000 --> 00:00:02,000\nBom dia\n');
    // Mídia original no diretório não deve ser indexada como vídeo legendado
    await fsp.writeFile(path.join(jobDir, 'Meeting_Recording.mp4'), 'raw');

    // 2) Trabalho legado em .arquivos/ + .zip
    const legacyWork = path.join(rootDir, 'Lauda-Transcrições', '.arquivos');
    const legacyJob = path.join(rootDir, 'Lauda-Transcrições', 'legado_01-12-2026');
    await fsp.mkdir(legacyWork, { recursive: true });
    await fsp.mkdir(legacyJob, { recursive: true });
    const legacyData = path.join(legacyWork, 'legado.data.json');
    await fsp.writeFile(legacyData, JSON.stringify({ segments: [], outputs: { zip: path.join(legacyJob, 'legado.zip') } }));
    await fsp.writeFile(path.join(legacyWork, 'legado.transcript.txt'), 'legado');
    await fsp.writeFile(path.join(legacyJob, 'legado.zip'), 'zip');

    const files = await outputFilesAsync(rootDir);
    const works = groupOutputWorks(files, [
      { name: 'Alinhamento de entregas Dashfull e Lybber', path: 'x.mp4', output_dir: rootDir, processed_at: '2026-12-18T12:00:00Z', status: 'ok', data_path: dataPath },
    ]);
    assert.equal(works.length, 3); // direto (.lauda) + legado.data/transcript + legado.zip (mesmo comportamento legado)
    const directWork = works.find(w => w.dataPath === dataPath);
    assert.ok(directWork);
    assert.equal(directWork.artifacts.length, 4); // .docx, .pdf, .srt, .data.json (sem Meeting_Recording.mp4)
    assert.equal(directWork.title, 'Alinhamento de entregas Dashfull e Lybber');
    const summary = await readOutputSummaryAsync(dataPath);
    assert.equal(summary.file_stem, 'Alinhamento de entregas Dashfull e Lybber - 09-12-2026');
    assert.ok(outputWorkKey(path.join(jobDir, 'a.dados.json')).endsWith('a'));
  } finally {
    await fsp.rm(rootDir, { recursive: true, force: true });
  }
});

test('GI-42: UI exibe opções de título IA (< 15 palavras) e ZIP opcional em JobPage/OutputPlanPicker', () => {
  const jobHtml = render(React.createElement(JobPage));
  assert.match(jobHtml, /Nomear arquivos com título gerado por IA \(&lt; 15 palavras\)/);
  assert.match(jobHtml, /Criar também pacote \.zip/);

  const pickerHtml = render(React.createElement(OutputPlanPicker, { form: defaults.options, onChange: () => {}, onToggleZip: () => {} }));
  assert.match(pickerHtml, /Criar também pacote \.zip/);
  assert.match(pickerHtml, /\.lauda/);

  const resultsHtml = render(React.createElement(ResultsPage));
  assert.match(resultsHtml, /Buscar trabalhos/);
});
