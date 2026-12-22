import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { outputFilesAsync, readOutputSummaryAsync } from '../dist/electron/storage.js';
import { readLogTailAsync, readLogsSnapshotAsync } from '../dist/electron/logs.js';
import { JobQueue } from '../dist/electron/jobs.js';
import { QueuePersistence } from '../dist/electron/queue-persistence.js';
import { writeJson, readJson } from '../dist/electron/json-store.js';
import { parseLogCursor, parseOutputFilesOptions, parseScanKey } from '../dist/electron/validation.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
const compiledUiDir = fs.mkdtempSync(path.join(root, 'build', 'perf-ui-test-'));

await esbuild.build({
  entryPoints: [
    path.join(root, 'src/components/FileTabsViewer.tsx'),
    path.join(root, 'src/pages/LogPage.tsx'),
    path.join(root, 'src/components/QueuePanel.tsx'),
    path.join(root, 'src/pages/FilesPage.tsx'),
    path.join(root, 'src/desktop.tsx'),
  ],
  outdir: compiledUiDir,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
  outExtension: { '.js': '.mjs' },
  logLevel: 'silent',
});

const { parseSubtitleCues, FILE_PAGE_SIZE, BLOCK_PAGE_SIZE, TEXT_PAGE_LINES } = await import(
  pathToFileURL(path.join(compiledUiDir, 'components/FileTabsViewer.mjs')).href
);
const { appendLogTail, LOG_PAGE_LINES, MAX_LOG_CHARS } = await import(
  pathToFileURL(path.join(compiledUiDir, 'pages/LogPage.mjs')).href
);
const { QueuePanel, QUEUE_PAGE_SIZE } = await import(
  pathToFileURL(path.join(compiledUiDir, 'components/QueuePanel.mjs')).href
);
const { Desktop, defaults } = await import(
  pathToFileURL(path.join(compiledUiDir, 'desktop.mjs')).href
);

test.after(() => {
  fs.rmSync(compiledUiDir, { recursive: true, force: true });
});

