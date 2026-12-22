import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export async function checkRun42({ temporary, launch, connect, terminateTree, until }) {
  console.error('[run42] starting continuous Click-to-Seek player smoke');
  const root = process.cwd();
  const profile = path.join(temporary, 'profile-run42');
  const outDir = path.join(temporary, 'out-run42');
  const secretDir = path.join(temporary, 'outsider-run42');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(secretDir, { recursive: true });

  const python =
    process.env.LAUDA_PYTHON ||
    path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const ffmpeg = execFileSync(
    python,
    ['-c', 'from lauda.ffmpeg_tools import resolve_tools; print(resolve_tools().ffmpeg)'],
    { cwd: root, env: { ...process.env, PYTHONPATH: path.join(root, 'src') }, encoding: 'utf8', windowsHide: true },
  ).trim();

  const audioPath = path.join(temporary, 'run42-audio.wav');
  execFileSync(
    ffmpeg,
    ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20.0', audioPath],
    { windowsHide: true },
  );

  // Gera 40 segmentos ao longo de 20s para garantir rolagem vertical no container e janelas confortáveis para assertivas.
  const segments = [];
  for (let i = 0; i < 40; i++) {
    const start = Number((i * 0.5).toFixed(2));
    const end = Number((start + 0.45).toFixed(2));
    segments.push({
      id: i,
      start,
      end,
      speaker: i % 2 === 0 ? 'Ana' : 'Bia',
      text: `Fala número ${i + 1} da reunião.`,
    });
  }
  // Segmento 1 (0.5s .. 2.4s) com palavras amplas para validar Click-to-Seek e destaque por palavra sem corrida de timer.
  segments[1] = {
    id: 1,
    start: 0.5,
    end: 2.4,
    speaker: 'Bia',
    text: 'Segunda fala sincronizada.',
    words: [
      { start: 0.5, end: 0.9, word: ' Segunda', probability: 0.95 },
      { start: 0.95, end: 1.35, word: ' fala', probability: 0.96 },
      { start: 1.4, end: 2.4, word: ' sincronizada.', probability: 0.97 },
    ],
  };
  segments[2] = { id: 2, start: 2.45, end: 3.0, speaker: 'Ana', text: 'Continuação da pauta.' };
  segments[3] = { id: 3, start: 3.05, end: 3.9, speaker: 'Bia', text: 'Ponto de revisão.' };
  segments[4] = { id: 4, start: 3.95, end: 4.5, speaker: 'Ana', text: 'Quinto trecho.' };
  segments[25] = { id: 25, start: 12.5, end: 14.5, speaker: 'Bia', text: 'Ponto distante para rolagem.' };

  const dataPath = path.join(outDir, 'reuniao42.data.json');
  const transcriptPath = path.join(outDir, 'reuniao42.transcript.txt');
  fs.writeFileSync(
    dataPath,
    JSON.stringify({
      source: { path: audioPath },
      probe: { duration: 20.0 },
      summary: { available: true, summary: 'Resumo RUN-42', topics: [], action_items: [], quotes: [] },
      segments,
      outputs: { original: audioPath, transcript: transcriptPath },
    }),
    'utf8',
  );
  fs.writeFileSync(
    transcriptPath,
    segments.map(seg => `${seg.speaker}: ${seg.text}`).join('\n'),
    'utf8',
  );

  // Trabalho fora dos diretórios conhecidos para validar recusa de segurança do protocolo local.
  const outsiderAudio = path.join(secretDir, 'segredo.wav');
  fs.copyFileSync(audioPath, outsiderAudio);
  const outsiderData = path.join(secretDir, 'segredo.data.json');
  fs.writeFileSync(outsiderData, JSON.stringify({ source: { path: outsiderAudio }, segments: [] }), 'utf8');

  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({ options: { output_dir: outDir } }), 'utf8');

  const child = launch(profile);
  const ui = await connect(profile, child);

  const clickByText = async label => {
    await until(
      () =>
        ui(
          `Boolean([...document.querySelectorAll('button, summary')].find(b => b.textContent.trim() === ${JSON.stringify(label)}))`,
        ),
      `controle ${label}`,
    );
    return ui(
      `[...document.querySelectorAll('button, summary')].find(b => b.textContent.trim() === ${JSON.stringify(label)}).click()`,
    );
  };

  // 1) Segurança: caminho fora dos trabalhos conhecidos é recusado pelo IPC.
  console.error('[run42] step 1: security refusal');
  const denied = await ui(
    `window.laudaAPI.openMediaStream(${JSON.stringify(outsiderData)}).then(() => false, err => /Acesso negado/i.test(String(err)))`,
  );
  assert.equal(denied, true, 'openMediaStream deve recusar caminho fora dos trabalhos conhecidos');

  // 2) Abre Resultados -> Transcrição e valida player contínuo autenticado (sem blob:).
  console.error('[run42] step 2: open Results -> Transcrição');
  await clickByText('Resultados');
  await until(() => ui(`document.body.innerText.includes('reuniao42')`), 'trabalho reuniao42');
  await clickByText('Transcrição');
  await until(
    () =>
      ui(`(() => {
        const a = document.querySelector('section[aria-label="Player contínuo sincronizado"] audio');
        return Boolean(a && a.src.startsWith('http://127.0.0.1:') && a.readyState >= 1 && a.duration >= 19.5);
      })()`),
    'player contínuo carregado via HTTP local',
  );

  // 3) Valida HTTP Range 206 e bloqueio sem token no endpoint local.
  console.error('[run42] step 3: HTTP Range + token check');
  const streamUrl = await ui(`document.querySelector('section[aria-label="Player contínuo sincronizado"] audio').src`);
  const parsedStream = new URL(streamUrl);
  const rangeRes = await fetch(streamUrl, { headers: { Range: 'bytes=0-127' } });
  assert.equal(rangeRes.status, 206);
  const noTokenRes = await fetch(`${parsedStream.origin}${parsedStream.pathname}`);
  assert.equal(noTokenRes.status, 403);

  // 4) Click-to-Seek por palavra (word_timestamps): clica na palavra "sincronizada." (start=1.40).
  console.error('[run42] step 4: word Click-to-Seek');
  await ui(`document.querySelector('button[aria-label*="sincronizada."]').click()`);
  await until(
    () =>
      ui(`(() => {
        const a = document.querySelector('section[aria-label="Player contínuo sincronizado"] audio');
        const activeSeg = document.querySelector('[data-segment-index="1"][aria-current="true"]');
        const activeWord = document.querySelector('[data-active-word="true"]');
        return Boolean(a && a.currentTime >= 1.35 && activeSeg && activeWord && activeWord.textContent.includes('sincronizada'));
      })()`),
    'click-to-seek por palavra e destaque sincronizado',
  );

  // 5) Controle de velocidade (1.5x) e salto +5 s.
  console.error('[run42] step 5: speed + skip');
  await ui(`(() => {
    const sel = document.querySelector('select[aria-label="Velocidade de reprodução"]');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, '1.5');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await until(
    () => ui(`document.querySelector('section[aria-label="Player contínuo sincronizado"] audio').playbackRate === 1.5`),
    'velocidade 1.5x aplicada',
  );
  await ui(`document.querySelector('button[aria-label="Avançar 5 segundos"]').click()`);
  await until(
    () => ui(`document.querySelector('section[aria-label="Player contínuo sincronizado"] audio').currentTime >= 6.0`),
    'salto +5s',
  );

  // 6) Auto-scroll, pausa ao rolar manualmente e botão "Voltar a acompanhar".
  console.error('[run42] step 6: auto-scroll + manual pause + resume');
  await ui(`document.querySelector('button[aria-label*="trecho 26"]').click()`);
  await until(
    () =>
      ui(`(() => {
        const c = document.querySelector('section[aria-label^="Conteúdo de "]');
        const active = document.querySelector('[data-segment-index="25"][aria-current="true"]');
        return Boolean(c && active && c.scrollHeight > c.clientHeight && c.scrollTop > 10);
      })()`),
    'auto-scroll acompanhou trecho distante',
  );

  await ui(`(() => {
    const c = document.querySelector('section[aria-label^="Conteúdo de "]');
    c.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
    c.scrollTop = 0;
  })()`);
  await until(
    () => ui(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Voltar a acompanhar'))`),
    'botão Voltar a acompanhar visível após rolagem manual',
  );
  await clickByText('Voltar a acompanhar');
  await until(
    () => ui(`document.querySelector('section[aria-label^="Conteúdo de "]').scrollTop > 10`),
    'Voltar a acompanhar rolou novamente para fala ativa',
  );

  // 7) Atalho Espaço fora de inputs alterna play/pause.
  console.error('[run42] step 7: Space shortcut');
  await ui(`document.querySelector('section[aria-label^="Conteúdo de "]').focus()`);
  const wasPaused = await ui(`document.querySelector('section[aria-label="Player contínuo sincronizado"] audio').paused`);
  await ui.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ', unmodifiedText: ' ' });
  await ui.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
  await until(
    async () => (await ui(`document.querySelector('section[aria-label="Player contínuo sincronizado"] audio').paused`)) !== wasPaused,
    'Espaço alternou Play/Pause',
  );

  // 8) Modo Editar: TranscriptEditor usa o player contínuo (sem blob:) e Espaço em textarea não alterna play/pause.
  console.error('[run42] step 8: TranscriptEditor continuous playback');
  await clickByText('Editar');
  await until(() => ui(`Boolean(document.querySelector('button[aria-label^="Ouvir trecho 26"]'))`), 'editor aberto');
  await ui(`document.querySelector('button[aria-label^="Ouvir trecho 26"]').click()`);
  await until(
    () =>
      ui(`(() => {
        const a = document.querySelector('section[aria-label="Player contínuo sincronizado"] audio');
        return Boolean(a && a.src.startsWith('http://127.0.0.1:') && a.currentTime >= 12.3 && document.querySelector('[data-segment-index="25"][aria-current="true"]'));
      })()`),
    'Ouvir no editor posicionou player contínuo no trecho 26',
  );
  const pausedBeforeTextareaSpace = await ui(`document.querySelector('section[aria-label="Player contínuo sincronizado"] audio').paused`);
  await ui(`document.querySelector('section[aria-label^="Editor de trechos de "] textarea').focus()`);
  assert.equal(await ui(`document.activeElement?.closest('section[aria-label^="Editor de trechos de "]') !== null`), true);
  await ui.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ', unmodifiedText: ' ' });
  await ui.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
  assert.equal(
    await ui(`document.querySelector('section[aria-label="Player contínuo sincronizado"] audio').paused`),
    pausedBeforeTextareaSpace,
    'Espaço dentro de textarea não deve pausar/reproduzir mídia',
  );

  // 9) GI-61: ao rolar #main-content, MediaSyncPlayer gruda no topo de #main-content sem lacuna superior.
  await ui.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 520, deviceScaleFactor: 1, mobile: false });
  const playerStickyCheck = await ui(`(() => {
    const main = document.getElementById('main-content');
    main.scrollTop = 0;
    const shell = document.querySelector('[data-testid="media-sync-sticky-shell"]');
    const beforeTop = shell.getBoundingClientRect().top;
    main.scrollTop = Math.max(0, main.scrollHeight - main.clientHeight);
    const mainRect = main.getBoundingClientRect();
    const sr = shell.getBoundingClientRect();
    const editor = document.querySelector('section[aria-label^="Editor de trechos de "]');
    const hitTop = document.elementFromPoint(sr.left + 24, mainRect.top + 2);
    return {
      scrolled: main.scrollTop,
      mainTop: Math.round(mainRect.top),
      stickyTop: Math.round(sr.top),
      beforeTop: Math.round(beforeTop),
      leakedEditor: Boolean(hitTop && editor && editor.contains(hitTop)),
    };
  })()`);
  await ui.cdp('Emulation.clearDeviceMetricsOverride');
  assert.equal(playerStickyCheck.leakedEditor, false, `Conteúdo do editor vazou acima do MediaSyncPlayer: ${JSON.stringify(playerStickyCheck)}`);
  assert.ok(
    Math.abs(playerStickyCheck.stickyTop - playerStickyCheck.mainTop) <= 1,
    `MediaSyncPlayer deixou lacuna ao grudar no topo: ${JSON.stringify(playerStickyCheck)}`,
  );

  await terminateTree(child);
  console.error('[run42] passed');
  return {
    status: 'aprovado',
    authenticatedRangeStreaming: true,
    outsiderPathRefused: true,
    wordClickToSeek: true,
    activeHighlightAndRate: true,
    autoScrollPauseAndResume: true,
    spaceShortcutSafeInEditor: true,
  };
}
