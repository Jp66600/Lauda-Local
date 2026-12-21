import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

export async function checkRun53({ temporary, launch, connect, terminateTree, until, python }) {
  const source = process.env.LAUDA_VULKAN_MEDIA;
  const models = process.env.LAUDA_VULKAN_MODELS;
  if (!source || !models) throw new Error('RUN-53 exige LAUDA_VULKAN_MEDIA WAV e LAUDA_VULKAN_MODELS com motor/pesos locais; não baixa modelos.');
  const profile = path.join(temporary, 'profile-run53');
  fs.mkdirSync(profile);
  const input = path.join(temporary, 'fala-pt-br.wav');
  fs.copyFileSync(source, input);
  const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const before = digest(input);
  const output = path.join(temporary, 'run53-output');
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({
    theme: 'claro', options: { model: 'small', device: 'auto', models_dir: path.resolve(models), auto_title: false },
  }));
  const evidenceDir = path.join(process.cwd(), 'build/run53');
  fs.mkdirSync(evidenceDir, { recursive: true });
  const trace = message => fs.appendFileSync(path.join(evidenceDir, 'desktop-stages.log'), `${new Date().toISOString()} ${message}\n`);
  trace('iniciando');
  const child = launch(profile);
  try {
    const ui = await connect(profile, child);
    trace('conectado');
    const wait = (expr, label) => until(() => ui(expr), `RUN-53 ${label}`);
    const nav = label => ui(`[...document.querySelectorAll('aside nav button')].find(b => b.getAttribute('aria-label') === ${JSON.stringify(label)}).click()`);
    await nav('Novo trabalho');
    trace('novo trabalho');
    await wait(`document.querySelector('[data-testid="asr-device-badge"]')?.textContent.includes('Vulkan disponível')`, 'Vulkan disponível');
    await wait(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent === 'Usar GPU Vulkan'))`, 'ação de ativação');
    await ui(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Usar GPU Vulkan').click()`);
    await wait(`document.querySelector('[data-testid="asr-device-badge"]')?.textContent.endsWith('· Vulkan')`, 'GPU ativa');
    assert.equal(await ui(`document.querySelector('[aria-label="Dispositivo da transcrição"]').value`), 'vulkan');

    const options = { input_path: input, output_dir: output, models_dir: path.resolve(models), model: 'small',
      device: 'vulkan', language: 'pt', beam_size: 1, cpu_threads: 6, word_timestamps: true,
      summarize: false, auto_title: false, visual: false, diarize: false,
      output_plan: [{ content: 'transcript', format: 'txt' }, { content: 'subtitles', format: 'srt' }, { content: 'data', format: 'json' }],
    };
    const queue = await ui(`window.laudaAPI.enqueueJobs([${JSON.stringify(options)}])`);
    const id = queue.items.at(-1).id;
    trace('iniciando fila');
    await ui('window.laudaAPI.startQueue()');
    const completed = await until(async () => {
      const item = (await ui('window.laudaAPI.getQueue()')).items.find(i => i.id === id);
      return item && ['done', 'error'].includes(item.status) ? item : null;
    }, 'RUN-53 inferência real');
    assert.equal(completed.status, 'done', completed.message);
    const result = JSON.parse(fs.readFileSync(completed.outputs['data.json'], 'utf8'));
    assert.equal(result.processing.engine, 'vulkan');
    assert.equal(result.processing.device, 'vulkan');
    assert.match(result.processing.device_name, /RX 580/i);
    assert.ok(result.segments.some(segment => segment.words.length));
    assert.equal(digest(input), before);
    assert.ok(completed.deliveries.every(item => item.status === 'done'));

    const long = path.join(temporary, 'fala-longa.wav');
    execFileSync(python, ['-c', `import sys,wave,math
with wave.open(sys.argv[1], 'rb') as src:
 p=src.getparams();data=src.readframes(src.getnframes())
with wave.open(sys.argv[2], 'wb') as dst:
 dst.setparams(p);dst.writeframes((data*math.ceil(180*p.framerate*p.nchannels*p.sampwidth/len(data)))[:180*p.framerate*p.nchannels*p.sampwidth])`, input, long], { windowsHide: true });
    const again = await ui(`window.laudaAPI.enqueueJobs([${JSON.stringify({ ...options, input_path: long, word_timestamps: false })}])`);
    const longId = again.items.at(-1).id;
    await ui('window.laudaAPI.startQueue()');
    await until(async () => {
      const item = (await ui('window.laudaAPI.getQueue()')).items.find(i => i.id === longId);
      return item?.stage === 'asr';
    }, 'RUN-53 ASR longa');
    await ui('window.laudaAPI.pauseQueue()');
    await until(async () => (await ui('window.laudaAPI.getQueue()')).items.find(i => i.id === longId)?.status === 'paused', 'RUN-53 pausa real');
    await ui('window.laudaAPI.startQueue()');
    await until(async () => (await ui('window.laudaAPI.getQueue()')).items.find(i => i.id === longId)?.status === 'running', 'RUN-53 retomada');
    await ui('window.laudaAPI.stopQueue()');
    await until(async () => {
      const queue = await ui('window.laudaAPI.getQueue()');
      return !queue.activeId && queue.items.find(i => i.id === longId)?.status === 'cancelled';
    }, 'RUN-53 cancelamento limpo');

    trace('inferência concluída');
    await nav('Desempenho');
    await wait(`Boolean([...document.querySelectorAll('summary')].find(s => s.textContent.includes('Compatibilidade de modelos')))`, 'abrir compatibilidade');
    await ui(`[...document.querySelectorAll('summary')].find(s => s.textContent.includes('Compatibilidade de modelos')).click()`);
    await wait(`document.body.innerText.includes('Vulkan disponível')`, 'matriz de desempenho');
    assert.ok(await ui(`Boolean([...document.querySelectorAll('summary')].find(s => s.textContent === 'Configurar aceleração AMD/Intel'))`));
    await nav('Configurações');
    await ui(`[...document.querySelectorAll('[role="tab"]')].find(b => b.textContent === 'Modelos e Downloads').click()`);
    await wait(`document.body.innerText.includes('GGML Vulkan')`, 'catálogo GGML');
    assert.ok(await ui(`Boolean(document.querySelector('[aria-label="Desinstalar small (GGML Vulkan)"]'))`));
    await ui.cdp('Emulation.setDeviceMetricsOverride', { width: 640, height: 453, deviceScaleFactor: 2, mobile: false });
    await wait(`document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1`, 'catálogo em viewport de 640 px e escala 2 sem overflow');
    await ui.cdp('Emulation.clearDeviceMetricsOverride');
    return { status: 'aprovado', realRx580Vulkan: true, words: true, originalPreserved: true,
      uiActivationAndThreeScreens: true, realPauseResumeCancel: true, deliveries: completed.deliveries.length };
  } finally {
    await terminateTree(child);
  }
}
