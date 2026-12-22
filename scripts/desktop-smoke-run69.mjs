import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export async function checkRun69({ temporary, media, launch, connect, connectSocket, terminateTree, until, userData }) {
  const profile = path.join(temporary, 'profile-run69');
  const output = path.join(temporary, 'out-run69');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({
    theme: 'claro',
    ui_mode: 'simple',
    minimize_to_tray: false,
    options: { output_dir: output },
  }));

  const ignoredTxt = path.join(temporary, 'ignorar-nota.txt');
  fs.writeFileSync(ignoredTxt, 'arquivo de texto não é mídia');

  // 1. Partida com arquivo de mídia via CLI ("Abrir com") + arquivo não suportado ignorado.
  const child1 = launch(profile, [media[0], ignoredTxt]);
  let closedCleanly = false;
  try {
    const ui1 = await connect(profile, child1);
    const main1 = await connectSocket(await until(() => child1.inspector, 'RUN-69 inspector 1'));
    const electronWin = `process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json')('electron').BrowserWindow.getAllWindows()[0]`;

    await until(async () => {
      const text = await ui1('document.body.innerText');
      return text.includes('1 arquivo(s) selecionado(s)') && text.includes(path.basename(media[0]));
    }, 'RUN-69 mídia inicial carregada em Novo trabalho');
    assert.equal(await ui1(`document.body.innerText.includes(${JSON.stringify(path.basename(ignoredTxt))})`), false);

    // 2a. Navega para Resultados e dispara segunda instância com segundo arquivo (deve voltar para Novo trabalho e carregar second.mp4).
    await ui1(`[...document.querySelectorAll('aside nav button')].find(b => b.getAttribute('aria-label') === 'Resultados').click()`);
    await until(() => ui1(`document.querySelector('header h2')?.textContent?.trim() === 'Resultados'`), 'RUN-69 em Resultados');

    const second = launch(profile, [`--lauda-profile-dir=${profile}`, media[1]]);
    await until(() => second.exitCode !== null, 'RUN-69 second-instance encerrou');
    assert.equal(second.exitCode, 0);

    await until(async () => {
      const text = await ui1('document.body.innerText');
      return await ui1(`document.querySelector('header h2')?.textContent?.trim() === 'Novo trabalho'`)
        && text.includes('1 arquivo(s) selecionado(s)')
        && text.includes(path.basename(media[1]));
    }, 'RUN-69 second-instance navegou para Novo trabalho e adicionou second.mp4');

    // 2b. Já em Novo trabalho, nova segunda instância com first.mp4 preserva second.mp4 e adiciona first.mp4.
    const third = launch(profile, [`--lauda-profile-dir=${profile}`, media[0]]);
    await until(() => third.exitCode !== null, 'RUN-69 third-instance encerrou');
    assert.equal(third.exitCode, 0);

    await until(async () => {
      const text = await ui1('document.body.innerText');
      return text.includes('2 arquivo(s) selecionado(s)')
        && text.includes(path.basename(media[0]))
        && text.includes(path.basename(media[1]));
    }, 'RUN-69 third-instance mesclou first.mp4 à seleção existente');

    // 3. Persistência da geometria da janela ao redimensionar, mover e fechar.
    await main1(`${electronWin}.setBounds({ x: 80, y: 70, width: 1080, height: 740 })`);
    await main1(`${electronWin}.close()`);
    ui1.close();
    main1.close();
    await until(() => child1.exitCode !== null, 'RUN-69 fechamento limpo 1');
    assert.equal(child1.exitCode, 0);
    closedCleanly = true;

    const savedState = JSON.parse(fs.readFileSync(path.join(profile, 'window-state.json'), 'utf8'));
    assert.equal(savedState.width, 1080);
    assert.equal(savedState.height, 740);
    assert.equal(savedState.maximized, false);
    assert.equal(typeof savedState.x, 'number');
    assert.equal(typeof savedState.y, 'number');
  } finally {
    if (!closedCleanly) await terminateTree(child1);
  }

  // 4. Reabertura restaura geometria salva e habilita System Tray via Configurações.
  fs.rmSync(path.join(userData(profile), 'DevToolsActivePort'), { force: true });
  const child2 = launch(profile);
  let child2Closed = false;
  try {
    const ui2 = await connect(profile, child2);
    const main2 = await connectSocket(await until(() => child2.inspector, 'RUN-69 inspector 2'));
    const electronWin = `process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json')('electron').BrowserWindow.getAllWindows()[0]`;
    const restoredBounds = await main2(`${electronWin}.getBounds()`);
    assert.equal(restoredBounds.width, 1080);
    assert.equal(restoredBounds.height, 740);

    // Ativa "Minimizar para a bandeja..." em Configurações.
    await ui2(`[...document.querySelectorAll('aside nav button')].find(b => b.getAttribute('aria-label') === 'Configurações').click()`);
    await until(() => ui2(`Boolean([...document.querySelectorAll('label')].find(l => l.textContent.includes('Minimizar para a bandeja')))`), 'RUN-69 toggle bandeja visível');
    await ui2(`(() => {
      const lbl = [...document.querySelectorAll('label')].find(l => l.textContent.includes('Minimizar para a bandeja'));
      document.getElementById(lbl.htmlFor).click();
    })()`);
    await until(() => ui2(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent.includes('Salvar configurações')))`), 'RUN-69 botão salvar configurações');
    await ui2(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Salvar configurações')).click()`);
    await until(async () => (await ui2('window.laudaAPI.getPrefs()')).minimize_to_tray === true, 'RUN-69 prefs minimize_to_tray salvo');

    // Enfileira item pendente (sem iniciar) para haver fila ativa e fecha janela -> deve minimizar para bandeja sem encerrar.
    await ui2(`window.laudaAPI.enqueueJobs([${JSON.stringify({
      input_path: media[0],
      output_dir: output,
      model: 'tiny',
      write_srt: true,
    })}])`);
    await main2(`${electronWin}.close()`);
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.equal(child2.exitCode, null, 'RUN-69 janela com fila pendente deve permanecer em segundo plano na bandeja');
    assert.equal(await main2(`${electronWin}.isDestroyed()`), false);
    assert.equal(await main2(`${electronWin}.isVisible()`), false);

    // Marca editor como sujo e pede saída real (app.quit -> confirm-close-request -> confirmClose(true)) para garantir diálogo e saída limpa.
    await ui2('window.laudaAPI.setVideoEditorDirty(true)');
    await main2(`process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json')('electron').app.quit()`);
    await until(() => ui2(`Boolean(document.querySelector('dialog[open]')) && document.body.innerText.includes('Descartar e fechar')`), 'RUN-69 diálogo de confirmação ao sair de fato');
    await ui2(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.includes('Descartar e fechar')).click()`);
    ui2.close();
    main2.close();
    await until(() => child2.exitCode !== null, 'RUN-69 saída limpa após confirmação');
    assert.equal(child2.exitCode, 0);
    child2Closed = true;
  } finally {
    if (!child2Closed) await terminateTree(child2);
  }

  // 5. Fallback seguro quando coordenada salva está fora da tela (monitor desconectado).
  fs.rmSync(path.join(userData(profile), 'DevToolsActivePort'), { force: true });
  fs.writeFileSync(path.join(profile, 'window-state.json'), JSON.stringify({
    x: 28000,
    y: 28000,
    width: 1120,
    height: 760,
    maximized: false,
  }));
  const child3 = launch(profile);
  try {
    await connect(profile, child3);
    const main3 = await connectSocket(await until(() => child3.inspector, 'RUN-69 inspector 3'));
    const checkWorkArea = await main3(`(() => {
      const electron = process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json')('electron');
      const win = electron.BrowserWindow.getAllWindows()[0];
      const b = win.getBounds();
      const wa = electron.screen.getPrimaryDisplay().workArea;
      return { bounds: b, workArea: wa };
    })()`);
    assert.equal(checkWorkArea.bounds.width, 1120);
    assert.equal(checkWorkArea.bounds.height, 760);
    assert.ok(checkWorkArea.bounds.x >= checkWorkArea.workArea.x && checkWorkArea.bounds.x < checkWorkArea.workArea.x + checkWorkArea.workArea.width);
    assert.ok(checkWorkArea.bounds.y >= checkWorkArea.workArea.y && checkWorkArea.bounds.y < checkWorkArea.workArea.y + checkWorkArea.workArea.height);
  } finally {
    await terminateTree(child3);
  }

  return {
    status: 'aprovado',
    cliOpenWithStartup: true,
    secondInstanceOpenWith: true,
    windowGeometryRestored: true,
    disconnectedDisplayFallback: true,
    minimizeToTrayAndQuitConfirmation: true,
  };
}
