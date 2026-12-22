import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export async function checkRun59({ temporary, launch, connect, connectSocket, terminateTree, until }) {
  const profile = path.join(temporary, 'profile-run59');
  const output = path.join(temporary, 'out-run59');
  fs.mkdirSync(profile); fs.mkdirSync(output);
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({ ui_mode: 'advanced',
    theme: 'claro',
    ollama_model: 'qwen3:14b',
    options: { output_dir: output, model: 'small', device: 'auto', summarize: true, auto_title: true, ai_file_naming: true, ollama_host: 'http://127.0.0.1:1' },
  }));
  const child = launch(profile);
  try {
    const ui = await connect(profile, child);
    const main = await connectSocket(await until(() => child.inspector));
    const wait = (expression, label) => until(() => ui(expression), `RUN-59 ${label}`);
    const click = text => ui(`(() => { const button = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!button || button.disabled) throw new Error('Botão indisponível: ' + ${JSON.stringify(text)}); button.click(); })()`);
    const statusText = id => ui(`document.querySelector('[data-testid="${id}"]')?.innerText || ''`);
    const selectModel = model => ui(`(() => { const select = document.querySelector('[aria-label="Qualidade da transcrição"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(model)}); select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const refresh = async () => {
      const previous = await main('globalThis.__run59Calls');
      await click('Verificar modelos novamente');
      await until(() => main(`globalThis.__run59Calls > ${previous}`), 'RUN-59 nova consulta');
    };
    // Fixtures só na fronteira IPC, sem baixar/carregar pesos ou alterar o perfil pessoal.
    await main(`(() => {
      const req = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json');
      const { ipcMain } = req('electron');
      globalThis.__run59Calls = 0;
      globalThis.__run59Completed = [];
      globalThis.__run59Downloads = [];
      globalThis.__run59State = { available: false, status_code: 'service_stopped', can_start_local: true, models: ['qwen3:8b'], loaded: [] };
      globalThis.__run59Gpu = false;
      globalThis.__run59Fail = false;
      globalThis.__run59Info = options => {
        const cpu = options.processing_profile === 'cpu_only' || options.device === 'cpu';
        const gpu = !cpu && globalThis.__run59Gpu;
        const models = ['tiny','base','small','medium','large-v3-turbo','large-v3','distil-large-v3'].map(model => ({
          model, expected_device: gpu ? 'cuda' : 'cpu', engine: 'ctranslate2', device_badge: gpu ? 'GPU CUDA' : 'GPU Vulkan disponível',
          gpu_state: 'ready', gpu_compatible: gpu, directml_capable: false, has_onnx_build: false,
          est_ram_gb: 1.2, est_vram_gb: 2, ram_sufficient: true, vram_sufficient: true,
          installed: model !== 'medium', local_state: model === 'medium' ? 'download necessário' : 'instalado', reason_code: 'cpu_only', reason: 'Fixture de estado do modelo.',
        }));
        const recommendations = { recommended_model: 'qwen3:8b', gpu_name: 'GPU de teste', vram_gb: 8, ram_gb: 32,
          cpu_only: false, endpoint_local: true, current_model: 'qwen3:14b', current_fit: 'Misto GPU+RAM', current_warning: 'Estimativa.',
          catalog: [{ model: 'qwen3:14b', size_gb: 9.3, runtime_gb: 11, fit: 'Misto GPU+RAM', installed: globalThis.__run59State.models.includes('qwen3:14b'), recommended: false, primary_recommended: false, summary: 'Fixture.', warning: 'Estimativa.' }],
        };
        return { cpu_count: 8, ram_gb: 32, primary_gpu: 'GPU de teste', gpus: [], level: 'boa', headline: 'Fixture.', advice: [], findings: [], presets: [], directml_available: false, bench: {},
          asr_compatibility: { recommended_model: 'small', recommended_reason: '', gpu_recommended_model: null, gpu_label: 'GPU de teste', gpu_vendor: 'amd', gpu_vram_gb: 8, has_cuda: gpu, directml_available: false, models },
          ollama_recommendations: recommendations,
          environment: { ready: options.model !== 'medium', checks: [{ item: 'Pesos ASR', required: true, ok: options.model !== 'medium' }],
            ollama: { ...globalThis.__run59State, endpoint: { local: true }, recommendations } },
        };
      };
      ipcMain.removeHandler('get-hardware-info');
      ipcMain.handle('get-hardware-info', async (_event, options) => {
        globalThis.__run59Calls++;
        const snapshot = globalThis.__run59Info(options);
        const fail = globalThis.__run59Fail;
        await new Promise(resolve => setTimeout(resolve, options.model === 'medium' ? 1200 : 200));
        globalThis.__run59Completed.push(options.model);
        if (fail) throw new Error('Falha simulada de consulta');
        return snapshot;
      });
      ipcMain.removeHandler('run-task');
      ipcMain.handle('run-task', async (_event, action, payload) => {
        globalThis.__run59Downloads.push({ action, ...payload });
        if (payload.kind === 'ollama') globalThis.__run59State.models.push(payload.model);
        return { ok: true, message: 'Download explícito simulado.' };
      });
      ipcMain.removeHandler('list-ollama-models');
      ipcMain.handle('list-ollama-models', async () => ({ available: globalThis.__run59State.available, models: globalThis.__run59State.models,
        diagnosis: { ...globalThis.__run59State, endpoint: { host: 'http://127.0.0.1:1', local: true } } }));
      ipcMain.removeHandler('list-model-catalog');
      ipcMain.handle('list-model-catalog', async () => {
        const info = globalThis.__run59Info({ model: 'small' });
        const variant = { kind: 'asr-ctranslate2', installed: true, size_bytes: 1000, est_size_gb: 1, repo: 'fixture', path: 'fixture' };
        return { models_dir: 'fixture', offline: false, disk: { free_bytes: 1000000000, total_bytes: 2000000000, used_bytes: 1000 },
          asr: [{ id: 'small', ...info.asr_compatibility.models.find(m => m.model === 'small'), description: 'Fixture de transcrição.', recommended: true,
            ctranslate2: variant, onnx: { ...variant, kind: 'asr-onnx', installed: false, supported: true } }], diarization: [],
          ollama: { ...globalThis.__run59State, host: 'http://127.0.0.1:1', local: !globalThis.__run59Remote, reason: 'Fixture.',
            installed_models: globalThis.__run59State.models.map(name => ({ name, size_bytes: 1000 })), recommendations: info.ollama_recommendations },
        };
      });
    })()`);
    await click('Verificar modelos novamente');
    await wait(`document.querySelector('[data-testid="ollama-model-status"]')?.innerText.includes('Precisa baixar')`, 'modelo de texto ausente');
    assert.match(await statusText('asr-model-status'), /Pronto[\s\S]*CPU:/);
    assert.equal(await ui(`Boolean(document.querySelector('[data-testid="ollama-fit-badge"]'))`), false);
    assert.equal(await ui(`document.querySelector('[data-testid="asr-device-badge"]').textContent`), 'Somente CPU');
    assert.equal(await main('globalThis.__run59Downloads.length'), 0);
    const normalText = await ui('document.body.innerText');
    assert.match(normalText, /Modelo de Transcrição[\s\S]*Ouve o áudio/);
    assert.match(normalText, /Modelo de Resumo, Títulos e Busca Inteligente[\s\S]*Lê o texto já transcrito/);

    await click('Baixar modelo de texto qwen3:14b');
    await wait(`document.querySelector('[data-testid="ollama-model-status"]')?.innerText.startsWith('Pronto')`, 'modelo instalado com serviço automático');
    assert.match(await statusText('ollama-model-status'), /Automático: CPU ou GPU conforme suporte/);
    assert.match(await ui(`document.querySelector('[data-testid="ollama-fit-badge"]').innerText`), /Estimativa de memória/);
    const downloads = await main('globalThis.__run59Downloads');
    assert.equal(downloads.length, 1);
    assert.equal(downloads[0].kind, 'ollama');
    assert.equal(downloads[0].model, 'qwen3:14b');
    assert.equal(downloads[0].options.model, 'small');

    await main(`Object.assign(globalThis.__run59State, { available: false, status_code: 'timeout', can_start_local: false })`);
    await refresh();
    await wait(`document.querySelector('[data-testid="ollama-model-status"]')?.innerText.includes('Serviço indisponível')`, 'serviço indisponível mesmo com modelo instalado');
    assert.equal(await ui(`Boolean(document.querySelector('[data-testid="ollama-fit-badge"]'))`), false);
    await click('Continuar apenas com transcrição');
    await wait(`!document.querySelector('[data-testid="ollama-model-status"]')`, 'IA desativada');
    for (const label of ['Resumo com Ollama', 'Nome da pasta pelo assunto', 'Nomear arquivos com título gerado por IA (< 15 palavras)']) {
      assert.equal(await ui(`(() => { const label = [...document.querySelectorAll('label')].find(l => l.textContent === ${JSON.stringify(label)}); return document.getElementById(label.htmlFor).checked; })()`), false);
    }

    // Opções que não trocam o modelo revalidam o ambiente sem apagar o status já exibido.
    const callsBeforeToggle = await main('globalThis.__run59Calls');
    await ui(`(() => { globalThis.__asrLabels = new Set(); globalThis.__asrTimer = setInterval(() => globalThis.__asrLabels.add(document.querySelector('[data-testid="asr-model-status"]').innerText.split('\\n')[0]), 20);
      const label = [...document.querySelectorAll('label')].find(l => l.textContent === 'Cenas e miniaturas'); document.getElementById(label.htmlFor).click(); })()`);
    await until(() => main(`globalThis.__run59Calls > ${callsBeforeToggle}`), 'RUN-59 revalidação em segundo plano');
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.deepEqual(await ui(`(() => { clearInterval(globalThis.__asrTimer); return [...globalThis.__asrLabels]; })()`), ['Pronto']);

    // A resposta lenta de medium não pode substituir a seleção posterior small.
    const callsBefore = await main('globalThis.__run59Calls');
    await selectModel('medium');
    assert.match(await statusText('asr-model-status'), /Não verificado/);
    await until(() => main(`globalThis.__run59Calls > ${callsBefore}`), 'RUN-59 consulta medium iniciada');
    await selectModel('small');
    await wait(`document.querySelector('[data-testid="asr-model-status"]')?.innerText.startsWith('Pronto')`, 'small pronto');
    await until(() => main(`globalThis.__run59Completed.includes('medium')`), 'RUN-59 resposta obsoleta concluída');
    assert.match(await statusText('asr-model-status'), /^Pronto/);
    await selectModel('medium');
    await wait(`document.querySelector('[data-testid="asr-model-status"]')?.innerText.includes('Precisa baixar')`, 'pesos ASR ausentes');
    assert.ok(await ui(`Boolean(document.querySelector('button[aria-label="Baixar modelo medium"]'))`));

    await main('globalThis.__run59Gpu = true');
    await selectModel('small');
    await wait(`document.querySelector('[data-testid="asr-model-status"]')?.innerText.includes('GPU suportada')`, 'GPU ASR suportada');
    await main('globalThis.__run59Fail = true');
    await refresh();
    await wait(`document.body.innerText.includes('Ambiente não verificado')`, 'falha de consulta');
    assert.match(await statusText('asr-model-status'), /Não verificado/);
    await main('globalThis.__run59Fail = false');
    await refresh();
    await wait(`document.querySelector('[data-testid="asr-model-status"]')?.innerText.startsWith('Pronto')`, 'recuperação da consulta');
    await ui(`(() => { const label = [...document.querySelectorAll('label')].find(l => l.textContent === 'Resumo com Ollama'); document.getElementById(label.htmlFor).click(); })()`);
    await wait(`document.querySelector('[data-testid="ollama-model-status"]')?.innerText.includes('Serviço indisponível')`, 'aviso visível para inspeção de layout');

    const evidenceDir = path.join(process.cwd(), 'build/run59');
    fs.mkdirSync(evidenceDir, { recursive: true });
    for (const dark of [false, true]) {
      if (dark) await ui(`document.querySelector('button[aria-label="Modo escuro — alternar tema da interface"]').click()`);
      await wait(`document.documentElement.classList.contains('dark') === ${dark}`, 'tema aplicado');
      for (const [width, height] of [[1280, 720], [1920, 1080], [640, 453]]) {
        await ui.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        assert.ok(await ui(`document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1`), `sem overflow em ${width}×${height}`);
        await ui(`(() => { const main = document.querySelector('#main-content'); const section = document.querySelector('[aria-label="Resumo e título (Ollama)"]'); main.scrollTop = section.offsetTop - main.offsetTop - 170; })()`);
        if (width === 1280) {
          const screenshot = await ui.cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
          const png = Buffer.from(screenshot.data, 'base64');
          assert.ok(png.length > 10000, 'captura da interface contém conteúdo');
          fs.writeFileSync(path.join(evidenceDir, `${dark ? 'escuro' : 'claro'}-${width}x${height}.png`), png);
        }
      }
    }
    await ui.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });

    await click('Configurar modelo de texto');
    assert.equal(await ui(`document.querySelector('[role="tab"][aria-selected="true"]').textContent`), 'Resumo e IA (Ollama)');
    await wait(`document.querySelector('[data-testid="settings-text-model-status"]')?.innerText.includes('Serviço indisponível')`, 'estado coerente em Configurações');
    await main(`Object.assign(globalThis.__run59State, { available: false, status_code: 'service_stopped', can_start_local: true })`);
    await click('Verificar');
    await wait(`document.querySelector('[data-testid="settings-text-model-status"]')?.innerText.startsWith('Pronto')`, 'Configurações com modelo instalado');
    await ui(`[...document.querySelectorAll('aside nav button')].find(b => b.textContent.trim() === 'Novo trabalho').click()`);
    await click('Gerenciar modelos');
    assert.equal(await ui(`document.querySelector('[role="tab"][aria-selected="true"]').textContent`), 'Modelos e Downloads');
    await wait(`document.querySelector('[data-testid="catalog-text-model-status"]')?.innerText.startsWith('Pronto')`, 'estado coerente no catálogo');
    const catalogText = await ui(`document.querySelector('[role="tabpanel"]:not([hidden])').innerText`);
    assert.match(catalogText, /Modelo de Transcrição[\s\S]*Ouve o áudio/);
    assert.match(catalogText, /Selecionado para transcrição: small\s+Instalado/);
    assert.match(catalogText, /Modelo de Resumo, Títulos e Busca Inteligente[\s\S]*Lê o texto já transcrito/);
    assert.match(catalogText, /Selecionado para resumo e busca: qwen3:14b/);
    await main(`globalThis.__run59Remote = true; Object.assign(globalThis.__run59State, { available: true, status_code: 'ready', can_start_local: false })`);
    await click('Atualizar lista');
    await wait(`document.querySelector('[data-testid="catalog-text-model-status"]')?.innerText.includes('Processamento no servidor configurado')`, 'catálogo remoto não promete GPU local');
    assert.equal(await main('globalThis.__run59Downloads.length'), 1);
    return { status: 'aprovado', cases: ['ausente', 'fechado com início automático', 'download explícito', 'serviço indisponível', 'apenas transcrição', 'seleção e respostas obsoletas', 'CPU e GPU ASR', 'falha e recuperação', 'atalhos para Configurações e catálogo', 'claro e escuro em 1280×720, 1920×1080 e 640×453'], noImplicitDownloads: true, simulatedAtIpcBoundary: true };
  } finally {
    await terminateTree(child);
  }
}
