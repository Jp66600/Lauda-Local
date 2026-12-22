import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
const compiledDir = fs.mkdtempSync(path.join(root, 'build', 'hw-compat-test-'));

await esbuild.build({
  entryPoints: [path.join(root, 'src/hardwareCompatibility.ts'), path.join(root, 'src/modelReadiness.ts')],
  outdir: compiledDir,
  bundle: true,
  format: 'esm',
  platform: 'node',
  outExtension: { '.js': '.mjs' },
  logLevel: 'silent',
});

const hw = await import(pathToFileURL(path.join(compiledDir, 'hardwareCompatibility.mjs')).href);
const readiness = await import(pathToFileURL(path.join(compiledDir, 'modelReadiness.mjs')).href);

test.after(() => {
  fs.rmSync(compiledDir, { recursive: true, force: true });
});

const rx580Compat = {
  recommended_model: 'small',
  recommended_reason: 'Equilibrado na CPU agora e com build DirectML disponível (large-v3-turbo).',
  gpu_recommended_model: 'large-v3-turbo',
  gpu_label: 'Radeon RX 580 Series',
  gpu_vendor: 'amd',
  gpu_vram_gb: 8,
  has_cuda: false,
  directml_available: false,
  models: [
    {
      model: 'tiny',
      expected_device: 'cpu',
      engine: 'ctranslate2',
      device_badge: 'Somente CPU',
      gpu_compatible: false,
      directml_capable: true,
      has_onnx_build: true,
      est_ram_gb: 0.5,
      est_vram_gb: 1.3,
      ram_sufficient: true,
      vram_sufficient: true,
      installed: true,
      local_state: 'instalado',
      reason_code: 'directml_not_installed',
      reason: 'Motor DirectML opcional (requirements-amd.txt) não instalado',
    },
    {
      model: 'small',
      expected_device: 'cpu',
      engine: 'ctranslate2',
      device_badge: 'Somente CPU',
      gpu_compatible: false,
      directml_capable: true,
      has_onnx_build: true,
      est_ram_gb: 1.2,
      est_vram_gb: 2,
      ram_sufficient: true,
      vram_sufficient: true,
      installed: true,
      local_state: 'instalado',
      reason_code: 'directml_not_installed',
      reason: 'Motor DirectML opcional (requirements-amd.txt) não instalado',
    },
    {
      model: 'medium',
      expected_device: 'cpu',
      engine: 'ctranslate2',
      device_badge: 'Somente CPU',
      gpu_compatible: false,
      directml_capable: false,
      has_onnx_build: false,
      est_ram_gb: 2.4,
      est_vram_gb: 3.2,
      ram_sufficient: true,
      vram_sufficient: true,
      installed: false,
      local_state: 'download necessário',
      reason_code: 'no_directml_build',
      reason: 'Sem build DirectML para placa AMD/Intel — executará na CPU',
    },
    {
      model: 'large-v3-turbo',
      expected_device: 'directml',
      engine: 'onnx',
      device_badge: 'GPU RX 580',
      gpu_compatible: true,
      directml_capable: true,
      has_onnx_build: true,
      est_ram_gb: 2.2,
      est_vram_gb: 3,
      ram_sufficient: true,
      vram_sufficient: true,
      installed: true,
      local_state: 'instalado',
      reason_code: 'directml_ready',
      reason: 'Acelerado na Radeon RX 580 Series via DirectML',
    },
  ],
};

test('GI-39: banner ASR explica incompatibilidade DirectML e oferece troca em 1 clique', () => {
  const medium = rx580Compat.models.find(m => m.model === 'medium');
  const banner = hw.describeAsrBanner(medium, rx580Compat, { device: 'auto', processing_profile: 'auto' });
  assert.ok(banner?.showBanner);
  assert.match(banner.message, /Sem build DirectML/);
  assert.equal(banner.switchTarget, 'small');
  assert.equal(banner.secondaryTarget, 'large-v3-turbo');
  assert.equal(banner.showLimitsShortcut, true);

  const turbo = rx580Compat.models.find(m => m.model === 'large-v3-turbo');
  assert.equal(hw.describeAsrBanner(turbo, rx580Compat, { device: 'auto', processing_profile: 'auto' }), null);

  // Em Somente CPU explícito, não exibe alerta de incompatibilidade GPU.
  assert.equal(hw.describeAsrBanner(medium, rx580Compat, { device: 'cpu', processing_profile: 'auto' }), null);
});

