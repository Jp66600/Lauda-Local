import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseInfoResult, parsePreferences, parseTaskEvent, parseTaskPayload } from '../dist/electron/validation.js';
import { mergePrefs } from '../dist/electron/storage.js';

test('RUN-53: IPC aceita Vulkan e só os pesos GGML integrados, sem caminhos de execução', () => {
  assert.equal(parseTaskPayload('install-model', { kind: 'asr-vulkan', model: 'medium' }).payload.kind, 'asr-vulkan');
  assert.throws(() => parseTaskPayload('install-model', { kind: 'asr-vulkan', model: '../../motor.exe' }));
  assert.throws(() => parseTaskPayload('install-model', { kind: 'asr-vulkan', model: 'base' }));
  assert.throws(() => parseTaskPayload('install-model', { kind: 'asr-vulkan', model: 'small', command: 'arbitrary.exe' }));
  assert.equal(parsePreferences({ options: { device: 'vulkan' } }).options.device, 'vulkan');
});

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
const compiledDir = fs.mkdtempSync(path.join(root, 'build', 'model-manager-test-'));

await esbuild.build({
  entryPoints: [
    path.join(root, 'src/desktop.tsx'),
    path.join(root, 'src/App.tsx'),
    path.join(root, 'src/components/ModelsManagerPanel.tsx'),
    path.join(root, 'src/pages/SettingsPage.tsx'),
    path.join(root, 'src/pages/JobPage.tsx'),
    path.join(root, 'src/pages/LimitsPage.tsx'),
    path.join(root, 'src/components/OllamaServiceStatus.tsx'),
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

const { Desktop, defaults } = await import(pathToFileURL(path.join(compiledDir, 'desktop.mjs')).href);
const { ModelsManagerPanel } = await import(pathToFileURL(path.join(compiledDir, 'components/ModelsManagerPanel.mjs')).href);
const { SettingsPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/SettingsPage.mjs')).href);
const { JobPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/JobPage.mjs')).href);
const { LimitsPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/LimitsPage.mjs')).href);
const { OllamaServiceStatus } = await import(pathToFileURL(path.join(compiledDir, 'components/OllamaServiceStatus.mjs')).href);

test.after(() => {
  fs.rmSync(compiledDir, { recursive: true, force: true });
});

function renderWithDesktop(element, overrides = {}) {
  const ctx = {
    prefs: { ...defaults, options: { ...defaults.options, output_dir: path.resolve('saida') } },
    queue: { items: [], running: false, paused: false, activeId: null, schedule: null },
    reconciliation: null,
    task: null,
    outputDir: path.resolve('saida'),
    save: async () => {},
    error: () => {},
    notify: () => {},
    runTask: async () => ({ ok: true }),
    reconcileSchedule: async () => ({ status: 'ok', message: '', orphanTasks: [], checkedAt: new Date(0).toISOString(), canRepair: false, canKeepInApp: false, canRemoveTasks: false }),
    navigate: () => {},
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(Desktop.Provider, { value: ctx }, element));
}

test('IPC valida download_limits, install-model, uninstall-model, progresso de download e catálogo', () => {
  const prefs = parsePreferences({
    download_limits: { max_mb_per_sec: 12.5, min_free_gb: 2, max_retries: 3 },
  });
  assert.deepEqual(prefs.download_limits, { max_mb_per_sec: 12.5, min_free_gb: 2, max_retries: 3 });

  const merged = mergePrefs(
    { download_limits: { max_mb_per_sec: 0, min_free_gb: 1, max_retries: 2 }, options: {}, limits: {} },
    { download_limits: { max_mb_per_sec: 5 } },
  );
  assert.deepEqual(merged.download_limits, { max_mb_per_sec: 5, min_free_gb: 1, max_retries: 2 });

  for (const bad of [
    { download_limits: { max_mb_per_sec: -1 } },
    { download_limits: { min_free_gb: 2000 } },
    { download_limits: { max_retries: 1.5 } },
    { download_limits: { unknown: 1 } },
  ]) {
    assert.throws(() => parsePreferences(bad));
  }

  assert.deepEqual(
    parseTaskPayload('install-model', {
      kind: 'asr-ctranslate2',
      model: 'small',
      download_limits: { max_mb_per_sec: 4, min_free_gb: 1, max_retries: 2 },
    }),
    {
      action: 'install-model',
      payload: {
        kind: 'asr-ctranslate2',
        model: 'small',
        download_limits: { max_mb_per_sec: 4, min_free_gb: 1, max_retries: 2 },
      },
    },
  );
  assert.deepEqual(
    parseTaskPayload('uninstall-model', { kind: 'ollama', model: 'qwen3:8b' }),
    { action: 'uninstall-model', payload: { kind: 'ollama', model: 'qwen3:8b' } },
  );

  for (const [action, payload] of [
    ['install-model', { kind: 'unknown', model: 'small' }],
    ['install-model', { kind: 'asr-onnx', model: 'medium' }],
    ['install-model', { kind: 'diarize-ecapa', model: 'pyannote' }],
    ['uninstall-model', { kind: 'asr-ctranslate2', model: 'small', download_limits: { max_mb_per_sec: 1 } }],
  ]) {
    assert.throws(() => parseTaskPayload(action, payload));
  }

  const progressEvent = parseTaskEvent({
    t: 'task-progress',
    fraction: 0.5,
    message: 'Baixando Whisper small',
    downloaded_bytes: 250_000_000,
    total_bytes: 500_000_000,
    speed_bps: 5_000_000,
    eta_seconds: 50,
    indeterminate: false,
  });
  assert.equal(progressEvent.speed_bps, 5_000_000);
  assert.throws(() => parseTaskEvent({ t: 'task-progress', fraction: 0.5, downloaded_bytes: -5 }));

  const catalog = parseInfoResult('model-catalog', {
    models_dir: path.resolve('models'),
    offline: false,
    disk: { free_bytes: 1000, total_bytes: 2000, used_bytes: 100 },
    asr: [],
    diarization: [],
    ollama: { available: false, host: 'http://127.0.0.1:11434', local: true, reason: '', installed_models: [] },
  });
  assert.equal(catalog.offline, false);
});

test('ModelsManagerPanel e SettingsPage renderizam controles de limite de download e gerenciamento de modelos com acessibilidade', () => {
  const panelHtml = renderWithDesktop(
    React.createElement(ModelsManagerPanel, {
      downloadLimits: { max_mb_per_sec: 10, min_free_gb: 2, max_retries: 2 },
      onChangeDownloadLimits: () => {},
    }),
  );
  assert.match(panelHtml, /Limitação e tratamento de downloads/);
  assert.match(panelHtml, /aria-label="Limite de velocidade de download \(MB\/s\)"/);
  assert.match(panelHtml, /aria-label="Espaço livre mínimo reservado \(GB\)"/);
  assert.match(panelHtml, /aria-label="Tentativas automáticas em falha de download"/);
  assert.match(panelHtml, /Ilimitado/);
  assert.match(panelHtml, /10 MB\/s/);
  assert.doesNotMatch(panelHtml, /<label\b[^>]*>(?:(?!<\/label>)[\s\S])*?<button/);

  const settingsHtml = renderWithDesktop(React.createElement(SettingsPage));
  assert.match(settingsHtml, /Modelos e Downloads/);

  const jobHtml = renderWithDesktop(React.createElement(JobPage));
  assert.match(jobHtml, /Gerenciar modelos/);

  const limitsHtml = renderWithDesktop(React.createElement(LimitsPage));
  assert.match(limitsHtml, /Quanto da máquina o Lauda pode usar/);
});

test('RUN-51: iniciar Ollama aceita apenas ação explícita sem caminho, endpoint ou comando do renderer', () => {
  assert.deepEqual(parseTaskPayload('start-ollama', {}), { action: 'start-ollama', payload: {} });
  for (const bad of [{ binary_path: 'evil.exe' }, { command: 'ollama serve' }, { options: { ollama_host: 'http://server.example' } }]) {
    assert.throws(() => parseTaskPayload('start-ollama', bad));
  }
});

test('RUN-51: estado humano, instalação e detalhe técnico recolhido são compartilhados pelas duas telas', () => {
  for (const status of ['not_installed', 'service_stopped', 'unreachable_external', 'ready', 'timeout', 'invalid_endpoint', 'api_error']) {
    const diagnosis = {
      status_code: status, user_message: 'Mensagem humana de estado.',
      can_start_local: status === 'service_stopped', technical_detail: '[WinError 10061] conexão recusada',
    };
    const html = renderWithDesktop(React.createElement(OllamaServiceStatus, { diagnosis, onRefresh: async () => {}, onEditDestination: () => {} }));
    assert.match(html, /role="status">Mensagem humana de estado/);
    assert.match(html, /<details><summary[^>]*>Ver detalhe técnico<\/summary><pre/);
    assert.equal(html.includes('Iniciar Ollama agora'), status === 'service_stopped');
    assert.equal(html.includes('Instalar Ollama (site oficial)'), status === 'not_installed');
    assert.match(html, /Verificar novamente/);
    assert.match(html, /Editar Destino do Ollama/);
  }
});

test('RUN-51: catálogo valida estados de serviço e impede inicialização externa inconsistente', () => {
  const catalog = { models_dir: path.resolve('models'), asr: [], diarization: [], ollama: {
    local: true, available: false, status_code: 'service_stopped', binary_found: true,
    binary_path: path.resolve('ollama.exe'), can_start_local: true, user_message: 'Ollama parado.', technical_detail: '',
  } };
  assert.equal(parseInfoResult('model-catalog', catalog).ollama.can_start_local, true);
  for (const bad of [{ local: false }, { binary_found: false }, { binary_path: null }, { available: true }, { status_code: 'unknown' }, { can_start_local: 'true' }]) {
    assert.throws(() => parseInfoResult('model-catalog', { ...catalog, ollama: { ...catalog.ollama, ...bad } }));
  }
});
