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
const compiledDir = fs.mkdtempSync(path.join(root, 'build', 'global-search-test-'));

await esbuild.build({
  entryPoints: [
    path.join(root, 'src/components/GlobalSearchModal.tsx'),
    path.join(root, 'src/components/Header.tsx'),
    path.join(root, 'src/pages/ResultsPage.tsx'),
    path.join(root, 'src/pages/SettingsPage.tsx'),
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

const validation = await import(pathToFileURL(path.join(root, 'dist/electron/validation.js')).href);
const { GlobalSearchModal, formatSearchClock } = await import(
  pathToFileURL(path.join(compiledDir, 'components/GlobalSearchModal.mjs')).href
);
const { Header } = await import(pathToFileURL(path.join(compiledDir, 'components/Header.mjs')).href);
const { ResultsPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/ResultsPage.mjs')).href);
const { SettingsPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/SettingsPage.mjs')).href);
const { Desktop, defaults } = await import(pathToFileURL(path.join(compiledDir, 'desktop.mjs')).href);

test.after(() => {
  fs.rmSync(compiledDir, { recursive: true, force: true });
});

function renderWithDesktop(element) {
  const ctx = {
    prefs: { ...defaults, ui_mode: 'advanced', options: { ...defaults.options, output_dir: path.resolve('saida'), ollama_topic_model: 'qwen3:0.6b' } },
    queue: { items: [], running: false, paused: false, activeId: null, schedule: null, controlState: 'idle', controlMessage: null, stopped: false },
    reconciliation: null,
    task: null,
    outputDir: path.resolve('saida'),
    save: async () => {},
    error: () => {},
    notify: () => {},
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
    openGlobalSearch: () => {},
  };
  return renderToStaticMarkup(React.createElement(Desktop.Provider, { value: ctx }, element));
}

test('GI-48: contratos IPC de busca global, mapa temático e modelo dedicado', () => {
  const validSearch = validation.parseGlobalSearchRequest({
    query: 'orçamento',
    project_id: 'proj-1',
    speaker: 'Ana',
    date_from: '2026-12-01',
    date_to: '2026-12-18',
    limit: 50,
    refresh: true,
  });
  assert.equal(validSearch.query, 'orçamento');
  assert.equal(validSearch.date_from, '2026-12-01');

  assert.throws(() => validation.parseGlobalSearchRequest({ date_from: '18/12/2026' }), /Data inválida/);
  assert.throws(() => validation.parseGlobalSearchRequest({ limit: 500 }), /Limite de busca/);
  assert.throws(() => validation.parseGlobalSearchRequest({ unknown: 1 }), /Campo desconhecido/);

  const validFilter = validation.parseTopicMapFilter({ project_id: 'proj-1', query: 'dashfull' });
  assert.equal(validFilter.query, 'dashfull');
  assert.throws(() => validation.parseTopicMapFilter({ bad: true }), /Campo desconhecido/);

  const validTask = validation.parseTaskPayload('map-topics', {
    topic_model: 'qwen3:0.6b',
    force: false,
    output_dir: path.resolve('saida'),
  });
  assert.equal(validTask.action, 'map-topics');
  assert.equal(validTask.payload.topic_model, 'qwen3:0.6b');

  assert.throws(() => validation.parseTaskPayload('map-topics', { topic_model: 'um dois' }), /inválido/);
  assert.throws(() => validation.parseOptions({ ollama_topic_model: 'modelo invalido' }, true), /ollama_topic_model/);
  assert.equal(validation.parseOptions({ ollama_topic_model: 'qwen3:0.6b' }, true).ollama_topic_model, 'qwen3:0.6b');
});

test('GI-48: renderização acessível do GlobalSearchModal, Header, ResultsPage e SettingsPage', () => {
  assert.equal(formatSearchClock(125), '02:05');
  assert.equal(formatSearchClock(3665), '01:01:05');

  const modalSearchHtml = renderWithDesktop(
    React.createElement(GlobalSearchModal, {
      open: false,
      initialTab: 'search',
      onClose: () => {},
      onSelectResult: () => {},
    }),
  );
  assert.match(modalSearchHtml, /Busca global e Mapa de Assuntos/);
  assert.match(modalSearchHtml, /Pesquisar em todas as transcrições/);
  assert.match(modalSearchHtml, /Filtrar busca por projeto/);
  assert.match(modalSearchHtml, /Filtrar busca por falante/);
  assert.match(modalSearchHtml, /Data inicial/);
  assert.match(modalSearchHtml, /Data final/);
  assert.match(modalSearchHtml, /Onde foi falado de quê/);

  const modalTopicsHtml = renderWithDesktop(
    React.createElement(GlobalSearchModal, {
      open: false,
      initialTab: 'topics',
      onClose: () => {},
      onSelectResult: () => {},
    }),
  );
  assert.match(modalTopicsHtml, /Modelo de texto dedicado/);
  assert.match(modalTopicsHtml, /Gerar \/ Atualizar mapa/);

  const headerHtml = renderWithDesktop(
    React.createElement(Header, {
      darkMode: false,
      onToggleTheme: () => {},
      title: 'Resultados',
      onOpenGlobalSearch: () => {},
    }),
  );
  assert.match(headerHtml, /Ctrl\+K/);

  const resultsHtml = renderWithDesktop(React.createElement(ResultsPage));
  assert.match(resultsHtml, /Busca global \(Ctrl\+K\)/);
  assert.match(resultsHtml, /Mapa de assuntos/);

  const settingsHtml = renderWithDesktop(React.createElement(SettingsPage, { onDirtyChange: () => {} }));
  assert.match(settingsHtml, /Modelo de texto dedicado \(Mapa de Assuntos\)/);
});