test('GI-39: avaliação de encaixe Ollama reage ao modelo escolhido e ao modo CPU', () => {
  const recs = {
    recommended_model: 'qwen3:8b',
    gpu_name: 'Radeon RX 580 Series',
    vram_gb: 8,
    ram_gb: 32,
    cpu_only: false,
    endpoint_local: true,
    current_model: 'qwen3:14b',
    current_fit: 'Misto GPU+RAM',
    current_warning: 'Excede os 8,0 GB de VRAM detectados.',
    catalog: [
      { model: 'qwen3:4b', size_gb: 2.6, runtime_gb: 3.8, fit: 'Cabe na VRAM', recommended: true, primary_recommended: false, installed: false, summary: '', warning: '' },
      { model: 'qwen3:8b', size_gb: 5.2, runtime_gb: 6.5, fit: 'Cabe na VRAM', recommended: true, primary_recommended: true, installed: true, summary: '', warning: '' },
      { model: 'qwen3:14b', size_gb: 9.3, runtime_gb: 11, fit: 'Misto GPU+RAM', recommended: false, primary_recommended: false, installed: false, summary: '', warning: 'Excede os 8,0 GB de VRAM detectados.' },
    ],
  };

  const fit14 = hw.evaluateOllamaModelFit('qwen3:14b', recs);
  assert.equal(fit14?.fit, 'Misto GPU+RAM');
  assert.match(fit14?.warning || '', /Excede os 8,0 GB de VRAM/);

  const fit8 = hw.evaluateOllamaModelFit('qwen3:8b', recs);
  assert.equal(fit8?.fit, 'Cabe na VRAM');
  assert.equal(fit8?.warning, '');

  const fitCpu = hw.evaluateOllamaModelFit('qwen3:8b', recs, { cpuOnly: true });
  assert.equal(fitCpu?.fit, 'CPU');

  const customBig = hw.evaluateOllamaModelFit('llama3:32b', recs);
  assert.equal(customBig?.fit, 'Misto GPU+RAM');
  assert.match(customBig?.warning || '', /Excede os 8,0 GB de VRAM/);
});

test('RUN-53: configuração pendente não promete GPU ativa nem sugere uma troca sem motor', () => {
  const pending = { ...rx580Compat.models[0], gpu_state: 'setup_required', gpu_action: 'setup_vulkan',
    device_badge: 'GPU compatível · configurar Vulkan', reason: 'Falta configurar o motor Vulkan.' };
  const banner = hw.describeAsrBanner(pending, rx580Compat, { device: 'auto' });
  assert.equal(banner.tone, 'info');
  assert.equal(banner.secondaryTarget, null);
  assert.equal(banner.switchTarget, null);
  assert.match(hw.asrBadgeClass('cpu', 'setup_required'), /amber/);
  assert.match(hw.asrBadgeClass('vulkan', 'ready'), /emerald/);
  assert.doesNotMatch(hw.asrBadgeClass('cpu', 'cpu_only'), /emerald|amber/);
});

