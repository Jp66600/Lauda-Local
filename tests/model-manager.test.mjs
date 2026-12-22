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
    path.join(root, 'src/uiMode.ts'),
    path.join(root, 'src/App.tsx'),
    path.join(root, 'src/components/ModelsManagerPanel.tsx'),
    path.join(root, 'src/components/TextModelWeightNotice.tsx'),
    path.join(root, 'src/pages/SettingsPage.tsx'),
    path.join(root, 'src/pages/JobPage.tsx'),
    path.join(root, 'src/pages/LimitsPage.tsx'),
    path.join(root, 'src/components/OllamaServiceStatus.tsx'),
    path.join(root, 'src/components/OllamaDiagnosis.tsx'),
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

const { hasAdvancedCustomization } = await import(pathToFileURL(path.join(compiledDir, 'uiMode.mjs')).href);
const { Desktop, defaults } = await import(pathToFileURL(path.join(compiledDir, 'desktop.mjs')).href);
const { ModelsManagerPanel } = await import(pathToFileURL(path.join(compiledDir, 'components/ModelsManagerPanel.mjs')).href);
const { TextModelWeightNotice } = await import(pathToFileURL(path.join(compiledDir, 'components/TextModelWeightNotice.mjs')).href);
const { SettingsPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/SettingsPage.mjs')).href);
const { JobPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/JobPage.mjs')).href);
const { LimitsPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/LimitsPage.mjs')).href);
const { OllamaServiceStatus } = await import(pathToFileURL(path.join(compiledDir, 'components/OllamaServiceStatus.mjs')).href);
const { OllamaDiagnosis } = await import(pathToFileURL(path.join(compiledDir, 'components/OllamaDiagnosis.mjs')).href);

test.after(() => {
  fs.rmSync(compiledDir, { recursive: true, force: true });
});

function renderWithDesktop(element, overrides = {}) {
  const ctx = {
    prefs: { ...defaults, ui_mode: 'advanced', options: { ...defaults.options, output_dir: path.resolve('saida') } },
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

  const simplePanelHtml = renderWithDesktop(
    React.createElement(ModelsManagerPanel, {
      downloadLimits: { max_mb_per_sec: 0, min_free_gb: 1, max_retries: 2 },
      onChangeDownloadLimits: () => {},
    }),
    { prefs: { ...defaults, ui_mode: 'simple' } },
  );
  assert.match(simplePanelHtml, /Preferências de download/);
  assert.match(simplePanelHtml, /Banda: Ilimitada · Reserva mínima: 1 GB/);
  assert.doesNotMatch(simplePanelHtml, /HTTP Range|Tentativas automáticas em falha/);
  assert.ok(
    simplePanelHtml.indexOf('Modelos locais e armazenamento') < simplePanelHtml.indexOf('Preferências de download'),
    'catálogo de modelos deve aparecer antes das preferências de download',
  );
  assert.ok(
    panelHtml.indexOf('Modelos locais e armazenamento') < panelHtml.indexOf('Limitação e tratamento de downloads'),
    'no modo avançado o catálogo também deve vir antes da seção secundária de limitação',
  );
  assert.match(panelHtml, /Banda: 10 MB\/s · Reserva mínima: 2 GB · Retentativas: 2/);
  assert.match(panelHtml, /aria-label="Abrir pasta dos modelos"/);
  assert.doesNotMatch(panelHtml, /<summary\b[^>]*>[\s\S]*?<h[1-6]\b/);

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

test('GI-62 (RUN-58): estado humano oculta detalhes internos na visão normal e reserva detalhe técnico para falhas/avançado', () => {
  const errorStatuses = new Set(['unreachable_external', 'timeout', 'invalid_endpoint', 'api_error']);
  for (const status of ['not_installed', 'service_stopped', 'unreachable_external', 'ready', 'timeout', 'invalid_endpoint', 'api_error']) {
    const diagnosis = {
      status_code: status, user_message: 'Mensagem humana de estado.',
      can_start_local: status === 'service_stopped', technical_detail: '[WinError 10061] conexão recusada',
    };
    const html = renderWithDesktop(React.createElement(OllamaServiceStatus, { diagnosis, onRefresh: async () => {}, onEditDestination: () => {} }));
    assert.match(html, /role="status">Mensagem humana de estado/);
    assert.equal(html.includes('Ver detalhe técnico'), errorStatuses.has(status));
    assert.equal(html.includes('Iniciar Ollama agora'), false);
    assert.equal(html.includes('Instalar Ollama (site oficial)'), status === 'not_installed');
    assert.match(html, /Verificar novamente/);
    assert.equal(html.includes('Editar Destino do Ollama'), errorStatuses.has(status));
  }

  const stoppedDiagHtml = renderWithDesktop(React.createElement(OllamaDiagnosis, {
    available: false,
    diagnosis: {
      status_code: 'service_stopped',
      can_start_local: true,
      user_message: 'Ollama instalado e pronto.',
      endpoint: { host: 'http://127.0.0.1:11434', local: true },
      selected_models: [{ role: 'preferido', requested: 'qwen3:14b', state: 'não verificável', readiness: 'não testada' }],
    },
  }));
  assert.match(stoppedDiagHtml, /Pronto \(automático\)/);
  assert.doesNotMatch(stoppedDiagHtml, /Diagnóstico do destino salvo|Iniciar Ollama agora|qwen3:14b não verificável/);
  // Endpoint fica recolhido dentro de <details> e fora da visão normal principal.
  assert.match(stoppedDiagHtml, /<details[^>]*><summary[^>]*>Detalhes técnicos e diagnóstico<\/summary>[\s\S]*http:\/\/127\.0\.0\.1:11434/);

  const settingsHtml = renderWithDesktop(React.createElement(SettingsPage, { onDirtyChange: () => {} }));
  const beforeAdvanced = settingsHtml.split('Parâmetros avançados de timeout / contexto / reserva')[0];
  assert.doesNotMatch(beforeAdvanced, /OLLAMA_HOST|127\.0\.0\.1:11434|não é reiniciado/);
  assert.match(settingsHtml, /Destino do Ollama/);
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

test('RUN-60: contratos aceitam somente os dois modos e a preferência não modifica opções', () => {
  assert.equal(defaults.ui_mode, 'simple');
  const legacy = { theme: 'escuro', options: { device: 'cpu', beam_size: 9, ollama_num_ctx: 8192 }, limits: defaults.limits };
  for (const mode of ['simple', 'advanced', 'simple']) {
    const parsed = parsePreferences({ ui_mode: mode });
    const merged = mergePrefs(legacy, parsed);
    assert.equal(merged.ui_mode, mode);
    assert.deepEqual(merged.options, legacy.options);
  }
  for (const ui_mode of ['', 'invalid', null, 1, true, [], {}]) assert.throws(() => parsePreferences({ ui_mode }));
  assert.doesNotThrow(() => parsePreferences(legacy, { allowLegacyDiskKeys: true }));
});

test('RUN-60: Simples mantém as escolhas essenciais e Avançada expõe os controles técnicos', () => {
  for (const ui_mode of ['simple', 'advanced']) {
    const overrides = { prefs: { ...defaults, ui_mode } };
    const job = renderWithDesktop(React.createElement(JobPage), overrides);
    for (const text of ['Selecionar arquivos', 'O que você quer fazer?', 'Qualidade da transcrição', 'Identificar quem fala', 'Processar seleção']) assert.ok(job.includes(text), text);
    for (const text of ['Dispositivo da transcrição', 'Precisão numérica', 'Beam size', 'Segunda passada seletiva', 'Limiar ECAPA']) assert.equal(job.includes(text), ui_mode === 'advanced', text);
    const settings = renderWithDesktop(React.createElement(SettingsPage, { onDirtyChange: () => {} }), overrides);
    assert.match(settings, /aria-label="Modo de visualização"/);
    for (const text of ['Destino do Ollama', 'OLLAMA_HOST', 'Modelo de reserva', 'Raciocínio do resumo', 'Contexto (tokens', 'Perfil de processamento']) assert.equal(settings.includes(text), ui_mode === 'advanced', text);
    const limits = renderWithDesktop(React.createElement(LimitsPage), overrides);
    assert.equal(limits.includes('Threads por motor'), ui_mode === 'advanced');
    const panel = renderWithDesktop(React.createElement(ModelsManagerPanel, { downloadLimits: defaults.download_limits, onChangeDownloadLimits: () => {} }), overrides);
    assert.equal(panel.includes('Tentativas automáticas em falha'), ui_mode === 'advanced');
    assert.match(panel, /Modelos locais e armazenamento/);
  }
});

test('RUN-60: personalização ativa tem aviso e falhas no modo simples não expõem diagnóstico técnico', () => {
  assert.equal(hasAdvancedCustomization(defaults.options), false);
  assert.equal(hasAdvancedCustomization({ beam_size: 9 }), true);
  // CPU é oferecida e reversível no Simples; Vulkan continua sendo escolha avançada.
  assert.equal(hasAdvancedCustomization({ device: 'cpu' }), false);
  assert.equal(hasAdvancedCustomization({ device: 'vulkan' }), true);
  assert.equal(hasAdvancedCustomization({ ollama_host: 'http://server.example' }), true);
  const prefs = { ...defaults, ui_mode: 'simple', options: { ...defaults.options, beam_size: 9 } };
  const settings = renderWithDesktop(React.createElement(SettingsPage, { onDirtyChange: () => {} }), { prefs });
  assert.match(settings, /Personalizações avançadas continuam ativas[\s\S]*Revisar na visualização Avançada/);
  assert.doesNotMatch(settings, /Beam size|OLLAMA_HOST/);
  for (const status_code of ['ready', 'service_stopped', 'timeout', 'not_installed']) {
    const html = renderWithDesktop(React.createElement(OllamaServiceStatus, {
      diagnosis: { status_code, user_message: 'Mensagem humana.', can_start_local: true, technical_detail: 'HTTP 127.0.0.1:11434' },
      showAdvancedControls: true, onEditDestination: () => {}, onRefresh: async () => {},
    }), { prefs });
    assert.doesNotMatch(html, /127\.0\.0\.1|HTTP|Ver detalhe técnico|Iniciar Ollama agora|Editar Destino/);
    if (['ready', 'service_stopped'].includes(status_code)) assert.equal(html, '');
    else assert.match(html, /Mensagem humana/);
  }
});

test('Simples avisa em linguagem comum quando o modelo de texto é pesado e oferece o recomendado', () => {
  const recommendations = { recommended_model: 'qwen3:8b', catalog: [{ model: 'qwen3:8b', size_gb: 5.2 }, { model: 'qwen3:14b', size_gb: 9.3 }] };
  const notice = (model, warning, sizeGb) => renderWithDesktop(React.createElement(TextModelWeightNotice, { model, fit: { fit: 'Misto GPU+RAM', warning, sizeGb, runtimeGb: 11 }, recommendations, onUseRecommended: () => {} }));
  const heavy = notice('qwen3:14b', 'Excede os 8,0 GB de VRAM', 9.3);
  assert.match(heavy, /qwen3:14b é pesado para este computador \(~9,3 GB\)/);
  assert.match(heavy, /Recomendado: qwen3:8b \(~5,2 GB\)/);
  assert.match(heavy, /<button[^>]*>Usar qwen3:8b<\/button>/);
  assert.doesNotMatch(heavy, /VRAM/);
  assert.equal(notice('qwen3:8b', '', 5.2), '');
  assert.doesNotMatch(notice('qwen3:8b', 'Excede', 5.2), /<button/);
});
