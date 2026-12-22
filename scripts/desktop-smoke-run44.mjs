import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

export async function checkRun44({ temporary, launch, connect, terminateTree, until }) {
  console.error('[run44] starting Global Search (FTS5) & Topic Map smoke');
  const root = process.cwd();
  const python =
    process.env.LAUDA_PYTHON ||
    path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const { ffmpeg, ffprobe } = JSON.parse(execFileSync(
    python,
    ['-c', 'import json; from lauda.ffmpeg_tools import resolve_tools; t=resolve_tools(); print(json.dumps({"ffmpeg":str(t.ffmpeg),"ffprobe":str(t.ffprobe)}))'],
    { cwd: root, env: { ...process.env, PYTHONPATH: path.join(root, 'src') }, encoding: 'utf8', windowsHide: true },
  ));

  const profile = path.join(temporary, 'profile-run44');
  const outDir = path.join(temporary, 'out-run44');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const mediaA = path.join(temporary, 'run44-a.wav');
  const mediaB = path.join(temporary, 'run44-b.wav');
  execFileSync(
    ffmpeg,
    ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=22', mediaA],
    { windowsHide: true },
  );
  execFileSync(
    ffmpeg,
    ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=520:duration=22', mediaB],
    { windowsHide: true },
  );

  const projA = {
    id: 'proj-alpha-44',
    name: 'Projeto Alpha',
    description: 'Gestão financeira',
    keywords: ['Orçamento', 'Dashfull'],
    replacements: [],
    meeting_preset_id: null,
  };
  const projB = {
    id: 'proj-beta-44',
    name: 'Projeto Beta',
    description: 'Operações técnicas',
    keywords: ['Orçamento', 'Infraestrutura'],
    replacements: [],
    meeting_preset_id: null,
  };
  fs.writeFileSync(
    path.join(profile, 'projects.json'),
    JSON.stringify({ version: 1, projects: [projA, projB] }),
    'utf8',
  );

  const chatCalls = [];
  const ollamaServer = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'qwen3:0.6b' }, { name: 'qwen3:14b' }] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/chat') {
      let body = '';
      req.on('data', chunk => {
        body += chunk;
      });
      req.on('end', () => {
        const parsed = JSON.parse(body || '{}');
        chatCalls.push(parsed.model);
        const prompt = String(parsed.messages?.[parsed.messages.length - 1]?.content || '');
        let content;
        if (prompt.includes('Comitê Financeiro')) {
          content = JSON.stringify({
            temas: [
              {
                tema: 'Orçamento de Campanha',
                ancora: 'Orçamento',
                inicio: '00:14',
                fim: '00:19',
                resumo: 'Alinhamento sobre o orçamento de marketing.',
              },
            ],
          });
        } else {
          content = JSON.stringify({
            temas: [
              {
                tema: 'Orçamento de Nuvem',
                ancora: 'Orçamento',
                inicio: '00:12',
                fim: '00:18',
                resumo: 'Revisão de custos de nuvem e infraestrutura.',
              },
            ],
          });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ model: parsed.model || 'qwen3:0.6b', message: { content } }));
      });
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{}');
  });
  await new Promise(resolve => ollamaServer.listen(0, '127.0.0.1', resolve));
  const ollamaPort = ollamaServer.address().port;
  const ollamaHost = `http://127.0.0.1:${ollamaPort}`;

  fs.writeFileSync(
    path.join(profile, 'ui.json'),
    JSON.stringify({
      ollama_model: 'qwen3:14b',
      options: {
        output_dir: outDir,
        ollama_host: ollamaHost,
        ollama_topic_model: 'qwen3:0.6b',
        ollama_unload: false,
      },
    }),
    'utf8',
  );

  function seedWork(folderName, stem, { title, dateIso, mediaPath, project, segments }) {
    const dir = path.join(outDir, folderName);
    const meta = path.join(dir, '.lauda');
    fs.mkdirSync(meta, { recursive: true });
    const dataPath = path.join(meta, `${stem}.data.json`);
    const transcriptPath = path.join(dir, `${stem}.transcript.txt`);
    const reportPath = path.join(dir, `${stem}.report.txt`);
    fs.writeFileSync(
      dataPath,
      JSON.stringify({
        schema_version: 1,
        source: {
          name: path.basename(mediaPath),
          path: mediaPath,
          size_bytes: fs.statSync(mediaPath).size,
          size_human: '1 MB',
          sha256: 'b'.repeat(64),
          modified_at: dateIso,
          duration_seconds: 22.0,
        },
        probe: { format_name: 'wav', duration: 22.0, nb_streams: 1, tags: {}, video: [], audio: [], subtitles: [], chapters: [], raw: {} },
        processing: { model: 'tiny', device: 'cpu', effective_options: { output_dir: outDir, create_zip: false } },
        language: { code: 'pt', probability: 0.99, source: 'manual' },
        diagnostics: { analyzed: true },
        text: segments.map(s => s.text).join(' '),
        segments,
        outputs: { 'data.json': dataPath, 'transcript.txt': transcriptPath, 'report.txt': reportPath },
        subject: title,
        file_stem: stem,
        project,
      }),
      'utf8',
    );
    fs.writeFileSync(transcriptPath, segments.map(s => `${s.speaker}: ${s.text}`).join('\n'), 'utf8');
    fs.writeFileSync(reportPath, 'LAUDA LOCAL\n', 'utf8');
    return dataPath;
  }

  const dp1 = seedWork('Reuniao_Alpha_10-12-2026', 'alpha', {
    title: 'Comitê Financeiro',
    dateIso: '2026-12-10T10:00:00-03:00',
    mediaPath: mediaA,
    project: projA,
    segments: [
      { id: 0, start: 1.0, end: 5.0, speaker: 'Ana', text: 'Abertura da pauta do dia.' },
      { id: 1, start: 14.0, end: 19.0, speaker: 'Ana', text: 'Precisamos fechar o orçamento da campanha Dashfull.' },
    ],
  });
  const dp2 = seedWork('Reuniao_Beta_15-12-2026', 'beta', {
    title: 'Arquitetura e Nuvem',
    dateIso: '2026-12-15T15:00:00-03:00',
    mediaPath: mediaB,
    project: projB,
    segments: [
      { id: 0, start: 1.0, end: 4.0, speaker: 'Carlos', text: 'Status dos servidores.' },
      { id: 1, start: 12.0, end: 18.0, speaker: 'Carlos', text: 'O orçamento de infraestrutura cabe no limite.' },
    ],
  });

  // O app liga sozinho o Ollama instalado; sem esconder o binário, o passo 7 nunca o encontraria fora do ar.
  const isolated = path.join(temporary, 'programs-run44');
  fs.mkdirSync(isolated, { recursive: true });
  const safePath = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32') : isolated;
  const child = launch(profile, [], {
    LOCALAPPDATA: isolated, ProgramFiles: isolated, PATH: safePath, Path: safePath,
    LAUDA_FFMPEG: ffmpeg, LAUDA_FFPROBE: ffprobe,
  });
  try {
    const ui = await connect(profile, child);
    const wait = (expression, label, timeout = 60000) => until(() => ui(expression), `RUN-44 ${label}`, timeout);

    // 1. Abrir Busca Global via Ctrl+K
    await wait(`Boolean(document.querySelector('[data-testid="header-global-search"]'))`, 'botão busca global no header');
    await ui.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', code: 'KeyK', modifiers: 2 });
    await ui.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'k', code: 'KeyK', modifiers: 2 });
    await wait(`Boolean(document.querySelector('dialog[open]'))`, 'dialog aberto via Ctrl+K');

    // 2. Digitar termo sem acento ('orcamento') e validar FTS5 < 200ms + highlight <mark>
    await ui(`(() => {
      const inp = document.querySelector('dialog[open] input[type="search"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, 'orcamento');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await wait(`document.querySelectorAll('dialog[open] [data-testid^="global-search-hit-"]').length === 2`, '2 hits para orcamento');
    const statusText = await ui(`document.querySelector('[data-testid="global-search-status"]')?.textContent || ''`);
    const msMatch = statusText.match(/([\d.]+)\s*ms/);
    assert.ok(msMatch && Number(msMatch[1]) < 200, `Busca FTS5 deve ser < 200ms (obtido: ${statusText})`);
    const hasMark = await ui(`Boolean(document.querySelector('dialog[open] mark'))`);
    assert.equal(hasMark, true, 'Snippet deve destacar termo encontrado com <mark>');

    // 3. Testar filtros por Projeto, Falante e Período
    await ui(`(() => {
      const sel = document.querySelector('dialog[open] select[aria-label="Filtrar busca por projeto"]');
      sel.value = 'proj-alpha-44';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await wait(`document.querySelectorAll('dialog[open] [data-testid^="global-search-hit-"]').length === 1`, 'filtro por Projeto Alpha');

    await ui(`(() => {
      const selP = document.querySelector('dialog[open] select[aria-label="Filtrar busca por projeto"]');
      selP.value = 'all';
      selP.dispatchEvent(new Event('change', { bubbles: true }));
      const selS = document.querySelector('dialog[open] select[aria-label="Filtrar busca por falante"]');
      selS.value = 'Carlos';
      selS.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await wait(`document.querySelectorAll('dialog[open] [data-testid^="global-search-hit-"]').length === 1 && document.querySelector('dialog[open] [data-testid="global-search-hit-0"]').textContent.includes('Carlos')`, 'filtro por falante Carlos');

    await ui(`(() => {
      const selS = document.querySelector('dialog[open] select[aria-label="Filtrar busca por falante"]');
      selS.value = '';
      selS.dispatchEvent(new Event('change', { bubbles: true }));
      const df = document.querySelector('dialog[open] input[aria-label="Data inicial"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(df, '2026-12-12');
      df.dispatchEvent(new Event('change', { bubbles: true }));
      df.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await wait(`document.querySelectorAll('dialog[open] [data-testid^="global-search-hit-"]').length === 1 && document.querySelector('dialog[open] [data-testid="global-search-hit-0"]').textContent.includes('Arquitetura e Nuvem')`, 'filtro por período');

    // 4. Clicar no resultado e validar navegação para o Hub + seek no timestamp exato (12s)
    await ui(`document.querySelector('dialog[open] [data-testid="global-search-hit-0"]').click()`);
    await wait(`!document.querySelector('dialog[open]')`, 'modal fecha ao selecionar hit');
    await wait(`document.body.innerText.includes('Arquitetura e Nuvem') && Boolean(document.querySelector('[data-segment-index="1"][aria-current="true"]'))`, 'Hub posicionado no trecho 12s de Arquitetura e Nuvem');

    // 5. Abrir aba "Onde foi falado de quê" e gerar Mapa Temático com modelo dedicado qwen3:0.6b
    await ui(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Mapa de assuntos').click()`);
    await wait(`Boolean(document.querySelector('dialog[open] [role="tab"][aria-selected="true"]')?.textContent.includes('Onde foi falado de quê'))`, 'aba Mapa de Assuntos ativa');
    await ui(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.includes('Gerar / Atualizar mapa')).click()`);
    await wait(`document.querySelectorAll('dialog[open] [data-testid^="topic-group-"]').length >= 1`, 'grupos temáticos carregados', 60000);
    assert.ok(chatCalls.length === 2 && chatCalls.every(m => m === 'qwen3:0.6b'), `Modelo dedicado qwen3:0.6b esperado, obtido: ${JSON.stringify(chatCalls)}`);

    const groupText = await ui(`document.querySelector('dialog[open] [data-testid="topic-group-0"]').textContent`);
    assert.match(groupText, /2 trabalho\(s\)/, 'Assunto âncora Orçamento deve cruzar os 2 trabalhos');

    // 6. Clicar na menção do Comitê Financeiro (14s) e confirmar salto para o outro trabalho
    await ui(`(() => {
      const btn = [...document.querySelectorAll('dialog[open] [data-testid^="topic-mention-"]')].find(b => b.textContent.includes('Comitê Financeiro'));
      btn.click();
    })()`);
    await wait(`!document.querySelector('dialog[open]') && document.body.innerText.includes('Comitê Financeiro') && Boolean(document.querySelector('[data-segment-index="1"][aria-current="true"]'))`, 'salto pelo mapa temático para Comitê Financeiro 14s');

    // 7. Derrubar Ollama e tentar reprocessar: erro acionável sem perder mapa em cache
    ollamaServer.closeAllConnections?.();
    await new Promise(resolve => ollamaServer.close(resolve));
    await ui(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Mapa de assuntos').click()`);
    await wait(`Boolean(document.querySelector('dialog[open]'))`, 'reabrir mapa de assuntos');
    await ui(`(() => {
      const cb = document.querySelector('dialog[open] input[type="checkbox"]');
      if (!cb.checked) cb.click();
    })()`);
    await ui(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.includes('Gerar / Atualizar mapa')).click()`);
    await wait(`Boolean(document.querySelector('dialog[open] [role="alert"]')) && document.querySelectorAll('dialog[open] [data-testid^="topic-group-"]').length >= 1`, 'erro acionável com Ollama fora do ar preservando cache offline');
    await assert.rejects(fetch(`${ollamaHost}/api/tags`), 'Nenhum Ollama real pode ter sido ligado pelo cenário');

    await terminateTree(child);
    await until(() => child.exitCode !== null, 'encerrar Electron RUN-44');

    return {
      status: 'aprovado',
      ctrlKOpened: true,
      ftsPtBrAccentMatchUnder200ms: true,
      projectSpeakerPeriodFilters: true,
      clickToSeekFromSearch: dp2,
      dedicatedTopicModel: 'qwen3:0.6b',
      crossWorkTopicMap: true,
      clickToSeekFromTopicMap: dp1,
      ollamaOfflineGracefulPreservesCache: true,
    };
  } finally {
    try { ollamaServer.close(); } catch { /* noop */ }
    await terminateTree(child);
  }
}
