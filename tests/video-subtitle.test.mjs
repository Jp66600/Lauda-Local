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
import { normalizeCueStyle, normalizeVideoStyle, DEFAULT_VIDEO_STYLE } from '../dist/electron/video-style.js';
import { parseOptions, parseVideoActionPayload } from '../dist/electron/validation.js';
import { JobQueue } from '../dist/electron/jobs.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
const compiledDir = fs.mkdtempSync(path.join(root, 'build', 'video-subtitle-test-'));
await esbuild.build({
  entryPoints: [
    'src/components/VideoSubtitleStylePanel.tsx',
    'src/components/VideoTimeline.tsx',
    'src/components/TimelineWaveform.tsx',
    'src/components/VideoDockDivider.tsx',
    'src/components/videoEditorModel.ts',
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
const { VideoTimeline, editTiming } = await load('components/VideoTimeline.mjs');
const { visiblePeaks } = await load('components/TimelineWaveform.mjs');
const { VideoDockDivider } = await load('components/VideoDockDivider.mjs');
const { cueStyleFromPreset, formatVideoTime, hasReadingWarning, speakerColors, splitSubtitleForDisplay } = await load('components/videoEditorModel.mjs');
test.after(() => fs.rmSync(compiledDir, { recursive: true, force: true }));

test('RUN-63: referências IPC limitadas e waveform preserva picos em qualquer zoom', () => {
  const data_path = path.resolve('work.data.json');
  assert.equal(parseVideoActionPayload({ op: 'timeline-data', request_id: 'one', data_path, kind: 'waveform' }).kind, 'waveform');
  assert.equal(parseVideoActionPayload({ op: 'cancel-timeline', request_id: 'one' }).request_id, 'one');
  for (const patch of [{ kind: 'invalid' }, { request_id: '' }, { data_path: 'relative.json' }, { media_path: path.resolve('secret.mp4') }]) {
    assert.throws(() => parseVideoActionPayload({ op: 'timeline-data', request_id: 'one', data_path, kind: 'waveform', ...patch }));
  }
  assert.deepEqual(visiblePeaks([0, .5, 1, 0], 0, 1, 2), [.5, 1]);
  assert.deepEqual(visiblePeaks([0, .5, 1, 0], .5, .75, 2), [1, 1]);
  assert.deepEqual(visiblePeaks([], 0, 1, 2), [0, 0]);
  assert.deepEqual(visiblePeaks([1], 1, 2, 2), [0, 0]);
});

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

test('GI-60 (RUN-56): VideoSubtitleStylePanel usa container queries em largura cheia sem grids de viewport apertados', () => {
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
  for (const cls of [
    'lauda-vsp-root',
    'lauda-vsp-presets',
    'lauda-vsp-split',
    'lauda-vsp-controls',
    'lauda-vsp-preview',
    'lauda-vsp-grid-3',
    'lauda-vsp-grid-2',
    'lauda-vsp-font-row',
    'lauda-vsp-grid-4',
    'lauda-vsp-color-grid',
    'lauda-vsp-sample-inputs',
  ]) {
    assert.ok(html.includes(cls), `Classe ${cls} deve estar presente no painel`);
  }
  assert.doesNotMatch(html, /\b(?:sm|md|lg):grid-cols-/);

  const pickerWithSettings = render(
    React.createElement(OutputPlanPicker, {
      form: { output_plan: [{ content: 'video', format: 'mp4', options: { density: 'equilibrada', profile: 'auto' } }] },
      onChange: () => {},
      compact: true,
      videoSettings: React.createElement('div', { 'data-testid': 'video-settings-slot' }, 'Editor de estilo'),
    }),
  );
  assert.match(pickerWithSettings, /data-testid="video-settings-slot"/);
  assert.doesNotMatch(pickerWithSettings, /\b(?:sm|xl):grid-cols-[23]/);

  const pickerWithoutSettings = render(
    React.createElement(OutputPlanPicker, {
      form: { output_plan: [{ content: 'video', format: 'mp4', options: { density: 'equilibrada', profile: 'auto' } }] },
      onChange: () => {},
      compact: true,
    }),
  );
  assert.doesNotMatch(pickerWithoutSettings, /<div class="mt-3 w-full min-w-0"><\/div>/);

  const css = fs.readFileSync(path.join(root, 'src', 'index.css'), 'utf8');
  assert.match(css, /@container vsp-root \(min-width: 860px\)/);
  assert.match(css, /@container vsp-controls \(min-width: 560px\)/);
  assert.match(css, /@container vsp-preview \(min-width: 340px\)/);
});


test('RUN-62: timecode arredonda milissegundos e carrega segundos/minutos/horas sem perder precisão', () => {
  assert.equal(formatVideoTime(0), '00:00:00.000');
  assert.equal(formatVideoTime(59.9996), '00:01:00.000');
  assert.equal(formatVideoTime(3599.9996), '01:00:00.000');
  assert.equal(formatVideoTime(360001.023), '100:00:01.023');
  assert.equal(formatVideoTime(-1), '00:00:00.000');
  assert.equal(formatVideoTime(Number.NaN), '00:00:00.000');
});

test('RUN-62: alertas consideram nome do falante, Unicode e duração', () => {
  const cue = { id: 1, text: 'Olá', speaker: null, start: 0, end: 1, style_override: {} };
  assert.equal(hasReadingWarning(cue), false);
  assert.equal(hasReadingWarning({ ...cue, text: '😀'.repeat(20) }), false);
  assert.equal(hasReadingWarning({ ...cue, speaker: 'Nome do falante muito comprido' }), true);
  assert.equal(hasReadingWarning({ ...cue, end: .7 }), true);
  assert.equal(hasReadingWarning({ ...cue, end: 6.1 }), true);
});

test('RUN-62: timing mantém vizinhos e duração, com snap opcional e sem mutar o rascunho', () => {
  const cues = [{ id: 1, start: 1, end: 2 }, { id: 2, start: 3, end: 4 }].map(c => ({ ...c, text: 'Uma fala', speaker: null, style_override: {} }));
  const before = structuredClone(cues);
  assert.equal(editTiming(cues, 1, 'start', 1.07, 6, 1.1)[0].start, 1.1);
  assert.equal(editTiming(cues, 1, 'start', 1.07, 6)[0].start, 1.07);
  const moved = editTiming(cues, 1, 'move', 5, 6);
  assert.equal(moved[0].start, 2);
  assert.equal(moved[0].end, 3);
  assert.equal(moved[1], cues[1]);
  assert.deepEqual(cues, before);
  assert.equal(editTiming(cues, 1, 'end', 99, 6)[0].end, 3);
  assert.equal(editTiming(cues, 1, 'start', NaN, 6), cues);
});

test('RUN-62: timeline e divisores expõem controles acessíveis sem depender de ponte desktop', () => {
  const html = renderToStaticMarkup(React.createElement(VideoTimeline, { cues: [], duration: 60, time: 1.025, selected: new Set(), onSelect() {}, onSelectRange() {}, onChange() {}, onSeek() {} }));
  for (const name of ['Modo do cursor', 'Snap magnético', 'Auto-scroll da timeline', 'Zoom da timeline', 'Timecode da timeline']) assert.ok(html.includes(name));
  for (const name of ['Cabeçalhos de faixa', 'Faixa de vídeo', 'Faixa de áudio', 'Faixa de legendas', 'Exibir vídeo na prévia', 'Silenciar áudio da prévia', 'Exibir legendas na prévia', 'Bloquear edição de legendas']) assert.ok(html.includes(name));
  assert.equal((html.match(/role="slider"/g) || []).length, 2);
  assert.match(html, /data-testid="timeline-playhead"/);
  assert.ok(html.includes('00:00:01.025'));
  const divider = renderToStaticMarkup(React.createElement(VideoDockDivider, { label: 'Altura da timeline', horizontal: true, value: 30, min: 23, max: 45, onChange() {} }));
  assert.match(divider, /role="separator"/);
  assert.match(divider, /tabindex="0"/);
  assert.match(divider, /aria-orientation="horizontal"/);
  assert.match(divider, /aria-valuenow="30"/);
});


test('RUN-62: preset vira override válido e margens/sombra atravessam o contrato estrito', () => {
  const preset = { ...DEFAULT_VIDEO_STYLE, font_size: 12, min_font_size: 10, margin_x_pct: 13, margin_y_pct: 11, shadow_depth: 4, shadow_color: '#AABBCC' };
  const override = cueStyleFromPreset(preset);
  assert.equal(override.min_font_size, undefined);
  assert.equal(override.max_lines, undefined);
  assert.deepEqual(normalizeCueStyle(override), override);
  assert.deepEqual(normalizeCueStyle({ font_size: 12 }), { font_size: 12 });
  assert.throws(() => normalizeCueStyle({ margin_x_pct: 46 }), /inválido/);
  assert.throws(() => normalizeCueStyle({ shadow_depth: -1 }), /inválido/);
  assert.throws(() => normalizeCueStyle({ arbitrary: 1 }), /inválido/);
});


test('preferência por pessoa divide a prévia sem perder texto, com tempos alinhados ou estimados', () => {
  const cue = { id: 1, start: 0, end: 4, text: 'um dois três', speaker: 'Ana', style_override: {}, subtitle_preferences: { max_words: 1, target_cps: 10 } };
  const words = [{ start: 0, end: .2, word: 'um' }, { start: .6, end: .8, word: 'dois' }, { start: 2, end: 3, word: 'três' }];
  const before = structuredClone(cue);
  const split = splitSubtitleForDisplay(cue, words);
  assert.deepEqual(split.map(c => c.text), ['um', 'dois', 'três']);
  assert.deepEqual(split.map(c => c.end), [.4, 1.4, 4]);
  const fallback = splitSubtitleForDisplay({ ...cue, text: 'texto novo aqui' }, words);
  assert.equal(fallback[0].end, 4 / 3);
  assert.equal(split.at(-1).end, cue.end);
  assert.deepEqual(cue, before);
  assert.equal(hasReadingWarning({ ...cue, end: 1 }), true);
  assert.equal(hasReadingWarning({ ...cue, end: 1, subtitle_preferences: { target_cps: 40 } }), false);
});

test('timeline: cada pessoa tem cor própria e o alerta de leitura não a substitui', () => {
  const cue = (id, speaker, text) => ({ id, text, speaker, start: id * 2, end: id * 2 + 1, style_override: {} });
  const names = ['Ana', 'Bia', 'Caio', 'Duda', 'Enzo', 'Fia', 'Gil', 'Hugo'];
  const hues = [...speakerColors(names.map((speaker, id) => cue(id, speaker, 'Oi'))).values()].map(color => Number(color.match(/hsl\((\d+)/)[1]));
  for (const [i, a] of hues.entries()) for (const b of hues.slice(i + 1)) assert.ok(Math.min(Math.abs(a - b), 360 - Math.abs(a - b)) >= 20, `${a} e ${b} são parecidas`);
  const render = tracks => renderToStaticMarkup(React.createElement(VideoTimeline, { cues: [cue(0, 'Ana', 'Oi'), cue(1, 'Bia', 'Oi'), cue(2, 'Ana', 'Fala longa demais para caber em um segundo de leitura')], duration: 60, time: 0, selected: new Set(), onSelect() {}, onSelectRange() {}, onChange() {}, onSeek() {}, ...tracks }));
  const html = render({});
  const backgrounds = [...html.matchAll(/data-cue-id="\d+"[^>]*?background:([^;"]+)/g)].map(match => match[1]);
  assert.equal(backgrounds.length, 3);
  assert.equal(backgrounds[0], backgrounds[2]);
  assert.notEqual(backgrounds[0], backgrounds[1]);
  assert.equal((html.match(/border-bottom:5px solid/g) || []).length, 1);
  const audioIcon = markup => markup.match(/aria-label="Silenciar áudio da prévia".*?<svg[^>]*class="([^"]+)"/)[1];
  assert.match(audioIcon(html), /lucide-volume-?2/);
  assert.match(audioIcon(render({ tracks: { videoVisible: true, muted: true, subtitlesVisible: true, locked: false } })), /lucide-volume-?x/);
});
