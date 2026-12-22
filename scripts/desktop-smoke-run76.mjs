import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export async function checkRun76({ temporary, media, launch, connect, terminateTree, until }) {
  const profile = path.join(temporary, 'profile-run76');
  const output = path.join(temporary, 'out-run76');
  const dropFolder = path.join(temporary, 'pasta-run76');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(output, { recursive: true });
  fs.mkdirSync(path.join(dropFolder, 'sub'), { recursive: true });

  const clipA = path.join(temporary, 'run76-clip-a.mp4');
  const clipB = path.join(temporary, 'run76-clip-b.mp4');
  const nestedWav = path.join(dropFolder, 'sub', 'run76-nested.wav');
  const ignoredInFolder = path.join(dropFolder, 'ignorar-pasta.txt');
  const invalidTxt = path.join(temporary, 'run76-nao-suportado.txt');
  const editorVideo = path.join(output, 'run76-editor.mp4');
  const editorData = path.join(output, 'run76-editor.data.json');

  fs.copyFileSync(media[0], clipA);
  fs.copyFileSync(media[1], clipB);
  fs.copyFileSync(media[0], nestedWav);
  fs.copyFileSync(media[0], editorVideo);
  fs.writeFileSync(ignoredInFolder, 'texto dentro da pasta');
  fs.writeFileSync(invalidTxt, 'arquivo de texto não é mídia');
  fs.writeFileSync(editorData, JSON.stringify({
    version: 1,
    source: { path: editorVideo },
    probe: { has_video: true, duration: 2.0 },
    language: 'pt',
    duration: 2.0,
    segments: [
      { id: 1, start: 0, end: 1.5, speaker: 'Ana', text: 'Fala inicial para teste de guarda.' },
    ],
  }, null, 2));

  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({
    theme: 'claro',
    ui_mode: 'simple',
    minimize_to_tray: false,
    options: { output_dir: output },
  }));

  const clickNav = label => `[...document.querySelectorAll('aside nav button')].find(b => b.getAttribute('aria-label') === ${JSON.stringify(label)}).click()`;
  const centerOf = selector => `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`;

  const child = launch(profile);
  try {
    const ui = await connect(profile, child);
    await until(() => ui(`document.querySelector('header h2')?.textContent?.trim() === 'Novo trabalho'`), 'RUN-76 página inicial');

    // 1. Arraste externo em Resultados exibe overlay global e soltar navega para Novo trabalho adicionando clipA.
    await ui(clickNav('Resultados'));
    await until(() => ui(`document.querySelector('header h2')?.textContent?.trim() === 'Resultados'`), 'RUN-76 em Resultados');

    const ptResults = await ui(centerOf('#main-content'));
    await ui.cdp('Input.dispatchDragEvent', { type: 'dragEnter', ...ptResults, data: { items: [], files: [clipA], dragOperationsMask: 1 } });
    await ui.cdp('Input.dispatchDragEvent', { type: 'dragOver', ...ptResults, data: { items: [], files: [clipA], dragOperationsMask: 1 } });
    await until(() => ui(`Boolean(document.querySelector('[data-testid="global-drop-overlay"]')) && document.querySelector('[data-testid="global-drop-overlay"]').textContent.includes('Solte arquivos ou pastas para adicionar em Novo trabalho')`), 'RUN-76 overlay global visível em Resultados');

    // Sair da janela durante o arraste esconde o overlay sem soltar.
    await ui.cdp('Input.dispatchDragEvent', { type: 'dragOver', x: -10, y: -10, data: { items: [], files: [clipA], dragOperationsMask: 1 } });
    await ui.cdp('Input.dispatchDragEvent', { type: 'dragCancel', x: -10, y: -10, data: { items: [], files: [clipA], dragOperationsMask: 1 } });
    await until(() => ui(`!document.querySelector('[data-testid="global-drop-overlay"]')`), 'RUN-76 overlay global ocultado ao sair da janela');

    // Reentra e solta clipA.
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await ui.cdp('Input.dispatchDragEvent', { type, ...ptResults, data: { items: [], files: [clipA], dragOperationsMask: 1 } });
    }
    await until(async () => {
      const pageOk = await ui(`document.querySelector('header h2')?.textContent?.trim() === 'Novo trabalho'`);
      const text = await ui('document.body.innerText');
      return pageOk && text.includes('1 arquivo(s) selecionado(s)') && text.includes(path.basename(clipA));
    }, 'RUN-76 drop em Resultados levou a Novo trabalho com clipA');

    // 2. Já em Novo trabalho, soltar clipB + clipA duplicado fora do card de drop (na barra lateral) preserva clipA e deduplica.
    const ptSidebar = await ui(centerOf('aside'));
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await ui.cdp('Input.dispatchDragEvent', { type, ...ptSidebar, data: { items: [], files: [clipB, clipA], dragOperationsMask: 1 } });
    }
    await until(async () => {
      const text = await ui('document.body.innerText');
      return text.includes('2 arquivo(s) selecionado(s)') && text.includes(path.basename(clipA)) && text.includes(path.basename(clipB));
    }, 'RUN-76 drop subsequente preservou clipA e adicionou clipB sem duplicar');

    // 3. Arraste interno (ex.: drag de item da fila com application/x-lauda-queue ou texto) NÃO ativa o overlay global.
    const internalTriggered = await ui(`(() => {
      const dt = new DataTransfer();
      dt.setData('application/x-lauda-queue', 'item-1');
      window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
      window.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      const shown = Boolean(document.querySelector('[data-testid="global-drop-overlay"]'));
      window.dispatchEvent(new DragEvent('dragleave', { bubbles: true, cancelable: true, dataTransfer: dt }));
      return shown;
    })()`);
    assert.equal(internalTriggered, false, 'Drag interno não pode disparar o overlay global');

    // 4. Soltar arquivo não suportado em Logs exibe aviso claro, mantém na tela Logs e não navega o Electron.
    await ui(clickNav('Logs'));
    await until(() => ui(`document.querySelector('header h2')?.textContent?.trim() === 'Logs'`), 'RUN-76 em Logs');
    const urlBeforeInvalid = await ui('window.location.href');
    const ptLogs = await ui(centerOf('#main-content'));
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await ui.cdp('Input.dispatchDragEvent', { type, ...ptLogs, data: { items: [], files: [invalidTxt], dragOperationsMask: 1 } });
    }
    await until(() => ui(`document.querySelector('[role="alert"]')?.textContent?.includes('Nenhum arquivo de áudio ou vídeo suportado foi encontrado')`), 'RUN-76 aviso claro para arquivo não suportado');
    assert.equal(await ui(`document.querySelector('header h2')?.textContent?.trim()`), 'Logs');
    assert.equal(await ui('window.location.href'), urlBeforeInvalid);

    // 5. Soltar pasta em Ajuda extrai nested.wav ignorando .txt.
    await ui(clickNav('Ajuda'));
    await until(() => ui(`document.querySelector('header h2')?.textContent?.trim() === 'Ajuda'`), 'RUN-76 em Ajuda');
    const ptHelp = await ui(centerOf('#main-content'));
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await ui.cdp('Input.dispatchDragEvent', { type, ...ptHelp, data: { items: [], files: [dropFolder], dragOperationsMask: 1 } });
    }
    await until(async () => {
      const pageOk = await ui(`document.querySelector('header h2')?.textContent?.trim() === 'Novo trabalho'`);
      const text = await ui('document.body.innerText');
      return pageOk && text.includes('1 arquivo(s) selecionado(s)') && text.includes(path.basename(nestedWav)) && !text.includes(path.basename(ignoredInFolder));
    }, 'RUN-76 drop de pasta em Ajuda adicionou apenas nested.wav');
    assert.equal(await ui(`Boolean(document.querySelector('[role="alert"]'))`), false, 'o aviso do arraste anterior some quando o seguinte dá certo');

    // 6. Guarda de alterações não salvas em Configurações: cancelar mantém na tela, confirmar navega sem perder o arquivo solto.
    await ui(clickNav('Configurações'));
    await until(() => ui(`Boolean([...document.querySelectorAll('label')].find(l => l.textContent.includes('Notificar')))`), 'RUN-76 em Configurações');
    await ui(`(() => {
      const lbl = [...document.querySelectorAll('label')].find(l => l.textContent.includes('Notificar'));
      document.getElementById(lbl.htmlFor).click();
    })()`);
    await until(() => ui(`document.body.innerText.includes('Alterações não salvas')`), 'RUN-76 Configurações sujo');

    const ptSettings = await ui(centerOf('#main-content'));
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await ui.cdp('Input.dispatchDragEvent', { type, ...ptSettings, data: { items: [], files: [clipA], dragOperationsMask: 1 } });
    }
    await until(() => ui(`Boolean(document.querySelector('dialog[open]')) && document.querySelector('dialog[open]').textContent.includes('Descartar as alterações feitas nas configurações')`), 'RUN-76 diálogo de guarda em Configurações');
    await ui(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.includes('Continuar editando')).click()`);
    await until(() => ui(`!document.querySelector('dialog[open]')`), 'RUN-76 diálogo fechado ao continuar editando');
    assert.equal(await ui(`document.querySelector('header h2')?.textContent?.trim()`), 'Configurações');

    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await ui.cdp('Input.dispatchDragEvent', { type, ...ptSettings, data: { items: [], files: [clipA], dragOperationsMask: 1 } });
    }
    await until(() => ui(`Boolean(document.querySelector('dialog[open]'))`), 'RUN-76 diálogo reaberto para confirmar descarte');
    await ui(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.includes('Descartar e continuar')).click()`);
    await until(async () => {
      const pageOk = await ui(`document.querySelector('header h2')?.textContent?.trim() === 'Novo trabalho'`);
      const text = await ui('document.body.innerText');
      return pageOk && text.includes('1 arquivo(s) selecionado(s)') && text.includes(path.basename(clipA));
    }, 'RUN-76 após descartar Configurações navegou para Novo trabalho com clipA preservado');

    // 7. Guarda de alterações não salvas no Editor de vídeo.
    await ui(clickNav('Editor de vídeo'));
    await until(() => ui(`Boolean(document.querySelector(${JSON.stringify(`select[aria-label="Trabalho para editar"] option[value=${JSON.stringify(editorData)}]`)}))`), 'RUN-76 trabalho listado no Editor de vídeo');
    await ui(`(() => {
      const sel = document.querySelector('select[aria-label="Trabalho para editar"]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, ${JSON.stringify(editorData)});
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await until(() => ui(`Boolean(document.querySelector('[data-testid="video-workspace"] .video-cue-row'))`), 'RUN-76 Editor de vídeo carregado');
    await ui(`document.querySelector('[data-testid="video-workspace"] .video-cue-row').click()`);
    await until(() => ui(`Boolean(document.querySelector('aside[aria-label="Inspetor de legendas"] textarea'))`), 'RUN-76 legenda selecionada no Editor');
    await ui(`(() => {
      const ta = document.querySelector('aside[aria-label="Inspetor de legendas"] textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'Texto alterado sem salvar');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await until(() => ui(`document.body.innerText.includes('alterações não salvas')`), 'RUN-76 Editor de vídeo sujo');

    const ptVideo = await ui(centerOf('#main-content'));
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await ui.cdp('Input.dispatchDragEvent', { type, ...ptVideo, data: { items: [], files: [clipB], dragOperationsMask: 1 } });
    }
    await until(() => ui(`Boolean(document.querySelector('dialog[open]')) && document.querySelector('dialog[open]').textContent.includes('Há alterações não salvas nas legendas')`), 'RUN-76 diálogo de guarda no Editor de vídeo');
    await ui(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.includes('Continuar editando')).click()`);
    await until(() => ui(`!document.querySelector('dialog[open]')`), 'RUN-76 diálogo do Editor fechado ao continuar');
    assert.equal(await ui(`document.querySelector('header h2')?.textContent?.trim()`), 'Editor de vídeo');

    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await ui.cdp('Input.dispatchDragEvent', { type, ...ptVideo, data: { items: [], files: [clipB], dragOperationsMask: 1 } });
    }
    await until(() => ui(`Boolean(document.querySelector('dialog[open]'))`), 'RUN-76 diálogo do Editor reaberto');
    await ui(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.includes('Descartar e continuar')).click()`);
    await until(async () => {
      const pageOk = await ui(`document.querySelector('header h2')?.textContent?.trim() === 'Novo trabalho'`);
      const text = await ui('document.body.innerText');
      return pageOk && text.includes('1 arquivo(s) selecionado(s)') && text.includes(path.basename(clipB));
    }, 'RUN-76 após descartar Editor navegou para Novo trabalho com clipB preservado');

    return {
      status: 'aprovado',
      overlayShownAndHidden: true,
      navigatedFromOtherPages: true,
      deduplicatedOnJobPage: true,
      internalDragIgnored: true,
      unsupportedFileRejectedSafely: true,
      folderFilteredMediaOnly: true,
      unsavedSettingsGuardRespected: true,
      unsavedEditorGuardRespected: true,
    };
  } finally {
    await terminateTree(child);
  }
}
