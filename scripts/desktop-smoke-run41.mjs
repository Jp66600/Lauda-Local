import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';

export async function checkRun41({ temporary, launch, connect, connectSocket, terminateTree, until }) {
  const profile = path.join(temporary, 'profile-run41');
  const output = path.join(temporary, 'out-run41');
  const logs = path.join(profile, 'logs');
  const checkpoints = path.join(profile, 'checkpoints');
  const logText = 'INFO RUN-41 registro de teste';
  const model = 'qwen3:0.6b';
  for (const folder of [logs, checkpoints, output]) fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(logs, 'lauda-worker.log'), logText);

  const ollama = createServer((request, response) => {
    const data = {
      '/api/version': { version: '0.0.41' },
      '/api/tags': { models: [{ name: model, size: 500_000_000 }] },
      '/api/ps': { models: [{ name: model, size: 2 * 1024 ** 3, size_vram: 500_000_000 }] },
      '/api/show': { model_info: { 'fixture.context_length': 8192 } },
    }[request.url];
    response.writeHead(data ? 200 : 404, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(data ?? {}));
  });
  await new Promise(resolve => ollama.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${ollama.address().port}`;
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({
    ui_mode: 'advanced', theme: 'claro', ollama_model: model,
    options: { output_dir: output, ollama_host: endpoint, cpu_threads: 3, asr_chunk_seconds: 60 },
  }));
  const child = launch(profile, [], { OLLAMA_HOST: endpoint });
  try {
    const ui = await connect(profile, child);
    const main = await connectSocket(await until(() => child.inspector, 'RUN-41 inspetor'));
    await main(`(() => {
      const electron = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json')('electron');
      electron.shell.openPath = async folder => { globalThis.run41Folder = folder; return ''; };
      electron.clipboard.writeText = text => { globalThis.run41Clipboard = text; };
    })()`);
    const wait = (expression, label) => until(() => ui(expression), `RUN-41 ${label}`);
    const click = async (label, selector = 'button') => {
      const control = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(element => element.getClientRects().length && (element.textContent.trim() === ${JSON.stringify(label)} || element.getAttribute('aria-label') === ${JSON.stringify(label)}))`;
      await wait(`Boolean(${control})`, label);
      await ui(`${control}.click()`);
    };
    const fill = (label, value) => ui(`(() => {
      const input = [...document.querySelectorAll('label')].find(label => label.textContent.trim() === ${JSON.stringify(label)}).control;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const prefs = () => ui('window.laudaAPI.getPrefs()');
    const folderOpened = folder => until(() => main(`globalThis.run41Folder === ${JSON.stringify(folder)}`), 'RUN-41 destino de Abrir pasta');
    const notice = text => `document.querySelector('[role="status"].fixed')?.textContent.includes(${JSON.stringify(text)})`;

    await click('Abrir pasta');
    await folderOpened(output);
    await click('Configurações');
    await wait(`Boolean(document.querySelector('[role="tab"][aria-selected="true"]'))`, 'abas de Configurações carregadas');
    await ui(`document.querySelector('[role="tab"][aria-selected="true"]').focus()`);
    await ui.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    await wait(`document.activeElement.textContent === 'Resumo e IA (Ollama)' && document.activeElement.getAttribute('aria-selected') === 'true'`, 'abas por teclado');
    await wait(`document.querySelector('[aria-label="Diagnóstico Ollama"]')?.innerText.includes('2,00 GiB')`, 'memória de Ollama em GiB');
    const diagnosis = await ui(`document.querySelector('[aria-label="Diagnóstico Ollama"]').innerText`);
    assert.match(diagnosis, /500,0 MB/);
    assert.match(diagnosis, /Disponível/);
    assert.doesNotMatch(diagnosis, /2147483648|500000000|fabricante/);
    const advanced = 'Parâmetros avançados de timeout / contexto / reserva';
    assert.equal(await ui(`document.querySelector('[aria-label="Modelo de reserva"]').closest('details').open`), false);
    await click(advanced, 'summary');
    await fill('Prazo do título (s)', '90');
    await click('Geral', '[role="tab"]');
    await ui(`[...document.querySelectorAll('label')].find(label => label.textContent === 'Criar ZIP das entregas por padrão').control.click()`);
    await wait('document.body.innerText.includes("Alterações não salvas")', 'indicador de rascunho');
    await click('Salvar configurações');
    await wait(notice('Configurações salvas.'), 'confirmação fixa de salvamento');
    let saved = await prefs();
    assert.equal(saved.options.create_zip, true);
    assert.equal(saved.options.ollama_title_timeout, 90);
    assert.equal(saved.options.cpu_threads, 3);
    await click('Resumo e IA (Ollama)', '[role="tab"]');
    await fill('Destino do Ollama', '');
    await click('Salvar configurações');
    await until(async () => (await prefs()).options.ollama_host === undefined, 'RUN-41 remove o endereço salvo');
    const fromEnvironment = await ui('window.laudaAPI.listOllamaModels()');
    assert.equal(fromEnvironment.diagnosis.endpoint.host, endpoint);
    await wait('!document.body.innerText.includes("Alterações não salvas")', 'rascunho limpo após salvar');
    const assertSettingsSticky = async (label, allowStickyScroll = true) => {
      const check = await ui(`(() => {
        const main = document.getElementById('main-content');
        const max = Math.max(0, main.scrollHeight - main.clientHeight);
        main.scrollTop = Math.min(180, max);
        const mainRect = main.getBoundingClientRect();
        const sticky = document.querySelector('[data-testid="settings-sticky-header"]');
        const sr = sticky.getBoundingClientRect();
        const panel = document.querySelector('[role="tabpanel"]:not([hidden])');
        const hits = [];
        for (const x of [mainRect.left + 8, sr.left + 40, sr.left + sr.width / 2, sr.right - 40, mainRect.left + main.clientWidth - 8]) {
          for (const y of [mainRect.top + 2, sr.top + 4, sr.bottom - 2]) {
            if (x <= mainRect.left || x >= mainRect.left + main.clientWidth) continue;
            const el = document.elementFromPoint(x, y);
            if (el && panel.contains(el)) hits.push({ x, y, tag: el.tagName });
          }
        }
        const horizOverflow = main.scrollWidth > main.clientWidth + 1;
        return { scrollTop: main.scrollTop, mainTop: Math.round(mainRect.top), stickyTop: Math.round(sr.top), hits, horizOverflow };
      })()`);
      assert.equal(check.horizOverflow, false, `RUN-41 overflow horizontal em ${label}`);
      assert.deepEqual(check.hits, [], `RUN-41 vazamento de conteúdo acima/atrás das abas em ${label}: ${JSON.stringify(check)}`);
      if (allowStickyScroll && check.scrollTop >= 24) {
        assert.ok(Math.abs(check.stickyTop - check.mainTop) <= 1, `RUN-41 lacuna acima da barra de abas em ${label}: ${JSON.stringify(check)}`);
      }
      await ui(`document.getElementById('main-content').scrollTop = 0`);
    };
    await assertSettingsSticky('Resumo e IA limpo');
    await fill('Modelo preferido', 'rascunho:1');
    await assertSettingsSticky('Resumo e IA com rascunho');
    await click('Pessoas e Vozes', '[role="tab"]');
    assert.equal(await ui(`document.body.innerText.includes('Salvar configurações')`), false);
    await click('Ajuda');
    await wait('document.querySelector("dialog[open]")?.ariaLabel === "Alterações não salvas nas configurações"', 'proteção de navegação');
    await click('Continuar editando', 'dialog[open] button');
    await click('Resumo e IA (Ollama)', '[role="tab"]');
    assert.equal(await ui(`document.querySelector('[aria-label="Modelo preferido"]').value`), 'rascunho:1');
    await click('Descartar');
    assert.equal(await ui(`document.querySelector('[aria-label="Modelo preferido"]').value`), model);
    assert.equal((await prefs()).ollama_model, model);

    await click('Manutenção e Dados', '[role="tab"]');
    await click('Abrir pasta dos pontos de retomada');
    await folderOpened(checkpoints);
    await click('Reorganizar trabalhos antigos', 'summary');
    await fill('Pasta antiga de saída', output);
    await click('Abrir pasta antiga de saída');
    await folderOpened(output);
    await fill('Destino Lauda-Transcrições', checkpoints);
    await click('Abrir pasta de destino da reorganização');
    await folderOpened(checkpoints);

    await click('Desempenho');
    await wait(`document.querySelector('[role="group"][aria-label="Perfis prontos de uso da máquina"]')?.querySelectorAll('button').length === 4`, 'quatro perfis de desempenho');
    await ui(`document.querySelector('[aria-label="Perfis prontos de uso da máquina"] button').click()`);
    await click('Ajuste fino do motor', 'summary');
    assert.equal(await ui(`document.querySelector('[aria-label="Threads por motor (0 = limite de CPU)"]').value`), '3');
    await fill('Threads por motor (0 = limite de CPU)', '2');
    await fill('Janelas ASR para retomada (0 = contínuo)', '30');
    await click('Salvar limites');
    await wait(notice('Desempenho salvo'), 'confirmação de desempenho');
    saved = await prefs();
    assert.equal(saved.options.cpu_threads, 2);
    assert.equal(saved.options.asr_chunk_seconds, 30);
    assert.equal(saved.options.create_zip, true);

    await click('Logs');
    await wait(`document.querySelector('[aria-label="Conteúdo do registro"]')?.textContent.includes(${JSON.stringify(logText)})`, 'registro carregado');
    await click('Abrir pasta dos logs');
    await folderOpened(logs);
    await click('Copiar');
    await wait(notice('Copiado para a área de transferência.'), 'confirmação da cópia');
    assert.equal(await main('globalThis.run41Clipboard'), logText);
    assert.ok(await ui(`[...document.querySelectorAll('button')].some(button => button.textContent === '✓ Copiado')`));
    await wait(`!(${notice('Copiado para a área de transferência.')}) && [...document.querySelectorAll('button')].some(button => button.textContent === 'Copiar')`, 'feedback volta ao estado inicial');

    await click('Ajuda');
    await wait(`document.body.innerText.includes('Atalhos de teclado')`, 'quadro de atalhos na Ajuda');
    const helpText = await ui(`document.getElementById('main-content').innerText`);
    assert.doesNotMatch(helpText, /Reunião com falantes|Legendar vídeo|pasta local, objetivo|clique em Verificar/i);
    assert.match(helpText, /Ctrl\s*\+\s*K|Ctrl\s*K/);
    assert.match(helpText, /Alt\s*\+\s*↑|Alt\s*↑/);
    await fill('Filtrar tópicos e atalhos', 'Vulkan');
    await wait(`document.getElementById('main-content')?.querySelector('[role="status"]')?.textContent.includes('encontrad')`, 'filtro na Ajuda');
    await click('Limpar filtro');
    await click('Como transcrever uma reunião', 'summary');
    await click('Abrir Novo trabalho');
    assert.equal(await ui('document.title'), 'Novo trabalho — Lauda Local');
    return { status: 'aprovado', settingsPersisted: true, keyboardTabs: true, hostReset: true, humanMemoryUnits: true, folderTargets: true, copyAndToastReset: true, taskHelp: true, helpShortcutsAndFilter: true };
  } finally {
    await terminateTree(child);
    await new Promise(resolve => ollama.close(resolve));
  }
}
