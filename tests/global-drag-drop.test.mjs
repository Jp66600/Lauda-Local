import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { parseMediaFromPathsOptions } from '../dist/electron/validation.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
const compiledDir = fs.mkdtempSync(path.join(root, 'build', 'global-drag-drop-test-'));

await esbuild.build({
  entryPoints: [path.join(root, 'src/globalDragDrop.ts')],
  outdir: compiledDir,
  bundle: true,
  format: 'esm',
  platform: 'node',
  outExtension: { '.js': '.mjs' },
  logLevel: 'silent',
});

const {
  countIgnoredDroppedEntries,
  extractDroppedFilePaths,
  hasOpenModalDialog,
  isExternalFileDrag,
  mergeIncomingMediaPaths,
} = await import(pathToFileURL(path.join(compiledDir, 'globalDragDrop.mjs')).href);

test.after(() => {
  fs.rmSync(compiledDir, { recursive: true, force: true });
});

test('RUN-76: parseMediaFromPathsOptions valida contrato IPC de media-from-paths', () => {
  assert.equal(parseMediaFromPathsOptions(undefined), undefined);
  assert.deepEqual(parseMediaFromPathsOptions({}), {});
  assert.deepEqual(parseMediaFromPathsOptions({ requireMediaExtension: true }), { requireMediaExtension: true });
  assert.deepEqual(parseMediaFromPathsOptions({ requireMediaExtension: false }), { requireMediaExtension: false });
  assert.throws(() => parseMediaFromPathsOptions({ requireMediaExtension: 'yes' }), /Booleano inválido/);
  assert.throws(() => parseMediaFromPathsOptions({ extra: true }), /Campo desconhecido/);
});

test('RUN-76: isExternalFileDrag distingue arraste externo de arquivos de drags internos', () => {
  assert.equal(isExternalFileDrag(null), false);
  assert.equal(isExternalFileDrag(undefined), false);
  assert.equal(isExternalFileDrag({ types: [] }), false);
  assert.equal(isExternalFileDrag({ types: ['text/plain', 'text/html'] }), false);
  assert.equal(isExternalFileDrag({ types: ['application/x-lauda-queue'] }), false);
  assert.equal(isExternalFileDrag({ types: ['Files', 'application/x-lauda-queue'] }), false);
  assert.equal(isExternalFileDrag({ types: ['Files'] }), true);
  assert.equal(isExternalFileDrag({ types: ['text/uri-list', 'Files'] }), true);
});

test('RUN-76: extractDroppedFilePaths e mergeIncomingMediaPaths deduplicam mantendo seleção existente', () => {
  const fakeFiles = [
    { name: 'a.mp4' },
    { name: 'dup.mp4' },
    { name: 'broken.mp4' },
    { name: 'b.wav' },
  ];
  const paths = extractDroppedFilePaths({ files: fakeFiles }, file => {
    if (file.name === 'broken.mp4') throw new Error('sem caminho');
    if (file.name === 'dup.mp4') return 'C:\\media\\a.mp4';
    return `C:\\media\\${file.name}`;
  });
  assert.deepEqual(paths, ['C:\\media\\a.mp4', 'C:\\media\\b.wav']);

  assert.deepEqual(
    mergeIncomingMediaPaths(['C:\\media\\inicial.mp3', 'C:\\media\\a.mp4'], paths),
    ['C:\\media\\inicial.mp3', 'C:\\media\\a.mp4', 'C:\\media\\b.wav'],
  );
});

test('RUN-76: countIgnoredDroppedEntries contabiliza itens não suportados sem falsos positivos em pastas', () => {
  assert.equal(
    countIgnoredDroppedEntries(
      ['C:\\drops\\pasta', 'C:\\drops\\nota.txt', 'C:\\drops\\video.mp4'],
      ['C:\\drops\\pasta\\sub\\audio.WAV', 'C:\\drops\\video.mp4'],
      true,
    ),
    1,
  );
  assert.equal(
    countIgnoredDroppedEntries(
      ['/tmp/pasta/'],
      ['/tmp/pasta/reuniao.mp4'],
      false,
    ),
    0,
  );
});

test('RUN-76: hasOpenModalDialog e integração de App.tsx/JobPage.tsx preservam invariantes', () => {
  assert.equal(hasOpenModalDialog(null), false);
  assert.equal(hasOpenModalDialog({ querySelector: () => null }), false);
  assert.equal(hasOpenModalDialog({ querySelector: sel => (sel === 'dialog[open]' ? {} : null) }), true);

  const appSource = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert.match(appSource, /data-testid="global-drop-overlay"/);
  assert.match(appSource, /Solte arquivos ou pastas para adicionar em Novo trabalho/);
  assert.match(appSource, /requireMediaExtension:\s*true/);
  assert.doesNotMatch(appSource, /DropZone/);
});
