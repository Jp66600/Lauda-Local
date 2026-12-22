
async function openSection(ui, label) {
  const section = { 'Relatório': 'Visão geral e Resumo', 'Transcrição': 'Transcrição', 'Legendas': 'Legendas' }[label];
  if (section) {
    await ui(`[...document.querySelectorAll('aside nav button')].find(b => b.textContent.trim() === 'Resultados').click()`);
    for (let i=0; i<100; i++) {
      if (await ui(`Boolean([...document.querySelectorAll('[role="tab"]')].find(b => b.textContent === ${JSON.stringify(section)}))`)) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    await ui(`[...document.querySelectorAll('[role="tab"]')].find(b => b.textContent === ${JSON.stringify(section)}).click()`);
  } else if (label === 'Arquivos') {
    await ui(`[...document.querySelectorAll('aside nav button')].find(b => b.textContent.trim() === 'Configurações').click()`);
    await ui(`[...document.querySelectorAll('[role="tab"]')].find(b => b.textContent === 'Manutenção e Dados').click()`);
  } else await ui(`[...document.querySelectorAll('aside nav button')].find(b => b.textContent.trim() === ${JSON.stringify(label === 'Log' ? 'Logs' : label)}).click()`);
}
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export async function checkRun36({ temporary, media, launch, connect, connectSocket, terminateTree, until, userData }) {
  const profile = path.join(temporary, 'profile-run36');
  const output = path.join(temporary, 'out-run36');
  const gate = path.join(temporary, 'gate-run36');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(output, { recursive: true });
  fs.mkdirSync(gate, { recursive: true });
  fs.writeFileSync(
    path.join(profile, 'ui.json'),
    JSON.stringify({
      notify_on_complete: true,
      options: {
        output_dir: output,
        processing_profile: 'cpu_only',
        model: 'tiny',
        device: 'cpu',
        compute_type: 'int8',
        language: 'pt',
        beam_size: 1,
        summarize: false,
        auto_title: false,
        visual: false,
      },
    }),
    'utf8',
  );

  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const child = launch(profile, [], {
    PYTHONPATH: [path.join(root, 'tests/fixtures/desktop_smoke'), path.join(root, 'src')].join(path.delimiter),
    LAUDA_SMOKE_GATE: gate,
  });
  const ui = await connect(profile, child);
  const main = await connectSocket(await until(() => child.inspector));

  const wait = async (fn, label, ms = 45000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const value = await fn();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`RUN-36 timeout (${label})`);
  };

  await wait(() => ui(`document.querySelector('input[required]')?.value === ${JSON.stringify(output)}`), 'hidratar pasta de saída');

  // Espia BrowserWindow.setProgressBar no processo principal.
  await main(`(() => {
    const req = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json');
    const { BrowserWindow } = req('electron');
    globalThis.run36ProgressCalls = [];
    const orig = BrowserWindow.prototype.setProgressBar;
    globalThis.run36OrigSetProgressBar = orig;
    BrowserWindow.prototype.setProgressBar = function(val, opts) {
      globalThis.run36ProgressCalls.push({ val, mode: opts?.mode ?? 'default' });
      return orig.call(this, val, opts);
    };
  })()`);

  // 1) Seleciona dois arquivos e define falantes independentes por vídeo antes de enfileirar.
  const drop = await ui(`(() => {
    const area = document.querySelector('section[aria-label="Selecionar arquivos para a fila"]');
    area.scrollIntoView({ block: 'center' });
    const r = area.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await ui.cdp('Input.dispatchDragEvent', { type, ...drop, data: { items: [], files: [media[0], media[1]], dragOperationsMask: 1 } });
  }
  await wait(() => ui(`document.body.innerText.includes('2 arquivo(s) selecionado(s)')`), '2 arquivos selecionados');

  const name0 = path.basename(media[0]);
  const name1 = path.basename(media[1]);
  const setReactInput = (selector, val) => `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('Input não encontrado: ' + ${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(val)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  })()`;

  const editor = name => `fieldset[aria-label="Falantes esperados em ${name}"]`;
  const input = (name, index) => `${editor(name)} input[aria-label="Falante ${index} em ${name}"]`;
  const addSpeaker = async name => {
    await ui(`[...document.querySelector(${JSON.stringify(editor(name))}).querySelectorAll('button')].find(b => b.textContent.trim() === 'Adicionar falante').click()`);
  };
  const enter = async () => {
    await ui.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await ui.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  };

  await ui(`document.querySelector(${JSON.stringify(`button[aria-label="Falantes deste vídeo para ${name0}"]`)}).click()`);
  await addSpeaker(name0);
  await wait(() => ui(`document.activeElement?.getAttribute('aria-label') === ${JSON.stringify(`Falante 1 em ${name0}`)}`), 'adicionar foca campo novo');
  await ui(setReactInput(input(name0, 1), ' Ana, diretora '));
  await enter();
  await wait(() => ui(`document.activeElement?.getAttribute('aria-label') === ${JSON.stringify(`Falante 2 em ${name0}`)}`), 'Enter adiciona e foca próxima linha');
  await ui(setReactInput(input(name0, 2), 'Bruno'));
  await enter();
  await ui(setReactInput(input(name0, 3), 'ana, DIRETORA'));
  await wait(() => ui(`document.querySelector(${JSON.stringify(editor(name0))}).innerText.includes('Nome repetido')`), 'duplicata sinalizada');
  await enter(); // Linha vazia ignorada no payload.
  await ui(`document.querySelector(${JSON.stringify(input(name0, 1))}).focus()`);
  await enter();
  await wait(() => ui(`document.activeElement?.getAttribute('aria-label') === ${JSON.stringify(`Falante 2 em ${name0}`)}`), 'Enter avança para linha existente');
  assert.equal((await ui('window.laudaAPI.getQueue()')).items.length, 0, 'Enter não pode enfileirar');

  await ui(`document.querySelector(${JSON.stringify(`button[aria-label="Falantes deste vídeo para ${name1}"]`)}).click()`);
  await addSpeaker(name1);
  await ui(setReactInput(input(name1, 1), 'Carla'));
  await enter();
  await ui(setReactInput(input(name1, 2), 'Daniel'));
  await ui(`document.querySelector(${JSON.stringify(editor(name1))}).querySelector('button[aria-label^="Remover falante 2"]').click()`);
  await wait(() => ui(`document.activeElement?.getAttribute('aria-label') === ${JSON.stringify(`Falante 1 em ${name1}`)}`), 'remoção foca anterior');
  await enter();
  await ui(setReactInput(input(name1, 2), 'Daniel'));

  await ui(`[...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Adicionar à fila')).click()`);
  const queued = await wait(async () => {
    const q = await ui('window.laudaAPI.getQueue()');
    return q.items.length === 2 ? q : null;
  }, 'dois itens na fila');
  assert.deepEqual(queued.items[0].options.speaker_hints, ['Ana, diretora', 'Bruno']);
  assert.deepEqual(queued.items[1].options.speaker_hints, ['Carla', 'Daniel']);
  await wait(() => ui(`document.querySelectorAll('li[data-queue-id]').length === 2 && !document.querySelector('section[aria-label="Arquivos selecionados para enfileirar"]')`), 'seleção limpa e fila renderizada');

  // 2) Edita falantes do item pending na fila sem sobrescrever o outro.
  await ui(`document.querySelector(${JSON.stringify(`button[aria-label="Falantes deste vídeo para ${name1}"]`)}).click()`);
  await wait(() => ui(`Boolean(document.querySelector(${JSON.stringify(input(name1, 2))}))`), 'editar falantes pending');
  await ui(setReactInput(input(name1, 2), 'Eduardo'));
  await ui(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Salvar falantes deste vídeo').click()`);
  await wait(async () => {
    const q = await ui('window.laudaAPI.getQueue()');
    return JSON.stringify(q.items[1].options.speaker_hints) === JSON.stringify(['Carla', 'Eduardo']) ? q : null;
  }, 'falantes do item pending atualizados');
  const afterEdit = await ui('window.laudaAPI.getQueue()');
  assert.deepEqual(afterEdit.items[0].options.speaker_hints, ['Ana, diretora', 'Bruno']);

  // Remover todos os nomes envia null e deixa o foco no botão Adicionar.
  await ui(`document.querySelector(${JSON.stringify(`button[aria-label="Falantes deste vídeo para ${name1}"]`)}).click()`);
  for (let i = 0; i < 2; i++) await ui(`document.querySelector(${JSON.stringify(editor(name1))}).querySelector('button[aria-label^="Remover falante 1"]').click()`);
  await wait(() => ui(`document.activeElement?.textContent.includes('Adicionar falante')`), 'lista vazia foca Adicionar');
  await ui(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Salvar falantes deste vídeo').click()`);
  await wait(async () => (await ui('window.laudaAPI.getQueue()')).items[1].options.speaker_hints == null, 'remoção limpa speaker_hints');
  await ui(`document.querySelector(${JSON.stringify(`button[aria-label="Falantes deste vídeo para ${name1}"]`)}).click()`);
  await addSpeaker(name1);
  await ui(setReactInput(input(name1, 1), 'Carla'));
  await enter();
  await ui(setReactInput(input(name1, 2), 'Eduardo'));
  await ui(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Salvar falantes deste vídeo').click()`);
  await wait(async () => (await ui('window.laudaAPI.getQueue()')).items[1].options.speaker_hints?.length === 2, 'nomes restaurados');
  await wait(() => ui(`!document.querySelector(${JSON.stringify(editor(name1))})`), 'editor fecha após salvar');
  await ui(`document.querySelector(${JSON.stringify(`button[aria-label="Falantes deste vídeo para ${name1}"]`)}).click()`);
  await ui(setReactInput(input(name1, 2), 'Rascunho ainda não salvo'));

  // 3) Inicia fila (com gate segurando primeiro item até criar `release` para validar progresso, pill global, taskbar e close dialog).
  await ui(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Iniciar fila').click()`);
  await wait(() => fs.existsSync(path.join(gate, 'entered.jsonl')), 'worker entrou no gate');
  await wait(() => ui(`Boolean(document.querySelector('[data-active-job-id]'))`), 'card ativo exibido');
  assert.equal(await ui(`document.querySelector(${JSON.stringify(input(name1, 2))}).value`), 'Rascunho ainda não salvo', 'snapshots de progresso preservam a edição do item pendente');
  await ui(`document.querySelector(${JSON.stringify(`button[aria-label="Falantes deste vídeo para ${name1}"]`)}).click()`);

  // Não duplica item ativo na lista <ul>
  const activeId = await ui(`document.querySelector('[data-active-job-id]').dataset.activeJobId`);
  const dupCount = await ui(`document.querySelectorAll(${JSON.stringify(`li[data-queue-id="${activeId}"]`)}).length`);
  assert.equal(dupCount, 0, 'item ativo não deve ser duplicado na QueueRow');
  assert.equal(await ui(`Boolean(document.querySelector('ol[aria-label="Etapas do processamento"]'))`), true);
  assert.equal(await ui(`document.querySelector('[data-active-job-id]').innerText.includes('Decorrido:')`), true);

  // Pill global visível ao trocar para outra tela e clicável para voltar à fila.
  await ui(`[...document.querySelectorAll('nav button')].find(b => b.textContent === 'Configurações').click()`);
  await wait(() => ui(`document.querySelector('header h2')?.textContent === 'Configurações'`), 'aba Configurações');
  await wait(() => ui(`Boolean(document.querySelector('[data-testid="global-activity-pill"]'))`), 'pill global visível');
  await ui(`document.querySelector('[data-testid="global-activity-pill"]').click()`);
  await wait(() => ui(`document.querySelector('header h2')?.textContent === 'Novo trabalho'`), 'clique no pill volta para fila');

  // setProgressBar chamado no processo principal.
  await wait(() => main(`globalThis.run36ProgressCalls.some(c => c.val >= 0)`), 'setProgressBar ativo');

  // Tentar fechar janela com job ativo abre <dialog> de confirmação e "Continuar trabalhando" mantém aberto.
  await main(`(() => {
    const req = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json');
    const wins = req('electron').BrowserWindow.getAllWindows();
    wins[0].close();
    return true;
  })()`);
  await wait(() => ui(`Boolean([...document.querySelectorAll('dialog')].find(d => d.open && d.innerText.includes('Há um processamento ativo')))`), 'diálogo <dialog> de confirmação ao fechar');
  await ui(`[...document.querySelectorAll('dialog button')].find(b => b.textContent.trim() === 'Continuar trabalhando').click()`);
  await wait(() => ui(`![...document.querySelectorAll('dialog')].some(d => d.open && d.innerText.includes('Há um processamento ativo'))`), 'diálogo fechado ao continuar trabalhando');

  // Libera gate e aguarda conclusão dos 2 itens.
  fs.writeFileSync(path.join(gate, 'release'), 'ok', 'utf8');
  await wait(async () => {
    const q = await ui('window.laudaAPI.getQueue()');
    return q.items.length === 2 && q.items.every(i => i.status === 'done') ? q : null;
  }, 'fila concluída', 60000);

  await wait(() => main(`globalThis.run36ProgressCalls.at(-1)?.val === -1`), 'setProgressBar limpo ao concluir');

  // 4) Botão Agendar abre <dialog> modal.
  await ui(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Agendar').click()`);
  await wait(() => ui(`Boolean([...document.querySelectorAll('dialog')].find(d => d.open && d.innerText.includes('Agendar execução da fila')))`), 'modal Agendar aberto');
  await ui(`document.querySelector('dialog button[aria-label="Fechar agendamento"]').click()`);

  // 5) Botão Abrir resultado abre o resultado dentro do app.
  await wait(() => ui(`Boolean(document.querySelector(${JSON.stringify(`button[aria-label="Abrir resultado de ${name0}"]`)}))`), 'botão Abrir resultado');
  await ui(`document.querySelector(${JSON.stringify(`button[aria-label="Abrir resultado de ${name0}"]`)}).click()`);
  await wait(() => ui(`document.querySelector('header h2')?.textContent === 'Resultados'`), 'Abrir resultado navega para Transcrição');

  // 6) Testa painel direto "Falantes deste vídeo" (pós-processamento) com amostra e atualização atômica.
  const spDir = path.join(output, 'Lauda-Transcrições', 'reuniao_speakers', '.arquivos');
  fs.mkdirSync(spDir, { recursive: true });
  const spAudio = path.join(temporary, 'speakers-sample.wav');
  const ffmpegExe = execFileSync(
    process.env.LAUDA_PYTHON || path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'),
    ['-c', 'from lauda.ffmpeg_tools import resolve_tools; print(resolve_tools().ffmpeg)'],
    { cwd: root, env: { ...process.env, PYTHONPATH: path.join(root, 'src') }, encoding: 'utf8', windowsHide: true },
  ).trim();
  execFileSync(ffmpegExe, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5', spAudio], { windowsHide: true });

  const spData = path.join(spDir, 'reuniao_speakers.data.json');
  const spReport = path.join(spDir, 'reuniao_speakers.report.txt');
  const spTxt = path.join(spDir, 'reuniao_speakers.transcript.txt');
  const spSrt = path.join(spDir, 'reuniao_speakers.srt');
  const pyExe = process.env.LAUDA_PYTHON || path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  execFileSync(
    pyExe,
    [
      '-c',
      `import sys; from pathlib import Path; from lauda.types import AudioDiagnostics, JobResult, SourceInfo, ProbeResult, ProcessingInfo, LanguageInfo, SegmentInfo, DiarizationInfo; from lauda.serialize import write_json; from lauda.report import write_plain_transcript, write_report; from lauda.subtitles import write_srt
out_dir, media_p, data_p, rep_p, txt_p, srt_p = sys.argv[1:7]
segs = [SegmentInfo(id=0, start=0.0, end=0.8, text='Bom dia.', speaker='SPEAKER_00'), SegmentInfo(id=1, start=0.8, end=1.5, text='Tudo bem.', speaker='SPEAKER_01')]
res = JobResult(
  source=SourceInfo(name=Path(media_p).name, path=media_p, size_bytes=Path(media_p).stat().st_size, size_human='1 KB', sha256='abc', modified_at='2026-12-18T12:00:00'),
  probe=ProbeResult(format_name='wav', duration=1.5),
  processing=ProcessingInfo(app_name='Lauda Local', app_version='0.22.0-beta', engine='faster-whisper', model='tiny', device='cpu', compute_type='int8', beam_size=1, vad_enabled=True, word_timestamps=False, subtitle_density='equilibrada', batch_size=0, cpu_threads=2, started_at='2026-12-18T12:00:00', effective_options={'output_dir': out_dir, 'write_txt': True, 'write_transcript': True, 'write_json': True, 'write_srt': True, 'write_vtt': False, 'subtitle_density': 'equilibrada'}),
  language=LanguageInfo(code='pt', probability=0.99, source='auto'),
  diagnostics=AudioDiagnostics(),
  segments=segs,
  text='Bom dia. Tudo bem.',
  diarization=DiarizationInfo(available=True, speaker_count=2),
  outputs={'report.txt': rep_p, 'transcript.txt': txt_p, 'srt': srt_p, 'data.json': data_p},
  deliveries=[{'id': 'report.txt', 'status': 'done', 'path': rep_p}, {'id': 'transcript.txt', 'status': 'done', 'path': txt_p}, {'id': 'subtitles.srt', 'status': 'done', 'path': srt_p}],
)
write_report(Path(rep_p), res)
write_plain_transcript(Path(txt_p), res)
write_srt(Path(srt_p), segs, density='equilibrada')
write_json(Path(data_p), res)`,
      output,
      spAudio,
      spData,
      spReport,
      spTxt,
      spSrt,
    ],
    { cwd: root, env: { ...process.env, PYTHONPATH: path.join(root, 'src') }, windowsHide: true },
  );

  await wait(() => ui(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent.includes('Atualizar') && !b.disabled))`), 'botão Atualizar pronto');
  await ui(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Atualizar') && !b.disabled).click()`);
  await wait(() => ui(`Boolean([...document.querySelectorAll('[aria-label="Trabalhos disponíveis"] button')].find(b => b.textContent.includes('reuniao_speakers')))`), 'trabalho com falantes listado');
  await ui(`[...document.querySelectorAll('[aria-label="Trabalhos disponíveis"] button')].find(b => b.textContent.includes('reuniao_speakers')).click()`);
  await wait(() => ui(`Boolean([...document.querySelectorAll('[aria-label="Arquivos de resultado disponíveis"] button')].find(b => b.title === ${JSON.stringify(spTxt)}))`), 'arquivo com falantes listado');
  await ui(`[...document.querySelectorAll('[aria-label="Arquivos de resultado disponíveis"] button')].find(b => b.title === ${JSON.stringify(spTxt)}).click()`);
  await wait(() => ui(`Boolean(document.querySelector('section[aria-label="Falantes deste vídeo"]'))`), 'painel Falantes deste vídeo visível');

  // Testa "Ouvir amostra" de SPEAKER_00
  await ui(`document.querySelector('button[title*="SPEAKER_00"]').click()`);
  await wait(() => ui(`Boolean(document.querySelector('section[aria-label="Falantes deste vídeo"] audio'))`), 'amostra de áudio carregada');

  await ui(setReactInput('input[aria-label="Nome para SPEAKER_00"]', 'Ana Silva'));
  await wait(() => ui(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent.includes('Aplicar nomes e atualizar saídas') && !b.disabled))`), 'botão Aplicar nomes habilitado');
  await ui(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Aplicar nomes e atualizar saídas')).click()`);
  await wait(() => ui(`document.body.innerText.includes('Nomes aplicados e saídas atualizadas.')`), 'nomes aplicados na UI');

  assert.match(fs.readFileSync(spReport, 'utf8'), /Ana Silva/);
  assert.match(fs.readFileSync(spSrt, 'utf8'), /\[Ana Silva\]/);
  const updatedJson = JSON.parse(fs.readFileSync(spData, 'utf8'));
  assert.equal(updatedJson.segments[0].speaker, 'Ana Silva');

  await main(`(() => {
    const req = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json');
    const { BrowserWindow } = req('electron');
    if (globalThis.run36OrigSetProgressBar) BrowserWindow.prototype.setProgressBar = globalThis.run36OrigSetProgressBar;
  })()`);
  await terminateTree(child);
  await wait(() => child.exitCode !== null, 'encerrar RUN-36');

  fs.rmSync(path.join(userData(profile), 'DevToolsActivePort'), { force: true });
  const reopenedChild = launch(profile);
  const reopened = await connect(profile, reopenedChild);
  const restored = await reopened('window.laudaAPI.getQueue()');
  assert.deepEqual(restored.items[0].options.speaker_hints, ['Ana, diretora', 'Bruno']);
  assert.deepEqual(restored.items[1].options.speaker_hints, ['Carla', 'Eduardo']);
  await terminateTree(reopenedChild);
  await wait(() => reopenedChild.exitCode !== null, 'encerrar reabertura RUN-36');

  return {
    status: 'aprovado',
    independentPerVideoSpeakers: true,
    pendingSpeakersEdited: true,
    dynamicSpeakerListKeyboardAndFocus: true,
    speakerPunctuationDuplicatesAndEmptyRows: true,
    speakerHintsClearedAndReopened: true,
    noDuplicateActiveRow: true,
    globalActivityPill: true,
    taskbarProgressAndClear: true,
    closeConfirmationDialog: true,
    scheduleDialog: true,
    openResultNavigation: true,
    postProcessingSpeakerRename: true,
  };
}