test('GI-12: outputFilesAsync percorre biblioteca grande assincronamente, filtra extensões e cancela por AbortSignal', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-gi12-files-'));
  try {
    for (let i = 0; i < 400; i++) {
      const sub = path.join(dir, `trabalho-${String(i).padStart(4, '0')}`, '.arquivos');
      fs.mkdirSync(sub, { recursive: true });
      fs.writeFileSync(path.join(sub, 'item.report.txt'), 'laudo');
      fs.writeFileSync(path.join(sub, 'item.transcript.txt'), 'transcricao');
      fs.writeFileSync(path.join(sub, 'item.srt'), '1\n00:00:00,000 --> 00:00:01,000\noi\n');
      fs.writeFileSync(path.join(sub, 'item.data.json'), JSON.stringify({
        segments: [{ start: 0, end: 1, text: 'oi', speaker: 'LOCUTOR 1', words: [{ word: 'oi', start: 0, end: 1 }] }],
        outputs: { zip: path.join(sub, 'pacote.zip') },
      }));
    }

    let timerFired = false;
    const timer = setTimeout(() => { timerFired = true; }, 0);
    const srtOnly = await outputFilesAsync(dir, { extensions: ['.srt', '.vtt'] });
    clearTimeout(timer);
    assert.equal(srtOnly.length, 400);
    assert.ok(srtOnly.every(entry => entry.name.endsWith('.srt')));
    assert.equal(timerFired, true, 'outputFilesAsync deve ceder o event loop em pastas grandes');

    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      () => outputFilesAsync(dir, { signal: controller.signal }),
      err => err?.name === 'AbortError',
    );

    const sampleJson = path.join(dir, 'trabalho-0000', '.arquivos', 'item.data.json');
    const summary = await readOutputSummaryAsync(sampleJson);
    assert.deepEqual(summary, {
      segments: [{ start: 0, end: 1, text: 'oi', speaker: 'LOCUTOR 1' }],
      zip: path.join(dir, 'trabalho-0000', '.arquivos', 'pacote.zip'),
    });
    assert.equal('words' in summary.segments[0], false);
    assert.equal(await readOutputSummaryAsync(path.join(dir, 'inexistente.data.json')), null);

    const divJson = path.join(dir, 'trabalho-0000', '.arquivos', 'divergencia.data.json');
    fs.writeFileSync(divJson, JSON.stringify({
      segments: [{ start: 0, end: 1, text: 'oi', speaker: 'SPEAKER_00' }],
      outputs: { zip: '' },
      diarization: {
        available: true,
        speaker_count: 2,
        expected_speakers: 99,
        expected_min_speakers: null,
        expected_max_speakers: null,
        detected_speakers: 2,
        applied_speakers: 2,
        forced_speakers: false,
        divergence_detected: true,
        divergence_reason: 'Esperados 99 falante(s), mas a análise acústica detectou 2 voz(es).',
      },
    }));
    const divSummary = await readOutputSummaryAsync(divJson);
    assert.equal(divSummary?.diarization?.divergence_detected, true);
    assert.equal(divSummary?.diarization?.expected_speakers, 99);
    assert.equal(divSummary?.diarization?.detected_speakers, 2);
    assert.equal(divSummary?.diarization?.applied_speakers, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GI-12: leitura de cauda e atualização incremental de logs evitam releitura completa e tratam rotação', async () => {
  const logsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-gi12-logs-'));
  try {
    const workerLog = path.join(logsDir, 'lauda-worker.log');
    const mainLog = path.join(logsDir, 'electron-main.log');
    const line = '2026-12-17T12:00:00Z INFO Transcrição concluída com acentuação çãé😀\n';
    const chunk = line.repeat(500);
    const fd = fs.openSync(workerLog, 'w');
    for (let i = 0; i < 160; i++) fs.writeSync(fd, chunk);
    fs.closeSync(fd);
    fs.writeFileSync(mainLog, '2026-12-17T12:00:00Z INFO Inicializado\n', 'utf8');

    const fileSize = fs.statSync(workerLog).size;
    assert.ok(fileSize > 4_000_000);

    const tail = await readLogTailAsync(workerLog, 64 * 1024);
    assert.ok(Buffer.byteLength(tail.text, 'utf8') <= 64 * 1024);
    assert.ok(!tail.text.includes('\uFFFD'), 'Corte UTF-8 não pode gerar caractere de substituição');
    assert.ok(tail.text.startsWith('2026-12-17T12:00:00Z INFO'));

    const first = await readLogsSnapshotAsync(logsDir, undefined, 64 * 1024);
    assert.equal(first.changed, true);
    assert.ok(first.workerLog.length > 0);
    assert.ok(first.appLog.includes('Inicializado'));

    // Polling sem alterações não lê nem marca changed.
    const idle = await readLogsSnapshotAsync(logsDir, first.cursor, 64 * 1024);
    assert.equal(idle.changed, false);
    assert.equal(idle.workerDelta, '');
    assert.equal(idle.mainDelta, '');

    // Acréscimo lê somente os bytes novos.
    fs.appendFileSync(workerLog, '2026-12-17T12:05:00Z WARN Nova linha incremental\n', 'utf8');
    const appended = await readLogsSnapshotAsync(logsDir, idle.cursor, 64 * 1024);
    assert.equal(appended.changed, true);
    assert.equal(appended.workerReset, false);
    assert.equal(appended.workerDelta, '2026-12-17T12:05:00Z WARN Nova linha incremental\n');

    // Rotação / truncamento dispara reset limpo.
    fs.renameSync(mainLog, `${mainLog}.1`);
    fs.writeFileSync(mainLog, '2026-12-17T12:06:00Z INFO Novo arquivo após rotação\n', 'utf8');
    const rotated = await readLogsSnapshotAsync(logsDir, appended.cursor, 64 * 1024);
    assert.equal(rotated.changed, true);
    assert.equal(rotated.mainReset, true);
    assert.equal(rotated.mainDelta, '2026-12-17T12:06:00Z INFO Novo arquivo após rotação\n');

    // Buffer de cauda limita memória em linha inteira.
    const capped = appendLogTail('linha1\nlinha2\n', 'a'.repeat(100) + '\nlinhaFinal\n', false, 40);
    assert.ok(capped.length <= 40);
    assert.equal(capped, 'linhaFinal\n');
    assert.ok(MAX_LOG_CHARS >= 512 * 1024);
  } finally {
    fs.rmSync(logsDir, { recursive: true, force: true });
  }
});

