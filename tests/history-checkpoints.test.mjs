import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  applyHistoryRetention,
  buildHistoryImportPreview,
  mergeOrReplaceHistory,
  normalizeHistoryRetention,
  parseHistoryImportPayload,
  readHistoryImportFile,
  writeHistoryExportFile,
} from '../dist/electron/history-store.js';
import {
  CHECKPOINT_MAX_AGE_SECONDS,
  assertSafeCheckpointKey,
  deleteCheckpoints,
  listCheckpoints,
  previewDeleteCheckpoints,
} from '../dist/electron/checkpoints.js';
import {
  parseCheckpointKeys,
  parseHistoryImportRequest,
  parseHistoryRetentionRequest,
  parsePreferences,
} from '../dist/electron/validation.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
const compiledDir = fs.mkdtempSync(path.join(root, 'build', 'gi17-ui-'));

await esbuild.build({
  entryPoints: [
    path.join(root, 'src/pages/FilesPage.tsx'),
    path.join(root, 'src/components/CheckpointsPanel.tsx'),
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

const { FilesPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/FilesPage.mjs')).href);
const { CheckpointsPanel, formatCheckpointAge, formatCheckpointBytes } = await import(
  pathToFileURL(path.join(compiledDir, 'components/CheckpointsPanel.mjs')).href
);
const { Desktop, defaults } = await import(pathToFileURL(path.join(compiledDir, 'desktop.mjs')).href);

test.after(() => {
  fs.rmSync(compiledDir, { recursive: true, force: true });
});

test('GI-17: retenção, exportação e importação preservam todos os campos do histórico', () => {
  assert.equal(normalizeHistoryRetention(undefined), 60);
  assert.equal(normalizeHistoryRetention(0), 0);
  assert.equal(normalizeHistoryRetention(250), 250);
  assert.throws(() => normalizeHistoryRetention(-1));
  assert.throws(() => normalizeHistoryRetention(1.5));
  assert.throws(() => normalizeHistoryRetention('60'));
  assert.throws(() => normalizeHistoryRetention(5001));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-gi17-history-'));
  try {
    const entries = [
      {
        finished_at: '2026-12-17T10:00:00',
        file_name: 'audiencia.mp4',
        subject: 'audiencia civil',
        input_path: path.join(dir, 'originais', 'audiencia.mp4'),
        output_dir: path.join(dir, 'saida'),
        report_path: path.join(dir, 'saida', 'audiencia.report.txt'),
        transcript_path: path.join(dir, 'saida', 'audiencia.transcript.txt'),
        status: 'ok',
        detail: '',
        duration: 1842.5,
        model: 'small',
        device: 'cpu',
        realtime_factor: 2.3,
        coverage: 0.96,
        gaps: 2,
        gap_seconds: 3.2,
        failures: 1,
        summarized: true,
        confidence: -0.27,
        campo_extra_futuro: 'preservado',
      },
      {
        finished_at: '2026-12-17T11:00:00',
        file_name: 'corrompido.wav',
        input_path: path.join(dir, 'originais', 'corrompido.wav'),
        status: 'erro',
        detail: 'sem audio',
      },
    ];

    const exportFile = path.join(dir, 'exports', 'historico.json');
    const written = writeHistoryExportFile(exportFile, entries, 45);
    assert.equal(written.count, 2);
    assert.equal(written.retentionLimit, 45);

    const parsed = readHistoryImportFile(exportFile);
    assert.equal(parsed.format, 'lauda-history-v1');
    assert.equal(parsed.sourceRetentionLimit, 45);
    assert.deepEqual(parsed.entries, entries);

    const extraEntry = {
      finished_at: '2026-12-17T10:30:00',
      file_name: 'intermediario.wav',
      input_path: path.join(dir, 'originais', 'intermediario.wav'),
      status: 'ok',
    };
    const preview = buildHistoryImportPreview([entries[0], extraEntry], exportFile, 2);
    assert.equal(preview.totalInFile, 2);
    assert.equal(preview.mergeNewCount, 1);
    assert.equal(preview.mergeDuplicateCount, 1);
    assert.equal(preview.mergeResultCount, 2);
    assert.equal(preview.mergeTrimmedCount, 1);

    const merged = mergeOrReplaceHistory([entries[0], extraEntry], parsed.entries, 'merge', 10);
    assert.equal(merged.added, 1);
    assert.equal(merged.duplicates, 1);
    assert.deepEqual(
      merged.nextEntries.map(item => item.file_name),
      ['audiencia.mp4', 'intermediario.wav', 'corrompido.wav'],
    );
    assert.equal(merged.nextEntries[0].campo_extra_futuro, 'preservado');
    assert.equal(merged.nextEntries[0].confidence, -0.27);

    assert.deepEqual(applyHistoryRetention(merged.nextEntries, 2).map(i => i.file_name), [
      'intermediario.wav',
      'corrompido.wav',
    ]);
    assert.equal(applyHistoryRetention(merged.nextEntries, 0).length, 3);

    // Aceita formato cru (history.json direto) e rejeita payloads inválidos ou poluídos.
    const rawOnly = parseHistoryImportPayload([extraEntry]);
    assert.equal(rawOnly.format, 'raw-array');
    assert.throws(() => parseHistoryImportPayload({ format: 'lauda-history', version: 9, entries: [] }));
    assert.throws(() => parseHistoryImportPayload({ entries: [{ unrelated: true }] }));

    const maliciousPath = path.join(dir, 'proto.json');
    fs.writeFileSync(maliciousPath, '{"entries":[{"file_name":"x.wav","__proto__":{"polluted":true}}]}', 'utf8');
    const cleanProto = readHistoryImportFile(maliciousPath);
    assert.equal(({}).polluted, undefined);
    assert.equal(Object.prototype.hasOwnProperty.call(cleanProto.entries[0], '__proto__'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GI-17: checkpoints mostram espaço e idade e limpeza seletiva nunca apaga originais nem resultados', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-gi17-cp-'));
  try {
    const cpRoot = path.join(dir, 'profile', 'checkpoints');
    const originalsDir = path.join(dir, 'originais');
    const outputsDir = path.join(dir, 'saida');
    fs.mkdirSync(cpRoot, { recursive: true });
    fs.mkdirSync(originalsDir, { recursive: true });
    fs.mkdirSync(outputsDir, { recursive: true });

    const originalA = path.join(originalsDir, 'entrevista.wav');
    const originalB = path.join(originalsDir, 'palestra.mp4');
    const reportA = path.join(outputsDir, 'entrevista.report.txt');
    const transcriptA = path.join(outputsDir, 'entrevista.transcript.txt');
    fs.writeFileSync(originalA, 'ORIGINAL-A', 'utf8');
    fs.writeFileSync(originalB, 'ORIGINAL-B', 'utf8');
    fs.writeFileSync(reportA, 'LAUDO-A', 'utf8');
    fs.writeFileSync(transcriptA, 'TRANSCRICAO-A', 'utf8');

    const nowMs = Date.UTC(2026, 11, 17, 15, 0, 0);
    const keyRecent = '1111aaaa-opts1';
    const keyExpired = '2222bbbb-opts2';
    const dirRecent = path.join(cpRoot, keyRecent);
    const dirExpired = path.join(cpRoot, keyExpired);
    fs.mkdirSync(dirRecent, { recursive: true });
    fs.mkdirSync(dirExpired, { recursive: true });

    fs.writeFileSync(
      path.join(dirRecent, 'state.json'),
      JSON.stringify({
        format_version: 1,
        key: keyRecent,
        stage: 'asr',
        attempts: 1,
        saved_at: Math.floor((nowMs - 3 * 3600 * 1000) / 1000),
        wav: path.join(dirRecent, 'audio.wav'),
        result: {
          source: { name: 'entrevista.wav', path: originalA },
          processing: { model: 'small', device: 'cpu' },
          segments: [{ id: 0, text: 'ola' }, { id: 1, text: 'mundo' }],
        },
      }),
      'utf8',
    );
    fs.writeFileSync(path.join(dirRecent, 'audio.wav'), Buffer.alloc(4096, 1));
    fs.writeFileSync(path.join(dirRecent, 'asr-windows.json'), '{"windows":[]}', 'utf8');

    fs.writeFileSync(
      path.join(dirExpired, 'state.json'),
      JSON.stringify({
        format_version: 1,
        key: keyExpired,
        stage: 'extract',
        attempts: 2,
        saved_at: Math.floor((nowMs - (CHECKPOINT_MAX_AGE_SECONDS + 7200) * 1000) / 1000),
        // Mesmo que um state.json adulterado aponte wav para o original, ele NUNCA pode ser removido!
        wav: originalB,
        result: {
          source: { name: 'palestra.mp4', path: originalB },
          processing: { model: 'medium', device: 'cuda' },
          segments: [],
          outputs: { 'report.txt': reportA, 'transcript.txt': transcriptA },
        },
      }),
      'utf8',
    );
    fs.writeFileSync(path.join(dirExpired, 'audio.wav'), Buffer.alloc(8192, 2));

    const activeQueueSources = new Set([path.resolve(originalA).toLowerCase()]);
    const listed = listCheckpoints(cpRoot, activeQueueSources, nowMs);
    assert.equal(listed.items.length, 2);
    assert.equal(listed.expiredCount, 1);
    assert.ok(listed.totalBytes > 12288);

    const recentItem = listed.items.find(item => item.key === keyRecent);
    const expiredItem = listed.items.find(item => item.key === keyExpired);
    assert.equal(recentItem.expired, false);
    assert.equal(recentItem.hasWav, true);
    assert.equal(recentItem.hasAsrWindows, true);
    assert.equal(recentItem.inActiveQueue, true);
    assert.equal(recentItem.segmentsCount, 2);
    assert.equal(expiredItem.expired, true);
    assert.equal(expiredItem.inActiveQueue, false);

    // Prévia + exclusão seletiva apenas do vencido.
    const preview = previewDeleteCheckpoints(cpRoot, [keyExpired], activeQueueSources, nowMs);
    assert.equal(preview.items.length, 1);
    assert.equal(preview.inQueueCount, 0);
    assert.ok(preview.totalBytes >= 8192);
    assert.match(preview.preservedNote, /original/i);
    assert.ok(fs.existsSync(dirExpired), 'prévia não pode apagar dados');

    const deleted = deleteCheckpoints(cpRoot, [keyExpired]);
    assert.deepEqual(deleted.deletedKeys, [keyExpired]);
    assert.deepEqual(deleted.errors, []);
    assert.equal(fs.existsSync(dirExpired), false);
    assert.equal(fs.existsSync(dirRecent), true);
    // Originais e resultados permanecem intactos!
    assert.equal(fs.readFileSync(originalA, 'utf8'), 'ORIGINAL-A');
    assert.equal(fs.readFileSync(originalB, 'utf8'), 'ORIGINAL-B');
    assert.equal(fs.readFileSync(reportA, 'utf8'), 'LAUDO-A');
    assert.equal(fs.readFileSync(transcriptA, 'utf8'), 'TRANSCRICAO-A');

    // Chaves maliciosas / path traversal são recusadas.
    assert.throws(() => assertSafeCheckpointKey('../originais'));
    assert.throws(() => assertSafeCheckpointKey('a/b'));
    assert.throws(() => assertSafeCheckpointKey('..'));
    assert.throws(() => deleteCheckpoints(cpRoot, ['../originais']));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GI-17: validadores IPC e renderização FilesPage / CheckpointsPanel', () => {
  assert.deepEqual(parsePreferences({ history_max_entries: 120 }).history_max_entries, 120);
  assert.throws(() => parsePreferences({ history_max_entries: -5 }));
  assert.deepEqual(parseHistoryRetentionRequest({ limit: 0, applyNow: true }), { limit: 0, applyNow: true });
  assert.throws(() => parseHistoryRetentionRequest({ limit: 99999 }));
  assert.deepEqual(parseHistoryImportRequest({ filePath: path.resolve('hist.json'), mode: 'merge' }), {
    filePath: path.resolve('hist.json'),
    mode: 'merge',
  });
  assert.throws(() => parseHistoryImportRequest({ filePath: 'relativo.json', mode: 'merge' }));
  assert.throws(() => parseHistoryImportRequest({ filePath: path.resolve('hist.json'), mode: 'other' }));
  assert.deepEqual(parseCheckpointKeys(['abc-123']), ['abc-123']);
  assert.throws(() => parseCheckpointKeys(['../escape']));
  assert.throws(() => parseCheckpointKeys([]));

  assert.equal(formatCheckpointBytes(1536), '1,5 KB');
  assert.equal(formatCheckpointAge(3 * 86400), '3 dias');

  const html = renderToStaticMarkup(
    React.createElement(
      Desktop.Provider,
      {
        value: {
          prefs: { ...defaults, history_max_entries: 60, options: { ...defaults.options, output_dir: path.resolve('saida') } },
          queue: { items: [], running: false, paused: false, activeId: null, schedule: null, controlState: 'idle', controlMessage: null, stopped: false },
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
      React.createElement(FilesPage),
    ),
  );
  assert.match(html, /Política atual: até 60 registros/);
  assert.match(html, /Exportar JSON/);
  assert.match(html, /Importar JSON/);
  assert.match(html, /Salvar retenção/);
  assert.match(html, /Pontos de retomada \(Checkpoints\)/);
  assert.match(html, /Pré-visualizar limpeza/);
});
