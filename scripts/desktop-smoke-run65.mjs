import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function makeRun65Catalog(modelsDir, { tinyInstalled = false, vulkanInstalled = true, ollamaInstalled = true } = {}) {
  const sharedVulkanReason = 'Transcrição na Radeon RX 580 Series via Vulkan; backend verificado durante a inferência.';
  const asrModels = [
    { id: 'tiny', est_ram_gb: 0.5, recommended: false, ct2Size: tinyInstalled ? 82_000_000 : 0, ct2Est: 0.08, vulkanEst: 0.075, onnxSupported: true, onnxEst: 0.1 },
    { id: 'base', est_ram_gb: 0.7, recommended: false, ct2Size: 0, ct2Est: 0.15, vulkanEst: 0, onnxSupported: true, onnxEst: 0.18 },
    { id: 'small', est_ram_gb: 1.2, recommended: true, ct2Size: 480_000_000, ct2Est: 0.48, vulkanEst: 0.45, onnxSupported: true, onnxEst: 0.55 },
    { id: 'medium', est_ram_gb: 2.4, recommended: false, ct2Size: 0, ct2Est: 1.5, vulkanEst: 1.4, onnxSupported: false, onnxEst: 0 },
    { id: 'large-v3-turbo', est_ram_gb: 2.2, recommended: false, ct2Size: 0, ct2Est: 1.6, vulkanEst: 1.5, onnxSupported: true, onnxEst: 1.7 },
  ];

  return {
    models_dir: modelsDir,
    offline: false,
    disk: { free_bytes: 42_000_000_000, total_bytes: 256_000_000_000, used_bytes: 3_600_000_000 },
    asr: asrModels.map(m => ({
      id: m.id,
      description: `Descrição do modelo ${m.id}.`,
      recommended: m.recommended,
      expected_device: m.vulkanEst > 0 && vulkanInstalled ? 'vulkan' : 'cpu',
      device_badge: m.vulkanEst > 0 && vulkanInstalled ? 'GPU RX 580 · Vulkan' : 'Somente CPU',
      est_ram_gb: m.est_ram_gb,
      est_vram_gb: m.est_ram_gb + 0.5,
      reason: m.id === 'medium' ? 'VRAM estimada suficiente; pesos GGML Vulkan ainda não baixados.' : sharedVulkanReason,
      gpu_state: m.id === 'medium' ? 'setup_required' : m.vulkanEst > 0 ? 'ready' : 'cpu_only',
      gpu_action: m.id === 'medium' ? 'download_vulkan' : '',
      vulkan: {
        kind: 'asr-vulkan',
        supported: m.vulkanEst > 0,
        repo: 'ggerganov/whisper.cpp',
        installed: m.id === 'small' && vulkanInstalled,
        size_bytes: m.id === 'small' && vulkanInstalled ? 487_000_000 : 0,
        est_size_gb: m.vulkanEst,
        path: path.join(modelsDir, 'whisper.cpp', `ggml-${m.id}.bin`),
      },
      ctranslate2: {
        kind: 'asr-ctranslate2',
        repo: `Systran/faster-whisper-${m.id}`,
        installed: m.ct2Size > 0,
        size_bytes: m.ct2Size,
        est_size_gb: m.ct2Est,
        path: path.join(modelsDir, `models--Systran--faster-whisper-${m.id}`),
      },
      onnx: {
        kind: 'asr-onnx',
        supported: m.onnxSupported,
        repo: m.onnxSupported ? `onnx-community/whisper-${m.id}` : '',
        installed: false,
        size_bytes: 0,
        est_size_gb: m.onnxEst,
        path: m.onnxSupported ? path.join(modelsDir, 'onnx', m.id) : '',
      },
    })),
    diarization: [
      {
        id: 'ecapa',
        kind: 'diarize-ecapa',
        name: 'SpeechBrain ECAPA (sem token)',
        repo: 'speechbrain/spkrec-ecapa-voxceleb',
        installed: true,
        size_bytes: 92_000_000,
        est_size_gb: 0.09,
        requires_token: false,
        has_token: true,
        runtime_available: true,
        path: path.join(modelsDir, 'speechbrain'),
        description: 'Identificação de falantes e perfis de voz sem necessidade de token.',
      },
      {
        id: 'pyannote',
        kind: 'diarize-pyannote',
        name: 'pyannote 3.1',
        repo: 'pyannote/speaker-diarization-3.1',
        installed: false,
        size_bytes: 0,
        est_size_gb: 0.45,
        requires_token: true,
        has_token: false,
        runtime_available: false,
        path: path.join(modelsDir, 'pyannote'),
        description: 'Diarização avançada com fala sobreposta.',
      },
    ],
    ollama: {
      available: true,
      host: 'http://127.0.0.1:11434',
      local: true,
      reason: 'Ollama pronto.',
      status_code: 'ready',
      binary_found: true,
      binary_path: null,
      can_start_local: false,
      user_message: 'Ollama pronto.',
      technical_detail: '',
      installed_models: ollamaInstalled
        ? [{ name: 'qwen3:8b', size_bytes: 5_200_000_000, modified_at: '', parameter_size: '8B', quantization_level: 'Q4_K_M' }]
        : [],
      recommendations: {
        recommended_model: 'qwen3:8b',
        gpu_name: 'Radeon RX 580 Series',
        vram_gb: 8,
        ram_gb: 32,
        cpu_only: false,
        endpoint_local: true,
        current_model: 'qwen3:8b',
        current_fit: 'Cabe na VRAM',
        current_warning: '',
        catalog: [
          {
            model: 'qwen3:8b',
            size_gb: 5.2,
            runtime_gb: 6.4,
            fit: 'Cabe na VRAM',
            recommended: true,
            primary_recommended: true,
            installed: ollamaInstalled,
            summary: 'Modelo equilibrado para resumos e busca.',
            warning: '',
          },
          {
            model: 'qwen3:0.6b',
            size_gb: 0.6,
            runtime_gb: 1.0,
            fit: 'Cabe na VRAM',
            recommended: true,
            primary_recommended: false,
            installed: false,
            summary: 'Modelo leve e rápido para hardware limitado.',
            warning: '',
          },
        ],
      },
    },
  };
}

