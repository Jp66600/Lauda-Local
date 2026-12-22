import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export async function checkRun71({ temporary, launch, connect, terminateTree, until, python }) {
  console.error('[run71] starting Results Hub polish, safe deletion & MediaStream preview smoke');
  const ffmpeg = execFileSync(
    python,
    ['-c', 'from lauda.ffmpeg_tools import resolve_tools; print(resolve_tools().ffmpeg)'],
    { cwd: process.cwd(), env: { ...process.env, PYTHONPATH: path.join(process.cwd(), 'src') }, encoding: 'utf8', windowsHide: true },
  ).trim();

  const profile = path.join(temporary, 'profile-run71');
  const output = path.join(temporary, 'out-run71');
  const externalDir = path.join(temporary, 'external-run71');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(output, { recursive: true });
  fs.mkdirSync(externalDir, { recursive: true });

  const jobDir1 = path.join(output, 'reuniao-movida_21-12-2026');
  const metaDir1 = path.join(jobDir1, '.lauda');
  fs.mkdirSync(metaDir1, { recursive: true });
  const movedOriginal = path.join(jobDir1, 'reuniao-movida.mp4');
  const burnedMp4 = path.join(jobDir1, 'reuniao.legendado.mp4');
  const burnedMkv = path.join(jobDir1, 'reuniao.legendado.mkv');
  execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=teal:s=64x64:d=0.6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', movedOriginal], { windowsHide: true });
  fs.copyFileSync(movedOriginal, burnedMp4);
  const movedOriginalBytes = fs.readFileSync(movedOriginal);
  fs.writeFileSync(burnedMkv, 'conteudo-mkv-invalido-para-fallback');

  const dp1 = path.join(metaDir1, 'reuniao.data.json');
  const txt1 = path.join(jobDir1, 'reuniao.transcript.txt');
  const rep1 = path.join(jobDir1, 'reuniao.report.txt');
  fs.writeFileSync(txt1, 'Ana: Assunto exclusivo movida para teste.');
  fs.writeFileSync(rep1, 'Laudo movida');
  fs.writeFileSync(
    dp1,
    JSON.stringify({
      schema_version: 1,
      subject: 'Reunião com original movido',
      file_stem: 'reuniao',
      source: { name: 'reuniao-movida.mp4', path: path.join(externalDir, 'antigo.mp4'), modified_at: '2026-12-21T10:00:00-03:00', duration_seconds: 12 },
      probe: { duration: 12 },
      processing: { model: 'tiny', device: 'cpu', effective_options: { output_dir: output } },
      language: { code: 'pt', probability: 1 },
      text: 'Assunto exclusivo movida para teste.',
      segments: [{ id: 0, start: 1, end: 5, speaker: 'Ana', text: 'Assunto exclusivo movida para teste.' }],
      summary: { available: true, summary: 'Resumo da reunião movida.', topics: ['Movida'], action_items: [], quotes: [] },
      outputs: {
        'data.json': dp1,
        'transcript.txt': txt1,
        'report.txt': rep1,
        'video.mp4': burnedMp4,
        'video.mkv': burnedMkv,
        original: movedOriginal,
      },
    }),
    'utf8',
  );

  const jobDir2 = path.join(output, 'reuniao-externa_21-12-2026');
  const metaDir2 = path.join(jobDir2, '.lauda');
  fs.mkdirSync(metaDir2, { recursive: true });
  const externalMedia = path.join(externalDir, 'externo.wav');
  execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', externalMedia], { windowsHide: true });
  const externalBytes = fs.readFileSync(externalMedia);

  const dp2 = path.join(metaDir2, 'externa.data.json');
  const txt2 = path.join(jobDir2, 'externa.transcript.txt');
  const rep2 = path.join(jobDir2, 'externa.report.txt');
  fs.writeFileSync(txt2, 'Bia: Assunto exclusivo externa para teste.');
  fs.writeFileSync(rep2, 'Laudo externa');
  fs.writeFileSync(
    dp2,
    JSON.stringify({
      schema_version: 1,
      subject: 'Reunião com original externo',
      file_stem: 'externa',
      source: { name: 'externo.wav', path: externalMedia, modified_at: '2026-12-21T09:00:00-03:00', duration_seconds: 2 },
      probe: { duration: 2 },
      processing: { model: 'tiny', device: 'cpu', effective_options: { output_dir: output } },
      language: { code: 'pt', probability: 1 },
      text: 'Assunto exclusivo externa para teste.',
      segments: [{ id: 0, start: 0, end: 2, speaker: 'Bia', text: 'Assunto exclusivo externa para teste.' }],
      summary: { available: true, summary: 'Resumo da reunião externa.', topics: ['Externa'], action_items: [], quotes: [] },
      outputs: { 'data.json': dp2, 'transcript.txt': txt2, 'report.txt': rep2 },
    }),
    'utf8',
  );

  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({ options: { output_dir: output } }), 'utf8');
  fs.writeFileSync(
    path.join(profile, 'history.json'),
    JSON.stringify([
      { subject: 'Reunião com original movido', input_path: movedOriginal, output_dir: output, report_path: rep1, transcript_path: txt1, data_path: dp1, finished_at: '2026-12-21T10:00:00-03:00', status: 'ok', duration: 12 },
      { subject: 'Reunião com original externo', input_path: externalMedia, output_dir: output, report_path: rep2, transcript_path: txt2, data_path: dp2, finished_at: '2026-12-21T09:00:00-03:00', status: 'ok', duration: 2 },
    ]),
    'utf8',
  );

  const child = launch(profile);
  try {
    const ui = await connect(profile, child);
    const wait = (expr, label) => until(() => ui(expr), `RUN-71 ${label}`);
    const clickButton = async label => {
      await wait(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)}))`, `botão ${label}`);
      await ui(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)}).click()`);
    };

    // 1) Indexa via busca global antes da exclusão.
    const initialSearch = await ui(`window.laudaAPI.globalSearch({ query: 'exclusivo' })`);
    assert.equal(initialSearch.hits.length, 2, 'busca global deve indexar os 2 trabalhos inicialmente');

    // 2) Abre Resultados e valida cabeçalho consolidado (sem <details> antigo de Renomear).
    await clickButton('Resultados');
    await wait(`document.body.innerText.includes('2 trabalhos')`, '2 trabalhos carregados');
    assert.equal(await ui(`[...document.querySelectorAll('summary')].some(s => s.textContent.includes('Renomear arquivos'))`), false);
    for (const label of ['Renomear', 'Título por IA', 'Copiar Ata', 'Abrir pasta do trabalho', 'Excluir trabalho', 'Aplicar projeto']) {
      assert.equal(
        await ui(`Boolean([...document.querySelectorAll('article header button')].find(b => b.textContent.trim() === ${JSON.stringify(label)}))`),
        true,
        `ação consolidada presente no cabeçalho: ${label}`,
      );
    }

    // Os botões não espremem o título na largura padrão.
    await ui.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    assert.ok(await ui(`document.querySelector('article header h2').parentElement.getBoundingClientRect().width >= 380`), 'título com largura legível em 1280 px');
    await ui.cdp('Emulation.clearDeviceMetricsOverride');

    // Edição inline de título abre focada e fecha com Cancelar.
    await clickButton('Renomear');
    await wait(`document.activeElement?.getAttribute('aria-label') === 'Novo título do trabalho'`, 'foco no input inline de renomear');
    await clickButton('Cancelar');
    await wait(`!document.querySelector('input[aria-label="Novo título do trabalho"]')`, 'fechou edição inline');

    // 3) Aba Arquivos e Vídeo: preview de .legendado.mp4 via MediaStreamServer (sem file:///) e fallback em .mkv.
    await ui(`[...document.querySelectorAll('[role="tab"]')].find(b => b.textContent.trim() === 'Arquivos e Vídeo').click()`);
    await wait(
      `(() => { const v = document.querySelector('video[aria-label="Vídeo reuniao.legendado.mp4"]'); return Boolean(v && v.src.startsWith('http://127.0.0.1:') && !v.src.startsWith('file://') && v.readyState > 0); })()`,
      'preview MP4 via MediaStreamServer',
    );
    const streamUrl = await ui(`document.querySelector('video[aria-label="Vídeo reuniao.legendado.mp4"]').src`);
    assert.equal((await fetch(streamUrl)).status, 200);
    const parsedStream = new URL(streamUrl);
    assert.equal((await fetch(`${parsedStream.origin}${parsedStream.pathname}`)).status, 403);

    await wait(
      `document.body.innerText.includes('Este formato não reproduziu diretamente na prévia.') || document.body.innerText.includes('Abrir no player externo')`,
      'fallback limpo em .mkv',
    );
    assert.equal(await ui(`[...document.querySelectorAll('video')].some(v => v.src.startsWith('file://'))`), false);

    // 4) Exclusão segura com alerta de original movido para dentro da pasta do trabalho.
    await clickButton('Excluir trabalho');
    await wait(`Boolean(document.querySelector('dialog[open]'))`, 'dialog de exclusão aberto');
    assert.equal(await ui(`document.activeElement?.textContent?.trim()`), 'Cancelar', 'foco inicial seguro em Cancelar');
    const dialogText = await ui(`document.querySelector('dialog[open]').innerText`);
    assert.ok(dialogText.includes(jobDir1), 'dialog lista caminho da pasta');
    assert.ok(dialogText.includes('A mídia original foi movida para dentro desta pasta do trabalho.'), 'alerta explícito de original movido');
    assert.equal(await ui(`document.querySelector('dialog[open] input[type="checkbox"]').checked`), true, 'preservar original marcado por padrão');

    // Cancela primeiro para garantir preservação.
    await ui(`document.querySelector('dialog[open] button[data-dialog-initial-focus]').click()`);
    await wait(`!document.querySelector('dialog[open]')`, 'dialog fechado ao cancelar');
    assert.equal(fs.existsSync(jobDir1), true);

    // Confirma exclusão preservando original.
    await clickButton('Excluir trabalho');
    await wait(`Boolean(document.querySelector('dialog[open]'))`, 'dialog reaberto');
    await ui(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === 'Confirmar exclusão').click()`);
    await wait(`!document.querySelector('dialog[open]') && document.body.innerText.includes('1 trabalho')`, 'trabalho movido removido da lista');

    assert.equal(fs.existsSync(jobDir1), false, 'pasta do trabalho foi enviada para a Lixeira');
    const preservedPath = path.join(output, 'reuniao-movida.mp4');
    assert.equal(fs.existsSync(preservedPath), true, 'mídia original preservada fora da pasta');
    assert.deepEqual(fs.readFileSync(preservedPath), movedOriginalBytes);

    const historyAfter1 = JSON.parse(fs.readFileSync(path.join(profile, 'history.json'), 'utf8'));
    assert.equal(historyAfter1.length, 1);
    assert.equal(historyAfter1[0].subject, 'Reunião com original externo');

    // Verifica remoção imediata do índice SQLite FTS5 (inclusive com refresh: false).
    const searchNoRefresh = await ui(`window.laudaAPI.globalSearch({ query: 'movida', refresh: false })`);
    assert.equal(searchNoRefresh.hits.length, 0, 'índice FTS5 atualizado imediatamente');

    // 5) Exclui o segundo trabalho (original externo) e garante que o externo permanece intacto.
    await clickButton('Excluir trabalho');
    await wait(`Boolean(document.querySelector('dialog[open]'))`, 'dialog do trabalho externo aberto');
    const dialogText2 = await ui(`document.querySelector('dialog[open]').innerText`);
    assert.ok(dialogText2.includes('não será alterado'), 'informa que original externo não será alterado');
    assert.equal(await ui(`Boolean(document.querySelector('dialog[open] input[type="checkbox"]'))`), false);
    await ui(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === 'Confirmar exclusão').click()`);
    await wait(`!document.querySelector('dialog[open]') && document.body.innerText.includes('Nenhum trabalho nesta pasta de saída.')`, 'estado vazio após excluir todos');
    assert.equal(fs.existsSync(jobDir2), false);
    assert.equal(fs.existsSync(externalMedia), true, 'mídia original externa intacta');
    assert.deepEqual(fs.readFileSync(externalMedia), externalBytes);
    const historyAfter2 = JSON.parse(fs.readFileSync(path.join(profile, 'history.json'), 'utf8'));
    assert.equal(historyAfter2.length, 0);

    // 6) Overflow horizontal zero em claro/escuro.
    assert.equal(await ui(`document.documentElement.scrollWidth <= window.innerWidth`), true, 'sem overflow horizontal no tema inicial');
    await ui(`document.querySelector('header button[aria-label*="alternar tema"]')?.click()`);
    await new Promise(r => setTimeout(r, 100));
    assert.equal(await ui(`document.documentElement.scrollWidth <= window.innerWidth`), true, 'sem overflow horizontal após alternar tema');

    await terminateTree(child);
    await until(() => child.exitCode !== null, 'encerrar Electron RUN-71');
    return {
      status: 'aprovado',
      consolidatedHeader: true,
      mediaStreamPreview: true,
      safeDialogFocus: true,
      originalPreserved: true,
      externalOriginalIntact: true,
      historyAndFtsCleaned: true,
    };
  } finally {
    if (child.exitCode === null) await terminateTree(child);
  }
}
