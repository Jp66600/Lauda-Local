import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { logExportName, readLogsSnapshotAsync, writeLogExportAsync } from '../dist/electron/logs.js';
import { MAX_LOG_EXPORT_BYTES, parseLogExportRequest } from '../dist/electron/validation.js';

const compiled = await esbuild.build({ entryPoints: ['src/logView.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { emptyLogTail, updateLogTail, logLines, filterLogLines, logLinesText, LOG_PAGE_LINES } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
const hash = text => createHash('sha256').update(text).digest('hex');
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-run52-'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(dir)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dir).startsWith('lauda-run52-'));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

test('RUN-52: números originais da cauda grande sobrevivem a filtro, páginas e poda incremental', async t => {
  const dir = fixture(t);
  const original = Array.from({ length: 18000 }, (_, i) => `${i % 2 ? 'WARN' : 'INFO'} registro ${i + 1} — ação 😀 ${'contexto '.repeat(8)}`);
  const worker = path.join(dir, 'lauda-worker.log');
  fs.writeFileSync(worker, original.join('\r\n') + '\r\n');
  let heartbeat = false;
  const timer = setTimeout(() => { heartbeat = true; }, 0);
  const response = await readLogsSnapshotAsync(dir);
  clearTimeout(timer);
  assert.equal(heartbeat, true, 'a contagem assíncrona deve permitir que o event loop avance');
  assert.equal(response.positions.worker.truncated, true);
  let tail = updateLogTail(emptyLogTail(), response.workerDelta, true, response.positions.worker);
  assert.ok(tail.firstLine > 1);
  const rows = logLines('worker', tail);
  assert.ok(rows.length > LOG_PAGE_LINES);
  for (const row of rows) assert.equal(row.text, original[row.lineNumber - 1]);
  const filtered = filterLogLines(rows, 'AÇÃO', 'warning');
  assert.ok(filtered.length > LOG_PAGE_LINES);
  assert.equal(filtered.at(-1).lineNumber, 18000);
  assert.equal(filtered.slice(-400)[0].lineNumber, 17202);
  assert.equal(filtered.slice(-800, -400)[0].lineNumber, 16402);
  assert.ok(filtered.every(row => row.lineNumber % 2 === 0));
  const extra = Array.from({ length: 1000 }, (_, i) => `ERROR registro ${18001 + i}`).join('\n') + '\n';
  fs.appendFileSync(worker, extra);
  const delta = await readLogsSnapshotAsync(dir, response.cursor);
  assert.equal(delta.workerReset, false);
  tail = updateLogTail(tail, delta.workerDelta, false, delta.positions.worker);
  assert.ok(tail.text.length <= 512 * 1024);
  assert.equal(logLines('worker', tail).at(-1).lineNumber, 19000);
  assert.equal((await readLogsSnapshotAsync(dir, delta.cursor)).changed, false);
});

test('RUN-52: UTF-8 dividido entre polls, linhas em branco, continuação e rotação preservam conteúdo e números', async t => {
  const dir = fixture(t);
  const worker = path.join(dir, 'lauda-worker.log');
  const emoji = Buffer.from('😀');
  fs.writeFileSync(worker, Buffer.concat([Buffer.from('INFO início\n\nERROR ação '), emoji.subarray(0, 2)]));
  let response = await readLogsSnapshotAsync(dir);
  let tail = updateLogTail(emptyLogTail(), response.workerDelta, true, response.positions.worker);
  assert.equal(tail.text.includes('\uFFFD'), false);
  assert.equal(logLines('worker', tail)[1].text, '');
  fs.appendFileSync(worker, Buffer.concat([emoji.subarray(2), Buffer.from(' concluída\nWARN fim\n')]));
  const delta = await readLogsSnapshotAsync(dir, response.cursor);
  tail = updateLogTail(tail, delta.workerDelta, delta.workerReset, delta.positions.worker);
  assert.deepEqual(logLines('worker', tail).map(row => [row.lineNumber, row.text]), [
    [1, 'INFO início'], [2, ''], [3, 'ERROR ação 😀 concluída'], [4, 'WARN fim'],
  ]);
  fs.renameSync(worker, `${worker}.1`);
  fs.writeFileSync(worker, 'ERROR novo arquivo\n');
  response = await readLogsSnapshotAsync(dir, delta.cursor);
  assert.equal(response.workerReset, true);
  assert.equal(response.positions.worker.firstLine, 1);
  tail = updateLogTail(tail, response.workerDelta, response.workerReset, response.positions.worker);
  assert.deepEqual(logLines('worker', tail).map(row => row.lineNumber), [1]);
  fs.rmSync(worker);
  const removed = await readLogsSnapshotAsync(dir, response.cursor);
  assert.equal(removed.workerReset, true);
  assert.equal(removed.workerDelta, '');
  fs.writeFileSync(worker, 'WARN reapareceu\n');
  assert.equal((await readLogsSnapshotAsync(dir, removed.cursor)).positions.worker.firstLine, 1);
});

test('RUN-52: app tem números independentes por arquivo e visão filtrada exporta todas as páginas sem gutter', async t => {
  const dir = fixture(t);
  fs.writeFileSync(path.join(dir, 'lauda.log'), 'INFO início\nERROR lauda\n');
  fs.writeFileSync(path.join(dir, 'electron-main.log'), 'ERROR supervisor\nWARN detalhe\n');
  const response = await readLogsSnapshotAsync(dir);
  const rows = ['lauda', 'main'].flatMap(file => logLines(file, updateLogTail(emptyLogTail(), response[`${file}Delta`], true, response.positions[file])));
  const errors = filterLogLines(rows, '', 'error');
  assert.deepEqual(errors.map(row => [row.file, row.lineNumber]), [['lauda', 2], ['main', 1]]);
  const output = path.join(dir, 'filtered.txt');
  const text = logLinesText(errors, 'app');
  await writeLogExportAsync(dir, output, { source: 'app', scope: 'filtered', text });
  assert.equal(fs.readFileSync(output, 'utf8'), '--- lauda.log ---\nERROR lauda\n--- electron-main.log ---\nERROR supervisor');
  const many = Array.from({ length: 1000 }, (_, i) => ({ file: 'worker', lineNumber: 1001 + i, text: `ERROR item ${i}` }));
  const allPages = logLinesText(many, 'worker');
  await writeLogExportAsync(dir, output, { source: 'worker', scope: 'filtered', text: allPages });
  assert.equal(fs.readFileSync(output, 'utf8').split('\n').length, 1000);
  assert.equal(fs.readFileSync(output, 'utf8').startsWith('ERROR item 0\n'), true);
});

test('RUN-52: exportação completa conserva todos os bytes, concatena app e aceita fontes ausentes', async t => {
  const dir = fixture(t);
  const original = Buffer.from('INFO ação 😀\r\n'.repeat(100000) + 'ERROR sem quebra no fim');
  fs.writeFileSync(path.join(dir, 'lauda-worker.log'), original);
  const target = path.join(dir, 'complete.log');
  await writeLogExportAsync(dir, target, { source: 'worker', scope: 'complete' });
  assert.equal(hash(fs.readFileSync(target)), hash(original));
  fs.writeFileSync(path.join(dir, 'lauda.log'), original);
  fs.writeFileSync(path.join(dir, 'electron-main.log'), 'WARN main\n');
  await writeLogExportAsync(dir, target, { source: 'app', scope: 'complete' });
  assert.equal(fs.readFileSync(target, 'utf8'), `--- lauda.log ---\n${original}\n--- electron-main.log ---\nWARN main\n`);
  fs.rmSync(path.join(dir, 'lauda.log'));
  await writeLogExportAsync(dir, target, { source: 'app', scope: 'complete' });
  assert.equal(fs.readFileSync(target, 'utf8'), '--- electron-main.log ---\nWARN main\n');
  fs.rmSync(path.join(dir, 'electron-main.log'));
  await writeLogExportAsync(dir, target, { source: 'app', scope: 'complete' });
  assert.equal(fs.statSync(target).size, 0);
  assert.deepEqual(fs.readdirSync(dir).filter(name => name.endsWith('.tmp')), []);
});

test('RUN-52: gravação atômica preserva fontes e limpa temporário em falha de destino', async t => {
  const dir = fixture(t);
  const source = path.join(dir, 'lauda-worker.log');
  fs.writeFileSync(source, 'INFO original\n');
  const request = { source: 'worker', scope: 'filtered', text: 'novo conteúdo' };
  await assert.rejects(writeLogExportAsync(dir, source, request), /preservar os logs/);
  const alias = path.join(dir, 'alias.txt');
  fs.linkSync(source, alias);
  await assert.rejects(writeLogExportAsync(dir, alias, request), /preservar os logs/);
  const folder = path.join(dir, 'destino.log');
  fs.mkdirSync(folder);
  await assert.rejects(writeLogExportAsync(dir, folder, request));
  assert.equal(fs.readFileSync(source, 'utf8'), 'INFO original\n');
  assert.deepEqual(fs.readdirSync(dir).filter(name => name.endsWith('.tmp')), []);
});

test('RUN-52: IPC limita bytes UTF-8 e recusa escopos, fontes e caminhos arbitrários', () => {
  assert.deepEqual(parseLogExportRequest({ source: 'app', scope: 'complete' }), { source: 'app', scope: 'complete' });
  assert.equal(parseLogExportRequest({ source: 'worker', scope: 'filtered', text: 'x'.repeat(MAX_LOG_EXPORT_BYTES) }).text.length, MAX_LOG_EXPORT_BYTES);
  for (const invalid of [null, {}, { source: 'other', scope: 'complete' }, { source: 'app', scope: 'page' },
    { source: 'app', scope: 'complete', text: '' }, { source: 'app', scope: 'complete', filePath: 'outside.log' },
    { source: 'worker', scope: 'filtered', text: '😀'.repeat(MAX_LOG_EXPORT_BYTES / 4 + 1) },
  ]) assert.throws(() => parseLogExportRequest(invalid));
  assert.match(logExportName('worker', new Date(2026, 11, 21, 9, 8, 7)), /^lauda-worker-2026-12-21_09-08-07\.log$/);
});

test('RUN-66 / GI-70: LogPage expõe ações de exportação direto na toolbar sem bloco <details>', async t => {
  fs.mkdirSync(path.join(process.cwd(), 'build'), { recursive: true });
  const compiledDir = fs.mkdtempSync(path.join(process.cwd(), 'build', 'logpage-test-'));
  t.after(() => fs.rmSync(compiledDir, { recursive: true, force: true }));
  await esbuild.build({
    entryPoints: [path.join(process.cwd(), 'src/pages/LogPage.tsx'), path.join(process.cwd(), 'src/desktop.tsx')],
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
  const { LogPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/LogPage.mjs')).href);
  const { Desktop, defaults } = await import(pathToFileURL(path.join(compiledDir, 'desktop.mjs')).href);
  const html = renderToStaticMarkup(
    React.createElement(
      Desktop.Provider,
      {
        value: {
          prefs: defaults,
          queue: { items: [], running: false, paused: false, activeId: null, schedule: null, controlState: 'idle', controlMessage: null, stopped: false },
          reconciliation: null,
          task: null,
          outputDir: path.resolve('saida'),
          save: async () => {},
          error: () => {},
          notify: () => {},
          runTask: async () => ({ ok: true }),
          reconcileSchedule: async () => ({ status: 'ok', message: '', orphanTasks: [], checkedAt: new Date().toISOString(), canRepair: false, canKeepInApp: false, canRemoveTasks: false }),
        },
      },
      React.createElement(LogPage),
    ),
  );
  assert.doesNotMatch(html, /<details\b|<summary\b/i);
  assert.match(html, />Atualizar<\/button>/);
  assert.match(html, />Copiar<\/button>/);
  assert.match(html, /disabled=""[^>]*title="Exporta todas as páginas da visão filtrada atual, sem números de linha\."[^>]*aria-description="Exporta todas as páginas da visão filtrada atual, sem números de linha\."[^>]*>.*Exportar filtrado<\/button>/);
  assert.match(html, /title="Exporta o arquivo completo da fonte selecionada, sem filtros nem limite de cauda\."[^>]*aria-description="Exporta o arquivo completo da fonte selecionada, sem filtros nem limite de cauda\."[^>]*>.*Exportar completo<\/button>/);
  assert.doesNotMatch(html, /title="Exporta o arquivo completo[^>]*disabled=""/);
  assert.match(html, /aria-label="Abrir pasta dos logs"[^>]*>.*Abrir pasta<\/button>/);
});