test('RUN-59: transcrição distingue pesos, motor, CPU efetiva e GPU apenas disponível', () => {
  const selected = { ...rx580Compat.models[1], gpu_state: 'ready', device_badge: 'GPU Vulkan disponível' };
  const environment = { ready: true, checks: [{ item: 'Pesos ASR', ok: true, required: true }] };
  assert.equal(readiness.describeTranscriptionReadiness(undefined, environment, {}).state, 'unknown');
  assert.equal(readiness.describeTranscriptionReadiness(selected, undefined, {}).state, 'unknown');
  const ready = readiness.describeTranscriptionReadiness(selected, environment, { device: 'auto' });
  assert.equal(ready.state, 'ready');
  assert.match(ready.device, /^CPU:/);
  assert.doesNotMatch(ready.device, /GPU suportada/);
  assert.equal(readiness.describeTranscriptionReadiness({ ...selected, installed: false }, environment, {}).state, 'download');
  assert.equal(readiness.describeTranscriptionReadiness(selected, { checks: [{ item: 'Pesos ASR', ok: false }] }, {}).state, 'download');
  assert.equal(readiness.describeTranscriptionReadiness(selected, { checks: [{ item: 'Motor ASR', required: true, ok: false }] }, {}).state, 'unavailable');
  assert.equal(readiness.describeTranscriptionReadiness(selected, environment, { device: 'vulkan' }).state, 'incompatible');
  const gpu = { ...selected, expected_device: 'vulkan', engine: 'vulkan' };
  assert.match(readiness.describeTranscriptionReadiness(gpu, environment, { device: 'vulkan' }).device, /GPU suportada.*Vulkan/);
  for (const options of [{ processing_profile: 'cpu_only', device: 'vulkan' }, { device: 'cpu' }]) {
    assert.match(readiness.describeTranscriptionReadiness(gpu, environment, options).device, /^CPU:/);
  }
});

test('RUN-64: resumo claro de hardware e Novo trabalho concordam com Vulkan automático e CPU-only', () => {
  const model = { ...rx580Compat.models[1], expected_device: 'vulkan', engine: 'vulkan', gpu_state: 'ready',
    vulkan_supported: true, vulkan_installed: true };
  const compat = { ...rx580Compat, vulkan_available: true, models: [model] };
  assert.match(hw.describeHardwareAcceleration(compat).label, /Vulkan disponível.*pesos instalados/);
  assert.doesNotMatch(JSON.stringify(hw.describeHardwareAcceleration(compat)), /onnxruntime|CUDA indisponível|DirectML indisponível/);
  assert.match(hw.describeHardwareAcceleration({ ...compat, models: [{ ...model, vulkan_installed: false }] }).label, /faltam pesos/);
  assert.match(hw.describeHardwareAcceleration({ ...compat, vulkan_available: false }).label, /preparar motor/);
  assert.match(hw.describeHardwareAcceleration({ ...compat, has_cuda: true, gpu_vendor: 'nvidia' }).label, /CUDA disponível/);
  assert.match(hw.describeHardwareAcceleration({ ...compat, gpu_vendor: null, has_cuda: false }).label, /CPU/);
  const environment = { checks: [{ item: 'Pesos ASR', ok: true, required: true }] };
  assert.match(readiness.describeTranscriptionReadiness(model, environment, { device: 'auto' }).device, /Vulkan/);
  assert.match(readiness.describeTranscriptionReadiness(model, environment, { device: 'auto', processing_profile: 'cpu_only' }).device, /^CPU:/);
  assert.equal(hw.describeAsrBanner({ ...model, gpu_compatible: true, reason_code: 'vulkan_ready' }, compat, { device: 'auto' }), null);
});

test('RUN-59: serviço fechado com início automático não equivale a modelo instalado', () => {
  const stopped = { status_code: 'service_stopped', available: false, can_start_local: true, models: ['qwen3:8b'], endpoint: { local: true } };
  const missing = readiness.describeTextModelReadiness('qwen3:14b', stopped, { ollama_fallback_model: 'qwen3:8b' });
  assert.equal(missing.state, 'download');
  assert.match(missing.message, /14b não está instalado.*reserva instalada qwen3:8b/);
  assert.equal(readiness.describeTextModelReadiness('qwen3:8b', stopped, {}).state, 'ready');
  assert.doesNotMatch(readiness.describeTextModelReadiness('qwen3:14b', stopped, { ollama_fallback_model: 'qwen3:8b', ollama_allow_fallback: false }).message, /reserva instalada/);
  for (const status_code of ['not_installed', 'api_error', 'timeout', 'unreachable_external', 'invalid_endpoint']) {
    const status = readiness.describeTextModelReadiness('qwen3:8b', { ...stopped, can_start_local: false, status_code }, {});
    assert.equal(status.state, 'unavailable');
    assert.equal(status.label, 'Serviço indisponível');
    assert.doesNotMatch(status.message, /127\.0\.0\.1|WinError|urlopen/);
  }
  assert.equal(readiness.describeTextModelReadiness('qwen3:8b', { ...stopped, can_start_local: false }, {}).state, 'unavailable');
  assert.equal(readiness.describeTextModelReadiness('qwen3:8b', { available: true }, {}).state, 'unknown');
  assert.equal(readiness.describeTextModelReadiness('qwen3:8b', null, {}).state, 'unknown');
});

