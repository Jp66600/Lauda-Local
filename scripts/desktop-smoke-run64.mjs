import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function makeRun64Profile({
  gpuLabel,
  gpuVendor,
  hasCuda = false,
  vulkanAvailable = false,
  vulkanInstalled = false,
  vulkanReady = false,
  directmlReason = "este onnxruntime foi instalado sem DirectML (pacote 'onnxruntime' em vez de 'onnxruntime-directml').",
}) {
  const modelsOrder = ['tiny', 'base', 'small', 'medium', 'large-v3-turbo', 'large-v3', 'distil-large-v3'];
  const ramGb = { tiny: 0.5, base: 0.7, small: 1.2, medium: 2.4, 'large-v3-turbo': 2.2, 'large-v3': 3.6, 'distil-large-v3': 2.2 };
  const vulkanVram = { tiny: 0.8, small: 1.5, medium: 3.0, 'large-v3-turbo': 3.0, 'large-v3': 4.5 };
  const models = modelsOrder.map(model => {
    const vulkanSupported = Boolean(gpuLabel) && Object.hasOwn(vulkanVram, model);
    if (hasCuda) {
      return {
        model,
        expected_device: 'cuda',
        engine: 'ctranslate2',
        device_badge: 'GPU CUDA',
        gpu_compatible: true,
        directml_capable: false,
        has_onnx_build: model !== 'medium' && model !== 'large-v3' && model !== 'distil-large-v3',
        est_ram_gb: ramGb[model],
        est_vram_gb: Math.round((ramGb[model] + 0.8) * 10) / 10,
        ram_sufficient: true,
        vram_sufficient: true,
        installed: true,
        local_state: 'instalado',
        reason_code: 'cuda_ready',
        reason: `Acelerado na ${gpuLabel} via CUDA`,
        gpu_state: 'ready',
        gpu_action: '',
        vulkan_supported: false,
        vulkan_installed: false,
        vulkan_vram_gb: null,
      };
    }
    if (gpuVendor === 'amd' || gpuVendor === 'intel') {
      const readyForModel = vulkanReady && vulkanSupported;
      return {
        model,
        expected_device: readyForModel ? 'vulkan' : 'cpu',
        engine: readyForModel ? 'vulkan' : 'ctranslate2',
        device_badge: readyForModel
          ? 'GPU RX 580 · Vulkan'
          : !vulkanAvailable
            ? 'GPU compatível · configurar Vulkan'
            : 'GPU compatível · baixar GGML',
        gpu_compatible: readyForModel,
        directml_capable: model === 'tiny' || model === 'base' || model === 'small' || model === 'large-v3-turbo',
        has_onnx_build: model === 'tiny' || model === 'base' || model === 'small' || model === 'large-v3-turbo',
        est_ram_gb: ramGb[model],
        est_vram_gb: vulkanSupported ? vulkanVram[model] : Math.round((ramGb[model] + 0.8) * 10) / 10,
        ram_sufficient: true,
        vram_sufficient: true,
        installed: true,
        local_state: 'instalado',
        reason_code: readyForModel ? 'vulkan_ready' : !vulkanAvailable ? 'vulkan_runtime_missing' : 'vulkan_weights_missing',
        reason: readyForModel
          ? `Transcrição na ${gpuLabel} via Vulkan; backend verificado durante a inferência.`
          : !vulkanAvailable
            ? 'Falta configurar o motor whisper.cpp Vulkan. Abra o guia de aceleração; os pesos são baixados separadamente.'
            : 'Motor Vulkan configurado; faltam os pesos GGML deste modelo. Baixe-os explicitamente em Modelos e Downloads.',
        gpu_state: readyForModel ? 'ready' : vulkanSupported ? 'setup_required' : 'cpu_only',
        gpu_action: readyForModel ? '' : !vulkanAvailable ? 'setup_vulkan' : 'download_vulkan',
        vulkan_supported: vulkanSupported,
        vulkan_installed: vulkanInstalled && vulkanSupported,
        vulkan_vram_gb: vulkanVram[model] ?? null,
      };
    }
    return {
      model,
      expected_device: 'cpu',
      engine: 'ctranslate2',
      device_badge: 'Somente CPU',
      gpu_compatible: false,
      directml_capable: false,
      has_onnx_build: false,
      est_ram_gb: ramGb[model],
      est_vram_gb: Math.round((ramGb[model] + 0.8) * 10) / 10,
      ram_sufficient: true,
      vram_sufficient: true,
      installed: true,
      local_state: 'instalado',
      reason_code: 'no_gpu',
      reason: 'Nenhuma GPU compatível detectada — executará na CPU',
      gpu_state: 'cpu_only',
      gpu_action: '',
      vulkan_supported: false,
      vulkan_installed: false,
      vulkan_vram_gb: null,
    };
  });

  return {
    cpu_count: 8,
    ram_gb: 32,
    primary_gpu: gpuLabel,
    gpus: gpuLabel ? [{ name: gpuLabel, vram_gb: 8, vendor: gpuVendor }] : [],
    level: 'boa',
    headline: 'Esta máquina dá conta com folga.',
    advice: [],
    findings: [],
    presets: [],
    directml_available: false,
    bench: {},
    environment: {
      ready: true,
      checks: [
        { item: 'Python', required: true, ok: true },
        { item: 'Pesos ASR', required: true, ok: true },
      ],
      ollama: { available: false, status_code: 'service_stopped', can_start_local: true, models: [], endpoint: { local: true } },
    },
    asr_compatibility: {
      recommended_model: 'small',
      recommended_reason: vulkanReady
        ? 'Motor e pesos Vulkan preparados; aceleração selecionada automaticamente em AMD/Intel.'
        : 'Equilibrado para processamento na CPU.',
      gpu_recommended_model: hasCuda || vulkanReady ? 'small' : null,
      gpu_label: gpuLabel,
      gpu_vendor: gpuVendor,
      gpu_vram_gb: gpuLabel ? 8 : null,
      has_cuda: hasCuda,
      directml_available: false,
      directml_reason: directmlReason,
      vulkan_available: vulkanAvailable,
      models,
    },
    ollama_recommendations: null,
  };
}

