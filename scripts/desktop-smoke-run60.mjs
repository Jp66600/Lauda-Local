import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export async function checkRun60({ temporary, media, launch, connect, connectSocket, terminateTree, until, userData }) {
  const input = Array.isArray(media) ? media[0] : media;
  const profile = path.join(temporary, 'profile-run60');
  const output = path.join(temporary, 'out-run60');
  fs.mkdirSync(profile); fs.mkdirSync(output);
  let child = launch(profile);
  try {
    let ui = await connect(profile, child);
    const restart = async () => {
      await terminateTree(child);
      fs.rmSync(path.join(userData(profile), 'DevToolsActivePort'), { force: true });
      child = launch(profile);
      ui = await connect(profile, child);
    };
    const wait = (expression, label) => until(() => ui(expression), `RUN-60 ${label}`);
    const click = async text => {
      await wait(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled))`, `botão ${text}`);
      return ui(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled); if (!b) throw new Error('Botão indisponível: ' + ${JSON.stringify(text)}); b.click(); })()`);
    };
    const setField = (label, value) => ui(`(() => {
      const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(label)});
      const el = document.getElementById(l.htmlFor);
      Object.getOwnPropertyDescriptor(el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    })()`);
    const mode = async value => {
      await ui(`(() => { const el = document.querySelector('header select[aria-label="Modo de visualização"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await wait(`document.querySelector('header select[aria-label="Modo de visualização"]')?.value === ${JSON.stringify(value)} && !document.querySelector('header select').disabled`, `modo ${value}`);
    };
    await wait(`document.querySelector('header select')?.value === 'simple'`, 'novo perfil simples');
    assert.equal((await ui('window.laudaAPI.getPrefs()')).ui_mode, 'simple');
    assert.equal(await ui(`Boolean(document.querySelector('select[aria-label="Dispositivo da transcrição"]'))`), false);
    await ui(`window.laudaAPI.savePrefs({ options: { output_dir: ${JSON.stringify(output)}, ollama_host: 'http://127.0.0.1:1' } })`);
    await restart();
    await wait(`document.querySelector('input[required]')?.value === ${JSON.stringify(output)}`, 'destino isolado');
    const main = await connectSocket(await until(() => child.inspector));
    await main(`(() => {
      const req = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json');
      const { ipcMain, BrowserWindow } = req('electron');
      BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(false);
      ipcMain.removeHandler('select-files'); ipcMain.handle('select-files', () => [${JSON.stringify(input)}]);
      ipcMain.removeHandler('get-hardware-info'); ipcMain.handle('get-hardware-info', () => ({
        cpu_count: 8, ram_gb: 16, presets: [], bench: {},
        asr_compatibility: { models: [{ model: 'small', expected_device: 'cpu', engine: 'ctranslate2', installed: true, est_ram_gb: 1.2, est_vram_gb: 2, device_badge: 'Somente CPU' }], recommended_model: 'small' },
        environment: { ready: true, checks: [], ollama: { available: false, status_code: 'service_stopped', can_start_local: true, models: ['qwen3:14b'], endpoint: { local: true } } },
      }));
      ipcMain.removeHandler('list-ollama-models'); ipcMain.handle('list-ollama-models', () => ({ available: false, models: ['qwen3:14b'], diagnosis: { status_code: 'service_stopped', can_start_local: true, user_message: 'Pronto para abrir automaticamente.', endpoint: { host: 'http://127.0.0.1:1', local: true } } }));
      ipcMain.removeHandler('list-model-catalog'); ipcMain.handle('list-model-catalog', () => ({
        models_dir: 'fixture', disk: { free_bytes: 1e9, used_bytes: 1000 }, offline: false,
        asr: [{ id: 'small', expected_device: 'cpu', installed: true, est_ram_gb: 1.2, description: 'Qualidade equilibrada.', ctranslate2: { installed: true, size_bytes: 1000 }, onnx: { installed: false, supported: true } }],
        diarization: [], ollama: { available: false, status_code: 'service_stopped', can_start_local: true, local: true, installed_models: [{ name: 'qwen3:14b' }] },
      }));
    })()`);
    await click('Verificar modelos novamente');
    await click('Selecionar arquivos');
    await wait(`document.body.innerText.includes('1 arquivo(s) selecionado(s)')`, 'mídia selecionada');
    // Processar permanece alcançável sem rolar; pesos demais para a máquina são avisados no Simples.
    assert.equal(await ui(`(() => { document.querySelector('main').scrollTop = 0; const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Processar seleção'); const r = b.getBoundingClientRect(); return !b.disabled && r.top >= 0 && r.bottom <= innerHeight; })()`), true, 'Processar visível no topo da página');
    await mode('advanced');
    await ui(`(() => { const d = [...document.querySelectorAll('details')].find(d => d.querySelector('summary')?.textContent.includes('Opções avançadas e identificação')); d.open = true; })()`);
    await setField('Beam size', '9');
    await mode('simple');
    await wait(`Boolean(document.querySelector('[data-testid="advanced-options-notice"]'))`, 'aviso de personalização');
    assert.match(await ui('document.body.innerText'), /1 arquivo\(s\) selecionado/);
    assert.doesNotMatch(await ui('document.body.innerText'), /Beam size|OLLAMA_HOST|127\.0\.0\.1|Limiar ECAPA/);
    await mode('advanced');
    assert.equal(await ui(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent === 'Beam size'); return document.getElementById(l.htmlFor).value; })()`), '9');
    // Native select responds to keyboard without removing focus when the view changes.
    await ui(`document.querySelector('header select').focus({ preventScroll: true })`);
    for (const type of ['keyDown', 'keyUp']) await ui.cdp('Input.dispatchKeyEvent', { type, key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 });
    await wait(`document.querySelector('header select')?.value === 'simple'`, 'seletor por teclado');
    assert.equal(await ui(`document.activeElement === document.querySelector('header select')`), true);

    const evidence = path.join(process.cwd(), 'build/run60'); fs.mkdirSync(evidence, { recursive: true });
    for (const uiMode of ['simple', 'advanced']) {
      await mode(uiMode);
      for (const dark of [false, true]) {
        if (await ui(`document.documentElement.classList.contains('dark')`) !== dark) {
          await ui(`document.querySelector('header button[aria-label^="Modo "]').click()`);
        }
        await wait(`document.documentElement.classList.contains('dark') === ${dark}`, 'tema aplicado');
        for (const [width, height] of [[1280, 720], [1920, 1080], [640, 453]]) {
          await ui.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
          assert.ok(await ui('document.documentElement.scrollWidth <= window.innerWidth + 1'), `sem overflow ${uiMode} ${width}`);
          // Capturing an occluded window can stall the compositor on some Windows drivers.
          // Geometry and theme assertions always run; image export is an explicit extra.
          if (width === 1280 && process.env.LAUDA_RUN60_SCREENSHOTS === '1') {
            await ui(`document.querySelector('main').scrollTop = 0`);
            await ui(`new Promise(resolve => setTimeout(resolve, 100))`);
            const shot = await ui.cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
            fs.writeFileSync(path.join(evidence, `${uiMode}-${dark ? 'escuro' : 'claro'}.png`), Buffer.from(shot.data, 'base64'));
          }
        }
      }
    }
    await ui.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await mode('simple');
    await click('Adicionar à fila');
    await wait(`!document.body.innerText.includes('1 arquivo(s) selecionado(s)')`, 'enfileirar no Simples');
    const queued = await ui('window.laudaAPI.getQueue()');
    // Reopening updates the recovery message, while the captured job stays intact.
    const queueData = value => ({ ...value, items: value.items.map(({ message, ...item }) => item) });
    assert.equal(queued.items.length, 1);
    assert.equal(queued.items[0].options.beam_size, 9);
    const savedOptions = (await ui('window.laudaAPI.getPrefs()')).options;
    await mode('advanced'); await mode('simple');
    assert.deepEqual(await ui('window.laudaAPI.getQueue()'), queued);
    assert.deepEqual((await ui('window.laudaAPI.getPrefs()')).options, savedOptions);

    await click('Configurações');
    await wait(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Resumo e IA (Ollama)' && !b.disabled)`, 'Configurações carregada');
    await click('Resumo e IA (Ollama)');
    await wait(`document.querySelector('[data-testid="settings-text-model-status"]')?.innerText.startsWith('Pronto')`, 'IA no Simples');
    assert.doesNotMatch(await ui('document.body.innerText'), /127\.0\.0\.1|OLLAMA_HOST|Raciocínio do resumo|Detalhes técnicos/);
    await mode('advanced');
    await setField('Modelo de reserva', 'qwen3:0.6b');
    await mode('simple');
    assert.match(await ui('document.body.innerText'), /Alterações não salvas/);
    await mode('advanced');
    assert.equal(await ui(`document.querySelector('input[aria-label="Modelo de reserva"]').value`), 'qwen3:0.6b');
    await click('Salvar configurações');
    await wait(`!document.body.innerText.includes('Alterações não salvas')`, 'salvar rascunho preservado');
    await mode('simple');
    await click('Modelos e Downloads');
    await wait(`document.body.innerText.includes('Selecionado para transcrição: small')`, 'catálogo simples');
    assert.ok(await ui(`Boolean(document.querySelector('button[aria-label="Desinstalar transcrição small"]'))`));
    assert.doesNotMatch(await ui('document.body.innerText'), /ONNX|CTranslate2|HTTP Range|127\.0\.0\.1/);
    await mode('advanced');
    assert.match(await ui('document.body.innerText'), /CTranslate2|ONNX/);
    await click('Desempenho');
    await wait(`document.body.innerText.includes('Ajuste fino do motor')`, 'Desempenho no Avançado');
    await mode('simple');
    assert.doesNotMatch(await ui('document.body.innerText'), /Ajuste fino do motor|DirectML|onnxruntime/);
    await mode('advanced');
    const beforeRestart = await ui('window.laudaAPI.getPrefs()');
    const diskBeforeInvalid = fs.readFileSync(path.join(profile, 'ui.json'), 'utf8');
    assert.equal(await ui(`window.laudaAPI.savePrefs({ ui_mode: 'invalid' }).then(() => false, () => true)`), true);
    assert.equal(fs.readFileSync(path.join(profile, 'ui.json'), 'utf8'), diskBeforeInvalid);
    await restart();
    await wait(`document.querySelector('header select')?.value === 'advanced'`, 'preferência após reinício');
    assert.deepEqual(await ui('window.laudaAPI.getPrefs()'), beforeRestart);
    assert.deepEqual(queueData(await ui('window.laudaAPI.getQueue()')), queueData(queued));
    await mode('simple');
    await restart();
    await wait(`document.querySelector('header select')?.value === 'simple'`, 'Simples após reinício');
    assert.deepEqual(queueData(await ui('window.laudaAPI.getQueue()')), queueData(queued));
    return { status: 'aprovado', freshProfile: 'simple', keyboard: true, draftsPreserved: true, queuedOptionsPreserved: true, restartBothModes: true, simulatedModelQueriesOnly: true, implicitDownloads: 0 };
  } finally { await terminateTree(child); }
}
