import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseAudioClipRequest, parseTaskPayload } from '../dist/electron/validation.js';
import { extractAudioClip, slicePcmWav } from '../dist/electron/audio-clip.js';
import { readOutputSummaryAsync } from '../dist/electron/storage.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
const compiledDir = fs.mkdtempSync(path.join(root, 'build', 'editor-test-'));

await esbuild.build({
  entryPoints: [
    path.join(root, 'src/components/transcriptEditorModel.ts'),
    path.join(root, 'src/components/TranscriptEditor.tsx'),
    path.join(root, 'src/components/FileTabsViewer.tsx'),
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

const model = await import(pathToFileURL(path.join(compiledDir, 'components/transcriptEditorModel.mjs')).href);
const { TranscriptEditor } = await import(pathToFileURL(path.join(compiledDir, 'components/TranscriptEditor.mjs')).href);
const { FileTabsViewer } = await import(pathToFileURL(path.join(compiledDir, 'components/FileTabsViewer.mjs')).href);
const { Desktop, defaults } = await import(pathToFileURL(path.join(compiledDir, 'desktop.mjs')).href);

test.after(() => {
  fs.rmSync(compiledDir, { recursive: true, force: true });
});

function buildPcmWav(seconds = 4, sampleRate = 16000) {
  const frames = Math.floor(seconds * sampleRate);
  const dataBytes = frames * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < frames; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 12000);
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf;
}

test('GI-31: modelo de rascunho calcula diffs, renomeação global e atribuição em lote', () => {
  const base = [
    { id: 0, start: 0, end: 2, text: 'Olá equipe.', speaker: 'SPEAKER_00' },
    { id: 1, start: 2.2, end: 4, text: 'Bom dia.', speaker: 'SPEAKER_01' },
    { id: 2, start: 4.5, end: 6, text: 'Vamos começar.', speaker: 'SPEAKER_00' },
  ];
  let drafts = model.createDraftSegments(base);
  assert.deepEqual(
    model.collectSpeakerCounts(drafts),
    [
      { speaker: 'SPEAKER_00', count: 2 },
      { speaker: 'SPEAKER_01', count: 1 },
    ],
  );
  assert.deepEqual(model.computeSegmentEdits(base, drafts), []);

  const renamed = model.renameSpeakerInDrafts(drafts, 'SPEAKER_00', 'Maria');
  assert.equal(renamed.changed, 2);
  drafts = renamed.next;

  const batched = model.assignSpeakerToSelection(drafts, new Set([1]), 'João');
  assert.equal(batched.changed, 1);
  drafts = batched.next;

  drafts = drafts.map(seg => (seg.index === 1 ? { ...seg, text: 'Bom dia a todos.' } : seg));
  const edits = model.computeSegmentEdits(base, drafts);
  assert.deepEqual(edits, [
    { index: 0, id: 0, speaker: 'Maria' },
    { index: 1, id: 1, text: 'Bom dia a todos.', speaker: 'João' },
    { index: 2, id: 2, speaker: 'Maria' },
  ]);
});

test('GI-31: validação IPC para edit-transcript e read-audio-clip', () => {
  const dataPath = path.resolve('C:/tmp/reuniao.data.json');
  const parsed = parseTaskPayload('edit-transcript', {
    data_path: dataPath,
    expected_segment_count: 3,
    speaker_renames: { SPEAKER_00: 'Maria' },
    edits: [{ index: 0, id: 0, text: 'Editado', speaker: 'Maria' }],
    include_vtt: true,
    density: 'curta',
  });
  assert.equal(parsed.action, 'edit-transcript');
  assert.equal(parsed.payload.include_vtt, true);

  // Payloads grandes (> 500 KB) continuam aceitos para transcrições longas.
  const hugeEdits = Array.from({ length: 4000 }, (_, i) => ({
    index: i,
    text: 'Texto longo repetido '.repeat(8),
  }));
  const hugeParsed = parseTaskPayload('edit-transcript', { data_path: dataPath, edits: hugeEdits });
  assert.equal(hugeParsed.payload.edits.length, 4000);

  assert.throws(() => parseTaskPayload('edit-transcript', { data_path: path.resolve('C:/tmp/outro.txt') }));
  assert.throws(() => parseTaskPayload('edit-transcript', { data_path: dataPath, edits: [{ index: -1, text: 'x' }] }));
  assert.throws(() => parseTaskPayload('edit-transcript', { data_path: dataPath, edits: [{ index: 0, extra: 1 }] }));

  const clipReq = parseAudioClipRequest({ dataPath, start: 1.5, end: 4.25 });
  assert.deepEqual(clipReq, { dataPath: path.resolve(dataPath), start: 1.5, end: 4.25 });
  assert.throws(() => parseAudioClipRequest({ dataPath, start: 4, end: 2 }));
  assert.throws(() => parseAudioClipRequest({ dataPath, start: -1, end: 2 }));
  assert.throws(() => parseAudioClipRequest({ dataPath: path.resolve('C:/tmp/a.wav'), start: 0, end: 1 }));
});

test('GI-31: extração de trecho de áudio (ffmpeg e fallback PCM WAV) preserva arquivo original', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-gi31-audio-'));
  try {
    const wavPath = path.join(dir, 'reuniao.wav');
    const wavBytes = buildPcmWav(4, 16000);
    fs.writeFileSync(wavPath, wavBytes);
    const dataPath = path.join(dir, 'reuniao.data.json');
    fs.writeFileSync(
      dataPath,
      JSON.stringify({
        source: { path: wavPath },
        outputs: { zip: path.join(dir, 'reuniao.zip'), vtt: path.join(dir, 'reuniao.vtt') },
        segments: [{ id: 0, start: 1.0, end: 2.5, text: 'Oi', speaker: 'SPEAKER_00' }],
      }),
    );

    const summary = await readOutputSummaryAsync(dataPath);
    assert.equal(summary?.mediaAvailable, true);
    assert.equal(summary?.mediaPath, wavPath);
    assert.equal(summary?.hasVtt, true);
    assert.equal(summary?.segments[0]?.id, 0);

    // Fallback puro em Node para PCM WAV sem depender de ffmpeg.
    const sliced = slicePcmWav(wavBytes, 1.0, 2.5);
    assert.ok(sliced && sliced.length === 44 + 1.5 * 16000 * 2);

    const fallbackClip = await extractAudioClip(dataPath, 1.0, 2.5, {
      env: { PATH: '' },
      existsSync: () => false,
    });
    assert.equal(fallbackClip.mimeType, 'audio/wav');
    assert.equal(fallbackClip.bytes.length, 44 + 1.5 * 16000 * 2);

    // Caminho real (ffmpeg se presente no ambiente, ou fallback).
    const clip = await extractAudioClip(dataPath, 0.5, 2.0);
    assert.equal(clip.mimeType, 'audio/wav');
    assert.ok(clip.bytes.length > 44);
    assert.equal(Buffer.from(clip.bytes.slice(0, 4)).toString('ascii'), 'RIFF');

    // Original preservado sem alteração.
    assert.deepEqual(fs.readFileSync(wavPath), wavBytes);

    // Mídia ausente informa erro claro.
    fs.unlinkSync(wavPath);
    const missingSummary = await readOutputSummaryAsync(dataPath);
    assert.equal(missingSummary?.mediaAvailable, false);
    await assert.rejects(() => extractAudioClip(dataPath, 0, 1), /não encontrado/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GI-31: editor de transcrição e FileTabsViewer mantêm labels, nomes acessíveis e alvos', () => {
  const ctx = {
    prefs: { ...defaults, options: { ...defaults.options, output_dir: path.resolve('saida') } },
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
  };

  const viewerHtml = renderToStaticMarkup(
    React.createElement(
      Desktop.Provider,
      { value: ctx },
      React.createElement(FileTabsViewer, {
        outputDir: path.resolve('saida'),
        fileExtensions: ['.transcript.txt', '.falas.txt'],
        emptyMessage: 'Nenhuma transcrição encontrada.',
        allowEdit: true,
      }),
    ),
  );
  assert.match(viewerHtml, /Nenhuma transcrição encontrada\./);

  const segments = [
    { id: 0, start: 0, end: 2.5, text: 'Olá mundo.', speaker: 'SPEAKER_00' },
    { id: 1, start: 3.0, end: 5.0, text: 'Tudo certo.', speaker: 'SPEAKER_01' },
  ];
  const drafts = model.createDraftSegments(segments);
  const editorHtml = renderToStaticMarkup(
    React.createElement(
      Desktop.Provider,
      { value: ctx },
      React.createElement(TranscriptEditor, {
        fileName: 'reuniao.transcript.txt',
        dataPath: path.resolve('saida/reuniao.data.json'),
        segments,
        drafts,
        page: 0,
        pageSize: 100,
        mediaAvailable: true,
        initialIncludeVtt: false,
        density: 'equilibrada',
        busy: false,
        onDraftsChange: () => {},
        onDiscardAll: () => {},
        onSaveSuccess: async () => {},
      }),
    ),
  );
  assert.doesNotMatch(editorHtml, /<label\b[^>]*>(?:(?!<\/label>)[\s\S])*?<button/);
  assert.match(editorHtml, /Renomear falante em toda a transcrição/);
  assert.match(editorHtml, /Atribuir falante em lote/);
  assert.match(editorHtml, /Salvar e regerar saídas/);
  assert.match(editorHtml, /aria-label="Ouvir trecho 1 de 00:00:00 até 00:00:02"/);

  const buttons = [...editorHtml.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)];
  assert.ok(buttons.length > 0);
  for (const [, attrs, inner] of buttons) {
    const visibleText = inner.replace(/<[^>]+>/g, '').trim();
    const ariaLabel = attrs.match(/\baria-label="([^"]+)"/)?.[1]?.trim() || '';
    assert.ok(Boolean(visibleText || ariaLabel), `Botão sem nome acessível: <button${attrs}>`);
  }
});
