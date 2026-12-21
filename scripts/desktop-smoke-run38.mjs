import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';

export async function checkRun38({ temporary, launch, connect, connectSocket, terminateTree, until }) {
  const modelsDir = path.resolve(process.env.LAUDA_MODELS_SOURCE || path.join(process.cwd(), 'models'));
  const voicesDir = path.resolve(process.env.LAUDA_VOICE_FIXTURES || path.join(process.cwd(), 'build', 'run29-media'));
  const speechWav = path.join(voicesDir, 'voice-0-0.wav');
  const hasTiny = fs.existsSync(path.join(modelsDir, 'models--Systran--faster-whisper-tiny'));
  const python = process.env.LAUDA_PYTHON || path.join(process.cwd(), '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');

  // Servidor Ollama local de mentira para testar geração de título curto por IA (< 15 palavras) sem internet.
  const ollamaHits = [];
  const ollamaServer = createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      if (req.url === '/api/tags') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: [{ name: 'qwen3:0.6b' }] }));
        return;
      }
      if (req.url === '/api/chat') {
        ollamaHits.push(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          model: 'qwen3:0.6b',
          message: { role: 'assistant', content: '{"titulo": "Alinhamento de entregas Dashfull e Lybber"}' },
          done: true,
        }));
        return;
      }
      res.writeHead(404).end();
    });
  });
  await new Promise(resolve => ollamaServer.listen(0, '127.0.0.1', resolve));
  const ollamaPort = ollamaServer.address().port;
  const ollamaHost = `http://127.0.0.1:${ollamaPort}`;

  const profile = path.join(temporary, 'profile-run38');
  const output = path.join(temporary, 'out-run38');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(output, { recursive: true });
  // Perfil NOVO: sem output_plan nem write_* gravados; valida defaults coerentes para novos perfis.
  fs.writeFileSync(
    path.join(profile, 'ui.json'),
    JSON.stringify({
      ollama_model: 'qwen3:0.6b',
      options: {
        output_dir: output,
        processing_profile: 'cpu_only',
        model: 'tiny',
        device: 'cpu',
        compute_type: 'int8',
        language: 'pt',
        beam_size: 1,
        ollama_host: ollamaHost,
        models_dir: modelsDir,
      },
    }),
    'utf8',
  );

  const mediaFile = path.join(temporary, 'Meeting_in_EQUIPE_A_Recording.wav');
  if (fs.existsSync(speechWav)) {
    fs.copyFileSync(speechWav, mediaFile);
  } else {
    const ffmpeg = execFileSync(
      python,
      ['-c', 'from lauda.ffmpeg_tools import resolve_tools; print(resolve_tools().ffmpeg)'],
      { cwd: process.cwd(), env: { ...process.env, PYTHONPATH: path.join(process.cwd(), 'src') }, encoding: 'utf8', windowsHide: true },
    ).trim();
    execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.2', mediaFile], { windowsHide: true });
  }

  let child;
  try {
    child = launch(profile);
    const ui = await connect(profile, child);
    const main = await connectSocket(await until(() => child.inspector));
    const wait = async (fn, label, ms = 60000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const value = await fn();
        if (value) return value;
        await new Promise(resolve => setTimeout(resolve, 150));
      }
      throw new Error(`RUN-38 timeout (${label})`);
    };

    // 1) Perfil novo inicia com transcript.txt + subtitles.srt (sem Laudo técnico / JSON / ZIP).
    await wait(() => ui(`document.querySelector('input[required]')?.value === ${JSON.stringify(output)}`), 'hidratar pasta de saída');
    const prefs = await ui('window.laudaAPI.getPrefs()');
    const defaultIds = prefs.options.output_plan.map(e => `${e.content}.${e.format}`).sort();
    assert.deepEqual(defaultIds, ['subtitles.srt', 'transcript.txt']);
    assert.equal(Boolean(prefs.options.create_zip), false);
    assert.equal(Boolean(prefs.options.ai_file_naming), false);
    assert.equal(await ui(`document.querySelector('input[aria-label="Laudo técnico em TXT"]').checked`), false);
    assert.equal(await ui(`document.querySelector('input[aria-label="Dados estruturados em JSON"]').checked`), false);

    // 2) Identificação de falantes é independente: o plano selecionado permanece intacto (GI-54).
    await ui(`(() => { const l = [...document.querySelectorAll('label')].find(x => x.textContent.trim() === 'Identificar quem fala'); document.getElementById(l.htmlFor).click(); })()`);
    assert.equal(await ui(`document.querySelector('input[aria-label="Texto corrido em TXT"]').checked`), true);
    assert.equal(await ui(`document.querySelector('input[aria-label="Falas com horários e falantes em TXT"]').checked`), false);

    // 3) Processa áudio real (se tiny local estiver disponível) com DOCX + PDF + SRT + ai_file_naming e sem ZIP;
    // caso contrário valida contrato IPC e fixture direta + rename-job + edit-transcript no Hub.
    let jobDataPath = '';
    let jobDir = '';
    if (hasTiny && fs.existsSync(speechWav)) {
      await ui(`window.laudaAPI.enqueueJobs([${JSON.stringify({
        input_path: mediaFile,
        output_dir: output,
        processing_profile: 'cpu_only',
        model: 'tiny',
        device: 'cpu',
        compute_type: 'int8',
        language: 'pt',
        beam_size: 1,
        diarize: false,
        summarize: false,
        auto_title: true,
        ai_file_naming: true,
        create_zip: false,
        ollama_host: ollamaHost,
        ollama_model: 'qwen3:0.6b',
        models_dir: modelsDir,
        output_plan: [
          { content: 'speech', format: 'docx', options: { times: true, speakers: true } },
          { content: 'speech', format: 'pdf', options: { times: true, speakers: true } },
          { content: 'subtitles', format: 'srt', options: { density: 'equilibrada' } },
        ],
      })}])`);
      await ui('window.laudaAPI.startQueue()');
      const done = await wait(async () => {
        const q = await ui('window.laudaAPI.getQueue()');
        return !q.running && !q.activeId && q.items.length ? q.items[0] : null;
      }, 'processamento RUN-38', 180000);
      assert.equal(done.status, 'done', done.message);
      assert.ok(!done.outputs.zip, 'ZIP não deve ser criado por padrão');
      jobDataPath = done.outputs['data.json'];
      jobDir = path.dirname(path.dirname(jobDataPath));
      assert.equal(path.basename(path.dirname(jobDataPath)), '.lauda');
      const visibleFiles = fs.readdirSync(jobDir).filter(name => !name.startsWith('.')).sort();
      assert.equal(visibleFiles.length, 3);
      assert.ok(visibleFiles.every(name => name.startsWith('Alinhamento de entregas Dashfull e Lybber - ')));
      assert.deepEqual(visibleFiles.map(name => path.extname(name)), ['.docx', '.pdf', '.srt']);
    } else {
      jobDir = path.join(output, 'Lauda-Transcrições', 'alinhamento_18-12-2026');
      const metaDir = path.join(jobDir, '.lauda');
      fs.mkdirSync(metaDir, { recursive: true });
      jobDataPath = path.join(metaDir, 'Meeting_in_EQUIPE_A_Recording.data.json');
      const docxPath = path.join(jobDir, 'Alinhamento de entregas Dashfull e Lybber - 18-12-2026.docx');
      const pdfPath = path.join(jobDir, 'Alinhamento de entregas Dashfull e Lybber - 18-12-2026.pdf');
      const srtPath = path.join(jobDir, 'Alinhamento de entregas Dashfull e Lybber - 18-12-2026.srt');
      fs.writeFileSync(docxPath, 'docx');
      fs.writeFileSync(pdfPath, 'pdf');
      fs.writeFileSync(srtPath, '1\n00:00:00,000 --> 00:00:02,000\nTexto inicial\n');
      fs.writeFileSync(jobDataPath, JSON.stringify({
        schema_version: 1,
        subject: 'Alinhamento de entregas Dashfull e Lybber',
        file_stem: 'Alinhamento de entregas Dashfull e Lybber - 18-12-2026',
        source: { name: path.basename(mediaFile), path: mediaFile, size_bytes: fs.statSync(mediaFile).size, size_human: '1 KB', sha256: 'abc', modified_at: '2026-12-18T12:00:00' },
        probe: { format_name: 'wav', duration: 2.0, tags: {}, raw: {}, video: [], audio: [], subtitles: [], chapters: [], nb_streams: 1 },
        processing: { app_name: 'Lauda Local', app_version: '0.22.0-beta', engine: 'faster-whisper', model: 'tiny', device: 'cpu', compute_type: 'int8', effective_options: { output_dir: output, output_plan: [{ content: 'speech', format: 'docx', options: { times: true, speakers: true } }, { content: 'speech', format: 'pdf', options: { times: true, speakers: true } }, { content: 'subtitles', format: 'srt', options: { density: 'equilibrada' } }], create_zip: false } },
        language: { code: 'pt', probability: 0.99, source: 'auto' },
        diagnostics: {},
        text: 'Alinhamento das entregas do projeto Dashfull e Lybber em reuniao tecnica para definicao de marcos e prioridades.',
        segments: [{ id: 0, start: 0.0, end: 2.0, text: 'Alinhamento das entregas do projeto Dashfull e Lybber em reuniao tecnica para definicao de marcos e prioridades.', speaker: 'Ana', words: [] }],
        diarization: { available: true, speaker_count: 1, speakers: [] },
        stats: {},
        summary: { available: false },
        visual: { enabled: false },
        coverage: {},
        partial_failures: [],
        outputs: { 'speech.docx': docxPath, 'speech.pdf': pdfPath, srt: srtPath, 'data.json': jobDataPath },
        deliveries: [
          { id: 'speech.docx', content: 'speech', format: 'docx', label: 'Falas (DOCX)', status: 'done', path: docxPath },
          { id: 'speech.pdf', content: 'speech', format: 'pdf', label: 'Falas (PDF)', status: 'done', path: pdfPath },
          { id: 'subtitles.srt', content: 'subtitles', format: 'srt', label: 'Legendas (SRT)', status: 'done', path: srtPath },
        ],
      }));
    }

    // 4) Trabalho legado em .arquivos/ convive normalmente no Hub de Resultados.
    const legacySidecar = path.join(output, 'Lauda-Transcrições', '.arquivos');
    fs.mkdirSync(legacySidecar, { recursive: true });
    fs.writeFileSync(path.join(legacySidecar, 'legado.transcript.txt'), 'Transcrição legada preservada.');
    fs.writeFileSync(path.join(legacySidecar, 'legado.data.json'), JSON.stringify({
      source: { name: 'legado.wav', path: mediaFile },
      probe: { duration: 5 },
      segments: [{ id: 0, start: 0, end: 2, text: 'Transcrição legada preservada.' }],
      outputs: { 'transcript.txt': path.join(legacySidecar, 'legado.transcript.txt'), 'data.json': path.join(legacySidecar, 'legado.data.json') },
    }));

    // 5) Abre Resultados, valida agrupamento dos 2 trabalhos, "Abrir pasta do trabalho" e "Renomear / título" no Hub.
    await ui(`[...document.querySelectorAll('aside nav button')].find(b => b.textContent.trim() === 'Resultados').click()`);
    await wait(() => ui(`document.body.innerText.includes('2 trabalhos')`), 'hub mostra novo e legado');
    await ui(`[...document.querySelectorAll('section[aria-label="Trabalhos disponíveis"] button')].find(b => b.textContent.includes('Alinhamento de entregas Dashfull e Lybber')).click()`);
    await wait(() => ui(`document.querySelector('article h2')?.textContent.includes('Alinhamento de entregas Dashfull e Lybber')`), 'seleciona trabalho direto no Hub');

    await main(`(() => { const req = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json'); const shell = req('electron').shell; globalThis.run38OrigOpen = shell.openPath; shell.openPath = async p => { globalThis.run38Opened = p; return ''; }; })()`);
    await ui(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Abrir pasta do trabalho').click()`);
    await wait(() => main(`globalThis.run38Opened === ${JSON.stringify(jobDir)}`), 'Abrir pasta do trabalho abre a pasta direta');
    await main(`(() => { const shell = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json')('electron').shell; shell.openPath = globalThis.run38OrigOpen; })()`);

    await ui(`[...document.querySelectorAll('summary')].find(s => s.textContent.includes('Renomear arquivos')).click()`);
    await ui(`(() => { const el = document.querySelector('input[aria-label="Novo título do trabalho"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'Planejamento Q1 Dashfull'); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await ui(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Aplicar título').click()`);
    await wait(() => ui(`document.body.innerText.includes('Título atualizado: Planejamento Q1 Dashfull')`), 'título aplicado no Hub');

    const renamedVisible = fs.readdirSync(jobDir).filter(name => !name.startsWith('.')).sort();
    assert.equal(renamedVisible.length, 3);
    assert.ok(renamedVisible.every(name => name.startsWith('Planejamento Q1 Dashfull - ')));
    assert.ok(!fs.readdirSync(jobDir).some(name => name.endsWith('.zip')), 'ZIP não deve aparecer após renomear');
    assert.ok(fs.existsSync(mediaFile), 'mídia original permanece intacta');

    await terminateTree(child);
    await wait(() => child.exitCode !== null, 'encerrar electron RUN-38');
    return {
      status: 'aprovado',
      newProfileDefaults: defaultIds,
      directFolderFiles: renamedVisible,
      noZipByDefault: true,
      legacyWorkGrouped: true,
      hubRenamePreservedMedia: true,
      realAsrUsed: hasTiny && fs.existsSync(speechWav),
      ollamaMockHits: ollamaHits.length,
    };
  } finally {
    if (child && child.exitCode === null) {
      await terminateTree(child).catch(() => {});
    }
    await new Promise(resolve => ollamaServer.close(() => resolve()));
  }
}
