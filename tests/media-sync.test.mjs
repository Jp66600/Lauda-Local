import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { isKnownWorkArtifactPath, isKnownWorkDataPath, isPathInsideDir, MediaStreamServer, parseRangeHeader } from '../dist/electron/media-stream.js';
import { readOutputSummaryAsync } from '../dist/electron/storage.js';
import { parseMediaStreamRequest, parseOpenMediaStreamRequest } from '../dist/electron/validation.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
const compiledDir = fs.mkdtempSync(path.join(root, 'build', 'media-sync-test-'));

await esbuild.build({
  entryPoints: [
    path.join(root, 'src/components/mediaSyncModel.ts'),
    path.join(root, 'src/components/MediaSyncPlayer.tsx'),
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

const model = await import(pathToFileURL(path.join(compiledDir, 'components/mediaSyncModel.mjs')).href);
const { MediaSyncPlayer } = await import(pathToFileURL(path.join(compiledDir, 'components/MediaSyncPlayer.mjs')).href);
const { TranscriptEditor } = await import(pathToFileURL(path.join(compiledDir, 'components/TranscriptEditor.mjs')).href);
const { FileTabsViewer } = await import(pathToFileURL(path.join(compiledDir, 'components/FileTabsViewer.mjs')).href);
const { Desktop, defaults } = await import(pathToFileURL(path.join(compiledDir, 'desktop.mjs')).href);

test.after(() => {
  fs.rmSync(compiledDir, { recursive: true, force: true });
});

function buildWav(seconds = 3, sampleRate = 8000) {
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
    buf.writeInt16LE((i * 17) % 10000, 44 + i * 2);
  }
  return buf;
}

test('RUN-42: servidor local de streaming autenticado suporta HTTP Range e bloqueia acesso indevido', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-run42-stream-'));
  const server = new MediaStreamServer();
  try {
    const wavPath = path.join(dir, 'reuniao.wav');
    const wavBytes = buildWav(2, 8000);
    fs.writeFileSync(wavPath, wavBytes);

    const registered = await server.registerMedia(wavPath);
    assert.equal(registered.ok, true);
    assert.equal(registered.isVideo, false);
    assert.equal(registered.mimeType, 'audio/wav');
    assert.ok(registered.url.startsWith('http://127.0.0.1:'));
    assert.ok(!registered.url.includes('reuniao.wav'), 'URL não deve expor caminho do filesystem');

    // Full GET
    const fullRes = await fetch(registered.url);
    assert.equal(fullRes.status, 200);
    assert.equal(fullRes.headers.get('accept-ranges'), 'bytes');
    assert.equal(fullRes.headers.get('content-type'), 'audio/wav');
    const fullBody = Buffer.from(await fullRes.arrayBuffer());
    assert.deepEqual(fullBody, wavBytes);

    // Partial Range 206
    const rangeRes = await fetch(registered.url, { headers: { Range: 'bytes=44-103' } });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-range'), `bytes 44-103/${wavBytes.length}`);
    assert.equal(rangeRes.headers.get('content-length'), '60');
    const rangeBody = Buffer.from(await rangeRes.arrayBuffer());
    assert.deepEqual(rangeBody, wavBytes.subarray(44, 104));

    // Suffix Range -16
    const suffixRes = await fetch(registered.url, { headers: { Range: 'bytes=-16' } });
    assert.equal(suffixRes.status, 206);
    assert.deepEqual(Buffer.from(await suffixRes.arrayBuffer()), wavBytes.subarray(wavBytes.length - 16));

    // HEAD request
    const headRes = await fetch(registered.url, { method: 'HEAD' });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get('content-length'), String(wavBytes.length));
    assert.equal((await headRes.arrayBuffer()).byteLength, 0);

    // 416 Range Not Satisfiable
    const badRangeRes = await fetch(registered.url, { headers: { Range: `bytes=${wavBytes.length + 50}-` } });
    assert.equal(badRangeRes.status, 416);

    // 403 without token or wrong token
    const parsedUrl = new URL(registered.url);
    const noTokenUrl = `${parsedUrl.origin}${parsedUrl.pathname}`;
    assert.equal((await fetch(noTokenUrl)).status, 403);
    assert.equal((await fetch(`${noTokenUrl}?token=errado`)).status, 403);

    // 404 for unknown media id or traversal even with valid token
    assert.equal((await fetch(`${parsedUrl.origin}/media/${'0'.repeat(32)}?token=${server.token}`)).status, 404);
    assert.equal((await fetch(`${parsedUrl.origin}/media/..%2Fsecret?token=${server.token}`)).status, 404);

    // 405 for POST
    assert.equal((await fetch(registered.url, { method: 'POST' })).status, 405);

    // Non-media file rejected
    const txtPath = path.join(dir, 'segredo.txt');
    fs.writeFileSync(txtPath, 'segredo');
    await assert.rejects(() => server.registerMedia(txtPath), /não suportado/i);

    assert.deepEqual(parseRangeHeader('bytes=0-9', 100), { start: 0, end: 9 });
    assert.deepEqual(parseRangeHeader('bytes=10-', 100), { start: 10, end: 99 });
    assert.equal(parseRangeHeader('bytes=200-300', 100), 'invalid');
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('RUN-42: validação de trabalhos conhecidos recusa caminhos externos e valida word_timestamps', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-run42-roots-'));
  try {
    const knownRoot = path.join(dir, 'known');
    const nestedDir = path.join(knownRoot, 'projeto', '.arquivos');
    const outsiderRoot = path.join(dir, 'outsider');
    fs.mkdirSync(nestedDir, { recursive: true });
    fs.mkdirSync(outsiderRoot, { recursive: true });

    const validData = path.join(nestedDir, 'reuniao.data.json');
    const outsideData = path.join(outsiderRoot, 'invasor.data.json');
    const notDataJson = path.join(knownRoot, 'texto.txt');
    fs.writeFileSync(
      validData,
      JSON.stringify({
        segments: [
          {
            id: 0,
            start: 0.5,
            end: 2.0,
            text: 'Olá equipe.',
            speaker: 'Ana',
            words: [
              { start: 0.5, end: 1.1, word: ' Olá', probability: 0.98 },
              { start: 1.2, end: 2.0, word: ' equipe.', probability: 0.95 },
            ],
          },
        ],
      }),
    );
    fs.writeFileSync(outsideData, JSON.stringify({ segments: [] }));
    fs.writeFileSync(notDataJson, 'texto');

    assert.equal(isPathInsideDir(validData, knownRoot), true);
    assert.equal(isPathInsideDir(outsideData, knownRoot), false);
    assert.equal(isKnownWorkDataPath(validData, [knownRoot]), true);
    assert.equal(isKnownWorkDataPath(outsideData, [knownRoot]), false);
    assert.equal(isKnownWorkDataPath(notDataJson, [knownRoot]), false);

    assert.equal(parseMediaStreamRequest({ dataPath: validData }), path.resolve(validData));
    assert.throws(() => parseMediaStreamRequest({ dataPath: notDataJson }), /\.data\.json/);

    // GI-75: validação de streaming para artefatos .legendado.mp4/.mkv no mesmo trabalho.
    const burnedMp4 = path.join(nestedDir, 'reuniao.legendado.mp4');
    const siblingBurned = path.join(nestedDir, 'outro.legendado.mp4');
    const outsideBurned = path.join(outsiderRoot, 'invasor.legendado.mp4');
    fs.writeFileSync(burnedMp4, 'mp4');
    fs.writeFileSync(siblingBurned, 'mp4');
    fs.writeFileSync(outsideBurned, 'mp4');
    assert.equal(isKnownWorkArtifactPath(burnedMp4, [knownRoot], validData), true);
    assert.equal(isKnownWorkArtifactPath(siblingBurned, [knownRoot], validData), false);
    assert.equal(isKnownWorkArtifactPath(outsideBurned, [knownRoot]), false);
    assert.deepEqual(parseOpenMediaStreamRequest({ dataPath: validData, artifactPath: burnedMp4 }), {
      dataPath: path.resolve(validData),
      artifactPath: path.resolve(burnedMp4),
    });
    assert.throws(() => parseOpenMediaStreamRequest({ artifactPath: notDataJson }), /\.legendado\./i);

    const leanSummary = await readOutputSummaryAsync(validData);
    assert.equal('words' in leanSummary.segments[0], false);

    const summary = await readOutputSummaryAsync(validData, { includeWords: true });
    assert.equal(summary.segments.length, 1);
    assert.equal(summary.segments[0].words.length, 2);
    assert.equal(summary.segments[0].words[1].word, ' equipe.');
    assert.equal(summary.segments[0].words[1].start, 1.2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('RUN-42: modelo de sincronização calcula fala/palavra ativa, auto-scroll e atalho Espaço', () => {
  const segments = [
    { start: 1.0, end: 3.0, words: [{ start: 1.0, end: 1.8, word: 'Bom' }, { start: 1.9, end: 3.0, word: ' dia' }] },
    { start: 3.0, end: 5.5 },
  ];
  assert.equal(model.findActiveSegmentIndex(segments, 0.2), -1);
  assert.equal(model.findActiveSegmentIndex(segments, 1.5), 0);
  assert.equal(model.findActiveSegmentIndex(segments, 3.0), 1);
  assert.equal(model.findActiveWordIndex(segments[0].words, 1.2), 0);
  assert.equal(model.findActiveWordIndex(segments[0].words, 2.2), 1);
  assert.equal(model.clampSeekTime(-3, 10), 0);
  assert.equal(model.clampSeekTime(15, 10), 10);
  assert.equal(model.formatMediaClock(3665), '01:01:05');

  assert.equal(
    model.computeAutoScrollTop({
      containerScrollTop: 100,
      containerClientHeight: 300,
      elementOffsetTop: 180,
      elementOffsetHeight: 40,
    }),
    null,
  );
  const moved = model.computeAutoScrollTop({
    containerScrollTop: 0,
    containerClientHeight: 300,
    elementOffsetTop: 600,
    elementOffsetHeight: 40,
  });
  assert.ok(typeof moved === 'number' && moved > 400);

  assert.equal(model.shouldHandleGlobalPlayShortcut({ tagName: 'TEXTAREA' }, false), false);
  assert.equal(model.shouldHandleGlobalPlayShortcut({ tagName: 'INPUT' }, false), false);
  assert.equal(model.shouldHandleGlobalPlayShortcut({ tagName: 'BUTTON' }, false), false);
  assert.equal(model.shouldHandleGlobalPlayShortcut({ tagName: 'DIV' }, true), false);
  assert.equal(model.shouldHandleGlobalPlayShortcut({ tagName: 'DIV' }, false), true);
});

test('RUN-42: MediaSyncPlayer e TranscriptEditor com word_timestamps mantêm acessibilidade e controles', () => {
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
  const segments = [
    {
      id: 0,
      start: 0.5,
      end: 2.5,
      text: 'Olá mundo.',
      speaker: 'Ana',
      words: [
        { start: 0.5, end: 1.2, word: ' Olá' },
        { start: 1.3, end: 2.5, word: ' mundo.' },
      ],
    },
  ];
  const playerHtml = renderToStaticMarkup(
    React.createElement(
      Desktop.Provider,
      { value: ctx },
      React.createElement(MediaSyncPlayer, {
        dataPath: path.resolve('saida/reuniao.data.json'),
        mediaAvailable: true,
        segments,
        activeSegmentIndex: 0,
        autoFollow: false,
        onAutoFollowChange: () => {},
        onTimeUpdate: () => {},
      }),
    ),
  );
  assert.match(playerHtml, /data-testid="media-sync-sticky-shell"[^>]*class="[^"]*sticky[^"]*-top-6[^"]*bg-lauda-canvas/);
  assert.doesNotMatch(playerHtml, /bg-lauda-paper\/95/);
  assert.match(playerHtml, /Player contínuo sincronizado/);
  assert.match(playerHtml, /Voltar 5 segundos/);
  assert.match(playerHtml, /Avançar 5 segundos/);
  assert.match(playerHtml, /Velocidade de reprodução/);
  assert.match(playerHtml, /Voltar a acompanhar/);

  const editorHtml = renderToStaticMarkup(
    React.createElement(
      Desktop.Provider,
      { value: ctx },
      React.createElement(TranscriptEditor, {
        fileName: 'reuniao.transcript.txt',
        dataPath: path.resolve('saida/reuniao.data.json'),
        segments,
        drafts: segments.map((seg, index) => ({
          index,
          id: seg.id,
          start: seg.start,
          end: seg.end,
          text: seg.text,
          speaker: seg.speaker || '',
        })),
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
  assert.match(editorHtml, /Ir para &quot;Olá&quot; em 00:00:00/);
  assert.doesNotMatch(editorHtml, /<label\b[^>]*>(?:(?!<\/label>)[\s\S])*?<button/);

  const buttons = [...editorHtml.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)];
  for (const [, attrs, inner] of buttons) {
    const visibleText = inner.replace(/<[^>]+>/g, '').trim();
    const ariaLabel = attrs.match(/\baria-label="([^"]+)"/)?.[1]?.trim() || '';
    assert.ok(Boolean(visibleText || ariaLabel), `Botão sem nome acessível: <button${attrs}>`);
  }

  // Also ensure FileTabsViewer renders cleanly without runtime issues
  const viewerHtml = renderToStaticMarkup(
    React.createElement(
      Desktop.Provider,
      { value: ctx },
      React.createElement(FileTabsViewer, {
        outputDir: path.resolve('saida'),
        fileExtensions: ['.transcript.txt'],
        emptyMessage: 'Vazio',
      }),
    ),
  );
  assert.match(viewerHtml, /Arquivos de resultado disponíveis/);
});
