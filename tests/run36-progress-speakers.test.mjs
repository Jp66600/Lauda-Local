import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
const compiledDir = fs.mkdtempSync(path.join(root, 'build', 'run36-ui-'));

await esbuild.build({
  entryPoints: [
    path.join(root, 'src/components/ProgressBar.tsx'),
    path.join(root, 'src/components/Header.tsx'),
    path.join(root, 'src/components/QueuePanel.tsx'),
    path.join(root, 'src/components/VideoSpeakersPanel.tsx'),
    path.join(root, 'src/components/queueState.ts'),
    path.join(root, 'src/components/SpeakerHintsListEditor.tsx'),
    path.join(root, 'src/pages/JobPage.tsx'),
    path.join(root, 'src/desktop.tsx'),
  ],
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

const { ProgressBar } = await import(pathToFileURL(path.join(compiledDir, 'components/ProgressBar.mjs')).href);
const { Header } = await import(pathToFileURL(path.join(compiledDir, 'components/Header.mjs')).href);
const { QueuePanel } = await import(pathToFileURL(path.join(compiledDir, 'components/QueuePanel.mjs')).href);
const { VideoSpeakersPanel } = await import(pathToFileURL(path.join(compiledDir, 'components/VideoSpeakersPanel.mjs')).href);
const { buildStageSteps, computeEtaSeconds, deriveEngineLabel, parseSpeakerHintsInput, normalizeSpeakerHintsList, speakerHintsListError, summarizeDeliveries } = await import(pathToFileURL(path.join(compiledDir, 'components/queueState.mjs')).href);
const { SpeakerHintsListEditor, createSpeakerHintRows } = await import(pathToFileURL(path.join(compiledDir, 'components/SpeakerHintsListEditor.mjs')).href);
const { Desktop, defaults } = await import(pathToFileURL(path.join(compiledDir, 'desktop.mjs')).href);

const { JobQueue } = await import(pathToFileURL(path.join(root, 'dist/electron/jobs.js')).href);
const { parseEvent, parsePreferences, parseSpeakerHints, parseUpdateSpeakersPayload } = await import(pathToFileURL(path.join(root, 'dist/electron/validation.js')).href);
const { buildCompletionNotificationPayload, pickResultTarget, resolveTaskbarProgress } = await import(pathToFileURL(path.join(root, 'dist/electron/taskbar-progress.js')).href);

test.after(() => {
  fs.rmSync(compiledDir, { recursive: true, force: true });
});

const baseOptions = (name, extra = {}) => ({
  input_path: path.resolve(name),
  output_dir: path.resolve('saida'),
  model: 'small',
  language: 'pt',
  device: 'cpu',
  compute_type: 'int8',
  beam_size: 5,
  temperature: 0,
  diarize: false,
  summarize: false,
  auto_title: false,
  visual: false,
  subtitle_density: 'equilibrada',
  processing_profile: 'auto',
  limits: { cpu_percent: 50, ram_percent: 50, gpu_percent: 0, vram_percent: 80 },
  ...extra,
});

function renderWithDesktop(element, overrides = {}) {
  const ctx = {
    prefs: { ...defaults, options: { ...defaults.options, output_dir: path.resolve('saida') } },
    queue: { items: [], running: false, paused: false, activeId: null, schedule: null, controlState: 'idle', controlMessage: null, stopped: false },
    reconciliation: null,
    task: null,
    outputDir: path.resolve('saida'),
    save: async () => {},
    error: () => {},
    runTask: async () => ({ ok: true }),
    reconcileSchedule: async () => ({ status: 'ok', message: '', orphanTasks: [], checkedAt: new Date().toISOString(), canRepair: false, canKeepInApp: false, canRemoveTasks: false }),
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(Desktop.Provider, { value: ctx }, element));
}

test('GI-53: lista preserva pontuação, limpa vazios e duplicatas e respeita os mesmos limites do IPC', () => {
  const names = [' Ana, diretora ', '', 'Bruno; financeiro', 'ana, DIRETORA', '  ', 'Érica'];
  const clean = normalizeSpeakerHintsList(names);
  assert.deepEqual(clean, ['Ana, diretora', 'Bruno; financeiro', 'Érica']);
  assert.deepEqual(parseSpeakerHints(names), clean);
  assert.equal(speakerHintsListError(names), null);
  for (const invalid of [Array(129).fill('Ana'), ['a'.repeat(129)], ['Ana\nBruno'], ['Ana\0']]) {
    assert.ok(speakerHintsListError(invalid));
    assert.throws(() => parseSpeakerHints(invalid));
  }
  const boundary = Array.from({ length: 128 }, (_, i) => `${i}`.padEnd(128, 'x'));
  assert.equal(speakerHintsListError(boundary), null);
  assert.deepEqual(parseSpeakerHints(boundary), boundary);
  assert.deepEqual(normalizeSpeakerHintsList([' ', '']), []);
});

test('GI-53: editor expõe nomes acessíveis, duplicatas, botões sem submit e limite de linhas', () => {
  const rows = createSpeakerHintRows(['Ana, diretora', 'ANA, DIRETORA', '']);
  assert.equal(new Set(rows.map(row => row.id)).size, 3);
  const render = entries => renderToStaticMarkup(React.createElement(SpeakerHintsListEditor, {
    label: 'Falantes esperados', context: 'entrevista.mp4', rows: entries, onChange: () => {},
  }));
  const html = render(rows);
  assert.equal((html.match(/type="text"/g) || []).length, 3);
  assert.match(html, /value="Ana, diretora"/);
  assert.match(html, /Nome repetido; será enviado apenas uma vez/);
  assert.match(html, /aria-label="Remover falante 2 em entrevista.mp4"/);
  assert.match(html, /aria-label="Falante 1 em entrevista.mp4"/);
  assert.match(html, /maxLength="128"/);
  assert.doesNotMatch(html, /type="submit"/);
  assert.match(render(createSpeakerHintRows(Array(128).fill('Ana'))), /disabled=""[^>]*>.*?Adicionar falante/s);
  assert.match(render(createSpeakerHintRows(['a'.repeat(129)])), /aria-invalid="true"/);
});

test('GI-53: snapshots e reabertura preservam nomes com pontuação e remoção envia null', () => {
  const factory = () => ({ control: () => {}, done: new Promise(() => {}) });
  const queue = new JobQueue(factory, () => {});
  queue.enqueue([baseOptions('entrevista.mp4', { speaker_hints: ['Ana, diretora', 'Bruno'] })]);
  const original = queue.snapshot();
  queue.updateSpeakers(original.items[0].id, parseUpdateSpeakersPayload(original.items[0].id, {
    speaker_hints: normalizeSpeakerHintsList(['Carla; RH', '', 'carla; rh']), meeting_preset: null,
  }).patch);
  const restored = new JobQueue(factory, () => {}, JSON.parse(JSON.stringify(queue.snapshot().items)));
  assert.deepEqual(restored.snapshot().items[0].options.speaker_hints, ['Carla; RH']);
  assert.deepEqual(original.items[0].options.speaker_hints, ['Ana, diretora', 'Bruno']);
  const cleared = parseUpdateSpeakersPayload(original.items[0].id, { speaker_hints: null });
  assert.equal(cleared.patch.speaker_hints, null);
  restored.updateSpeakers(original.items[0].id, cleared.patch);
  assert.equal(restored.snapshot().items[0].options.speaker_hints, undefined);
});

test('GI-40: validadores IPC e taskbar progress cobrem telemetria, speaker_hints e estados Windows', () => {
  assert.deepEqual(parseSpeakerHints([' Ana ', 'Bruno', 'ana', '']), ['Ana', 'Bruno']);
  assert.equal(parseSpeakerHints(['   ']), null);
  assert.throws(() => parseSpeakerHints(['Ana\nBruno']));

  const ev = parseEvent({
    t: 'progress',
    stage: 'asr',
    fraction: 0.42,
    message: 'Transcrevendo 04:12 / 10:00 · 2.1x',
    substage: 'transcribing',
    indeterminate: false,
    audio_pos: 252,
    audio_total: 600,
    speed_x: 2.1,
    engine_label: 'CPU · 6 threads',
  });
  assert.equal(ev.substage, 'transcribing');
  assert.equal(ev.audio_pos, 252);

  const prefs = parsePreferences({ notify_on_complete: false });
  assert.equal(prefs.notify_on_complete, false);

  const upd = parseUpdateSpeakersPayload('job-1', { speaker_hints: ['Ana', 'Bruno'], meeting_preset: null });
  assert.deepEqual(upd.patch.speaker_hints, ['Ana', 'Bruno']);
  assert.equal(upd.patch.meeting_preset, null);

  assert.deepEqual(resolveTaskbarProgress({ items: [], running: false, paused: false, activeId: null, schedule: null }), { value: -1, mode: 'none' });
  assert.deepEqual(
    resolveTaskbarProgress({
      items: [{ id: '1', name: 'a.mp4', options: baseOptions('a.mp4'), status: 'running', stage: 'asr', fraction: 0.3, message: '...', progressMeta: { substage: 'loading_model', indeterminate: true } }],
      running: true, paused: false, activeId: '1', schedule: null,
    }),
    { value: 2, mode: 'indeterminate' },
  );
  assert.deepEqual(
    resolveTaskbarProgress({
      items: [{ id: '1', name: 'a.mp4', options: baseOptions('a.mp4'), status: 'paused', stage: 'asr', fraction: 0.55, message: '...' }],
      running: true, paused: true, activeId: '1', schedule: null, controlState: 'paused',
    }),
    { value: 0.55, mode: 'paused' },
  );
  assert.deepEqual(
    resolveTaskbarProgress({
      items: [{ id: '1', name: 'a.mp4', options: baseOptions('a.mp4'), status: 'error', stage: 'asr', fraction: 0.2, message: 'falhou' }],
      running: false, paused: false, activeId: null, schedule: null,
    }, 'error'),
    { value: 1, mode: 'error' },
  );

  const target = pickResultTarget({ id: '1', name: 'a.mp4', options: baseOptions('a.mp4'), outputs: { 'speech.txt': '/tmp/a.falas.txt', 'data.json': '/tmp/a.data.json' } });
  assert.equal(target.page, 'transcript');
  assert.equal(target.filePath, '/tmp/a.falas.txt');
  const note = buildCompletionNotificationPayload('reuniao.mp4', 'done');
  assert.match(note.title, /reuniao\.mp4/);
});

test('GI-40: JobQueue preserva speaker_hints independentes por vídeo e rastreia progressMeta', () => {
  let currentNow = 1000;
  const events = [];
  const queue = new JobQueue((opts, emit) => {
    events.push({ opts, emit });
    return { control: () => {}, done: new Promise(() => {}) };
  }, () => {}, [], { now: () => currentNow });

  queue.enqueue([
    baseOptions('v1.mp4', { speaker_hints: ['Ana', 'Bruno'] }),
    baseOptions('v2.mp4', { speaker_hints: ['Carla', 'Daniel'] }),
  ]);

  const snap1 = queue.snapshot();
  assert.deepEqual(snap1.items[0].options.speaker_hints, ['Ana', 'Bruno']);
  assert.deepEqual(snap1.items[1].options.speaker_hints, ['Carla', 'Daniel']);

  // Editar falantes apenas do item pending v2 sem tocar no v1
  queue.updateSpeakers(snap1.items[1].id, { speaker_hints: ['Carla', 'Eduardo'] });
  const snap2 = queue.snapshot();
  assert.deepEqual(snap2.items[0].options.speaker_hints, ['Ana', 'Bruno']);
  assert.deepEqual(snap2.items[1].options.speaker_hints, ['Carla', 'Eduardo']);

  currentNow = 5000;
  queue.start();
  events[0].emit({
    t: 'progress',
    stage: 'asr',
    fraction: 0.4,
    message: 'Transcrevendo 04:00 / 10:00 · 2.0x',
    substage: 'transcribing',
    indeterminate: false,
    audio_pos: 240,
    audio_total: 600,
    speed_x: 2.0,
    engine_label: 'CPU · 6 threads',
  });
  const runningSnap = queue.snapshot();
  assert.equal(runningSnap.items[0].startedAt, 5000);
  assert.equal(runningSnap.items[0].progressMeta?.engine_label, 'CPU · 6 threads');
  assert.equal(runningSnap.items[0].progressMeta?.audio_pos, 240);
  // Item em execução não pode ter falantes editados
  assert.throws(() => queue.updateSpeakers(runningSnap.items[0].id, { speaker_hints: ['X'] }));
});

test('GI-40: ProgressBar, Header global pill, QueuePanel sem duplicação e VideoSpeakersPanel', () => {
  const activeItem = {
    id: 'job-run',
    name: 'reuniao_longa.mp4',
    options: baseOptions('reuniao_longa.mp4', { diarize: true, summarize: true }),
    status: 'running',
    stage: 'asr',
    fraction: 0.42,
    message: 'Transcrevendo 04:12 / 10:00 · 2.2x',
    startedAt: Date.now() - 25000,
    progressMeta: {
      substage: 'transcribing',
      indeterminate: false,
      audio_pos: 252,
      audio_total: 600,
      speed_x: 2.2,
      engine_label: 'RX 580 · DirectML',
    },
    deliveries: [{ id: 'report.txt', status: 'pending' }],
  };

  const steps = buildStageSteps(activeItem.options, 'asr');
  assert.deepEqual(steps.map(s => [s.label, s.status]), [
    ['Áudio', 'done'],
    ['Transcrição', 'active'],
    ['Falantes', 'pending'],
    ['Resumo', 'pending'],
    ['Saídas', 'pending'],
  ]);
  assert.equal(deriveEngineLabel(activeItem), 'RX 580 · DirectML');
  assert.ok(computeEtaSeconds(activeItem, 25) > 0);
  assert.deepEqual(parseSpeakerHintsInput('Ana, Bruno; Ana\nCarla'), ['Ana', 'Bruno', 'Carla']);
  assert.equal(summarizeDeliveries([{ id: 'a', status: 'done' }, { id: 'b', status: 'done' }]).summaryText, '2/2 prontas');

  const pbHtml = renderWithDesktop(React.createElement(ProgressBar, {
    item: activeItem,
    stage: activeItem.stage,
    fraction: activeItem.fraction,
    message: activeItem.message,
  }));
  assert.match(pbHtml, /42%/);
  assert.match(pbHtml, /RX 580 · DirectML/);
  assert.match(pbHtml, /Áudio: 04:12 \/ 10:00/);
  assert.match(pbHtml, /2\.2x tempo real/);
  assert.match(pbHtml, /Restante aprox\.:/);

  const indeterminateItem = { ...activeItem, stage: 'summarize', progressMeta: { substage: 'summarize', indeterminate: true } };
  const indHtml = renderWithDesktop(React.createElement(ProgressBar, {
    item: indeterminateItem,
    stage: 'summarize',
    fraction: 0.78,
    message: 'Aguardando resumo do Ollama (15s)...',
  }));
  assert.match(indHtml, /lauda-shimmer/);

  const headerHtml = renderToStaticMarkup(React.createElement(Header, {
    title: 'Configurações',
    darkMode: false,
    onToggleTheme: () => {},
    queue: { items: [activeItem], running: true, paused: false, activeId: 'job-run', schedule: null },
    onOpenQueue: () => {},
  }));
  assert.match(headerHtml, /data-testid="global-activity-pill"/);
  assert.match(headerHtml, /reuniao_longa\.mp4/);
  assert.match(headerHtml, /42%/);

  const doneItem = {
    id: 'job-done',
    name: 'pronto.mp4',
    options: baseOptions('pronto.mp4'),
    status: 'done',
    stage: 'render',
    fraction: 1,
    message: 'Concluído',
    outputs: { 'transcript.txt': path.resolve('saida/pronto.transcript.txt'), 'data.json': path.resolve('saida/pronto.data.json') },
    deliveries: [{ id: 'transcript.txt', status: 'done', path: path.resolve('saida/pronto.transcript.txt') }],
  };
  const pendingItem = {
    id: 'job-pend',
    name: 'aguardando.mp4',
    options: baseOptions('aguardando.mp4', { speaker_hints: ['Ana', 'Bruno'] }),
    status: 'pending',
    stage: 'probe',
    fraction: 0,
    message: 'Na fila',
  };

  const queueHtml = renderWithDesktop(React.createElement(QueuePanel), {
    queue: { items: [activeItem, pendingItem, doneItem], running: true, paused: false, activeId: 'job-run', schedule: null },
  });
  // Item ativo não é duplicado na lista <ul>
  assert.equal((queueHtml.match(/data-queue-id="/g) || []).length, 2);
  assert.equal((queueHtml.match(/data-active-job-id="job-run"/g) || []).length, 1);
  assert.match(queueHtml, /Abrir resultado/);
  assert.match(queueHtml, /Falantes deste vídeo/);
  assert.match(queueHtml, /Mais ações/);
  assert.match(queueHtml, /Agendar/);

  const speakersHtml = renderWithDesktop(React.createElement(VideoSpeakersPanel, {
    dataPath: path.resolve('saida/pronto.data.json'),
    segments: [
      { id: 0, start: 0, end: 2.5, text: 'Bom dia', speaker: 'SPEAKER_00' },
      { id: 1, start: 2.5, end: 5.0, text: 'Tudo certo', speaker: 'SPEAKER_01' },
    ],
    mediaAvailable: true,
    includeVtt: false,
    density: 'equilibrada',
    busy: false,
    onUpdated: async () => {},
  }));
  assert.match(speakersHtml, /Falantes deste vídeo \(2\)/);
  assert.match(speakersHtml, /SPEAKER_00/);
  assert.match(speakersHtml, /Ouvir amostra/);
  assert.match(speakersHtml, /Aplicar nomes e atualizar saídas/);
});