test('GI-12: gravação agrupada de progresso com flush nas transições preserva ordem, comandos críticos e rollback', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-gi12-queue-'));
  const queueFile = path.join(dir, 'electron-queue.json');
  try {
    let writeCount = 0;
    const uiEmits = [];
    let currentTime = 1000;
    let workerHandle;
    let emitWorker;
    const persistence = new QueuePersistence({
      write: store => {
        writeCount++;
        writeJson(queueFile, store);
      },
      getStore: () => queue.persisted(),
      emitUi: state => uiEmits.push(state),
      batchMs: 120,
      uiThrottleMs: 50,
      now: () => currentTime,
    });
    const queue = new JobQueue(
      (_options, event) => {
        emitWorker = event;
        let resolveDone;
        workerHandle = {
          control() {},
          done: new Promise(resolve => { resolveDone = resolve; }),
          finish: resolveDone,
        };
        return workerHandle;
      },
      (state, meta) => persistence.handleChange(state, meta),
    );

    const jobs = Array.from({ length: 300 }, (_, index) => ({
      input_path: path.resolve(dir, `audio-${String(index).padStart(4, '0')}.wav`),
      output_dir: dir,
      model: 'small',
      limits: { cpu_percent: 50, ram_percent: 50, gpu_percent: 0, vram_percent: 80 },
    }));
    queue.enqueue(jobs);
    const writesAfterEnqueue = writeCount;
    assert.equal(writesAfterEnqueue, 1);

    queue.start();
    const writesAfterStart = writeCount;
    assert.equal(writesAfterStart, 4, 'start() + next() gravam imediatamente');

    // Primeira transição de etapa ('probe' -> 'asr') faz flush imediato;
    // os 100 progressos seguintes dentro de 'asr' agrupam escrita em disco.
    emitWorker({ t: 'progress', stage: 'asr', fraction: 0.01, message: 'Janela 0' });
    const writesAfterAsrTransition = writeCount;
    assert.equal(writesAfterAsrTransition, writesAfterStart + 1, 'transição probe->asr grava imediatamente');

    const t0 = performance.now();
    for (let i = 1; i <= 100; i++) {
      emitWorker({ t: 'progress', stage: 'asr', fraction: i / 100, message: `Janela ${i}` });
    }
    const elapsedMs = performance.now() - t0;
    assert.equal(writeCount, writesAfterAsrTransition, 'progresso na mesma etapa deve agrupar escrita em disco');
    assert.equal(persistence.hasPendingWrite, true);
    assert.equal(uiEmits.length, writesAfterAsrTransition, 'rajada de progresso dentro da janela de throttle é coalescida');
    assert.ok(elapsedMs < 250, `100 progressos sem I/O síncrono devem ser rápidos (${elapsedMs.toFixed(1)}ms)`);

    // Após a janela de throttle da UI, o último progresso pendente é emitido sem gravar em disco.
    currentTime += 60;
    for (let i = 0; i < 40 && uiEmits.at(-1)?.items?.[0]?.message !== 'Janela 100'; i++) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(uiEmits.at(-1).items[0].message, 'Janela 100');
    assert.equal(writeCount, writesAfterAsrTransition);

    // Transição de etapa ('summarize') faz flush imediato.
    emitWorker({ t: 'progress', stage: 'summarize', fraction: 0.85, message: 'Resumindo' });
    assert.equal(writeCount, writesAfterAsrTransition + 1);
    assert.equal(persistence.hasPendingWrite, false);
    assert.equal(readJson(queueFile, null).items[0].stage, 'summarize');

    // Novo progresso em 'summarize' fica pendente até o timer do lote ou comando crítico.
    emitWorker({ t: 'progress', stage: 'summarize', fraction: 0.9, message: 'Quase lá' });
    assert.equal(persistence.hasPendingWrite, true);
    const pendingBeforeReorder = queue.snapshot().items.filter(item => item.status === 'pending').map(item => item.id);
    queue.reorderPending([...pendingBeforeReorder].reverse());
    assert.equal(persistence.hasPendingWrite, false, 'comando crítico reorderPending força flush imediato');
    const persisted = readJson(queueFile, null);
    assert.equal(persisted.items[0].fraction, 0.9);
    assert.equal(persisted.items[1].id, pendingBeforeReorder.at(-1));

    // Batch timer grava progresso pendente automaticamente se nenhuma transição ocorrer antes.
    emitWorker({ t: 'progress', stage: 'summarize', fraction: 0.95, message: 'Finalizando' });
    assert.equal(persistence.hasPendingWrite, true);
    for (let i = 0; i < 40 && persistence.hasPendingWrite; i++) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(persistence.hasPendingWrite, false);
    assert.equal(readJson(queueFile, null).items[0].fraction, 0.95);

    // Falha de escrita no flush de transição continua pausando a fila e protegendo o resultado.
    const origRename = fs.renameSync;
    fs.renameSync = () => { throw Object.assign(new Error('ENOSPC simulado'), { code: 'ENOSPC' }); };
    try {
      assert.throws(() => emitWorker({ t: 'done', result: { 'data.json': path.join(dir, 'a.data.json') } }), /ENOSPC/);
      assert.equal(queue.snapshot().paused, true);
      assert.equal(queue.snapshot().items[0].status, 'running');
    } finally {
      fs.renameSync = origRename;
    }

    persistence.dispose();
    queue.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GI-12: validadores IPC de listagem e cursor de log recusam entradas inválidas', () => {
  assert.deepEqual(parseOutputFilesOptions({ extensions: ['.SRT', '.vtt'], scanKey: 'tab-1' }), {
    extensions: ['.srt', '.vtt'],
    scanKey: 'tab-1',
  });
  assert.throws(() => parseOutputFilesOptions({ extensions: ['srt'] }));
  assert.throws(() => parseOutputFilesOptions({ extra: 1 }));
  assert.throws(() => parseScanKey('bad\nkey'));

  const validCursor = {
    lauda: { offset: 120, ino: 42, birthtimeMs: 123456.78 },
    main: null,
    worker: { offset: 0, ino: 1, birthtimeMs: 1 },
  };
  assert.deepEqual(parseLogCursor(validCursor), validCursor);
  assert.throws(() => parseLogCursor({ worker: { offset: -1, ino: 1, birthtimeMs: 1 } }));
  assert.throws(() => parseLogCursor({ unknown: null }));
});

