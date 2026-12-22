import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function makeSimulatedHardware({ profile, directmlWon = false }) {
  const modelsOrder = ['tiny', 'base', 'small', 'medium', 'large-v3-turbo', 'large-v3', 'distil-large-v3'];
  const ramGb = { tiny: 0.5, base: 0.7, small: 1.2, medium: 2.4, 'large-v3-turbo': 2.2, 'large-v3': 3.6, 'distil-large-v3': 2.2 };
  const onnx = new Set(['tiny', 'base', 'small', 'large-v3-turbo']);

  if (profile === 'cuda') {
    const models = modelsOrder.map(model => ({
      model,
      expected_device: 'cuda',
      engine: 'ctranslate2',
      device_badge: 'GPU CUDA',
      gpu_compatible: true,
      directml_capable: false,
      has_onnx_build: onnx.has(model),
      est_ram_gb: ramGb[model],
      est_vram_gb: Math.round((ramGb[model] + 0.8) * 10) / 10,
      ram_sufficient: true,
      vram_sufficient: true,
      installed: model === 'small',
      local_state: model === 'small' ? 'instalado' : 'download necessário',
      reason_code: 'cuda_ready',
      reason: 'Acelerado na NVIDIA GeForce RTX 3060 via CUDA',
    }));
    return {
      cpu_count: 8, ram_gb: 32, primary_gpu: 'NVIDIA GeForce RTX 3060',
      gpus: [{ name: 'NVIDIA GeForce RTX 3060', vram_gb: 12, vendor: 'nvidia' }],
      level: 'boa', headline: 'Esta máquina dá conta com folga.', advice: [], findings: [], presets: [],
      directml_available: false, bench: {},
      environment: { ready: true, checks: [{ item: 'Python', required: true, ok: true }] },
      asr_compatibility: {
        recommended_model: 'large-v3-turbo', recommended_reason: 'Compatível com CUDA.', gpu_recommended_model: 'large-v3-turbo',
        gpu_label: 'NVIDIA GeForce RTX 3060', gpu_vendor: 'nvidia', gpu_vram_gb: 12, has_cuda: true, directml_available: false, models,
      },
      ollama_recommendations: {
        recommended_model: 'qwen3:8b', gpu_name: 'NVIDIA GeForce RTX 3060', vram_gb: 12, ram_gb: 32,
        cpu_only: false, endpoint_local: true, current_model: 'qwen3:8b', current_fit: 'Cabe na VRAM', current_warning: '',
        catalog: [
          { model: 'qwen3:4b', size_gb: 2.6, runtime_gb: 3.8, fit: 'Cabe na VRAM', recommended: true, primary_recommended: false, installed: false, summary: 'Equilibrado.', warning: '' },
          { model: 'qwen3:8b', size_gb: 5.2, runtime_gb: 6.5, fit: 'Cabe na VRAM', recommended: true, primary_recommended: true, installed: true, summary: 'Alta qualidade.', warning: '' },
          { model: 'qwen3:14b', size_gb: 9.3, runtime_gb: 11, fit: 'Cabe na VRAM', recommended: false, primary_recommended: false, installed: false, summary: 'Pesado.', warning: '' },
        ],
      },
    };
  }

  if (profile === 'cpu') {
    const models = modelsOrder.map(model => ({
      model,
      expected_device: 'cpu',
      engine: 'ctranslate2',
      device_badge: 'Somente CPU',
      gpu_compatible: false,
      directml_capable: false,
      has_onnx_build: onnx.has(model),
      est_ram_gb: ramGb[model],
      est_vram_gb: Math.round((ramGb[model] + 0.8) * 10) / 10,
      ram_sufficient: ramGb[model] <= 4,
      vram_sufficient: true,
      installed: model === 'tiny',
      local_state: model === 'tiny' ? 'instalado' : 'download necessário',
      reason_code: 'no_gpu',
      reason: 'Nenhuma GPU compatível detectada — executará na CPU',
    }));
    return {
      cpu_count: 4, ram_gb: 8, primary_gpu: null, gpus: [],
      level: 'ok', headline: 'Esta máquina dá conta.', advice: [], findings: [], presets: [],
      directml_available: false, bench: {},
      environment: { ready: true, checks: [{ item: 'Python', required: true, ok: true }] },
      asr_compatibility: {
        recommended_model: 'small', recommended_reason: 'Equilibrado para CPU.', gpu_recommended_model: null,
        gpu_label: null, gpu_vendor: null, gpu_vram_gb: null, has_cuda: false, directml_available: false, models,
      },
      ollama_recommendations: {
        recommended_model: 'qwen3:1.7b', gpu_name: null, vram_gb: null, ram_gb: 8,
        cpu_only: true, endpoint_local: true, current_model: 'qwen3:14b', current_fit: 'CPU',
        current_warning: 'Pesado para 8,0 GB de RAM na CPU (~9,3 GB em disco; ~11,0 GB em uso) — pode ficar lento ou pressionar a memória.',
        catalog: [
          { model: 'qwen3:0.6b', size_gb: 0.5, runtime_gb: 1, fit: 'CPU', recommended: true, primary_recommended: false, installed: false, summary: 'Ultraleve.', warning: '' },
          { model: 'qwen3:1.7b', size_gb: 1.4, runtime_gb: 2.2, fit: 'CPU', recommended: true, primary_recommended: true, installed: false, summary: 'Leve para CPU.', warning: '' },
          { model: 'qwen3:4b', size_gb: 2.6, runtime_gb: 3.8, fit: 'CPU', recommended: false, primary_recommended: false, installed: false, summary: 'Equilibrado.', warning: '' },
          { model: 'qwen3:8b', size_gb: 5.2, runtime_gb: 6.5, fit: 'CPU', recommended: false, primary_recommended: false, installed: false, summary: 'Alta qualidade.', warning: 'Pesado para 8,0 GB de RAM na CPU.' },
          { model: 'qwen3:14b', size_gb: 9.3, runtime_gb: 11, fit: 'CPU', recommended: false, primary_recommended: false, installed: false, summary: 'Pesado.', warning: 'Pesado para 8,0 GB de RAM na CPU (~9,3 GB em disco; ~11,0 GB em uso) — pode ficar lento ou pressionar a memória.' },
        ],
      },
    };
  }

  // rx580 (com ou sem DirectML)
  const models = modelsOrder.map(model => {
    const hasBuild = onnx.has(model);
    if (!hasBuild) {
      return {
        model, expected_device: 'cpu', engine: 'ctranslate2', device_badge: 'Somente CPU',
        gpu_compatible: false, directml_capable: false, has_onnx_build: false,
        est_ram_gb: ramGb[model], est_vram_gb: Math.round((ramGb[model] + 0.8) * 10) / 10,
        ram_sufficient: true, vram_sufficient: true, installed: false, local_state: 'download necessário',
        reason_code: 'no_directml_build', reason: 'Sem build DirectML para placa AMD/Intel — executará na CPU',
      };
    }
    if (!directmlWon) {
      return {
        model, expected_device: 'cpu', engine: 'ctranslate2', device_badge: 'Somente CPU',
        gpu_compatible: false, directml_capable: true, has_onnx_build: true,
        est_ram_gb: ramGb[model], est_vram_gb: Math.round((ramGb[model] + 0.8) * 10) / 10,
        ram_sufficient: true, vram_sufficient: true, installed: model === 'small', local_state: model === 'small' ? 'instalado' : 'download necessário',
        reason_code: 'directml_not_installed', reason: 'Motor DirectML opcional (requirements-amd.txt) não instalado',
      };
    }
    return {
      model, expected_device: 'directml', engine: 'onnx', device_badge: 'GPU RX 580',
      gpu_compatible: true, directml_capable: true, has_onnx_build: true,
      est_ram_gb: ramGb[model], est_vram_gb: Math.round((ramGb[model] + 0.8) * 10) / 10,
      ram_sufficient: true, vram_sufficient: true, installed: model === 'large-v3-turbo', local_state: model === 'large-v3-turbo' ? 'instalado' : 'download necessário',
      reason_code: 'directml_ready', reason: 'Acelerado na Radeon RX 580 Series via DirectML',
    };
  });
  return {
    cpu_count: 8, ram_gb: 32, primary_gpu: 'Radeon RX 580 Series',
    gpus: [{ name: 'Radeon RX 580 Series', vram_gb: 8, vendor: 'amd' }],
    level: 'boa', headline: 'Esta máquina dá conta.', advice: [], findings: [], presets: [],
    directml_available: directmlWon, bench: {},
    environment: { ready: true, checks: [{ item: 'Python', required: true, ok: true }] },
    asr_compatibility: {
      recommended_model: directmlWon ? 'large-v3-turbo' : 'small',
      recommended_reason: directmlWon ? 'Aceleração DirectML confirmada.' : 'Equilibrado na CPU e compatível com DirectML.',
      gpu_recommended_model: 'large-v3-turbo',
      gpu_label: 'Radeon RX 580 Series', gpu_vendor: 'amd', gpu_vram_gb: 8, has_cuda: false, directml_available: directmlWon, models,
    },
    ollama_recommendations: {
      recommended_model: 'qwen3:8b', gpu_name: 'Radeon RX 580 Series', vram_gb: 8, ram_gb: 32,
      cpu_only: false, endpoint_local: true, current_model: 'qwen3:14b', current_fit: 'Misto GPU+RAM',
      current_warning: 'Excede os 8,0 GB de VRAM detectados (~9,3 GB pesos / ~11,0 GB com contexto) e vai dividir carga com CPU/RAM ou ficar lento.',
      catalog: [
        { model: 'qwen3:0.6b', size_gb: 0.5, runtime_gb: 1, fit: 'Cabe na VRAM', recommended: false, primary_recommended: false, installed: true, summary: 'Ultraleve.', warning: '' },
        { model: 'qwen3:1.7b', size_gb: 1.4, runtime_gb: 2.2, fit: 'Cabe na VRAM', recommended: false, primary_recommended: false, installed: false, summary: 'Leve.', warning: '' },
        { model: 'qwen3:4b', size_gb: 2.6, runtime_gb: 3.8, fit: 'Cabe na VRAM', recommended: true, primary_recommended: false, installed: false, summary: 'Equilibrado.', warning: '' },
        { model: 'qwen3:8b', size_gb: 5.2, runtime_gb: 6.5, fit: 'Cabe na VRAM', recommended: true, primary_recommended: true, installed: false, summary: 'Alta qualidade para 8 GB.', warning: '' },
        { model: 'qwen3:14b', size_gb: 9.3, runtime_gb: 11, fit: 'Misto GPU+RAM', recommended: false, primary_recommended: false, installed: false, summary: 'Pesado.', warning: 'Excede os 8,0 GB de VRAM detectados (~9,3 GB pesos / ~11,0 GB com contexto) e vai dividir carga com CPU/RAM ou ficar lento.' },
      ],
    },
  };
}

