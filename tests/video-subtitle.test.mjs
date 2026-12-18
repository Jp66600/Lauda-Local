// RUN-33 / GI-37: contrato, validação IPC, captura imutável e UI do vídeo legendado.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { captureOutputPlan, normalizeOutputPlan, planWarnings } from '../dist/electron/output-plan.js';
import { normalizeVideoStyle, DEFAULT_VIDEO_STYLE } from '../dist/electron/video-style.js';
import { parseOptions, parseVideoActionPayload } from '../dist/electron/validation.js';
import { JobQueue } from '../dist/electron/jobs.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
const compiledDir = fs.mkdtempSync(path.join(root, 'build', 'video-subtitle-test-'));
await esbuild.build({
  entryPoints: [
    'src/components/VideoSubtitleStylePanel.tsx',
    'src/components/OutputPlanPicker.tsx',
    'src/components/QueuePanel.tsx',
    'src/pages/JobPage.tsx',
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
const { VideoSubtitleStylePanel } = await load('components/VideoSubtitleStylePanel.mjs');
const { OutputPlanPicker } = await load('components/OutputPlanPicker.mjs');
const { QueuePanel } = await load('components/QueuePanel.mjs');
const { JobPage } = await load('pages/JobPage.mjs');
const { Desktop, defaults } = await load('desktop.mjs');
test.after(() => fs.rmSync(compiledDir, { recursive: true, force: true }));

const opts = (extra = {}) => ({ input_path: path.resolve('a.mp4'), output_dir: path.resolve('saida'), model: 'small', ...extra });
const desktopValue = (queue = {}, prefs = defaults) => ({
  prefs,
  queue: { items: [], running: false, paused: false, activeId: null, ...queue },
  reconciliation: null,
  task: null,
  outputDir: 'C:\\saida',
  save: async () => {},
  error: () => {},
  runTask: async () => ({ ok: true }),
  reconcileSchedule: async () => ({}),
});
const render = (element, queue, prefs) =>
  renderToStaticMarkup(React.createElement(Desktop.Provider, { value: desktopValue(queue, prefs) }, element));

test('normalizeVideoStyle e parseVideoActionPayload validam contratos e limites', () => {
  const clean = normalizeVideoStyle({ text_color: '#ffee00', max_lines: 3 });
  assert.equal(clean.text_color, '#FFEE00');
  assert.equal(clean.max_lines, 3);
  assert.throws(() => normalizeVideoStyle({ text_color: 'azul' }), /Cor inválida/);
  assert.throws(() => normalizeVideoStyle({ font_size: 20, min_font_size: 30 }), /tamanho mínimo/);
  assert.throws(() => normalizeVideoStyle({ unknown_field: 1 }), /desconhecido/);

  assert.equal(parseVideoActionPayload({ op: 'capabilities' }).op, 'capabilities');
  assert.equal(parseVideoActionPayload({ op: 'preview', width: 1080, height: 1920, rotation: 90, style: clean }).width, 1080);
  assert.throws(() => parseVideoActionPayload({ op: 'hack' }), /inválida/);
  assert.throws(() => parseVideoActionPayload({ op: 'preview', width: 20 }), /Largura/);
  assert.throws(() => parseVideoActionPayload({ op: 'save-preset', name: '' }), /Texto obrigatório/);
});

test('plano, captura imutável de video_style e avisos para áudio', () => {
  const plan = normalizeOutputPlan([
    { content: 'report', format: 'txt' },
    { content: 'video', format: 'mp4', options: { density: 'curta', profile: 'mp4_h264' } },
  ]);
  assert.equal(plan[1].options.profile, 'mp4_h264');
  assert.throws(() => normalizeOutputPlan([{ content: 'video', format: 'mp4', options: { profile: 'mkv_h264' } }]), /incompatível/);

  const parsed = parseOptions(opts({ output_plan: plan, video_style: { ...DEFAULT_VIDEO_STYLE, text_color: '#00FF00' }, retry_video: true }));
  assert.equal(parsed.video_style.text_color, '#00FF00');
  assert.equal(parsed.retry_video, true);

  const workers = [];
  const queue = new JobQueue((options, event) => {
    workers.push({ options, event });
    return { done: new Promise(() => {}), control: () => {} };
  }, () => {});
  const input = opts({ output_plan: plan, video_style: { ...DEFAULT_VIDEO_STYLE, text_color: '#123456' } });
  queue.enqueue([input]);
  input.video_style.text_color = '#FFFFFF';
  assert.equal(queue.snapshot().items[0].options.video_style.text_color, '#123456');

  const warnings = planWarnings(plan, input, [path.resolve('somente_audio.wav')]);
  assert.ok(warnings.some(w => w.includes('apenas de áudio')));
});

test('UI: VideoSubtitleStylePanel, OutputPlanPicker, JobPage e botão Repetir vídeo na QueuePanel', () => {
  const html = render(
    React.createElement(VideoSubtitleStylePanel, {
      style: DEFAULT_VIDEO_STYLE,
      onChange: () => {},
      selectedFiles: ['C:\\video\\reuniao.mp4'],
      density: 'equilibrada',
      profileId: 'auto',
      outputFormat: 'mp4',
    }),
  );
  assert.match(html, /Estilo e prévia do vídeo legendado/);
  assert.match(html, /Importar modelo/);
  assert.match(html, /Presets reutilizáveis/);
  assert.match(html, /Margem horizontal/);
  assert.match(html, /Máximo de linhas/);
  assert.match(html, /Opacidade do fundo/);
  assert.match(html, /Quadro da prévia/);

  const picker = render(
    React.createElement(OutputPlanPicker, {
      form: { output_plan: [{ content: 'video', format: 'mp4', options: { density: 'equilibrada', profile: 'auto' } }] },
      onChange: () => {},
      selectedFiles: ['C:\\audio\\reuniao.wav'],
    }),
  );
  assert.match(picker, /Perfil de vídeo MP4/);
  assert.match(picker, /apenas de áudio/);

  const jobHtml = render(
    React.createElement(JobPage),
    {},
    { ...defaults, options: { ...defaults.options, output_plan: [{ content: 'video', format: 'mp4', options: { density: 'equilibrada', profile: 'auto' } }] } },
  );
  assert.match(jobHtml, /Vídeo com legenda gravada em MP4/);

  const item = {
    id: '1',
    name: 'reuniao.mp4',
    options: captureOutputPlan(opts({ output_plan: [{ content: 'video', format: 'mp4', options: { density: 'equilibrada', profile: 'auto' } }] })),
    status: 'done',
    stage: 'render',
    fraction: 1,
    message: 'Concluído',
    outputs: { 'data.json': 'C:\\d.json', 'video.mp4': 'C:\\reuniao.legendado.mp4' },
    deliveries: [{ id: 'video.mp4', content: 'video', format: 'mp4', label: 'Vídeo com legenda gravada (MP4)', status: 'done', path: 'C:\\reuniao.legendado.mp4' }],
  };
  const queueHtml = render(React.createElement(QueuePanel), { items: [item] });
  assert.match(queueHtml, /Repetir vídeo legendado de reuniao\.mp4/);
});
