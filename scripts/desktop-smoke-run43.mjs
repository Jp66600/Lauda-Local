import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export async function checkRun43({ temporary, launch, connect, terminateTree, until }) {
  console.error('[run43] starting Projects, Keywords & Ctrl+H smoke');
  const root = process.cwd();
  const modelsDir = path.resolve(process.env.LAUDA_MODELS_SOURCE || path.join(root, 'models'));
  const voicesDir = path.resolve(process.env.LAUDA_VOICE_FIXTURES || path.join(root, 'build', 'run29-media'));
  const speechWav = path.join(voicesDir, 'voice-0-0.wav');
  const hasTiny = fs.existsSync(path.join(modelsDir, 'models--Systran--faster-whisper-tiny'));

  const python =
    process.env.LAUDA_PYTHON ||
    path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const ffmpeg = execFileSync(
    python,
    ['-c', 'from lauda.ffmpeg_tools import resolve_tools; print(resolve_tools().ffmpeg)'],
    { cwd: root, env: { ...process.env, PYTHONPATH: path.join(root, 'src') }, encoding: 'utf8', windowsHide: true },
  ).trim();

  const profile = path.join(temporary, 'profile-run43');
  const outDir = path.join(temporary, 'out-run43');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  // Semente de preset de reunião para validar vínculo opcional no Projeto.
  const presetId = 'preset-equipe-43';
  fs.writeFileSync(
    path.join(profile, 'voice_profiles.json'),
    JSON.stringify({
      version: 1,
      people: [
        { id: 'p-ana', name: 'Ana', embedding: null, samples: 0, model: 'speechbrain/spkrec-ecapa-voxceleb' },
      ],
      presets: [{ id: presetId, name: 'Equipe Lybber', person_ids: ['p-ana'] }],
    }),
    'utf8',
  );

  fs.writeFileSync(
    path.join(profile, 'ui.json'),
    JSON.stringify({
      options: {
        output_dir: outDir,
        processing_profile: 'cpu_only',
        model: 'tiny',
        device: 'cpu',
        compute_type: 'int8',
        language: 'pt',
        beam_size: 1,
        models_dir: modelsDir,
        summarize: false,
        auto_title: false,
      },
    }),
    'utf8',
  );

  const mediaFile = path.join(temporary, 'run43-media.wav');
  if (fs.existsSync(speechWav)) {
    fs.copyFileSync(speechWav, mediaFile);
  } else {
    execFileSync(
      ffmpeg,
      ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.2', mediaFile],
      { windowsHide: true },
    );
  }

  // Trabalho pré-existente sem projeto para testar filtro + vincular projeto em trabalho concluído + Ctrl+H/Glossário.
  const seededDir = path.join(outDir, 'Reuniao_Seeded_18-12-2026');
  const seededMeta = path.join(seededDir, '.lauda');
  fs.mkdirSync(seededMeta, { recursive: true });
  const seededDataPath = path.join(seededMeta, 'seeded43.data.json');
  const seededTranscriptPath = path.join(seededDir, 'seeded43.transcript.txt');
  const seededReportPath = path.join(seededDir, 'seeded43.report.txt');
  fs.writeFileSync(
    seededDataPath,
    JSON.stringify({
      schema_version: 1,
      source: {
        name: 'seeded43.wav',
        path: mediaFile,
        size_bytes: fs.statSync(mediaFile).size,
        size_human: '10 KB',
        sha256: 'a'.repeat(64),
        modified_at: '2026-12-18T12:00:00-03:00',
      },
      probe: { format_name: 'wav', duration: 6.0, nb_streams: 1, tags: {}, video: [], audio: [], subtitles: [], chapters: [], raw: {} },
      processing: { model: 'tiny', device: 'cpu', effective_options: { output_dir: outDir, write_txt: true, write_transcript: true, write_srt: false, write_vtt: false, create_zip: false } },
      language: { code: 'pt', probability: 0.99, source: 'manual' },
      diagnostics: { analyzed: true },
      text: 'A equipe Líber confirmou Dashfull hoje. Tudo certo com Líber.',
      segments: [
        { id: 0, start: 0.2, end: 2.8, speaker: 'Ana', text: 'A equipe Líber confirmou Dashfull hoje.' },
        { id: 1, start: 3.0, end: 5.5, speaker: 'Ana', text: 'Tudo certo com Líber.' },
      ],
      outputs: {
        'data.json': seededDataPath,
        'transcript.txt': seededTranscriptPath,
        'report.txt': seededReportPath,
      },
      subject: 'Alinhamento Seeded',
      file_stem: 'seeded43',
    }),
    'utf8',
  );
  fs.writeFileSync(seededTranscriptPath, 'Ana: A equipe Líber confirmou Dashfull hoje.\nAna: Tudo certo com Líber.\n', 'utf8');
  fs.writeFileSync(seededReportPath, 'LAUDA LOCAL\n', 'utf8');

  const child = launch(profile);
  try {
    const ui = await connect(profile, child);
    const wait = (expression, label, timeout = 60000) => until(() => ui(expression), `RUN-43 ${label}`, timeout);
    const click = async (label, selector = 'button') => {
      const expr = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.getClientRects().length && !el.disabled && (el.textContent.trim() === ${JSON.stringify(label)} || el.getAttribute('aria-label') === ${JSON.stringify(label)}))`;
      await wait(`Boolean(${expr})`, `botão ${label}`);
      await ui(`${expr}.click()`);
    };
    const setByAria = async (ariaLabel, value, proto = 'HTMLInputElement') => {
      await wait(`Boolean(document.querySelector(${JSON.stringify(`[aria-label="${ariaLabel}"]`)}))`, `campo ${ariaLabel}`);
      if (proto === 'HTMLSelectElement' && value !== '') {
        await wait(`Boolean([...document.querySelector(${JSON.stringify(`[aria-label="${ariaLabel}"]`)})?.options || []].find(o => o.value === ${JSON.stringify(value)}))`, `opção ${value} em ${ariaLabel}`);
      }
      await ui(`(() => {
        const el = document.querySelector(${JSON.stringify(`[aria-label="${ariaLabel}"]`)});
        Object.getOwnPropertyDescriptor(window[${JSON.stringify(proto)}].prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
    };

    // 1) Cria Projeto em Configurações -> Projetos e Glossário.
    await click('Configurações');
    await click('Projetos e Glossário', '[role="tab"]');
    await setByAria('Nome do projeto', 'Lybber');
    await setByAria('Descrição do projeto', 'Reuniões de produto e alinhamento');
    await wait(`Boolean([...document.querySelector('[aria-label="Preset de reunião vinculado (opcional)"]')?.options || []].find(o => o.value === ${JSON.stringify(presetId)}))`, 'preset listado em Projetos');
    await setByAria('Preset de reunião vinculado (opcional)', presetId, 'HTMLSelectElement');
    await setByAria('Keywords e nomes próprios (glossário)', 'Lybber, Dashfull, KPI', 'HTMLTextAreaElement');
    await click('Adicionar par de correção');
    await setByAria('Termo errado 1', 'Líber');
    await setByAria('Termo certo 1', 'Lybber');
    await click('Salvar projeto');
    await wait(`document.body.innerText.includes('Projetos atualizados')`, 'toast projeto salvo');
    console.error('[run43] project saved via UI');

    const projDisk = JSON.parse(fs.readFileSync(path.join(profile, 'projects.json'), 'utf8'));
    assert.equal(projDisk.projects.length, 1);
    const createdProjectId = projDisk.projects[0].id;
    assert.deepEqual(projDisk.projects[0].keywords, ['Lybber', 'Dashfull', 'KPI']);
    assert.equal(projDisk.projects[0].meeting_preset_id, presetId);

    // 2) Em Novo trabalho, seleciona Projeto -> vincula preset automaticamente e captura snapshot imutável na fila.
    await click('Novo trabalho');
    await wait(`Boolean([...document.querySelector('select[aria-label="Projeto"]')?.options || []].find(o => o.value === ${JSON.stringify(createdProjectId)}))`, 'projeto listado em Novo trabalho');
    await click('Identificar quem fala', 'label');
    await setByAria('Projeto', createdProjectId, 'HTMLSelectElement');
    await wait(`Boolean([...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Preset de reunião')?.control?.value === ${JSON.stringify(presetId)})`, 'preset vinculado selecionado automaticamente');

    // Solta o arquivo no DropZone e enfileira pausado para checar snapshot imutável.
    const drop = await ui(`(() => { const area = document.querySelector('section[aria-label="Selecionar arquivos para a fila"]'); area.scrollIntoView({ block: 'center' }); const r = area.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await ui.cdp('Input.dispatchDragEvent', { type, x: drop.x, y: drop.y, data: { items: [], files: [mediaFile], dragOperationsMask: 1 } });
    }
    await wait(`document.body.innerText.includes('1 arquivo(s) selecionado(s)')`, 'arquivo selecionado');
    await click('Adicionar à fila');
    await wait(`document.querySelectorAll('li[data-queue-id]').length === 1`, 'item adicionado na fila');

    let qState = await ui('window.laudaAPI.getQueue()');
    const queuedItem = qState.items.find(i => i.options.input_path === mediaFile);
    assert.ok(queuedItem);
    assert.equal(queuedItem.options.project_snapshot?.id, createdProjectId);
    assert.deepEqual(queuedItem.options.project_snapshot?.keywords, ['Lybber', 'Dashfull', 'KPI']);

    // Altera o projeto em Configurações e confirma que o snapshot na fila permanece imutável.
    await click('Configurações');
    await click('Projetos e Glossário', '[role="tab"]');
    await click('Editar projeto Lybber');
    await wait(`document.querySelector('[aria-label="Nome do projeto"]')?.value === 'Lybber'`, 'projeto aberto para edição');
    await setByAria('Keywords e nomes próprios (glossário)', 'Lybber, Dashfull, KPI, NovoTermo', 'HTMLTextAreaElement');
    await click('Salvar projeto');
    await until(() => {
      const raw = JSON.parse(fs.readFileSync(path.join(profile, 'projects.json'), 'utf8'));
      return raw.projects?.[0]?.keywords?.includes('NovoTermo');
    }, 'RUN-43 projeto atualizado em disco', 30000);
    console.error('[run43] project edited; checking queue snapshot immutability');
    qState = await ui('window.laudaAPI.getQueue()');
    const queuedAfterEdit = qState.items.find(i => i.id === queuedItem.id);
    assert.deepEqual(queuedAfterEdit.options.project_snapshot?.keywords, ['Lybber', 'Dashfull', 'KPI']);

    // Se faster-whisper tiny existir localmente, roda ASR real na CPU com project_snapshot.
    let realAsrRan = false;
    if (hasTiny) {
      await click('Novo trabalho');
      await ui('window.laudaAPI.startQueue()');
      const doneItem = await until(async () => {
        const q = await ui('window.laudaAPI.getQueue()');
        const found = q.items.find(x => x.id === queuedItem.id);
        return found && ['done', 'error', 'cancelled'].includes(found.status) ? found : null;
      }, 'RUN-43 ASR tiny concluído', 180000);
      assert.equal(doneItem.status, 'done', doneItem.message);
      const realDataPath = doneItem.outputs?.['data.json'];
      assert.ok(realDataPath && fs.existsSync(realDataPath));
      const realJson = JSON.parse(fs.readFileSync(realDataPath, 'utf8'));
      assert.equal(realJson.project?.name, 'Lybber');
      realAsrRan = true;
    }

    // 3) No Hub de Resultados, filtra por "Sem projeto", vincula projeto no trabalho concluído e usa Glossário + Ctrl+H!
    await click('Resultados');
    await wait(`Boolean(document.querySelector('[aria-label="Filtrar trabalhos por projeto"]'))`, 'filtro por projeto no Hub');
    await setByAria('Filtrar trabalhos por projeto', '__none__', 'HTMLSelectElement');
    await wait(`document.body.innerText.includes('Reuniao_Seeded') || document.body.innerText.includes('Alinhamento Seeded')`, 'trabalho sem projeto visível');
    await ui(`[...document.querySelectorAll('section[aria-label="Trabalhos disponíveis"] button')].find(b => b.textContent.includes('Reuniao_Seeded') || b.textContent.includes('Alinhamento Seeded'))?.click()`);
    await wait(`document.querySelector('article h2')?.textContent?.includes('Alinhamento Seeded')`, 'trabalho seeded selecionado');

    // Vincula projeto "Lybber" no trabalho concluído.
    await setByAria('Projeto do trabalho', createdProjectId, 'HTMLSelectElement');
    await click('Aplicar projeto');
    await wait(`document.body.innerText.includes('Projeto vinculado: Lybber')`, 'projeto vinculado ao trabalho concluído');

    // Agora filtra pelo projeto criado e confirma menções de keywords na Visão geral!
    await setByAria('Filtrar trabalhos por projeto', createdProjectId, 'HTMLSelectElement');
    await wait(`document.body.innerText.includes('Projeto: Lybber')`, 'card do projeto no Hub');
    await wait(`document.body.innerText.includes('Dashfull')`, 'menção de keyword exibida');

    // Abre Transcrição -> Editar, aplica Glossário do Projeto, depois Ctrl+H e salva atomicamente.
    await click('Transcrição', '[role="tab"]');
    await click('Editar');
    await wait(`document.body.innerText.includes('Prévia: 2 alteração(ões) em 2 trecho(s)')`, 'prévia do glossário no editor');
    await click('Aplicar correções do Glossário do Projeto');
    await wait(`document.body.innerText.includes('Glossário do projeto (Lybber) aplicado')`, 'glossário aplicado');

    // Aciona Ctrl+H pelo teclado CDP para abrir Localizar e Substituir.
    await ui.cdp('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 2, key: 'h', code: 'KeyH', windowsVirtualKeyCode: 72 });
    await wait(`Boolean(document.querySelector('[aria-label="Localizar e substituir na transcrição"]'))`, 'barra Ctrl+H aberta');
    await setByAria('Localizar na transcrição', 'Dashfull');
    await setByAria('Substituir por', 'Dashfull v2');
    await wait(`document.body.innerText.includes('1 de 1 ocorrência(s) em 1 trecho(s)')`, 'ocorrência localizada');
    await click('Substituir todas');
    await wait(`document.body.innerText.includes('1 ocorrência(s) substituída(s) em 1 trecho(s)')`, 'substituição concluída');

    await click('Salvar e regerar saídas');
    await wait(`document.body.innerText.includes('Transcrição salva')`, 'edição salva atomicamente');

    const finalSeededJson = JSON.parse(fs.readFileSync(seededDataPath, 'utf8'));
    assert.match(finalSeededJson.text, /A equipe Lybber confirmou Dashfull v2 hoje\. Tudo certo com Lybber\./);
    const lybberMention = (finalSeededJson.project_mentions || []).find(m => m.keyword === 'Lybber');
    assert.equal(lybberMention?.count, 2);
    assert.match(fs.readFileSync(seededTranscriptPath, 'utf8'), /Lybber/);
    assert.match(fs.readFileSync(seededTranscriptPath, 'utf8'), /Dashfull v2/);

    return {
      status: 'aprovado',
      projectCreatedAndSaved: true,
      presetAutoLinked: true,
      immutableQueueSnapshot: true,
      realAsrRan,
      hubFilterAndAssign: true,
      glossaryPreviewAndApply: true,
      ctrlHReplaceAndAtomicSave: true,
    };
  } finally {
    await terminateTree(child);
  }
}
