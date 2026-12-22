import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export async function checkRun52({ temporary, launch, connect, connectSocket, terminateTree, until }) {
  const profile = path.join(temporary, 'profile-run52');
  const logs = path.join(profile, 'logs');
  fs.mkdirSync(logs, { recursive: true });
  const worker = path.join(logs, 'lauda-worker.log');
  const records = Array.from({ length: 12000 }, (_, index) => `${index % 2 ? 'ERROR' : 'INFO'} ação ${index + 1} ${'contexto '.repeat(10)}`);
  const original = records.join('\n') + '\n';
  fs.writeFileSync(worker, original);
  fs.writeFileSync(path.join(logs, 'lauda.log'), 'INFO início\nERROR lauda original\n');
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({ theme: 'claro' }));
  const child = launch(profile);
  try {
    const ui = await connect(profile, child);
    const main = await connectSocket(await until(() => child.inspector, 'RUN-52 inspetor'));
    await main(`(() => {
      const electron = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json')('electron');
      globalThis.run52Dialogs = [];
      globalThis.run52Destination = null;
      globalThis.run52HoldDialog = false;
      globalThis.run52ReleaseDialog = null;
      electron.dialog.showSaveDialog = async options => {
        globalThis.run52Dialogs.push(options);
        if (globalThis.run52HoldDialog) {
          await new Promise(resolve => { globalThis.run52ReleaseDialog = resolve; });
          globalThis.run52HoldDialog = false;
        }
        return globalThis.run52Destination ? { canceled: false, filePath: globalThis.run52Destination } : { canceled: true };
      };
      electron.clipboard.writeText = text => { globalThis.run52Copy = text; };
      electron.shell.showItemInFolder = file => { globalThis.run52Revealed = file; };
    })()`);
    const wait = (expression, label) => until(() => ui(expression), `RUN-52 ${label}`);
    const click = async (label, selector = 'button') => {
      const expression = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(element => element.getClientRects().length && (element.textContent.trim() === ${JSON.stringify(label)} || element.getAttribute('aria-label') === ${JSON.stringify(label)}))`;
      await wait(`Boolean(${expression})`, label);
      await ui(`${expression}.click()`);
    };
    const change = (label, value, tag = 'select') => ui(`(() => {
      const input = document.querySelector('[aria-label="${label}"]');
      Object.getOwnPropertyDescriptor(${tag === 'input' ? 'HTMLInputElement' : 'HTMLSelectElement'}.prototype, 'value').set.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event('${tag === 'input' ? 'input' : 'change'}', { bubbles: true }));
    })()`);
    const rowNumbers = () => ui(`[...document.querySelectorAll('[data-log-line]')].map(row => Number(row.dataset.logLine))`);
    await click('Logs');
    await wait(`document.querySelectorAll('[data-log-line]').length === 400`, '400 linhas no DOM');
    assert.equal((await rowNumbers())[0], 11601);
    assert.equal((await rowNumbers()).at(-1), 12000);
    await wait(`document.body.innerText.includes('somente a cauda')`, 'aviso da cauda');
    await click('Mais antigas');
    assert.equal((await rowNumbers())[0], 11201);
    await click('Mais recentes');
    await change('Filtrar nível', 'error');
    await wait(`document.querySelector('[data-log-line]')?.dataset.logLine === '11202'`, 'números sob filtro');
    assert.ok((await rowNumbers()).every(number => number % 2 === 0));
    await click('Mais antigas');
    assert.equal((await rowNumbers())[0], 10402);
    await click('Ir para o fim');
    await change('Procurar no registro', 'ação 11998 ', 'input');
    await wait(`document.querySelectorAll('[data-log-line]').length === 1 && document.querySelector('[data-log-line]').dataset.logLine === '11998'`, 'busca sem renumerar');
    const selection = await ui(`(() => {
      const content = document.querySelector('[aria-label="Conteúdo do registro"]');
      const range = document.createRange(); range.selectNodeContents(content);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      return { text: selection.toString(), gutter: content.querySelector('[data-line-number]').textContent,
        selectable: getComputedStyle(content.querySelector('[data-line-number]')).userSelect,
        number: getComputedStyle(content.querySelector('[data-line-number]'), '::before').content };
    })()`);
    assert.equal(selection.text.trim(), records[11997].trim());
    assert.equal(selection.gutter, '');
    assert.equal(selection.selectable, 'none');
    assert.equal(selection.number, '"11998"');
    assert.equal(await ui(`document.querySelectorAll('details').length`), 0);
    await click('Copiar');
    assert.equal(await main('globalThis.run52Copy'), records[11997]);
    const exportMeta = await ui(`(() => {
      const buttons = [...document.querySelectorAll('button')];
      const filtered = buttons.find(b => b.textContent.trim().startsWith('Exportar filtrado'));
      const complete = buttons.find(b => b.textContent.trim() === 'Exportar completo');
      return {
        filteredLabel: filtered?.textContent.trim(),
        filteredTitle: filtered?.getAttribute('title'),
        filteredDesc: filtered?.getAttribute('aria-description'),
        completeTitle: complete?.getAttribute('title'),
        completeDesc: complete?.getAttribute('aria-description'),
      };
    })()`);
    assert.equal(exportMeta.filteredLabel, 'Exportar filtrado (1)');
    assert.ok(exportMeta.filteredTitle?.includes('sem números de linha'));
    assert.equal(exportMeta.filteredDesc, exportMeta.filteredTitle);
    assert.ok(exportMeta.completeTitle?.includes('sem filtros nem limite de cauda'));
    assert.equal(exportMeta.completeDesc, exportMeta.completeTitle);

    await main('globalThis.run52HoldDialog = true');
    await click('Exportar filtrado (1)');
    await until(async () => (await main('globalThis.run52Dialogs.length')) === 1, 'RUN-52 cancelamento');
    await wait(`[...document.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Exportando…').length === 1`, 'estado exportando no botão acionado');
    assert.equal(await ui(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Exportar completo')?.disabled`), true);
    await main('globalThis.run52ReleaseDialog?.()');
    await wait(`!document.body.innerText.includes('Exportando…')`, 'diálogo cancelado');
    assert.equal(await ui(`document.querySelector('[role="alert"]')?.textContent || ''`), '');
    const dialog = await main('globalThis.run52Dialogs[0]');
    assert.match(dialog.defaultPath, /^lauda-worker-.*\.log$/);
    assert.deepEqual(dialog.filters.map(filter => filter.extensions), [['log'], ['txt']]);

    await change('Procurar no registro', 'sem-correspondencia-run52', 'input');
    await wait(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Exportar filtrado (0)' && b.disabled)`, 'filtrado desabilitado sem correspondências');
    assert.equal(await ui(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Exportar completo')?.disabled`), false);

    await change('Procurar no registro', '', 'input');
    await wait(`document.querySelectorAll('[data-log-line]').length === 400`, 'restaura todas as correspondências');
    const snapshot = await ui('window.laudaAPI.getLogs()');
    const filteredLines = snapshot.workerLog.split('\n').filter(line => /ERROR/.test(line));
    const filtered = filteredLines.join('\n');
    assert.ok(filteredLines.length > 400);
    const exportPath = path.join(temporary, 'run52-filtrado.txt');
    await main(`globalThis.run52Destination = ${JSON.stringify(exportPath)}`);
    await click(`Exportar filtrado (${filteredLines.length})`);
    await wait(`document.body.innerText.includes(${JSON.stringify(`Log salvo em ${exportPath}`)})`, 'arquivo filtrado salvo');
    assert.equal(fs.readFileSync(exportPath, 'utf8'), filtered);
    await click('Revelar na pasta');
    await until(async () => (await main('globalThis.run52Revealed')) === exportPath, 'RUN-52 revelar exportação');
    const completePath = path.join(temporary, 'run52-completo.log');
    await main(`globalThis.run52Destination = ${JSON.stringify(completePath)}`);
    await click('Exportar completo');
    await wait(`document.body.innerText.includes(${JSON.stringify(`Log salvo em ${completePath}`)})`, 'arquivo completo salvo');
    const hash = text => createHash('sha256').update(text).digest('hex');
    assert.equal(hash(fs.readFileSync(completePath)), hash(original));

    await change('Filtrar nível', 'all');
    await wait(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Exportar filtrado' && !b.disabled)`, 'rótulo filtrado sem contagem quando sem filtro');
    fs.appendFileSync(worker, `WARN linha longa ${'ação '.repeat(800)}\nERROR incremental RUN52\n`);
    await wait(`document.querySelector('[data-log-line="12002"]')?.textContent.includes('incremental RUN52')`, 'atualização ao vivo');
    const wrapped = await ui(`(() => {
      const row = document.querySelector('[data-log-line="12001"]');
      const gutter = row.children[0].getBoundingClientRect(), text = row.children[1].getBoundingClientRect();
      return { aligned: Math.abs(gutter.top - text.top) < 1, height: text.height, lineHeight: parseFloat(getComputedStyle(row).lineHeight) };
    })()`);
    assert.equal(wrapped.aligned, true);
    assert.ok(wrapped.height > wrapped.lineHeight * 2);
    const screenshotDir = path.join(process.cwd(), 'build');
    fs.mkdirSync(screenshotDir, { recursive: true });
    for (const theme of ['claro', 'escuro']) {
      if (theme === 'escuro') await click('Modo escuro — alternar tema da interface');
      const image = await ui.cdp('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(screenshotDir, `run52-${theme}.png`), Buffer.from(image.data, 'base64'));
    }
    fs.renameSync(worker, `${worker}.1`);
    fs.writeFileSync(worker, 'ERROR após rotação RUN52\n');
    await wait(`document.querySelector('[data-log-line="1"]')?.textContent.includes('após rotação RUN52') && document.querySelectorAll('[data-log-line]').length === 1`, 'reset após rotação');
    await change('Fonte do registro', 'app');
    await change('Filtrar nível', 'error');
    await wait(`document.querySelector('[data-log-file="lauda"][data-log-line="2"]')?.textContent.includes('ERROR lauda original')`, 'numeração independente do aplicativo');
    const appPath = path.join(temporary, 'run52-app.txt');
    await main(`globalThis.run52Destination = ${JSON.stringify(appPath)}`);
    await click('Exportar completo');
    await wait(`document.body.innerText.includes(${JSON.stringify(`Log salvo em ${appPath}`)})`, 'aplicativo exportado');
    assert.ok(fs.readFileSync(appPath, 'utf8').startsWith('--- lauda.log ---\nINFO início\nERROR lauda original\n'));
    const invalid = await ui(`window.laudaAPI.exportLog({ source: '../outside', scope: 'complete' }).then(() => false, () => true)`);
    assert.equal(invalid, true);
    return { status: 'aprovado', noDetails: true, originalLineNumbers: true, tailAndPagination: true, filtersAndSearch: true, filteredCountAndZeroDisabled: true, exportingButtonState: true, selectionWithoutGutter: true, nativeDialogCanceled: true, filteredAllPages: true, completeByteExact: true, reveal: true, liveAndRotation: true, appSource: true, wrappedLinesAndThemes: true };
  } finally { await terminateTree(child); }
}
