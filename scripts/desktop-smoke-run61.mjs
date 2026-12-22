import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Real Chromium layout/focus/scroll and real queue IPC, with isolated data and no inference.
export async function checkRun61({ temporary, media, launch, connect, connectSocket, terminateTree, until }) {
  const profile = path.join(temporary, 'profile-run61');
  const output = path.join(temporary, 'out-run61');
  fs.mkdirSync(profile); fs.mkdirSync(output);
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({ ui_mode: 'advanced', options: { output_dir: output } }));
  fs.writeFileSync(path.join(output, 'sessao.transcript.txt'), 'Transcrição de regressão.');
  fs.writeFileSync(path.join(output, 'sessao.data.json'), JSON.stringify({
    source: { name: 'sessao.wav' }, probe: { duration: 120 }, outputs: {},
    segments: Array.from({ length: 12 }, (_, i) => ({ id: i, start: i * 10, end: i * 10 + 9, speaker: 'Ana', text: `Fala ${i + 1} de regressão ${i === 11 ? 'destino' : 'comum'}.` })),
  }));
  const child = launch(profile);
  try {
    const ui = await connect(profile, child);
    const wait = async (expression, label) => {
      const end = Date.now() + 15000;
      while (Date.now() < end) {
        if (await ui(expression)) return;
        await new Promise(resolve => setTimeout(resolve, 80));
      }
      throw new Error(`RUN-61 ${label}: ${String(await ui('document.body.innerText')).slice(0, 2200)}`);
    };
    const click = text => ui(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled); if (!b) throw new Error('Botão indisponível: ' + ${JSON.stringify(text)}); b.click(); })()`);
    const main = await connectSocket(await until(() => child.inspector));
    await main(`(() => {
      const { ipcMain, BrowserWindow } = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json')('electron');
      BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(false);
      ipcMain.removeHandler('select-files'); ipcMain.handle('select-files', () => ${JSON.stringify(media)});
    })()`);
    const measurements = [];
    const assertShell = async label => {
      const state = await ui(`(() => {
        const sidebar = document.querySelector('aside'); const header = document.querySelector('header');
        const shell = sidebar.parentElement; const column = header.parentElement;
        const roots = [document.documentElement, document.body, document.getElementById('root'), shell, column];
        const rect = e => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
        const reachable = e => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); };
        return { roots: roots.map(e => ({ top: e.scrollTop, left: e.scrollLeft })), sidebar: rect(sidebar), header: rect(header),
          navReachable: [...sidebar.querySelectorAll('nav button')].every(reachable),
          headerReachable: reachable(header.querySelector('select')), height: innerHeight };
      })()`);
      assert.ok(state.roots.every(r => r.top === 0 && r.left === 0), `${label}: raízes não podem rolar: ${JSON.stringify(state)}`);
      assert.equal(state.sidebar.top, 0, `${label}: lateral no topo`);
      assert.equal(state.header.top, 0, `${label}: cabeçalho no topo`);
      assert.ok(state.sidebar.bottom <= state.height && state.header.bottom <= state.height, `${label}: shell dentro da janela`);
      assert.ok(state.navReachable && state.headerReachable, `${label}: navegação e cabeçalho clicáveis`);
      measurements.push(label);
      console.error(`[run61] ${label}: aprovado`);
    };
    const navigate = async label => {
      // Use actual pointer input, so an offscreen sidebar cannot pass via HTMLElement.click().
      const point = await ui(`(() => { const b = [...document.querySelectorAll('aside nav button')].find(b => b.getAttribute('aria-label') === ${JSON.stringify(label)}); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await ui.cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point });
      await wait(`document.querySelector('header h2')?.textContent === ${JSON.stringify(label)} && !document.querySelector('[data-testid="page-loading-fallback"]')`, `navegar para ${label}`);
    };
    await wait(`document.querySelector('input[required]')?.value === ${JSON.stringify(output)}`, 'preferências isoladas');
    // Unrestricted scrollIntoView and implicit focus were sufficient to move the hidden shell.
    await ui(`(() => { const e = document.querySelector('main').lastElementChild; e.scrollIntoView({ block: 'start' }); })()`);
    await assertShell('scrollIntoView nativo em Novo trabalho');
    await click('Selecionar arquivos');
    await wait(`document.body.innerText.includes('2 arquivo(s) selecionado(s)')`, 'seleção de mídia');
    await click('Adicionar à fila');
    await wait(`document.querySelectorAll('li[data-queue-id]').length === 2`, 'enfileirar pela UI');
    await wait(`document.activeElement?.contains(document.querySelector('[aria-label="Fila de processamento"]'))`, 'foco automático da fila');
    assert.ok(await ui(`document.querySelector('main').scrollTop > 0`), 'main deve rolar para a fila');
    await assertShell('enfileirar e focar fila');
    await ui(`(() => { const q = document.querySelectorAll('li[data-queue-id]')[1]; q.focus(); q.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true })); })()`);
    await wait(`document.activeElement?.matches('li[data-queue-id]')`, 'foco após reordenar');
    await assertShell('reordenação da fila');
    // Minimal reproduction of an overflowing flex child (e.g. a long panel during
    // focus/layout changes). This must not turn a clipped ancestor into a hidden
    // programmatic scroll area even when content temporarily exceeds the viewport.
    await ui(`(() => {
      const probe = document.createElement('div'); probe.id = 'run61-overflow-probe';
      probe.style.cssText = 'height:200vh;flex-shrink:0;display:flex;align-items:end';
      const input = document.createElement('input'); probe.append(input);
      document.querySelector('header').parentElement.append(probe);
      input.scrollIntoView({ block: 'nearest' }); input.focus();
    })()`);
    await assertShell('foco em conteúdo que excede a coluna flex');
    await ui(`document.getElementById('run61-overflow-probe').remove()`);

    const resolutions = [[1280, 720], [1920, 1080], [800, 600]];
    for (const [width, height] of resolutions) {
      await ui.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      for (const page of ['Configurações', 'Resultados', 'Editor de vídeo', 'Desempenho', 'Logs', 'Ajuda', 'Novo trabalho']) {
        await navigate(page);
        await ui(`(() => {
          const m = document.querySelector('main');
          const targets = [...m.querySelectorAll('input, button, textarea, select, summary, [tabindex="0"]')].filter(e => !e.disabled && e.getClientRects().length);
          const e = targets.at(-1) || m.lastElementChild;
          e.scrollIntoView({ block: 'start', inline: 'nearest' }); e.focus();
          // Even explicit programmatic scroll attempts must leave non-scrollable ancestors at zero.
          for (const root of [document.documentElement, document.body, document.getElementById('root'), document.querySelector('aside').parentElement, document.querySelector('header').parentElement]) root.scrollTo(300, 300);
        })()`);
        await assertShell(`${page} ${width}x${height}`);
      }
      await click('Ver fila (2)');
      await assertShell(`Ver fila ${width}x${height}`);
      await navigate('Configurações');
      await click('Resumo e IA (Ollama)');
      await ui(`document.querySelector('main').scrollTop = 10000`);
      await ui(`document.querySelector('[role="tab"][aria-selected="true"]').focus()`);
      for (const type of ['keyDown', 'keyUp']) await ui.cdp('Input.dispatchKeyEvent', { type, key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
      await wait(`document.querySelector('[role="tab"][aria-selected="true"]')?.textContent === 'Modelos e Downloads'`, 'troca de aba por teclado');
      await assertShell(`abas de Configurações ${width}x${height}`);
      await navigate('Resultados');
      await wait(`Boolean([...document.querySelectorAll('[role="tab"]')].find(e => e.textContent === 'Transcrição'))`, 'resultado disponível');
      await click('Transcrição');
      await wait(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Editar' && !b.disabled))`, 'transcrição carregada');
      await click('Editar');
      await wait(`Boolean(document.querySelector('[aria-label^="Editor de trechos de"]'))`, 'editor da transcrição');
      await click('Localizar / Substituir (Ctrl+H)');
      await wait(`document.activeElement === document.querySelector('input[aria-label="Localizar na transcrição"]')`, 'foco do campo de busca');
      await ui(`(() => { const e = document.querySelector('input[aria-label="Localizar na transcrição"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, 'destino'); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await wait(`document.body.innerText.includes('1 de 1 ocorrência')`, 'busca na transcrição');
      const before = await ui(`document.querySelector('main').scrollTop`);
      await ui(`[...document.querySelectorAll('[aria-label="Localizar e substituir na transcrição"] button')].find(b => b.textContent.trim() === 'Próxima').click()`);
      await wait(`document.querySelector('[aria-label^="Editor de trechos de"]').scrollTop > 0`, 'rolagem interna até ocorrência');
      assert.equal(await ui(`document.querySelector('main').scrollTop`), before, 'buscar deve rolar apenas o editor');
      await assertShell(`busca na transcrição ${width}x${height}`);
      // Native focus via Tab also keeps the shell fixed and the focused field visible.
      for (const type of ['keyDown', 'keyUp']) await ui.cdp('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      await assertShell(`foco por teclado ${width}x${height}`);
    }
    // Header shortcut exercises the focusQueueToken path after changing screens.
    await ui(`window.laudaAPI.pauseQueue()`);
    await wait(`Boolean(document.querySelector('[data-testid="global-activity-pill"]'))`, 'atalho global da fila');
    await navigate('Ajuda');
    await ui(`document.querySelector('[data-testid="global-activity-pill"]').click()`);
    await wait(`document.activeElement?.contains(document.querySelector('[aria-label="Fila de processamento"]'))`, 'fila pelo cabeçalho');
    await assertShell('atalho do cabeçalho para fila');
    return { status: 'aprovado', resolutions, checks: measurements, realQueueIpc: true, inference: false, implicitDownloads: 0 };
  } finally { await terminateTree(child); }
}