export async function checkRun65({ temporary, launch, connect, connectSocket, terminateTree, until }) {
  const profile = path.join(temporary, 'profile-run65');
  const output = path.join(temporary, 'out-run65');
  const modelsDir = path.join(temporary, 'models-run65');
  fs.mkdirSync(profile);
  fs.mkdirSync(output);
  fs.mkdirSync(modelsDir);
  fs.writeFileSync(
    path.join(profile, 'ui.json'),
    JSON.stringify({
      theme: 'claro',
      ui_mode: 'simple',
      ollama_model: 'qwen3:8b',
      download_limits: { max_mb_per_sec: 0, min_free_gb: 1, max_retries: 2 },
      options: { output_dir: output, model: 'small', models_dir: modelsDir, device: 'auto', ollama_host: 'http://127.0.0.1:1' },
    }),
  );

  const child = launch(profile);
  try {
    const ui = await connect(profile, child);
    const main = await connectSocket(await until(() => child.inspector));
    const wait = (expr, label) => until(() => ui(expr), `RUN-65 ${label}`);
    const click = label =>
      ui(`(() => { const b = [...document.querySelectorAll('button')].find(e => e.textContent.trim() === ${JSON.stringify(label)}); if (!b || b.disabled) throw new Error('Botão ausente/desabilitado: ' + ${JSON.stringify(label)}); b.click(); })()`);
    const setMode = async value => {
      await ui(`(() => { const el = document.querySelector('header select[aria-label="Modo de visualização"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await wait(`document.querySelector('header select[aria-label="Modo de visualização"]')?.value === ${JSON.stringify(value)} && !document.querySelector('header select').disabled`, `modo ${value}`);
    };

    const initialCatalog = makeRun65Catalog(modelsDir);
    await main(`(() => {
      const req = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json');
      const { ipcMain, shell } = req('electron');
      globalThis.__run65State = { tinyInstalled: false, vulkanInstalled: true, ollamaInstalled: true };
      globalThis.__run65Catalog = ${JSON.stringify(initialCatalog)};
      shell.openPath = async p => { globalThis.__run65Opened = p; return ''; };
      ipcMain.removeHandler('list-model-catalog');
      ipcMain.handle('list-model-catalog', () => {
        const st = globalThis.__run65State;
        const cat = structuredClone(globalThis.__run65Catalog);
        const tiny = cat.asr.find(a => a.id === 'tiny');
        tiny.ctranslate2.installed = st.tinyInstalled;
        tiny.ctranslate2.size_bytes = st.tinyInstalled ? 82_000_000 : 0;
        const small = cat.asr.find(a => a.id === 'small');
        small.vulkan.installed = st.vulkanInstalled;
        small.vulkan.size_bytes = st.vulkanInstalled ? 487_000_000 : 0;
        if (!st.ollamaInstalled) {
          cat.ollama.installed_models = [];
          cat.ollama.recommendations.catalog[0].installed = false;
        }
        return cat;
      });
      ipcMain.removeHandler('run-task');
      ipcMain.handle('run-task', async (event, action, payload) => {
        if (action === 'install-model') {
          event.sender.send('task-event', {
            t: 'task-progress',
            fraction: 0.45,
            message: 'Baixando ' + payload.model + ' (simulado)',
            downloaded_bytes: 36_000_000,
            total_bytes: 82_000_000,
            speed_bps: 4_000_000,
            eta_seconds: 12,
            indeterminate: false,
          });
          await new Promise(r => setTimeout(r, 80));
          if (payload.model === 'tiny') globalThis.__run65State.tinyInstalled = true;
          return { ok: true, kind: payload.kind, model: payload.model, message: 'Modelo ' + payload.model + ' instalado.' };
        }
        if (action === 'uninstall-model') {
          if (payload.kind === 'asr-vulkan' && payload.model === 'small') globalThis.__run65State.vulkanInstalled = false;
          if (payload.kind === 'asr-ctranslate2' && payload.model === 'tiny') globalThis.__run65State.tinyInstalled = false;
          return { ok: true, kind: payload.kind, model: payload.model, message: 'Modelo ' + payload.model + ' desinstalado.' };
        }
        return { ok: true };
      });
    })()`);

    await click('Configurações');
    await wait(`Boolean([...document.querySelectorAll('[role="tablist"][aria-label="Configurações"] button')].find(b => b.textContent === 'Modelos e Downloads'))`, 'aba Modelos e Downloads');
    await ui(`[...document.querySelectorAll('[role="tablist"][aria-label="Configurações"] button')].find(b => b.textContent === 'Modelos e Downloads').click()`);
    await wait(`Boolean(document.querySelector('progress.lauda-disk-progress'))`, 'barra de disco visível');

    // 1) Verifica ordem das seções, cabeçalho de armazenamento e botão Abrir pasta.
    const simpleCheck = await ui(`(() => {
      const panel = document.querySelector('[role="tabpanel"]:not([hidden])');
      const text = panel.innerText;
      const idxStorage = text.indexOf('Modelos locais e armazenamento');
      const idxWhisper = text.indexOf('1. Modelo de Transcrição');
      const idxOllama = text.indexOf('2. Modelo de Resumo');
      const idxDiarize = text.indexOf('3. Identificação de Vozes');
      const idxPrefs = text.indexOf('Preferências de download');
      const detailsOpen = panel.querySelector('details')?.open ?? null;
      return { text, idxStorage, idxWhisper, idxOllama, idxDiarize, idxPrefs, detailsOpen };
    })()`);

    assert.ok(simpleCheck.idxStorage >= 0 && simpleCheck.idxStorage < simpleCheck.idxWhisper);
    assert.ok(simpleCheck.idxWhisper < simpleCheck.idxOllama && simpleCheck.idxOllama < simpleCheck.idxDiarize);
    assert.ok(simpleCheck.idxDiarize < simpleCheck.idxPrefs);
    assert.equal(simpleCheck.detailsOpen, false, 'Preferências de download deve iniciar recolhida');
    assert.match(simpleCheck.text, /Banda: Ilimitada · Reserva mínima: 1 GB/);
    assert.doesNotMatch(simpleCheck.text, /CTranslate2|GGML|ONNX|HTTP Range|Tentativas automáticas em falha/);

    await ui(`document.querySelector('button[aria-label="Abrir pasta dos modelos"]').click()`);
    await until(() => main(`globalThis.__run65Opened === ${JSON.stringify(modelsDir)}`), 'Abrir pasta abre models_dir');

    // 2) Modo Avançado: verifica remoção de texto repetido por card, alinhamento de variantes, cores/ícones consistentes em GGML Vulkan.
    await setMode('advanced');
    await wait(`document.body.innerText.includes('GGML Vulkan')`, 'variantes avançadas visíveis');
    const advCheck = await ui(`(() => {
      const panel = document.querySelector('[role="tabpanel"]:not([hidden])');
      const text = panel.innerText;
      const sharedMatches = text.match(/Transcrição na Radeon RX 580 Series via Vulkan; backend verificado durante a inferência\\./g) || [];
      const ggmlDelBtn = panel.querySelector('button[aria-label="Desinstalar small (GGML Vulkan)"]');
      const ggmlRow = ggmlDelBtn?.closest('.grid');
      const ggmlPill = ggmlRow?.querySelector('span.rounded-full');
      const ggmlHasIcon = Boolean(ggmlDelBtn?.querySelector('svg'));
      const ggmlIsEmerald = ggmlPill?.className.includes('emerald') ?? false;
      const ggmlText = ggmlRow?.innerText || '';
      const dlSummary = panel.querySelector('section[aria-label="Limitação e tratamento de downloads"] summary')?.innerText || '';
      return {
        sharedCount: sharedMatches.length,
        hasUniqueMediumReason: text.includes('VRAM estimada suficiente; pesos GGML Vulkan ainda não baixados.'),
        ggmlHasIcon,
        ggmlIsEmerald,
        ggmlText,
        dlSummary,
      };
    })()`);

    assert.equal(advCheck.sharedCount, 1, 'frase compartilhada de hardware deve aparecer apenas uma vez na seção');
    assert.equal(advCheck.hasUniqueMediumReason, true, 'motivo específico do modelo medium continua visível');
    assert.equal(advCheck.ggmlHasIcon, true, 'Desinstalar GGML Vulkan deve ter ícone consistente');
    assert.equal(advCheck.ggmlIsEmerald, true, 'GGML Vulkan instalado deve usar badge verde consistente');
    assert.match(advCheck.ggmlText, /Instalado · 464,4 MB/);
    assert.match(advCheck.dlSummary, /Limitação e tratamento de downloads/);

    // 3) Expandir Limitação de downloads, alterar preset de velocidade e salvar em SettingsPage.
    await ui(`document.querySelector('section[aria-label="Limitação e tratamento de downloads"] summary').click()`);
    await wait(`document.querySelector('section[aria-label="Limitação e tratamento de downloads"] details').open === true`, 'seção de limites expandida');
    await click('10 MB/s');
    await wait(`document.body.innerText.includes('Alterações não salvas')`, 'barra suja em Configurações');
    await click('Salvar configurações');
    await wait(`!document.body.innerText.includes('Alterações não salvas')`, 'limites salvos');
    assert.equal((await ui('window.laudaAPI.getPrefs()')).download_limits.max_mb_per_sec, 10);

    // 4) Baixar variante no modo Avançado e usar/desinstalar com confirmação <dialog>.
    await ui(`document.querySelector('button[aria-label="Baixar tiny (CTranslate2)"]').click()`);
    await wait(`Boolean(document.querySelector('button[aria-label="Desinstalar tiny (CTranslate2)"]'))`, 'tiny instalado após download simulado');
    await ui(`document.querySelector('button[aria-label="Usar modelo de transcrição tiny"]').click()`);
    await wait(`document.body.innerText.includes('Selecionado para transcrição: tiny')`, 'tiny selecionado via botão Usar');

    await ui(`document.querySelector('button[aria-label="Desinstalar small (GGML Vulkan)"]').click()`);
    await wait(`Boolean(document.querySelector('dialog[open]'))`, 'diálogo de confirmação de desinstalação aberto');
    assert.match(await ui(`document.querySelector('dialog[open]').innerText`), /Desinstalar modelo Whisper small \(GGML Vulkan\)\?/);
    await ui(`document.querySelector('dialog[open] button:last-child').click()`);
    await wait(`!document.querySelector('dialog[open]') && Boolean(document.querySelector('button[aria-label="Baixar small (GGML Vulkan)"]'))`, 'GGML Vulkan desinstalado após confirmação');

    // 5) Temas claro/escuro e larguras 1280x720, 1366x768, 1920x1080 e 640x453 sem overflow horizontal.
    for (const uiMode of ['simple', 'advanced']) {
      await setMode(uiMode);
      for (const dark of [false, true]) {
        if ((await ui(`document.documentElement.classList.contains('dark')`)) !== dark) {
          await ui(`document.querySelector('header button[aria-label^="Modo "]').click()`);
        }
        await wait(`document.documentElement.classList.contains('dark') === ${dark}`, `tema ${dark}`);
        for (const [width, height] of [[1280, 720], [1366, 768], [1920, 1080], [640, 453]]) {
          await ui.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
          assert.ok(
            await ui('document.documentElement.scrollWidth <= window.innerWidth + 1'),
            `sem overflow horizontal em ${uiMode} (${dark ? 'escuro' : 'claro'}) ${width}x${height}`,
          );
        }
      }
    }
    await ui.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });

    return {
      status: 'aprovado',
      storageHeaderAndProgress: true,
      openFolderButton: true,
      sectionOrder: true,
      deduplicatedHardwareReason: true,
      alignedVariantsAndConsistentGgml: true,
      collapsibleDownloadLimitsSaved: true,
      simulatedInstallSelectAndDialogUninstall: true,
      responsiveLightDark: ['1280x720', '1366x768', '1920x1080', '640x453'],
    };
  } finally {
    await terminateTree(child);
  }
}
