import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export async function checkRun34({ temporary, media, launch, connect, connectSocket, terminateTree, until }) {
  const profile = path.join(temporary, 'profile-run34');
  const output = path.join(temporary, 'out-run34');
  fs.mkdirSync(profile); fs.mkdirSync(output);
  // Sem Ollama: endpoint deliberadamente inacessível, sem resumo/título solicitados.
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({ options: { output_dir: output, model: 'tiny', ollama_host: 'http://127.0.0.1:1', summarize: false } }));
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
  const aboveFold = () => ui(`(() => {
    document.querySelector('main').scrollTop = 0;
    const nodes = [document.querySelector('section[aria-label="Selecionar arquivos para a fila"]'), ${button('Reunião com falantes')}, ${button('Personalizado')}, ${button('Processar seleção')}];
    return nodes.map(el => { const r = el.getBoundingClientRect(); return { text: el.textContent.trim().slice(0, 50), top: r.top, bottom: r.bottom, visible: r.top >= 0 && r.bottom <= 720 }; });
  })()`);
  const initialLayout = await aboveFold();
  assert.ok(initialLayout.every(r => r.visible), JSON.stringify(initialLayout));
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

  for (const [goal, ids, diarize] of [
    ['Reunião com falantes', ['speech.txt', 'speech.docx', 'speech.pdf'], true],
    ['Legendar vídeo', ['subtitles.srt', 'video.mp4'], false],
    ['Laudo técnico completo', ['report.txt', 'transcript.txt', 'subtitles.srt', 'data.json'], false],
    ['Transcrição rápida', ['transcript.txt'], false],
  ]) {
    if (goal === 'Transcrição rápida') {
      await ui(`${button(goal)}.focus()`);
      for (const type of ['keyDown', 'keyUp']) await ui.cdp('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    } else await click(goal);
    await wait(() => ui(`${button(goal)}.getAttribute('aria-pressed') === 'true'`), goal);
    assert.equal(await ui(`Boolean([...document.querySelectorAll('label')].find(l => l.textContent === 'Preset de reunião'))`), diarize);
    if (goal === 'Legendar vídeo') {
      assert.equal(await ui(`([...document.querySelectorAll('summary')].find(s => s.textContent.startsWith('Personalizar estilo e prévia'))).parentElement.open`), false);
    }
    const drop = await ui(`(() => { const e = document.querySelector('section[aria-label="Selecionar arquivos para a fila"]'); e.scrollIntoView({block:'center'}); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    for (const type of ['dragEnter', 'dragOver', 'drop']) await ui.cdp('Input.dispatchDragEvent', { type, ...drop, data: { items: [], files: [media[0]], dragOperationsMask: 1 } });
    await wait(() => ui(`document.querySelector('[aria-label="Arquivos selecionados para enfileirar"]')?.textContent.includes('KB')`), 'tipo e tamanho reais do vídeo');
    assert.ok((await aboveFold()).every(r => r.visible), 'ação visível também com seleção');
    await wait(() => ui(`${button('Adicionar à fila')} && !${button('Adicionar à fila')}.disabled`), 'plano válido para enfileirar');
    await click('Adicionar à fila');
    const q = await wait(async () => { const q = await ui('window.laudaAPI.getQueue()'); return q.items.length ? q : null; }, 'captura');
    const item = q.items.at(-1);
    assert.deepEqual(item.options.output_plan.map(e => `${e.content}.${e.format}`).sort(), [...ids].sort());
    assert.equal(item.options.diarize, diarize);
    assert.equal(item.options.auto_title, false);
    assert.equal(item.options.output_dir, output);
    await ui(`window.laudaAPI.removeJob(${JSON.stringify(item.id)})`);
    await wait(() => ui(`document.querySelectorAll('li[data-queue-id]').length === 0`), 'fila removida');
  }
  // Edição manual troca para Personalizado e mantém todos os formatos disponíveis.
  await ui(`document.querySelector('input[aria-label="Dados estruturados em JSON"]').click()`);
  await wait(() => ui(`${button('Personalizado')}.getAttribute('aria-pressed') === 'true'`), 'personalizado');
  const metadata = await ui(`window.laudaAPI.getMediaInfo(${JSON.stringify([media[0], path.join(temporary, 'missing.wav')])})`);
  assert.equal(metadata[0].sizeBytes, fs.statSync(media[0]).size);
  assert.equal(metadata[1].kind, 'Áudio'); assert.equal(metadata[1].sizeBytes, null);
  assert.equal(await ui(`window.laudaAPI.getMediaInfo(['relative.wav']).then(()=>false,()=>true)`), true);
  await terminateTree(child);
  await wait(() => child.exitCode !== null, 'encerramento');
  return { status: 'aprovado', viewport: '1280x720', initialLayout, badge, noOllamaWarning: true, openFolderNativeBoundary: true, goalsCaptured: 4, metadata: true, editablePlan: true };
}