test('GI-12: paginação e parse de FileTabsViewer, LogPage e QueuePanel mantêm DOM limitado em bibliotecas grandes', () => {
  const srtLines = [];
  for (let i = 1; i <= 2500; i++) {
    srtLines.push(`${i}\n00:00:01,000 --> 00:00:02,000\nLegenda número ${i}\n`);
  }
  const cues = parseSubtitleCues(srtLines.join('\n'));
  assert.equal(cues.length, 2500);
  assert.equal(FILE_PAGE_SIZE, 60);
  assert.equal(BLOCK_PAGE_SIZE, 100);
  assert.equal(TEXT_PAGE_LINES, 300);
  assert.equal(LOG_PAGE_LINES, 400);
  assert.equal(QUEUE_PAGE_SIZE, 100);

  const manyItems = Array.from({ length: 350 }, (_, index) => ({
    id: `job-${index}`,
    name: `arquivo-${index}.wav`,
    options: {
      input_path: path.resolve(`arquivo-${index}.wav`),
      output_dir: path.resolve('saida'),
      model: 'small',
      language: 'pt',
      device: 'cpu',
      compute_type: 'int8',
      beam_size: 5,
      temperature: 0,
      diarize: false,
      summarize: false,
      visual: false,
      subtitle_density: 'equilibrada',
      processing_profile: 'auto',
      limits: { cpu_percent: 50, ram_percent: 50, gpu_percent: 0, vram_percent: 80 },
    },
    status: index === 0 ? 'running' : 'pending',
    stage: 'asr',
    fraction: index === 0 ? 0.5 : 0,
    message: index === 0 ? 'Processando' : 'Na fila',
  }));

  const html = renderToStaticMarkup(
    React.createElement(
      Desktop.Provider,
      {
        value: {
          prefs: { ...defaults, options: { ...defaults.options, output_dir: path.resolve('saida') } },
          queue: {
            items: manyItems,
            running: true,
            paused: false,
            activeId: 'job-0',
            schedule: null,
            controlState: 'idle',
            controlMessage: null,
            stopped: false,
          },
          reconciliation: null,
          task: null,
          outputDir: path.resolve('saida'),
          save: async () => {},
          error: () => {},
          runTask: async () => ({ ok: true }),
          reconcileSchedule: async () => ({
            status: 'ok',
            message: '',
            orphanTasks: [],
            checkedAt: new Date().toISOString(),
            canRepair: false,
            canKeepInApp: false,
            canRemoveTasks: false,
          }),
        },
      },
      React.createElement(QueuePanel),
    ),
  );

  const renderedRows = (html.match(/data-queue-id="/g) || []).length;
  assert.equal(renderedRows, 100, 'QueuePanel deve paginar filas grandes em 100 itens por página');
  assert.match(html, /Mostrando 1–100 de 349 itens/);
});

test('GI-76: code-splitting por tela via React.lazy, limpeza de arquivos legados e chunks <= 500 kB', () => {
  for (const deadFile of [
    'src/pages/ReportPage.tsx',
    'src/pages/TranscriptPage.tsx',
    'src/pages/SubtitlesPage.tsx',
    'src/components/DropZone.tsx',
  ]) {
    assert.equal(fs.existsSync(path.join(root, deadFile)), false, `${deadFile} não deve existir como código morto`);
  }

  const appSource = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert.match(appSource, /import\s+\{\s*JobPage\s*\}\s+from\s+'\.\/pages\/JobPage'/);
  for (const lazyTarget of [
    'VideoEditorPage',
    'ResultsPage',
    'SettingsPage',
    'LimitsPage',
    'FilesPage',
    'LogPage',
    'HelpPage',
    'GlobalSearchModal',
  ]) {
    assert.match(appSource, new RegExp(`const\\s+${lazyTarget}\\s*=\\s*lazy\\(`), `${lazyTarget} deve ser carregado via React.lazy`);
  }
  assert.match(appSource, /<Suspense\b[^>]*fallback=/);
  assert.doesNotMatch(appSource, /ReportPage|TranscriptPage|SubtitlesPage|DropZone/);

  const viteSource = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
  assert.match(viteSource, /manualChunks/);

  const assetsDir = path.join(root, 'dist/renderer/assets');
  if (fs.existsSync(assetsDir)) {
    const jsFiles = fs.readdirSync(assetsDir).filter(name => name.endsWith('.js'));
    assert.ok(jsFiles.length >= 10, `Esperado múltiplos chunks JS em dist/renderer/assets, obtido ${jsFiles.length}`);
    for (const chunkName of ['ResultsPage', 'SettingsPage', 'VideoEditorPage', 'LogPage', 'HelpPage', 'LimitsPage', 'FilesPage', 'GlobalSearchModal']) {
      assert.ok(jsFiles.some(name => name.startsWith(`${chunkName}-`)), `Chunk separado ausente para ${chunkName}`);
    }
    for (const file of jsFiles) {
      const size = fs.statSync(path.join(assetsDir, file)).size;
      assert.ok(size < 500 * 1024, `Chunk ${file} excedeu 500 kB (${size} bytes)`);
    }
  }
});