test('RUN-59: estimativa de VRAM não comprova aceleração e servidor externo não herda a GPU local', () => {
  const diagnosis = { available: true, models: ['qwen3:8b'], endpoint: { local: true } };
  const describe = (diag = diagnosis, options = {}) => readiness.describeTextModelReadiness('qwen3:8b', diag, options);
  assert.match(describe().device, /conforme suporte.*confirmado/);
  assert.doesNotMatch(describe().device, /GPU suportada|Usando sua placa/);
  assert.match(describe(diagnosis, { ollama_device: 'cpu' }).device, /^CPU:/);
  assert.match(describe({ ...diagnosis, loaded: [{ model: 'qwen3:8b', device: 'gpu' }] }).device, /^GPU:/);
  assert.match(describe({ ...diagnosis, loaded: [{ model: 'qwen3:8b', device: 'misto' }] }).device, /^GPU e CPU:/);
  assert.match(describe({ ...diagnosis, loaded: [{ model: 'qwen3:8b', device: 'cpu' }] }).device, /^CPU:/);
  assert.match(describe({ ...diagnosis, loaded: [{ model: 'other', device: 'gpu' }] }).device, /^Automático:/);
  assert.match(describe({ ...diagnosis, endpoint: { local: false } }, { processing_profile: 'cpu_only' }).device, /^Processamento no servidor/);
});

test('RUN-59: resolução acompanha o backend sem aceitar outra tag para o modelo preferido', () => {
  assert.equal(readiness.resolveTextModel('qwen3:14b', ['qwen3:8b']), undefined);
  assert.equal(readiness.resolveTextModel('qwen3', ['qwen3:8b']), 'qwen3:8b');
  assert.equal(readiness.resolveTextModel('qwen3', ['qwen3:8b', 'qwen3:latest']), 'qwen3:latest');
  assert.equal(readiness.resolveTextModel('org/qwen3', ['qwen3:latest']), undefined);
  assert.equal(readiness.resolveTextModel('qwen3:latest', ['qwen3']), undefined);
  const status = readiness.describeTextModelReadiness('qwen3', { available: true, models: ['qwen3:8b'] }, {});
  assert.equal(status.state, 'ready');
  assert.match(status.message, /qwen3:8b/);
});

test('Simples explica cada pendência obrigatória sem jargão nem repetição', () => {
  const failed = (item, extra = {}) => ({ item, ok: false, required: true, fix: 'Configure LAUDA_FFMPEG no .env.', ...extra });
  const messages = readiness.describePending({ ready: false, checks: [failed('ffmpeg/ffprobe'), failed('Diarização'), failed('speechbrain'), failed('Ollama', { required: false }), failed('Item novo', { fix: 'Faça X.' })] });
  assert.equal(messages.length, 3);
  assert.match(messages[0], /áudio e vídeo \(FFmpeg\)/);
  assert.doesNotMatch(messages.join(' '), /LAUDA_|\.env|PATH/);
  assert.equal(messages[2], 'Item novo: Faça X.');
  assert.deepEqual(readiness.describePending(undefined), []);
});

test('Status dos modelos só é descartado quando a seleção de modelo ou motor muda', () => {
  const base = { model: 'small', device: 'auto', ollama_model: 'qwen3:8b', visual: false, output_dir: 'a' };
  const key = readiness.modelSelectionKey(base);
  assert.equal(readiness.modelSelectionKey({ ...base, visual: true, output_dir: 'b', summarize: true }), key);
  for (const change of [{ model: 'medium' }, { device: 'cpu' }, { ollama_model: 'qwen3:14b' }, { processing_profile: 'cpu_only' }]) {
    assert.notEqual(readiness.modelSelectionKey({ ...base, ...change }), key);
  }
});
