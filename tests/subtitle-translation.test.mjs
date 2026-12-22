import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { parseOptions, parseTaskPayload } from '../dist/electron/validation.js';
import { withoutLanguageSuffix } from '../dist/electron/subtitle-translation.js';
import { groupOutputWorks, readOutputSummaryAsync } from '../dist/electron/storage.js';
import { isKnownWorkArtifactPath } from '../dist/electron/media-stream.js';
import { JobQueue } from '../dist/electron/jobs.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(path.join(root, 'build'), { recursive: true });
const temp = mkdtempSync(path.join(root, 'build', 'translation-ui-test-'));
await esbuild.build({
  entryPoints: ['src/components/TranslateSubtitlesPanel.tsx', 'src/components/queueState.ts', 'src/uiMode.ts', 'src/desktop.tsx'].map(file => path.join(root, file)),
  outdir: temp, bundle: true, splitting: true, format: 'esm', platform: 'node', jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'], outExtension: { '.js': '.mjs' }, logLevel: 'silent',
});
const load = file => import(pathToFileURL(path.join(temp, file)).href);
const { TranslateSubtitlesPanel } = await load('components/TranslateSubtitlesPanel.mjs');
const { buildStageSteps } = await load('components/queueState.mjs');
const { hasAdvancedCustomization } = await load('uiMode.mjs');
const { Desktop, defaults } = await load('desktop.mjs');
test.after(() => rmSync(temp, { recursive: true, force: true }));

const dataPath = path.resolve('x/.lauda/a.data.json');
const options = extra => ({ input_path: path.resolve('a.wav'), output_dir: path.resolve('saida'), model: 'small', ...extra });

test('GI-78: IPC aceita só idioma, modo e formatos conhecidos', () => {
  assert.deepEqual(parseTaskPayload('translate-subtitles', { data_path: dataPath, language: 'en' }).payload,
    { data_path: dataPath, language: 'en', mode: 'translated', formats: ['srt'] });
  assert.deepEqual(parseTaskPayload('translate-subtitles', { data_path: dataPath, language: 'es', mode: 'bilingual', formats: ['srt', 'mp4'] }).payload.formats, ['srt', 'mp4']);
  for (const bad of [{}, { language: 'xx' }, { language: 'toString' }, { language: 'en', mode: 'x' }, { language: 'en', formats: [] }, { language: 'en', formats: ['srt', 'srt'] },
    { language: 'en', formats: ['exe'] }, { language: 'en', options: {} }, { language: 'en', data_path: 'a.data.json' }]) {
    assert.throws(() => parseTaskPayload('translate-subtitles', { data_path: dataPath, ...bad }));
  }
});

test('GI-78: opções do trabalho são validadas e copiadas para a fila', () => {
  const request = { language: 'en', mode: 'bilingual' };
  assert.deepEqual(parseOptions(options({ subtitle_translation: request, asr_translate: true })).subtitle_translation, request);
  for (const bad of [{ subtitle_translation: { language: 'en' } }, { subtitle_translation: { ...request, x: 1 } }, { asr_translate: 'sim' }]) assert.throws(() => parseOptions(options(bad)));
  const queue = new JobQueue(() => ({ done: new Promise(() => {}), cancel() {}, pause() {}, resume() {} }), () => {});
  queue.enqueue([options({ subtitle_translation: request })]);
  queue.snapshot().items[0].options.subtitle_translation.language = 'fr';
  assert.equal(queue.snapshot().items[0].options.subtitle_translation.language, 'en');
  queue.dispose();
  assert.equal(hasAdvancedCustomization({ asr_translate: true }), true);
  assert.deepEqual(buildStageSteps(options({ subtitle_translation: request }), 'translation').find(step => step.status === 'active')?.label, 'Tradução');
});

