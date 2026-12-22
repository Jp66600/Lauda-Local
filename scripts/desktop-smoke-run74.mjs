import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const TIMES = /^\d.* --> .*$/gm;

/** RUN-74 / GI-78: tradução por IPC/Python e vídeo gravado por ffmpeg reais; só o Ollama é simulado. */
export async function checkRun74({ temporary, ffmpeg, launch, connect, terminateTree, python }) {
  // Limite por espera: uma falha aponta o passo em segundos, não no fim do prazo do harness.
  const until = async (check, label) => {
    const limit = Date.now() + 20_000;
    while (Date.now() < limit) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 60)); }
    throw new Error(`Timeout: ${label}${screen ? `\n${await screen()}` : ''}`);
  };
  let screen = null;
  const profile = path.join(temporary, 'profile-run74');
  const output = path.join(temporary, 'out-run74');
  const job = path.join(output, 'Aula');
  const media = path.join(temporary, 'Aula.mp4');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(path.join(job, '.lauda'), { recursive: true });
  execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=640x360:r=10:d=8', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=8', '-shortest', '-c:v', 'mpeg4', '-c:a', 'aac', media], { windowsHide: true });

  const batches = [];
  let mode = 'ok';
  const server = http.createServer((req, res) => {
    if (req.url === '/api/tags') { res.end(JSON.stringify({ models: [{ name: 'qwen3:0.6b' }] })); return; }
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      if (req.url !== '/api/chat') { res.end('{}'); return; }
      const items = JSON.parse(JSON.parse(raw).messages.at(-1).content.split('LEGENDAS:\n')[1]);
      batches.push(items.map(item => item.id));
      if (mode === 'hold' && batches.length > 1) return;
      const answer = items.map(item => ({ id: item.id, texto: `Translated line ${item.id}.` }));
      if (mode === 'partial' && items.some(item => item.id === 22)) answer.pop();
      res.end(JSON.stringify({ model: 'qwen3:0.6b', message: { content: JSON.stringify({ traducoes: answer }) } }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({ ui_mode: 'advanced', ollama_model: 'qwen3:0.6b', options: { output_dir: output, ollama_device: 'cpu', ollama_timeout: 20, ollama_retries: 0 } }));

  // 24 falas curtas de falantes alternados: cada uma vira uma legenda.
  const segments = Array.from({ length: 24 }, (_, i) => ({ id: i, start: i * 0.33, end: i * 0.33 + 0.317, speaker: i % 2 ? 'Bia' : 'Ana', text: `Fala número ${i + 1}.` }));
  const data = path.join(job, '.lauda', 'Aula.data.json');
  const files = { srt: path.join(job, 'Aula.srt'), transcript: path.join(job, 'Aula.transcript.txt') };
  fs.writeFileSync(files.transcript, 'Transcrição original.');
  const write = document => fs.writeFileSync(data, JSON.stringify(document));
  write({
    schema_version: 1, subject: 'Aula', file_stem: 'Aula',
    source: { name: 'Aula.mp4', path: media, size_bytes: fs.statSync(media).size, size_human: '1 KB', sha256: 'c'.repeat(64), modified_at: '2026-12-21T10:00:00-03:00' },
    probe: { duration: 8 },
    processing: { model: 'tiny', device: 'cpu', effective_options: { subtitle_density: 'equilibrada', output_plan: [{ content: 'subtitles', format: 'srt', options: { density: 'equilibrada' } }, { content: 'transcript', format: 'txt' }] } },
    language: { code: 'pt', probability: 1 }, text: 'x', segments, summary: { available: false },
    outputs: { 'data.json': data, srt: files.srt, 'transcript.txt': files.transcript },
  });
  // Legenda original e metadados de vídeo saem do próprio backend, como em um trabalho real.
  execFileSync(python, ['-c', [
    'import sys', 'from pathlib import Path', 'from lauda.probe import probe_media', 'from lauda.serialize import read_json, write_json', 'from lauda.subtitles import render_srt',
    'data, media, srt = map(Path, sys.argv[1:])', 'result = read_json(data)', 'result.probe = probe_media(media)', 'write_json(data, result)',
    "srt.write_text(render_srt(result.segments, density='equilibrada'), encoding='utf-8', newline='\\n')",
  ].join('\n'), data, media, files.srt], { env: { ...process.env, PYTHONPATH: path.join(process.cwd(), 'src'), PYTHONUTF8: '1' }, windowsHide: true });
  const originals = [media, files.srt, files.transcript].map(file => [file, fs.readFileSync(file)]);
  const untouched = () => originals.every(([file, bytes]) => fs.readFileSync(file).equals(bytes));
  const saved = () => JSON.parse(fs.readFileSync(data, 'utf8'));
  const times = file => fs.readFileSync(file, 'utf8').match(TIMES);
  assert.equal(times(files.srt).length, 24);

  const child = launch(profile, [], { OLLAMA_HOST: `http://127.0.0.1:${server.address().port}` });
  try {
    const ui = await connect(profile, child);
    screen = () => ui(`document.body.innerText.slice(0, 3000)`);
    const wait = (expr, label) => until(() => ui(expr), `RUN-74 ${label}`);
    const panel = `document.querySelector('section[aria-label="Traduzir legendas"]')`;
    const click = async (label, scope = 'document') => {
      const find = `[...(${scope}?.querySelectorAll('button') || [])].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === ${JSON.stringify(label)})`;
      await wait(`(() => { const b = ${find}; return Boolean(b && !b.disabled); })()`, `botão ${label}`);
      await ui(`${find}.click()`);
    };
    const set = (label, value) => ui(`(() => { const el = document.querySelector('select[aria-label=${JSON.stringify(label)}]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const toggle = label => ui(`[...${panel}.querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(label)}).querySelector('input').click()`);
    const idle = label => wait(`!document.body.innerText.includes('Traduzindo…')`, label);

    // Novo trabalho: a escolha vai para o item da fila.
    await click('Novo trabalho', `document.querySelector('aside nav')`);
    await wait(`Boolean(document.querySelector('select[aria-label="Traduzir legendas depois de transcrever"]'))`, 'opção em Novo trabalho');
    await set('Traduzir legendas depois de transcrever', 'en');
    await wait(`Boolean(document.querySelector('select[aria-label="Modo das legendas traduzidas"]'))`, 'modo em Novo trabalho');
    const queued = await ui(`window.laudaAPI.enqueueJobs([{ input_path: ${JSON.stringify(media)}, output_dir: ${JSON.stringify(output)}, model: 'small', summarize: false, subtitle_translation: { language: 'en', mode: 'bilingual' } }])`);
    assert.deepEqual(queued.items[0].options.subtitle_translation, { language: 'en', mode: 'bilingual' });

    await click('Resultados', `document.querySelector('aside nav')`);
    await wait(`Boolean(document.querySelector('article[aria-label^="Trabalho "]'))`, 'trabalho');
    await ui(`[...document.querySelectorAll('[role=tab]')].find(t => t.textContent === 'Legendas').click()`);
    await wait(`Boolean(${panel})`, 'painel');
    assert.equal(await ui(`[...${panel}.querySelectorAll('select[aria-label="Idioma da tradução"] option')].some(o => o.value === 'pt')`), false);

    // Cancelar no meio: nenhum arquivo, mas o primeiro lote fica guardado.
    mode = 'hold';
    await click('Traduzir legendas', panel);
    await until(() => batches.length === 2, 'RUN-74 segundo lote');
    await wait(`document.body.innerText.includes('lote 2 de 2') && document.body.innerText.includes('83%')`, 'progresso por lote');
    // A pessoa está no meio da página: progresso e cancelamento têm de continuar à vista.
    assert.equal(await ui(`(() => { document.querySelector('main').scrollTo(0, 99999); const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Cancelar operação'); const r = b.getBoundingClientRect(); return !b.closest('main') && r.top >= 0 && r.bottom <= innerHeight && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b; })()`), true, 'cancelar visível com a página rolada');
    await click('Cancelar operação');
    await idle('cancelamento');
    await wait(`${panel}.innerText.includes('incompleta, 20 de 24 legendas')`, 'progresso guardado');
    assert.equal(fs.existsSync(path.join(job, 'Aula.en.srt')), false);
    assert.ok(untouched());

    // Falha parcial: só a legenda recusada fica de fora.
    mode = 'partial';
    batches.length = 0;
    await click('Traduzir legendas', panel);
    await wait(`${panel}.querySelector('[role=alert]')?.innerText.includes('23 de 24')`, 'falha parcial explicada');
    assert.ok(batches.flat().every(id => id > 20), 'lotes prontos não voltam ao modelo');
    assert.equal(fs.existsSync(path.join(job, 'Aula.en.srt')), false);

    // Retomada: SRT, VTT e transcrição, com os mesmos índices e horários.
    mode = 'ok';
    batches.length = 0;
    await toggle('VTT');
    await toggle('Transcrição (TXT)');
    await click('Traduzir legendas', panel);
    await wait(`${panel}.innerText.includes('Inglês: 24 legendas')`, 'tradução completa');
    assert.deepEqual(batches, [[22]]);
    const english = path.join(job, 'Aula.en.srt');
    assert.deepEqual(times(english), times(files.srt));
    assert.equal(times(path.join(job, 'Aula.en.vtt')).length, 24);
    assert.match(fs.readFileSync(english, 'utf8'), /^\[Ana\] Translated line 1\.$/m);
    assert.match(fs.readFileSync(path.join(job, 'Aula.en.transcript.txt'), 'utf8'), /Translated line 24\./);
    assert.ok(untouched());

    // A transcrição original continua sendo a primeira e a única editável.
    await ui(`[...document.querySelectorAll('[role=tab]')].find(t => t.textContent === 'Transcrição').click()`);
    const tabs = `[...document.querySelectorAll('[role=tabpanel]:not([hidden]) [aria-label="Arquivos de resultado disponíveis"] button')]`;
    await wait(`${tabs}.length === 2 && ${tabs}[0].getAttribute('aria-pressed') === 'true'`, 'arquivos da transcrição');
    assert.deepEqual(await ui(`${tabs}.map(b => b.textContent.trim().includes('.en.'))`), [false, true]);
    await ui(`${tabs}[1].click()`);
    await wait(`document.querySelector('[role=tabpanel]:not([hidden])').innerText.includes('Translated line 24.')`, 'texto traduzido');

    // Bilíngue com vídeo gravado de verdade.
    await click('Traduzir', `document.querySelector('[role=tabpanel]:not([hidden])')`);
    await set('Modo da tradução', 'bilingual');
    await toggle('VTT');
    await toggle('Transcrição (TXT)');
    await toggle('Vídeo legendado (MP4)');
    batches.length = 0;
    await click('Traduzir legendas', panel);
    const video = path.join(job, 'Aula.pt-en.legendado.mp4');
    await until(() => Boolean(saved().outputs['translation.pt-en.mp4']), 'RUN-74 vídeo bilíngue');
    await idle('fim do vídeo');
    assert.deepEqual(batches, [], 'a tradução pronta é reaproveitada');
    const both = fs.readFileSync(path.join(job, 'Aula.pt-en.srt'), 'utf8');
    assert.deepEqual(both.match(TIMES), times(files.srt));
    assert.match(both, /\[Ana\] Fala número 1\.\nTranslated line 1\./);
    const frame = seconds => execFileSync(ffmpeg, ['-v', 'error', '-ss', String(seconds), '-i', video, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { windowsHide: true, maxBuffer: 1e7 });
    const pixels = frame(2.1);
    assert.ok(new Set(pixels).size > 20, 'o quadro tem texto gravado');
    assert.ok(untouched());
    assert.ok(await ui(`window.laudaAPI.openMediaStream({ dataPath: ${JSON.stringify(data)}, artifactPath: ${JSON.stringify(video)} }).then(r => r.ok)`));

    return { status: 'aprovado', cues: 24, alignment: '1:1', cancelKeepsBatches: true, partialFailureResumes: true, originalsUntouched: true, bilingualVideo: 'ffmpeg real', ollama: 'simulado' };
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await terminateTree(child);
  }
}
