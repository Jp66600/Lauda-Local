import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** RUN-77 / GI-81: listas visuais de pessoas, presets e projetos; mini-player antes de aprender a voz. */
export async function checkRun77({ temporary, ffmpeg, launch, connect, connectSocket, terminateTree, until }) {
  console.error('[run77] listas de cadastros e mini-player da amostra');
  const root = process.cwd();
  const ecapa = path.resolve(process.env.LAUDA_ECAPA_DIR || path.join(root, 'models', 'speechbrain', 'spkrec-ecapa-voxceleb'));
  const speech = path.join(path.resolve(process.env.LAUDA_VOICE_FIXTURES || path.join(root, 'build', 'run29-media')), 'voice-0-0.wav');
  const weights = ['hyperparams.yaml', 'embedding_model.ckpt', 'mean_var_norm_emb.ckpt', 'classifier.ckpt', 'label_encoder.ckpt'];
  if (!weights.every(name => fs.existsSync(path.join(ecapa, name))) || !fs.existsSync(speech)) {
    throw new Error('RUN-77 exige pesos ECAPA locais (LAUDA_ECAPA_DIR) e falas de scripts/voice-test-fixtures.ps1 (LAUDA_VOICE_FIXTURES).');
  }
  const models = path.join(temporary, 'models', 'speechbrain', 'spkrec-ecapa-voxceleb');
  fs.mkdirSync(models, { recursive: true });
  for (const name of weights) fs.copyFileSync(path.join(ecapa, name), path.join(models, name));

  const profile = path.join(temporary, 'profile-run77');
  fs.mkdirSync(profile, { recursive: true });
  const model = 'speechbrain/spkrec-ecapa-voxceleb';
  const person = (id, name, samples = 0) => ({ id, name, samples, model, embedding: samples ? [1, ...Array(191).fill(0)] : null });
  fs.writeFileSync(path.join(profile, 'voice_profiles.json'), JSON.stringify({
    version: 1,
    people: [person('p-ze', 'Zé'), person('p-ana', 'Ana', 3), person('p-bia', 'Bia', 1)],
    presets: [
      { id: 't-equipe', name: 'Equipe', person_ids: ['p-ana', 'p-bia'] },
      { id: 't-solo', name: 'Só Bia', person_ids: ['p-bia'] },
    ],
  }), 'utf8');
  fs.writeFileSync(path.join(profile, 'projects.json'), JSON.stringify({
    version: 1,
    projects: [
      { id: 'j-lybber', name: 'Lybber', description: 'Reuniões de produção', keywords: ['Lybber', 'KPI'], replacements: [{ wrong: 'Líber', right: 'Lybber' }], meeting_preset_id: 't-equipe' },
      { id: 'j-curso', name: 'Curso Python', description: '', keywords: [], replacements: [], meeting_preset_id: 't-removido' },
    ],
  }), 'utf8');

  // Vídeo de 40 s (fala repetida) para provar o corte em 30 s; arquivo inválido para o erro.
  const sample = path.join(temporary, 'amostra ação.mp4');
  execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=5:d=40', '-stream_loop', '-1', '-i', speech, '-t', '40', '-c:v', 'mpeg4', '-c:a', 'aac', sample], { windowsHide: true });
  const broken = path.join(temporary, 'quebrada.mp3');
  fs.writeFileSync(broken, 'isto não é áudio');
  const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const sampleHash = hash(sample);
  const shots = path.join(root, 'build');

  const child = launch(profile);
  try {
    const ui = await connect(profile, child);
    const main = await connectSocket(await until(() => child.inspector, 'RUN-77 inspetor'));
    await main(`(() => {
      const electron = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json')('electron');
      globalThis.run77File = null; globalThis.run77Filters = [];
      electron.dialog.showOpenDialog = async (_win, options) => { globalThis.run77Filters.push(options.filters); return globalThis.run77File ? { canceled: false, filePaths: [globalThis.run77File] } : { canceled: true, filePaths: [] }; };
      electron.BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(false);
    })()`);
    const wait = async (expression, label, ms = 15000) => {
      for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 80))) if (await ui(expression)) return;
      throw new Error(`RUN-77 ${label}: ${String(await ui('document.activeElement?.outerHTML')).slice(0, 300)}\n${String(await ui('document.body.innerText')).slice(0, 1500)}`);
    };
    const button = label => `[...document.querySelectorAll('button,[role="tab"]')].find(b => b.getClientRects().length && !b.disabled && (b.getAttribute('aria-label') === ${JSON.stringify(label)} || b.textContent.trim() === ${JSON.stringify(label)}))`;
    const click = async label => { await wait(`Boolean(${button(label)})`, `botão ${label}`); await ui(`${button(label)}.click()`); };
    const field = label => `document.querySelector('[aria-label="${label}"]')`;
    const type = (label, value) => ui(`(() => { const e = ${field(label)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const key = async (name, code, extra = {}) => { for (const kind of ['keyDown', 'keyUp']) await ui.cdp('Input.dispatchKeyEvent', { type: kind, key: name, code: name, windowsVirtualKeyCode: code, ...(kind === 'keyDown' ? extra : {}) }); };
    const row = id => `document.querySelector('[data-record-id="${id}"]')`;
    const names = title => ui(`[...[...document.querySelectorAll('[role="group"]')].find(g => g.querySelector('h3')?.textContent.startsWith(${JSON.stringify(title)})).querySelectorAll('li strong')].map(e => e.textContent)`);
    const library = () => ui('window.laudaAPI.getVoiceProfiles()');
    const shot = async (name, width, height, scheme) => {
      await ui.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await ui(`document.documentElement.classList.toggle('dark', ${scheme === 'escuro'})`);
      await new Promise(resolve => setTimeout(resolve, 250));
      const overflow = await ui(`(() => { const m = document.querySelector('main'); return m.scrollWidth - m.clientWidth; })()`);
      // Em janela oculta a primeira captura traz o quadro anterior; vale a segunda.
      const capture = () => main(`process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json')('electron').BrowserWindow.getAllWindows()[0].webContents.capturePage({ x: 0, y: 0, width: ${width}, height: ${height} }, { stayHidden: true, stayAwake: true }).then(img => img.toPNG().toString('base64'))`);
      await capture();
      await new Promise(resolve => setTimeout(resolve, 250));
      const image = await capture();
      fs.writeFileSync(path.join(shots, `run77-${name}-${scheme}.png`), Buffer.from(image, 'base64'));
      assert.ok(overflow <= 1, `${name}: rolagem horizontal de ${overflow}px em ${width}px`);
    };

    console.error('[run77] pessoas e presets: lista, busca e ações diretas');
    await click('Configurações');
    await click('Pessoas e Vozes');
    await wait(`Boolean(${row('p-ze')})`, 'pessoas listadas');
    assert.deepEqual(await names('Pessoas'), ['Ana', 'Bia', 'Zé']);
    assert.match(await ui(`${row('p-ana')}.innerText`), /3 amostras de voz/);
    assert.match(await ui(`${row('p-bia')}.innerText`), /1 amostra de voz/);
    assert.match(await ui(`${row('p-ze')}.innerText`), /Sem amostra de voz/);
    assert.match(await ui(`${row('t-equipe')}.innerText`), /2 participantes · Ana, Bia/);
    await type('Buscar pessoa', 'ze');
    await wait(`document.querySelectorAll('[data-record-id^="p-"]').length === 1 && Boolean(${row('p-ze')})`, 'busca sem acento');
    await type('Buscar pessoa', '');
    await wait(`document.querySelectorAll('[data-record-id^="p-"]').length === 3`, 'busca limpa');
    for (const scheme of ['claro', 'escuro']) await shot('pessoas', 1280, 900, scheme);
    await shot('pessoas-estreita', 900, 700, 'claro');
    await ui.cdp('Emulation.clearDeviceMetricsOverride');

    // Edição pelo teclado: Enter no botão da linha preenche o formulário e leva o foco ao nome.
    await ui(`${button('Editar pessoa Zé')}.focus()`);
    await key('Enter', 13, { text: '\r', unmodifiedText: '\r' });
    await wait(`document.activeElement === ${field('Nome da pessoa')} && ${field('Nome da pessoa')}.value === 'Zé'`, 'edição por teclado');
    assert.equal(await ui(`${row('p-ze')}.getAttribute('aria-current')`), 'true');

    // Com o campo escondido atrás das abas fixas, Editar precisa trazê-lo de volta à vista.
    await ui.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 600, deviceScaleFactor: 1, mobile: false });
    await ui(`(() => { const m = document.querySelector('main'), f = ${field('Nome da pessoa')}; document.activeElement.blur(); m.scrollTop += f.getBoundingClientRect().top - m.getBoundingClientRect().top; })()`);
    const covered = `(() => { const f = ${field('Nome da pessoa')}, r = f.getBoundingClientRect(); return document.elementFromPoint(r.left + 20, r.top + r.height / 2) !== f; })()`;
    assert.equal(await ui(covered), true, 'o cenário começa com o campo encoberto');
    await ui(`${button('Editar pessoa Zé')}.click()`);
    await wait(`document.activeElement === ${field('Nome da pessoa')} && !${covered}`, 'campo em foco visível');
    await ui.cdp('Emulation.clearDeviceMetricsOverride');

    // Rascunho: trocar de linha, de aba ou de página pede confirmação; continuar editando preserva o texto.
    const asks = `document.querySelector('dialog[open]')?.innerText.includes('Descartar alterações não salvas?')`;
    await type('Nome da pessoa', 'Rascunho');
    for (const target of ['Editar pessoa Ana', 'Nova pessoa', 'Projetos e Glossário']) {
      await click(target);
      await wait(asks, `confirmação ao usar ${target}`);
      await click('Continuar editando');
      await wait(`!document.querySelector('dialog[open]')`, 'segue editando');
      assert.equal(await ui(`${field('Nome da pessoa')}.value`), 'Rascunho');
    }
    await click('Resultados');
    await wait(`document.querySelector('dialog[open]')?.innerText.includes('Descartar as alterações feitas nas configurações?')`, 'sair da página com rascunho');
    await click('Continuar editando');
    await click('Editar pessoa Ana');
    await click('Descartar alterações');
    await wait(`!document.querySelector('dialog[open]') && ${field('Nome da pessoa')}.value === 'Ana' && document.activeElement === ${field('Nome da pessoa')}`, 'descarta e abre a outra pessoa');
    await click('Editar pessoa Zé');
    await wait(`${field('Nome da pessoa')}.value === 'Zé'`, 'sem alteração não pergunta');

    // Excluir outra linha preserva a edição aberta e tira a pessoa (e o preset que ficou vazio) das listas.
    await type('Nome da pessoa', 'José');
    await click('Editar preset Só Bia');
    await click('Excluir pessoa Bia');
    await wait(`document.querySelector('dialog[open]')?.innerText.includes('Excluir Bia?') && document.activeElement.textContent === 'Cancelar'`, 'confirmação de exclusão');
    await key('Escape', 27);
    await wait(`!document.querySelector('dialog[open]')`, 'Esc cancela');
    assert.equal((await library()).people.length, 3);
    await ui(`${button('Excluir pessoa Bia')}.focus()`);
    await key('Enter', 13, { text: '\r', unmodifiedText: '\r' });
    await click('Confirmar exclusão');
    await wait(`!${row('p-bia')} && !${row('t-solo')}`, 'pessoa e preset vazio removidos');
    await wait(`document.activeElement?.textContent.trim() === 'Nova pessoa'`, 'foco volta à lista de pessoas');
    assert.equal(await ui(`${field('Nome da pessoa')}.value`), 'José');
    assert.equal(await ui(`${field('Nome do preset')}.value`), '', 'preset removido sai do formulário');
    assert.match(await ui(`${row('t-equipe')}.innerText`), /1 participante · Ana/);
    await click('Salvar pessoa');
    await wait(`${row('p-ze')}?.querySelector('strong').textContent === 'José'`, 'pessoa renomeada na lista');

    console.error('[run77] mini-player da amostra');
    const choose = file => main(`globalThis.run77File = ${JSON.stringify(file)}`);
    const importFor = 'Importar amostra de voz de José';
    await click(importFor);
    assert.equal(await ui(`Boolean(document.querySelector('dialog[open]'))`), false, 'cancelar a escolha não abre confirmação');

    await choose(broken);
    await click(importFor);
    await wait(`document.querySelector('dialog[open] [role="alert"]')?.innerText.includes('Não foi possível tocar esta amostra')`, 'erro claro para arquivo inválido');
    assert.equal(await ui(`[...document.querySelectorAll('[role="alert"]')].length`), 1, 'texto técnico do ffmpeg não aparece na tela');
    await click('Cancelar');

    await choose(sample);
    await click(importFor);
    await wait(`document.querySelector('dialog[open] audio')?.readyState >= 1`, 'player pronto');
    assert.match(await ui(`document.querySelector('dialog[open]').innerText`), /amostra ação\.mp4/);
    assert.equal(await ui(`document.activeElement.textContent`), 'Cancelar');
    const duration = await ui(`document.querySelector('dialog[open] audio').duration`);
    assert.ok(Math.abs(duration - 30) < 0.2, `player deve cobrir só 30 s: ${duration}`);
    for (const scheme of ['claro', 'escuro']) await shot('amostra', 1280, 800, scheme);
    await ui.cdp('Emulation.clearDeviceMetricsOverride');
    await ui(`(() => { window.run77Audio = document.querySelector('dialog[open] audio'); window.run77Audio.muted = true; return window.run77Audio.play(); })()`);
    await wait(`window.run77Audio.currentTime > 0.2 && !window.run77Audio.paused`, 'amostra tocando');
    await key('Escape', 27);
    await wait(`!document.querySelector('dialog[open]') && window.run77Audio.paused`, 'fechar para a reprodução');
    assert.equal(await ui(`fetch(window.run77Audio.src).then(() => true, () => false)`), false, 'áudio liberado da memória ao fechar');
    assert.equal((await library()).people.find(p => p.id === 'p-ze').samples, 0, 'cancelar não aprende');

    await click(importFor);
    await wait(`document.querySelector('dialog[open] audio')?.readyState >= 1`, 'player reaberto');
    await click('Confirmar voz revisada');
    await wait(`${row('p-ze')}?.innerText.includes('1 amostra de voz')`, 'voz aprendida com ECAPA real', 60000);
    const learned = (await library()).people.find(p => p.id === 'p-ze');
    assert.equal(learned.embedding.length, 192);
    assert.equal(hash(sample), sampleHash);
    assert.deepEqual(fs.readdirSync(profile, { recursive: true }).filter(name => /\.(wav|mp3|flac|ogg|m4a|mp4)$/i.test(name)), [], 'perfil não retém áudio');
    const filters = await main('globalThis.run77Filters');
    assert.ok(filters.every(f => f[0].extensions.includes('mp4') && f[0].extensions.includes('wav')));

    console.error('[run77] projetos: lista, busca, edição e exclusão');
    await click('Projetos e Glossário');
    await wait(`${row('j-lybber')}?.innerText.includes('Preset: Equipe')`, 'projetos listados');
    assert.deepEqual(await names('Projetos'), ['Curso Python', 'Lybber']);
    assert.match(await ui(`${row('j-lybber')}.innerText`), /Reuniões de produção[\s\S]*2 keywords · 1 correção · Preset: Equipe/);
    assert.match(await ui(`${row('j-curso')}.innerText`), /0 keywords · 0 correções · Preset indisponível/);
    assert.equal(await ui(`Boolean(${field('Projeto para editar')})`), false);
    for (const scheme of ['claro', 'escuro']) await shot('projetos', 1440, 900, scheme);
    await shot('projetos-estreita', 900, 700, 'claro');
    await ui.cdp('Emulation.clearDeviceMetricsOverride');
    await type('Buscar projeto', 'producao');
    await wait(`document.querySelectorAll('[data-record-id^="j-"]').length === 1`, 'busca pela descrição');
    await type('Buscar projeto', 'inexistente');
    await wait(`document.body.innerText.includes('Nenhum resultado para a busca.')`, 'busca vazia');
    await type('Buscar projeto', '');
    await click('Editar projeto Lybber');
    await wait(`${field('Nome do projeto')}.value === 'Lybber' && document.activeElement === ${field('Nome do projeto')}`, 'projeto aberto');
    await type('Nome do projeto', 'Lybber 2');
    await click('Excluir projeto Curso Python');
    await click('Confirmar exclusão');
    await wait(`!${row('j-curso')}`, 'projeto excluído');
    assert.equal(await ui(`${field('Nome do projeto')}.value`), 'Lybber 2', 'edição aberta preservada');
    await click('Salvar projeto');
    await wait(`${row('j-lybber')}?.querySelector('strong').textContent === 'Lybber 2'`, 'projeto salvo na lista');
    const saved = JSON.parse(fs.readFileSync(path.join(profile, 'projects.json'), 'utf8')).projects;
    assert.deepEqual(saved.map(p => [p.id, p.name, p.keywords, p.replacements.length, p.meeting_preset_id]), [['j-lybber', 'Lybber 2', ['Lybber', 'KPI'], 1, 't-equipe']]);

    return { status: 'aprovado', sampleSeconds: duration, playbackStopsOnClose: true, realEcapaSamples: learned.samples, noAudioRetained: true };
  } finally {
    await terminateTree(child);
  }
}
