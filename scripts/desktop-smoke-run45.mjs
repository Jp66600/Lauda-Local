import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

export async function checkRun45({ temporary, launch, connect, terminateTree, until }) {
  const python = process.env.LAUDA_PYTHON || path.join(process.cwd(), '.venv', 'Scripts', 'python.exe');
  const ffmpeg = execFileSync(python, ['-c', 'from lauda.ffmpeg_tools import resolve_tools; print(resolve_tools().ffmpeg)'], { encoding: 'utf8', windowsHide: true }).trim();
  const profile = path.join(temporary, 'profile-run45');
  const output = path.join(temporary, 'out-run45');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(output, { recursive: true });
  const media = path.join(temporary, 'run45.wav');
  execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=22', media], { windowsHide: true });
  const calls = [];
  let mode = 'ok';
  const server = http.createServer((req, res) => {
    if (req.url === '/api/tags') { res.end(JSON.stringify({ models: [{ name: 'qwen3:0.6b' }] })); return; }
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      if (req.url !== '/api/chat') { res.writeHead(404); res.end('{}'); return; }
      const body = JSON.parse(raw);
      calls.push(body);
      if (mode === 'hold') return;
      res.end(JSON.stringify({ message: { content: 'Ana entrega o orçamento na sexta [00:12]. Sem fonte [59:59].' } }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}`;
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({ ui_mode: 'advanced', ollama_model: 'qwen3:0.6b', options: { output_dir: output, ollama_device: 'cpu', ollama_timeout: 3 } }));
  function seed(name) {
    const folder = path.join(output, name);
    fs.mkdirSync(path.join(folder, '.lauda'), { recursive: true });
    const dp = path.join(folder, '.lauda', `${name}.data.json`);
    const txt = path.join(folder, `${name}.transcript.txt`);
    const report = path.join(folder, `${name}.report.txt`);
    fs.writeFileSync(txt, 'Ana: Abertura.\nAna: Ana entrega o orçamento na sexta.');
    fs.writeFileSync(report, 'Laudo');
    fs.writeFileSync(dp, JSON.stringify({
      schema_version: 1, subject: name,
      source: { name: 'run45.wav', path: media, size_bytes: fs.statSync(media).size, sha256: 'c'.repeat(64), modified_at: '2026-12-18T10:00:00-03:00', duration_seconds: 22 },
      processing: { model: 'tiny', device: 'cpu', effective_options: { output_dir: output } },
      language: { code: 'pt', probability: 1 },
      text: 'Abertura. Ana entrega o orçamento na sexta.',
      segments: [{ id: 0, start: 1, end: 5, speaker: 'Ana', text: 'Abertura.' }, { id: 1, start: 12, end: 18, speaker: 'Ana', text: 'Ana entrega o orçamento na sexta.' }],
      outputs: { 'data.json': dp, 'transcript.txt': txt, 'report.txt': report },
    }));
    return dp;
  }
  const dataA = seed('Reunião A');
  const dataB = seed('Reunião B');
  const originals = [dataA, dataB, media].map(file => fs.readFileSync(file));
  const child = launch(profile, [], { OLLAMA_HOST: endpoint });
  try {
    const ui = await connect(profile, child);
    const wait = (expr, label) => until(() => ui(expr), `RUN-45 ${label}`);
    const panel = `document.querySelector('aside[aria-label="Pergunte à Transcrição"]')`;
    const click = async label => ui(`(() => { const button = [...${panel}.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)}); if (!button || button.disabled) throw new Error('Botão ausente/desabilitado: ' + ${JSON.stringify(label)}); button.click(); })()`);
    const writeQuestion = async text => ui(`(() => { const input = ${panel}.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(text)}); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await ui(`[...document.querySelectorAll('aside nav button')].find(b => b.textContent.trim() === 'Resultados').click()`);
    await wait(`Boolean(${panel})`, 'painel no Hub');
    await click('Perguntar sobre este trabalho');
    const firstWork = await ui(`document.querySelector('article[aria-label^="Trabalho "]').getAttribute('aria-label')`);
    await wait(`${panel}.innerText.includes(${JSON.stringify(endpoint)})`, 'endpoint herdado de OLLAMA_HOST visível antes de enviar');
    let answers = 0;
    for (const label of ['Tarefas por pessoa', 'Decisões tomadas', 'Rascunho de e-mail de follow-up', 'Riscos e pendências']) {
      await click(label);
      answers++;
      await wait(`${panel}.querySelectorAll('ol > li').length === ${answers}`, label);
    }
    await writeQuestion('Qual tarefa Ana assumiu?');
    await click('Perguntar');
    await wait(`${panel}.querySelectorAll('ol > li').length === 5`, 'pergunta livre');
    assert.equal(calls.length, 5);
    assert.ok(calls[4].messages.some(m => m.role === 'assistant'));
    assert.ok(calls.every(body => body.model === 'qwen3:0.6b' && body.options.num_gpu === 0));
    await ui(`${panel}.querySelector('button[aria-label="Ir para [00:12]"]').click()`);
    await wait(`Boolean(document.querySelector('[data-segment-index="1"][aria-current="true"]'))`, 'seek 12 segundos');
    assert.equal(await ui(`${panel}.querySelectorAll('button[aria-label="Ir para [59:59]"]').length`), 0);
    const wasPaused = await ui(`document.querySelector('section[aria-label="Player contínuo sincronizado"] audio').paused`);
    await ui(`${panel}.querySelector('textarea').focus()`);
    await ui.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ', unmodifiedText: ' ' });
    await ui.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    assert.equal(await ui(`document.querySelector('section[aria-label="Player contínuo sincronizado"] audio').paused`), wasPaused, 'Digitar Espaço no chat preserva reprodução');
    await click('Copiar resposta');
    await wait(`${panel}.innerText.includes('✓ Copiado')`, 'copiar resposta');

    // A conversation stays with its own work and can be erased explicitly.
    await ui(`(() => { const title = ${JSON.stringify(firstWork.replace(/^Trabalho /, ''))}; [...document.querySelectorAll('section[aria-label="Trabalhos disponíveis"] button')].find(b => b.querySelector('strong') && b.querySelector('strong').textContent !== title).click(); })()`);
    await wait(`${panel}.querySelectorAll('ol > li').length === 0`, 'histórico isolado do outro trabalho');
    await ui(`[...document.querySelectorAll('section[aria-label="Trabalhos disponíveis"] button')].find(b => b.querySelector('strong')?.textContent === ${JSON.stringify(firstWork.replace(/^Trabalho /, ''))}).click()`);
    await wait(`${panel}.querySelectorAll('ol > li').length === 5`, 'histórico restaurado em memória');

    mode = 'hold';
    await click('Decisões tomadas');
    await until(() => calls.length === 6, 'RUN-45 pedido em andamento');
    const cancelStart = Date.now();
    await click('Cancelar consulta');
    await wait(`${panel}.innerText.includes('Consulta cancelada') && !${panel}.querySelector('textarea').disabled`, 'cancelamento imediato');
    assert.ok(Date.now() - cancelStart < 2500);
    assert.equal(await ui(`${panel}.querySelectorAll('ol > li').length`), 5);
    mode = 'ok';
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await click('Decisões tomadas');
    await wait(`Boolean(${panel}.querySelector('[role="alert"]'))`, 'diagnóstico com Ollama fora do ar');
    assert.ok((await ui(`${panel}.querySelector('[role="alert"]').textContent`)).includes('Configurações'));
    assert.equal(await ui(`${panel}.querySelectorAll('ol > li').length`), 5);
    await click('Limpar conversa');
    await click('Apagar conversa');
    await wait(`${panel}.querySelectorAll('ol > li').length === 0`, 'limpar histórico');

    let real = null;
    if (process.env.LAUDA_OLLAMA_TEST_MODEL) {
      await ui(`window.laudaAPI.savePrefs({ ollama_model: ${JSON.stringify(process.env.LAUDA_OLLAMA_TEST_MODEL)}, options: { ollama_host: ${JSON.stringify(process.env.LAUDA_OLLAMA_TEST_HOST || 'http://127.0.0.1:11434')}, ollama_device: 'cpu', ollama_timeout: 90 } })`);
      real = await ui(`window.laudaAPI.runTask('ask-transcript', { data_path: ${JSON.stringify(dataA)}, model: ${JSON.stringify(process.env.LAUDA_OLLAMA_TEST_MODEL)}, question: 'Qual tarefa Ana assumiu? Cite o timestamp exato da evidência.' })`);
      assert.equal(real.ok, true, JSON.stringify(real));
      assert.ok(real.answer && real.citations.some(c => c.timestamp === '00:12'));
      fs.writeFileSync(path.join(process.cwd(), 'build', 'run45-real-evidence.json'), JSON.stringify(real, null, 2));
    }
    for (const [index, file] of [dataA, dataB, media].entries()) assert.deepEqual(fs.readFileSync(file), originals[index]);
    return { status: 'aprovado', quickQuestions: 4, freeQuestion: true, groundedSeek: true, copyAnswer: true, isolatedSessionHistory: true, immediateCancel: true, offlineDiagnostic: true, canonicalFilesPreserved: true, realModel: real?.model || null };
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await terminateTree(child);
  }
}