export async function checkRun64({ temporary, launch, connect, connectSocket, terminateTree, until }) {
  const profile = path.join(temporary, 'profile-run64');
  const output = path.join(temporary, 'out-run64');
  fs.mkdirSync(profile);
  fs.mkdirSync(output);
  fs.writeFileSync(
    path.join(profile, 'ui.json'),
    JSON.stringify({
      theme: 'claro',
      ui_mode: 'simple',
      options: { output_dir: output, model: 'small', device: 'auto', summarize: false, auto_title: false, ollama_host: 'http://127.0.0.1:1' },
    }),
  );

  const child = launch(profile);
  try {
    const ui = await connect(profile, child);
    const main = await connectSocket(await until(() => child.inspector));
    const wait = (expr, label) => until(() => ui(expr), `RUN-64 ${label}`);
    const click = text =>
      ui(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!b || b.disabled) throw new Error('Botão indisponível: ' + ${JSON.stringify(text)}); b.click(); })()`);
    const nav = label =>
      ui(`[...document.querySelectorAll('aside nav button')].find(b => b.getAttribute('aria-label') === ${JSON.stringify(label)}).click()`);
    const setMode = async value => {
      await ui(`(() => { const el = document.querySelector('header select[aria-label="Modo de visualização"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await wait(`document.querySelector('header select[aria-label="Modo de visualização"]')?.value === ${JSON.stringify(value)} && !document.querySelector('header select').disabled`, `modo ${value}`);
    };

    // 1) Real IPC check exposes vulkan_available without implicit downloads.
    const realHw = await ui(`window.laudaAPI.getHardwareInfo({ model: 'small', ollama_host: 'http://127.0.0.1:1' })`);
    assert.equal(typeof realHw.asr_compatibility.vulkan_available, 'boolean');
    assert.equal(realHw.asr_compatibility.models.length, 7);

    // 2) Install IPC boundary fixtures for hardware profiles.
    const profiles = {
      amdVulkanReady: makeRun64Profile({
        gpuLabel: 'Radeon RX 580 Series',
        gpuVendor: 'amd',
        vulkanAvailable: true,
        vulkanInstalled: true,
        vulkanReady: true,
      }),
      amdVulkanWeightsMissing: makeRun64Profile({
        gpuLabel: 'Radeon RX 580 Series',
        gpuVendor: 'amd',
        vulkanAvailable: true,
        vulkanInstalled: false,
        vulkanReady: false,
      }),
      amdVulkanEngineMissing: makeRun64Profile({
        gpuLabel: 'Radeon RX 580 Series',
        gpuVendor: 'amd',
        vulkanAvailable: false,
        vulkanInstalled: false,
        vulkanReady: false,
      }),
      nvidiaCuda: makeRun64Profile({
        gpuLabel: 'NVIDIA GeForce RTX 3060',
        gpuVendor: 'nvidia',
        hasCuda: true,
      }),
      cpuOnly: makeRun64Profile({
        gpuLabel: null,
        gpuVendor: null,
      }),
    };

    await main(`(() => {
      const req = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json');
      const { ipcMain } = req('electron');
      globalThis.__run64Profiles = ${JSON.stringify(profiles)};
      globalThis.__run64Key = 'amdVulkanReady';
      ipcMain.removeHandler('get-hardware-info');
      ipcMain.handle('get-hardware-info', async (_event, options = {}) => {
        const base = structuredClone(globalThis.__run64Profiles[globalThis.__run64Key]);
        if (options.device === 'cpu' || options.processing_profile === 'cpu_only') {
          base.asr_compatibility.models = base.asr_compatibility.models.map(m => ({
            ...m, expected_device: 'cpu', engine: 'ctranslate2', device_badge: 'Somente CPU', gpu_compatible: false, gpu_state: 'cpu_only', gpu_action: '',
          }));
        }
        return base;
      });
    })()`);

    // 3) Desempenho (Simple mode): shows Vulkan clearly without onnxruntime / CUDA/DirectML unavailable jargon.
    await nav('Desempenho');
    await wait(`document.querySelector('[data-testid="hardware-acceleration"]')?.textContent.includes('Vulkan disponível · pesos instalados')`, 'Vulkan pronto em Desempenho');
    let bodySimple = await ui('document.body.innerText');
    assert.doesNotMatch(bodySimple, /onnxruntime|CUDA indisponível|DirectML indisponível|Detalhes técnicos de DirectML/);

    await main(`globalThis.__run64Key = 'amdVulkanWeightsMissing'`);
    await click('Atualizar diagnóstico');
    await wait(`document.querySelector('[data-testid="hardware-acceleration"]')?.textContent.includes('Vulkan disponível · faltam pesos')`, 'Vulkan sem pesos');

    await main(`globalThis.__run64Key = 'amdVulkanEngineMissing'`);
    await click('Atualizar diagnóstico');
    await wait(`document.querySelector('[data-testid="hardware-acceleration"]')?.textContent.includes('Vulkan compatível · preparar motor')`, 'Vulkan sem motor');
    bodySimple = await ui('document.body.innerText');
    assert.doesNotMatch(bodySimple, /onnxruntime|CUDA indisponível|DirectML indisponível/);

    await main(`globalThis.__run64Key = 'nvidiaCuda'`);
    await click('Atualizar diagnóstico');
    await wait(`document.querySelector('[data-testid="hardware-acceleration"]')?.textContent.includes('CUDA disponível')`, 'NVIDIA CUDA');

    await main(`globalThis.__run64Key = 'cpuOnly'`);
    await click('Atualizar diagnóstico');
    await wait(`document.querySelector('[data-testid="hardware-acceleration"]')?.textContent.includes('Transcrição na CPU')`, 'CPU only');

    // 4) Desempenho (Advanced mode): DirectML details stay relegated to Advanced and benchmark copy reflects Vulkan auto.
    await main(`globalThis.__run64Key = 'amdVulkanReady'`);
    await setMode('advanced');
    await click('Atualizar diagnóstico');
    await wait(`Boolean([...document.querySelectorAll('summary')].find(s => s.textContent.includes('Detalhes técnicos de DirectML')))`, 'DirectML no modo Avançado');
    await ui(`[...document.querySelectorAll('summary')].find(s => s.textContent.includes('Detalhes técnicos de DirectML')).click()`);
    await wait(`document.body.innerText.includes('onnxruntime-directml')`, 'detalhe técnico no Avançado');
    await ui(`[...document.querySelectorAll('summary')].find(s => s.textContent.includes('Medir velocidade de CPU e DirectML')).click()`);
    const benchText = await ui('document.body.innerText');
    assert.doesNotMatch(benchText, /Vulkan é selecionado explicitamente/);
    assert.match(benchText, /Vulkan tem preferência quando o motor e os pesos GGML estão prontos/);

    // Check light & dark themes and responsive widths for zero horizontal overflow.
    for (const dark of [false, true]) {
      if ((await ui(`document.documentElement.classList.contains('dark')`)) !== dark) {
        await ui(`document.querySelector('header button[aria-label^="Modo "]').click()`);
      }
      await wait(`document.documentElement.classList.contains('dark') === ${dark}`, `tema ${dark}`);
      for (const [width, height] of [[1280, 720], [1920, 1080], [640, 453]]) {
        await ui.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        assert.ok(await ui('document.documentElement.scrollWidth <= window.innerWidth + 1'), `sem overflow Desempenho ${width}`);
      }
    }
    await ui.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });

    // 5) Novo trabalho: Simple mode auto-selects Vulkan when ready, falls back to CPU when weights missing, respects Somente CPU.
    await setMode('simple');
    await nav('Novo trabalho');
    await wait(`document.querySelector('[data-testid="asr-device-badge"]')?.textContent === 'GPU RX 580 · Vulkan'`, 'badge Vulkan automático em Novo trabalho');
    assert.match(await ui(`document.querySelector('[data-testid="asr-model-status"]')?.innerText || ''`), /GPU suportada.*Vulkan/);

    await main(`globalThis.__run64Key = 'amdVulkanWeightsMissing'`);
    await click('Verificar modelos novamente');
    await wait(`document.querySelector('[data-testid="asr-device-badge"]')?.textContent === 'Somente CPU'`, 'fallback CPU sem pesos GGML');
    assert.match(await ui(`document.querySelector('[data-testid="asr-model-status"]')?.innerText || ''`), /^Pronto[\s\S]*CPU:/);

    await main(`globalThis.__run64Key = 'amdVulkanReady'`);
    await click('Verificar modelos novamente');
    await setMode('advanced');
    await wait(`document.querySelector('[data-testid="asr-device-badge"]')?.textContent === 'GPU RX 580 · Vulkan'`, 'Vulkan pronto em Avançado');
    await ui(`(() => { const sel = document.querySelector('select[aria-label="Dispositivo da transcrição"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, 'cpu'); sel.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await wait(`document.querySelector('[data-testid="asr-device-badge"]')?.textContent === 'Somente CPU'`, 'Somente CPU explícito respeitado');
    assert.match(await ui(`document.querySelector('[data-testid="asr-model-status"]')?.innerText || ''`), /CPU:/);

    return {
      status: 'aprovado',
      realVulkanFieldPresent: true,
      profilesVerified: ['amdVulkanReady', 'amdVulkanWeightsMissing', 'amdVulkanEngineMissing', 'nvidiaCuda', 'cpuOnly'],
      simpleModeClean: true,
      autoVulkanJobPage: true,
    };
  } finally {
    await terminateTree(child);
  }
}