test('GI-78: no layout antigo a tradução fica com o trabalho dela, sem engolir outro', () => {
  assert.equal(withoutLanguageSuffix('aula.en'), 'aula');
  assert.equal(withoutLanguageSuffix('aula.pt-en'), 'aula');
  assert.equal(withoutLanguageSuffix('aula.2'), null);
  const dir = path.resolve('saida');
  const file = name => ({ name: path.basename(name), path: path.join(dir, name), modifiedAt: '2026-12-21T10:00:00Z', size: 1 });
  const works = groupOutputWorks(['.arquivos/aula.data.json', 'aula.srt', 'aula.en.srt', 'aula.pt-en.vtt', 'aula.en.transcript.txt', 'aula.en.legendado.mp4',
    '.arquivos/palestra.data.json', '.arquivos/palestra.en.data.json', 'palestra.en.srt', 'solto.en.srt'].map(file));
  const names = id => works.find(work => work.id === path.join(dir, id))?.artifacts.map(item => item.name).sort();
  assert.deepEqual(names('aula'), ['aula.data.json', 'aula.en.legendado.mp4', 'aula.en.srt', 'aula.en.transcript.txt', 'aula.pt-en.vtt', 'aula.srt']);
  assert.deepEqual(names('palestra'), ['palestra.data.json']);
  assert.deepEqual(names('palestra.en'), ['palestra.en.data.json', 'palestra.en.srt']);
  assert.deepEqual(names('solto.en'), ['solto.en.srt']);
});

test('GI-78: prévia aceita o vídeo traduzido do próprio trabalho', () => {
  const dir = path.join(temp, 'legado');
  mkdirSync(path.join(dir, '.arquivos'), { recursive: true });
  const data = path.join(dir, '.arquivos', 'aula.data.json');
  for (const file of [data, path.join(dir, 'aula.pt-en.legendado.mp4'), path.join(dir, 'outra.en.legendado.mp4')]) writeFileSync(file, '{}');
  assert.equal(isKnownWorkArtifactPath(path.join(dir, 'aula.pt-en.legendado.mp4'), [dir], data), true);
  assert.equal(isKnownWorkArtifactPath(path.join(dir, 'outra.en.legendado.mp4'), [dir], data), false);
});

test('GI-78: o resumo do trabalho informa traduções, arquivos e idioma do texto', async () => {
  const file = path.join(temp, 'b.data.json');
  writeFileSync(file, JSON.stringify({
    segments: [], language: { code: 'pt' }, processing: { effective_options: { asr_translate: true } },
    outputs: { srt: 'C:/a.srt', 'translation.es.srt': 'C:/a.es.srt' },
    translations: [{ language: 'es', source_language: 'en', stale: true, cues: [{ text: 'hola' }, { text: null }] }, null, { language: 'fr' }],
  }));
  const summary = await readOutputSummaryAsync(file);
  assert.deepEqual(summary.translations, [{ language: 'es', source_language: 'en', translated: 1, total: 2, stale: true }]);
  assert.deepEqual(summary.translatedFiles, ['C:/a.es.srt']);
  assert.equal(summary.textLanguage, 'en');
  assert.equal(summary.language, 'pt');
});

test('GI-78: painel não oferece o idioma original nem vídeo para áudio e explica o estado', () => {
  const render = (props, desktop = {}) => renderToStaticMarkup(React.createElement(Desktop.Provider, { value: {
    prefs: defaults, queue: { items: [], running: false, paused: false, activeId: null }, reconciliation: null, task: null, outputDir: '',
    save: async () => {}, error() {}, notify() {}, runTask: async () => ({ ok: true }), reconcileSchedule: async () => ({}), ...desktop,
  } }, React.createElement(TranslateSubtitlesPanel, { dataPath, sourceLanguage: 'pt', hasVideo: false, dirty: false, onDone: async () => {}, ...props })));
  const html = render({ translations: [{ language: 'en', translated: 3, total: 9, stale: false }, { language: 'es', translated: 9, total: 9, stale: true }] });
  assert.doesNotMatch(html, /<option value="pt"/);
  assert.match(html, /<option value="en" selected="">Inglês/);
  assert.doesNotMatch(html, /MP4/);
  assert.match(html, /incompleta, 3 de 9 legendas/);
  assert.match(html, /a transcrição mudou depois desta tradução/);
  assert.match(render({ hasVideo: true }), /Vídeo legendado \(MP4\)/);
  assert.match(render({ dirty: true }), /disabled=""[^>]*>(?:(?!<\/button>).)*Traduzir legendas/);
  assert.match(render({}, { task: { action: 'translate-subtitles', message: '', fraction: 0 } }), /Traduzindo…/);
});
