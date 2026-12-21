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
  entryPoints: [path.join(root, 'src/hardwareCompatibility.ts')],
  outdir: compiledDir,
  bundle: true,
  format: 'esm',
  platform: 'node',
  outExtension: { '.js': '.mjs' },
  logLevel: 'silent',
});

const hw = await import(pathToFileURL(path.join(compiledDir, 'hardwareCompatibility.mjs')).href);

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
    current_warning: 'Excede os 8.0 GB de VRAM detectados.',
    catalog: [
      { model: 'qwen3:4b', size_gb: 2.6, runtime_gb: 3.8, fit: 'Cabe na VRAM', recommended: true, primary_recommended: false, installed: false, summary: '', warning: '' },
      { model: 'qwen3:8b', size_gb: 5.2, runtime_gb: 6.5, fit: 'Cabe na VRAM', recommended: true, primary_recommended: true, installed: true, summary: '', warning: '' },
      { model: 'qwen3:14b', size_gb: 9.3, runtime_gb: 11, fit: 'Misto GPU+RAM', recommended: false, primary_recommended: false, installed: false, summary: '', warning: 'Excede os 8.0 GB de VRAM detectados.' },
    ],
  };

  const fit14 = hw.evaluateOllamaModelFit('qwen3:14b', recs);
  assert.equal(fit14?.fit, 'Misto GPU+RAM');
  assert.match(fit14?.warning || '', /Excede os 8\.0 GB de VRAM/);

  const fit8 = hw.evaluateOllamaModelFit('qwen3:8b', recs);
  assert.equal(fit8?.fit, 'Cabe na VRAM');
  assert.equal(fit8?.warning, '');

  const fitCpu = hw.evaluateOllamaModelFit('qwen3:8b', recs, { cpuOnly: true });
  assert.equal(fitCpu?.fit, 'CPU');

  const customBig = hw.evaluateOllamaModelFit('llama3:32b', recs);
  assert.equal(customBig?.fit, 'Misto GPU+RAM');
  assert.match(customBig?.warning || '', /Excede os 8\.0 GB de VRAM/);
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
