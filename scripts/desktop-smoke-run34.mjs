import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { OUTPUT_CATALOG, entryId, legacyFlags } from '../dist/electron/output-plan.js';

export async function checkRun34({ temporary, media, launch, connect, connectSocket, terminateTree, until }) {
  const profile = path.join(temporary, 'profile-run34');
  const output = path.join(temporary, 'out-run34');
  fs.mkdirSync(profile); fs.mkdirSync(output);
  // Sem Ollama: endpoint deliberadamente inacessível, sem resumo/título solicitados.
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({ ui_mode: 'advanced', options: { output_dir: output, model: 'small', word_timestamps: true, asr_second_pass: true, ollama_host: 'http://127.0.0.1:1', summarize: false } }));
  const child = launch(profile);
  const ui = await connect(profile, child);
  const main = await connectSocket(await until(() => child.inspector));
  await ui.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  const button = text => `[...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)}))`;
  const click = async text => { await ui(`${button(text)}.click()`); };
  const wait = async (fn, label) => {
    const end = Date.now() + 45000;
    while (Date.now() < end) { const value = await fn(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 100)); }
    throw new Error(`RUN-34: ${label}`);
  };
  await wait(() => ui(`document.querySelector('input[required]')?.value === ${JSON.stringify(output)}`), 'hidratar destino');
  const picker = `document.querySelector('section[aria-label="Escolher saídas do trabalho"]')`;
  const aboveFold = () => ui(`(() => {
    document.querySelector('main').scrollTop = 0;
    const nodes = [document.querySelector('section[aria-label="Selecionar arquivos para a fila"]'), document.querySelector('section[aria-label="Escolher saídas do trabalho"] legend'), document.querySelector('input[aria-label="Laudo técnico em TXT"]')];
    return nodes.map(el => { const r = el.getBoundingClientRect(); return { text: el.textContent.trim().slice(0, 50), top: r.top, bottom: r.bottom, visible: r.top >= 0 && r.bottom <= 720 }; });
  })()`);
  const initialLayout = await aboveFold();
  assert.ok(initialLayout.every(r => r.visible), JSON.stringify(initialLayout));
  const verticalRows = await ui(`(() => {
    const pickerEl = ${picker};
    const rows = [...pickerEl.querySelectorAll('[data-output-row]')];
    const rects = rows.map(row => {
      const r = row.getBoundingClientRect();
      const btn = row.querySelector('button[aria-controls]');
      const btnRect = btn?.getBoundingClientRect();
      const icon = row.querySelector('label svg[aria-hidden="true"]');
      const desc = row.querySelector('[id$="-hint"]')?.textContent?.trim() || '';
      return {
        id: row.dataset.outputRow,
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        hasIcon: Boolean(icon),
        hasDesc: desc.length > 20,
        btnOk: Boolean(btnRect && btnRect.width >= 24 && btnRect.height >= 24),
      };
    });
    const stacked = rects.every((cur, idx) => idx === 0 || cur.top >= rects[idx - 1].bottom - 1);
    const noHorizontalOverflow = document.documentElement.scrollWidth <= window.innerWidth + 1;
    return { count: rows.length, stacked, noHorizontalOverflow, allHaveMeta: rects.every(r => r.hasIcon && r.hasDesc && r.btnOk) };
  })()`);
  assert.equal(verticalRows.count, 13, JSON.stringify(verticalRows));
  assert.equal(verticalRows.stacked, true, JSON.stringify(verticalRows));
  assert.equal(verticalRows.noHorizontalOverflow, true, JSON.stringify(verticalRows));
  assert.equal(verticalRows.allHaveMeta, true, JSON.stringify(verticalRows));
  await ui(`${picker}.querySelector('[data-output-row="subtitles.srt"] button[aria-controls]').click()`);
  await wait(() => ui(`${picker}.querySelector('[data-output-row="subtitles.srt"] button[aria-controls]')?.getAttribute('aria-expanded') === 'true'`), 'toggletip abre via clique');
  await ui.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await ui.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await wait(() => ui(`${picker}.querySelector('[data-output-row="subtitles.srt"] button[aria-controls]')?.getAttribute('aria-expanded') === 'false'`), 'toggletip fecha com Escape');
  assert.equal(await ui(`document.querySelectorAll('li[data-queue-id]').length`), 0);
  await wait(() => ui(`!document.querySelector('[aria-label="Verificação inicial do ambiente"] button').textContent.includes('Verificando')`), 'ambiente consultado');
  const badge = await ui(`document.querySelector('[aria-label="Verificação inicial do ambiente"] button').textContent`);
  await ui(`document.querySelector('[aria-label="Verificação inicial do ambiente"] button').click()`);
  const pending = await ui(`window.laudaAPI.getHardwareInfo({model:'tiny', summarize:false, auto_title:false, ollama_host:'http://127.0.0.1:1'})`);
  assert.ok(!pending.environment.checks.some(c => c.required && !c.ok && c.item.includes('Ollama')));
  assert.equal(await ui(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent === 'Nome da pasta pelo assunto'); return document.getElementById(l.htmlFor).checked; })()`), false);
  await ui(`document.querySelector('[aria-label="Verificação inicial do ambiente"] button').click()`);

  // Abre a pasta pelo renderer/preload/IPC até a fronteira nativa, sem abrir Explorer no harness.
  await main(`(() => { const req = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json'); const shell = req('electron').shell; globalThis.run34OpenPath = shell.openPath; shell.openPath = async p => { globalThis.run34Opened = p; return ''; }; })()`);
  await click('Abrir pasta');
  await wait(() => main(`globalThis.run34Opened === ${JSON.stringify(output)}`), 'Abrir pasta chama shell.openPath com o destino atual');
  await main(`(() => { const shell = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json')('electron').shell; shell.openPath = globalThis.run34OpenPath; })()`);

  const choices = OUTPUT_CATALOG.flatMap(item => item.formats.map(format => ({ id: `${item.content}.${format}`, label: `${item.label} em ${format.toUpperCase()}` })));
  const select = async ids => {
    await ui(`[...${picker}.querySelectorAll('button')].find(b => b.textContent === 'Limpar seleção').click()`);
    await wait(() => ui(`${picker}.querySelector('[role="alert"]')?.textContent.includes('Escolha ao menos uma saída')`), 'zero saídas com alerta acessível');
    assert.equal(await ui(`${button('Adicionar à fila')}.disabled && ${button('Processar seleção')}.disabled`), true);
    for (const id of ids) {
      const label = choices.find(c => c.id === id).label;
      await ui(`${picker}.querySelector('input[aria-label=${JSON.stringify(label)}]').click()`);
      await wait(() => ui(`${picker}.querySelector('input[aria-label=${JSON.stringify(label)}]').checked`), label);
    }
  };
  // Modelo, tempos por palavra, segunda passada e escolhas Ollama permanecem independentes.
  for (const labelText of ['Resumo com Ollama', 'Nome da pasta pelo assunto']) {
    await ui(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent === ${JSON.stringify(labelText)}); document.getElementById(l.htmlFor).click(); })()`);
  }
  const cases = [...choices.map(c => [c.id]), ['speech.docx', 'speech.csv', 'subtitles.vtt'], choices.map(c => c.id)];
  let capturedFirst;
  for (const ids of cases) {
    console.error(`[run34/GI-54] Capturando ${ids.join(', ')}`);
    const selectedMedia = path.join(temporary, `run34-${cases.indexOf(ids)}.mp4`);
    fs.copyFileSync(media[0], selectedMedia);
    await select(ids);
    if (ids.includes('video.mp4') || ids.includes('video.mkv')) {
      assert.equal(await ui(`([...${picker}.querySelectorAll('summary')].find(s => s.textContent.startsWith('Personalizar estilo e prévia'))).parentElement.open`), false);
    }
    const drop = await ui(`(() => { const e = document.querySelector('section[aria-label="Selecionar arquivos para a fila"]'); e.scrollIntoView({block:'center'}); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    for (const type of ['dragEnter', 'dragOver', 'drop']) await ui.cdp('Input.dispatchDragEvent', { type, ...drop, data: { items: [], files: [selectedMedia], dragOperationsMask: 1 } });
    await wait(() => ui(`document.querySelector('[aria-label="Arquivos selecionados para enfileirar"]')?.textContent.includes('KB')`), 'tipo e tamanho reais do vídeo');
    await wait(() => ui(`!${button('Adicionar à fila')}.disabled`), 'plano válido para enfileirar');
    await click('Adicionar à fila');
    const q = await wait(async () => { const q = await ui('window.laudaAPI.getQueue()'); return q.items.length > (capturedFirst ? 1 : 0) ? q : null; }, 'captura').catch(async error => { throw new Error(`${error.message}: ${await ui('document.body.innerText')}`); });
    const item = q.items.at(-1);
    assert.deepEqual(item.options.output_plan.map(entryId).sort(), [...ids].sort());
    assert.equal(item.options.diarize, false);
    assert.equal(item.options.summarize, true);
    assert.equal(item.options.auto_title, true);
    assert.equal(item.options.word_timestamps, true);
    assert.equal(item.options.asr_second_pass, true);
    assert.equal(item.options.model, 'small');
    assert.equal(item.options.output_dir, output);
    for (const [key, value] of Object.entries(legacyFlags(item.options.output_plan))) assert.equal(item.options[key], value);
    if (!capturedFirst) capturedFirst = item;
    else {
      assert.deepEqual(q.items[0], capturedFirst, 'alterar seleção não altera o item já capturado');
      await ui(`window.laudaAPI.removeJob(${JSON.stringify(item.id)})`);
      await wait(() => ui(`document.querySelectorAll('li[data-queue-id]').length === 1`), 'fila removida');
    }
  }
  assert.equal(await ui(`${picker}.querySelectorAll('input[aria-label$="em TXT"]').length`), 3);
  assert.equal(await ui(`document.querySelectorAll('section[aria-label="Escolher saídas do trabalho"]').length`), 1);
  // Dicas só ativam recursos depois do clique e não mudam as entregas.
  await select(['speech.txt']);
  await click('Ativar identificação de falantes');
  await wait(() => ui(`Boolean([...document.querySelectorAll('label')].find(l => l.textContent === 'Preset de reunião'))`), 'ação explícita para falantes');
  await ui(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent === 'Resumo com Ollama'); document.getElementById(l.htmlFor).click(); })()`);
  await wait(() => ui(`Boolean(${button('Ativar resumo com Ollama')})`), 'dica de resumo');
  await click('Ativar resumo com Ollama');
  await wait(() => ui(`!${button('Ativar resumo com Ollama')}`), 'resumo ativado explicitamente');
  assert.equal(await ui(`${picker}.querySelectorAll('input[aria-label][type="checkbox"]:checked').length`), 1);
  const metadata = await ui(`window.laudaAPI.getMediaInfo(${JSON.stringify([media[0], path.join(temporary, 'missing.wav')])})`);
  assert.equal(metadata[0].sizeBytes, fs.statSync(media[0]).size);
  assert.equal(metadata[1].kind, 'Áudio'); assert.equal(metadata[1].sizeBytes, null);
  assert.equal(await ui(`window.laudaAPI.getMediaInfo(['relative.wav']).then(()=>false,()=>true)`), true);
  await terminateTree(child);
  await wait(() => child.exitCode !== null, 'encerramento');
  return { status: 'aprovado', viewport: '1280x720', initialLayout, badge, noOllamaWarning: true, openFolderNativeBoundary: true, individualOutputs: choices.length, combinationsCaptured: cases.length, immutableCapture: true, explicitFeatureActions: true, metadata: true, editablePlan: true };
}
