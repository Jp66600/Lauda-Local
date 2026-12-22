import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Falha real: áudio válido, motor real, modo offline e pasta de modelos vazia.
export async function checkRun67({ temporary, media, ffmpeg, launch, connect, connectSocket, terminateTree, until }) {
  const profile = path.join(temporary, 'profile-run67');
  const output = path.join(temporary, 'out-run67');
  const models = path.join(temporary, 'models-run67');
  for (const dir of [profile, output, models]) fs.mkdirSync(dir);
  const audio = path.join(temporary, 'run67-fala.wav');
  execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=d=2', audio], { windowsHide: true });
  const options = input_path => ({
    input_path, output_dir: output, model: 'tiny', models_dir: models, device: 'cpu', compute_type: 'int8', language: 'auto', beam_size: 1, temperature: 0,
    diarize: false, summarize: false, auto_title: false, visual: false, subtitle_density: 'equilibrada', write_srt: true,
    limits: { cpu_percent: 50, ram_percent: 80, gpu_percent: 0, vram_percent: 80 },
  });
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({ theme: 'claro', ui_mode: 'simple', options: { output_dir: output } }));
  // Itens gravados por uma versão anterior, sem `outcome`.
  const legacy = (id, message) => ({ id, name: `${id}.wav`, options: options(path.join(temporary, `${id}.wav`)), status: 'done', stage: 'render', fraction: 1, message });
  fs.writeFileSync(path.join(profile, 'electron-queue.json'), JSON.stringify({
    version: 2, paused: false, schedule: null,
    items: [legacy('integral', 'Concluído'), legacy('legado', "Concluído com avisos: Transcrição: Falha ao carregar o modelo 'large-v3'.")],
  }));

  const child = launch(profile);
  try {
    const ui = await connect(profile, child);
    const main = await connectSocket(await until(() => child.inspector));
    const electron = `process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json')('electron').BrowserWindow.getAllWindows()[0].webContents`;
    await main(`${electron}.setBackgroundThrottling(false)`);
    const rows = () => ui(`[...document.querySelectorAll('li[data-queue-id]')].map(li => {
      const status = li.querySelector('[data-testid="queue-item-status"]');
      return { name: li.innerText, label: status.textContent, tone: status.dataset.tone, color: getComputedStyle(status).color, buttons: [...li.querySelectorAll('button')].map(b => b.textContent.trim()) };
    })`);
    const row = async name => (await rows()).filter(entry => entry.name.includes(name));
    await until(async () => (await rows()).length === 2, 'RUN-67 fila antiga carregada');
    const [ok] = await row('integral'), [legado] = await row('legado');
    assert.deepEqual([ok.label, ok.tone], ['Concluído', 'success']);
    assert.deepEqual([legado.label, legado.tone], ['Falha na transcrição', 'danger']);
    assert.ok(legado.buttons.includes('Tentar novamente') && !legado.buttons.includes('Abrir resultado'));

    const idle = () => until(async () => { const q = await ui('window.laudaAPI.getQueue()'); return !q.running && !q.activeId ? q : null; }, 'RUN-67 fila ociosa');
    await ui(`window.laudaAPI.enqueueJobs(${JSON.stringify([options(media[0]), options(audio)])})`);
    await ui('window.laudaAPI.startQueue()');
    const finished = await idle();
    const failed = finished.items.find(item => item.options.input_path === audio);
    assert.deepEqual([failed.status, failed.outcome], ['error', 'transcription_failed']);
    assert.match(failed.message, /'tiny' não está em .*Baixe o modelo em Modelos e Downloads/);
    assert.ok(fs.existsSync(failed.outputs['data.json']));
    assert.equal(failed.deliveries.find(d => d.id === 'subtitles.srt').status, 'failed');

    await until(async () => (await row('run67-fala')).length === 1 && (await row('first.mp4')).length === 1, 'RUN-67 linhas terminadas');
    const [bad] = await row('run67-fala'), [mute] = await row('first.mp4');
    assert.deepEqual([bad.label, bad.tone], ['Falha na transcrição', 'danger']);
    assert.deepEqual([mute.label, mute.tone], ['Concluído com avisos', 'warning']);
    assert.equal(new Set([ok.color, bad.color, mute.color]).size, 3, 'verde, âmbar e vermelho são cores distintas');
    assert.equal(await ui(`document.querySelector('[data-testid="global-finished-pill"]')?.dataset.tone`), 'danger');
    assert.match(await ui(`document.querySelector('[data-testid="global-finished-pill"]').innerText`), /Falha na transcrição[\s\S]*Ver na fila/);

    const evidence = path.join(process.cwd(), 'build/run67'); fs.mkdirSync(evidence, { recursive: true });
    for (const dark of [false, true]) {
      if (await ui(`document.documentElement.classList.contains('dark')`) !== dark) await ui(`document.querySelector('header button[aria-label^="Modo "]').click()`);
      await until(() => ui(`document.documentElement.classList.contains('dark') === ${dark}`), 'RUN-67 tema');
      for (const [width, height] of [[1280, 720], [640, 453]]) {
        await ui.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        assert.ok(await ui('document.documentElement.scrollWidth <= innerWidth + 1'), `sem overflow em ${width}x${height}`);
        await ui(`document.querySelector('section[aria-label="Fila de processamento"]').scrollIntoView({ block: 'start' })`);
        await ui('new Promise(resolve => setTimeout(resolve, 150))');
        const shot = await main(`${electron}.capturePage({x:0,y:0,width:${width},height:${height}},{stayHidden:true,stayAwake:true}).then(img => img.toPNG().toString('base64'))`);
        fs.writeFileSync(path.join(evidence, `fila-${dark ? 'escuro' : 'claro'}-${width}.png`), Buffer.from(shot, 'base64'));
      }
    }
    await ui.cdp('Emulation.clearDeviceMetricsOverride');

    // Tentar novamente reprocessa o mesmo arquivo com as opções capturadas.
    await ui(`document.querySelector('button[aria-label="Tentar novamente run67-fala.wav"]').click()`);
    await until(async () => (await ui('window.laudaAPI.getQueue()')).items.filter(item => item.options.input_path === audio).length === 2, 'RUN-67 reenfileirado');
    const again = (await idle()).items.filter(item => item.options.input_path === audio);
    assert.ok(again.every(item => item.outcome === 'transcription_failed' && item.options.model === 'tiny'));

    // Resultados: filtro "Com erro" encontra a falha; "Disponíveis" não.
    await ui(`[...document.querySelectorAll('nav button')].find(b => b.getAttribute('aria-label') === 'Resultados').click()`);
    const filter = async value => {
      await ui(`(() => { const el = document.querySelector('select[aria-label="Filtrar trabalhos por status"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    };
    const list = () => ui(`document.querySelector('section[aria-label="Trabalhos disponíveis"]')?.innerText || ''`);
    await until(async () => /Falha na transcrição/.test(await list()), 'RUN-67 trabalho com falha em Resultados');
    await filter('available');
    await until(async () => { const text = await list(); return !/Falha na transcrição/.test(text) && /Concluído com avisos/.test(text); }, 'RUN-67 filtro Disponíveis');
    await filter('error');
    await until(async () => { const text = await list(); return /Falha na transcrição/.test(text) && !/Concluído/.test(text); }, 'RUN-67 filtro Com erro');
    const history = await ui('window.laudaAPI.getHistory()');
    assert.ok(history.filter(item => item.path === audio).every(item => item.status === 'erro' && item.outcome === 'transcription_failed'));
    return { status: 'aprovado', realAsrLoadFailure: true, legacyQueueMigrated: true, threeTones: true, retry: true, resultsFilter: true };
  } finally {
    await terminateTree(child);
  }
}