export async function checkRun35({ temporary, launch, connect, connectSocket, terminateTree, until }) {
  const profile = path.join(temporary, 'profile-run35');
  const output = path.join(temporary, 'out-run35');
  fs.mkdirSync(profile); fs.mkdirSync(output);
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({ ui_mode: 'advanced',
    ollama_model: 'qwen3:14b',
    options: { output_dir: output, model: 'small', ollama_host: 'http://127.0.0.1:1', summarize: false },
  }));
  const child = launch(profile);
  const ui = await connect(profile, child);
  const main = await connectSocket(await until(() => child.inspector));
  const wait = async (fn, label) => {
    const end = Date.now() + 45000;
    while (Date.now() < end) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 100)); }
    throw new Error(`RUN-35: ${label}`);
  };

  // 1) Consulta REAL do hardware local via IPC/Python (sem simulação).
  const realHw = await ui(`window.laudaAPI.getHardwareInfo({model:'medium', ollama_model:'qwen3:14b', ollama_host:'http://127.0.0.1:1'})`);
  assert.equal(realHw.asr_compatibility.models.length, 7);
  assert.ok(realHw.ollama_recommendations.catalog.length >= 5);
  const realMedium = realHw.asr_compatibility.models.find(m => m.model === 'medium');
  assert.ok(realMedium && realMedium.reason);

  // 2) Simulação de perfis de hardware na fronteira IPC do processo principal (sem hooks em produção).
  const profiles = {
    rx580Dml: makeSimulatedHardware({ profile: 'rx580', directmlWon: true }),
    rx580NoDml: makeSimulatedHardware({ profile: 'rx580', directmlWon: false }),
    cuda: makeSimulatedHardware({ profile: 'cuda' }),
    cpu: makeSimulatedHardware({ profile: 'cpu' }),
  };

  await main(`(() => {
    const req = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json');
    const { ipcMain } = req('electron');
    globalThis.__run35Profiles = ${JSON.stringify(profiles)};
    globalThis.__run35Current = globalThis.__run35Profiles.rx580Dml;
    globalThis.__run35PullCalls = [];
    ipcMain.removeHandler('get-hardware-info');
    ipcMain.handle('get-hardware-info', async () => globalThis.__run35Current);
    ipcMain.removeHandler('list-ollama-models');
    ipcMain.handle('list-ollama-models', async () => ({
      models: ['qwen3:0.6b'],
      available: true,
      reason: 'Ollama simulado para RUN-35.',
      diagnosis: {
        endpoint: { host: 'http://127.0.0.1:11434', scope: 'loopback', local: true },
        server: { version: '0.9.0' },
        state: 'detectado',
        server_gpu: 'não verificável',
        server_driver: 'não verificável',
        inference_state: 'não testada',
        gpu_readiness: 'não verificável',
        support_source: 'https://docs.ollama.com/gpu',
        support_checked: '2026-12-18',
        support_notice: 'Compatibilidade simulada.',
        selected_models: [],
        loaded: [],
        assessments: [],
        recommendations: globalThis.__run35Current.ollama_recommendations,
      },
    }));
    ipcMain.removeHandler('run-task');
    ipcMain.handle('run-task', async (_event, action, payload) => {
      if (action === 'pull-model') globalThis.__run35PullCalls.push(payload.model);
      return { ok: true, message: 'Download simulado concluído.' };
    });
  })()`);

  const selectModel = async value => {
    await ui(`(() => {
      const sel = document.querySelector('select[aria-label="Qualidade da transcrição"]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, ${JSON.stringify(value)});
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
  };

  // Perfil RX 580 com DirectML ativo: large-v3-turbo mostra badge GPU RX 580; medium mostra banner e troca em 1 clique!
  await selectModel('large-v3-turbo');
  await wait(() => ui(`document.querySelector('[data-testid="asr-device-badge"]')?.textContent === 'GPU RX 580'`), 'badge GPU RX 580');
  assert.equal(await ui(`Boolean(document.querySelector('[data-testid="asr-compatibility-banner"]'))`), false);
  await selectModel('medium');
  await wait(() => ui(`document.querySelector('[data-testid="asr-compatibility-banner"]')?.textContent.includes('Sem build DirectML')`), 'banner medium em RX 580');
  await ui(`([...document.querySelectorAll('[data-testid="asr-compatibility-banner"] button')].find(b => b.textContent.includes('Usar recomendado para sua placa (large-v3-turbo)'))).click()`);
  await wait(() => ui(`document.querySelector('select[aria-label="Qualidade da transcrição"]').value === 'large-v3-turbo'`), 'troca 1 clique para large-v3-turbo');

  // Separação visual Transcrição (Whisper) vs Resumo (Ollama) + alerta de VRAM para qwen3:14b.
  assert.ok(await ui(`Boolean(document.querySelector('[aria-label="Transcrição (Whisper)"]') && document.querySelector('[aria-label="Resumo e título (Ollama)"]'))`));
  await ui(`(() => { const l = [...document.querySelectorAll('label')].find(x => x.textContent === 'Resumo com Ollama'); document.getElementById(l.htmlFor).click(); })()`);
  await wait(() => ui(`document.querySelector('[data-testid="ollama-vram-warning"]')?.textContent.includes('Excede os 8,0 GB de VRAM')`), 'aviso VRAM Ollama na JobPage');

  // Perfil RX 580 sem DirectML: small é recomendado (sem falsa promessa) e mostra requirements-amd.txt.
  await main(`globalThis.__run35Current = globalThis.__run35Profiles.rx580NoDml`);
  await selectModel('medium');
  await wait(() => ui(`document.querySelector('[data-testid="asr-compatibility-banner"]')?.textContent.includes('Usar recomendado (small)')`), 'banner RX 580 sem DirectML');

  // Perfil NVIDIA CUDA: exibe GPU CUDA.
  await main(`globalThis.__run35Current = globalThis.__run35Profiles.cuda`);
  await selectModel('small');
  await wait(() => ui(`document.querySelector('[data-testid="asr-device-badge"]')?.textContent === 'GPU CUDA'`), 'badge GPU CUDA');

  // Perfil CPU-only: exibe Somente CPU.
  await main(`globalThis.__run35Current = globalThis.__run35Profiles.cpu`);
  await selectModel('tiny');
  await wait(() => ui(`document.querySelector('[data-testid="asr-device-badge"]')?.textContent === 'Somente CPU'`), 'badge Somente CPU');

  // SettingsPage: catálogo Ollama, aviso de VRAM, seleção 1 clique (sem download) e download explícito.
  await main(`globalThis.__run35Current = globalThis.__run35Profiles.rx580Dml`);
  await ui(`[...document.querySelectorAll('nav button')].find(b => b.textContent === 'Configurações').click()`);
  await wait(() => ui(`Boolean([...document.querySelectorAll('[role="tab"]')].find(b => b.textContent === 'Resumo e IA (Ollama)'))`), 'aba Resumo e IA (Ollama) carregada');
  await ui(`[...document.querySelectorAll('[role="tab"]')].find(b => b.textContent === 'Resumo e IA (Ollama)').click()`);
  await wait(() => ui(`document.querySelector('[aria-label="Modelos Ollama recomendados para este hardware"]')?.textContent.includes('qwen3:8b')`), 'catálogo Ollama na SettingsPage');
  assert.equal(await main(`globalThis.__run35PullCalls.length`), 0);
  await wait(() => ui(`document.querySelector('[data-testid="settings-ollama-warning"]')?.textContent.includes('Excede os 8,0 GB de VRAM')`), 'aviso 14b na SettingsPage');
  await ui(`([...document.querySelectorAll('[data-testid="settings-ollama-warning"] button')].find(b => b.textContent.includes('Usar recomendado (qwen3:8b)'))).click()`);
  await wait(() => ui(`document.querySelector('input[aria-label="Modelo preferido"]').value === 'qwen3:8b'`), 'seleciona qwen3:8b em 1 clique');
  assert.equal(await main(`globalThis.__run35PullCalls.length`), 0);
  await ui(`document.querySelector('button[aria-label="Baixar qwen3:4b"]').click()`);
  await wait(() => main(`globalThis.__run35PullCalls.length === 1 && globalThis.__run35PullCalls[0] === 'qwen3:4b'`), 'download explícito de qwen3:4b');

  // LimitsPage: tabela de compatibilidade ASR + resumo Ollama.
  await ui(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Descartar').click()`);
  await ui(`[...document.querySelectorAll('nav button')].find(b => b.textContent === 'Desempenho').click()`);
  await wait(() => ui(`Boolean(document.querySelector('[aria-label="Compatibilidade de modelos por hardware"] summary'))`), 'seção de compatibilidade em Desempenho');
  await ui(`document.querySelector('[aria-label="Compatibilidade de modelos por hardware"] summary').click()`);
  await wait(() => ui(`document.querySelector('[aria-label="Compatibilidade de modelos por hardware"]')?.innerText.includes('Sem build DirectML')`), 'tabela de compatibilidade em Desempenho');

  await terminateTree(child);
  await wait(() => child.exitCode !== null, 'encerramento');
  return {
    status: 'aprovado',
    realHardwareChecked: { primaryGpu: realHw.primary_gpu, asrCount: realHw.asr_compatibility.models.length, ollamaRecommended: realHw.ollama_recommendations.recommended_model },
    profilesTested: ['rx580Dml', 'rx580NoDml', 'cuda', 'cpu'],
    noImplicitDownloads: true,
    explicitPullTriggered: 'qwen3:4b',
  };
}
