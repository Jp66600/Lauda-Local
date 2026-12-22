import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { resolveProfileUserDataDir } from '../dist/electron/profile-instance.js';

export async function checkRun47({ temporary, media, launch, connect, terminateTree }) {
  console.error('[run47] Watch Folder: UI, chunks, fila, reinício e processamento real');
  const profile = path.join(temporary, 'profile-run47');
  const input = path.join(temporary, 'input-run47');
  const output = path.join(temporary, 'output-run47');
  for (const folder of [profile, input, output]) fs.mkdirSync(folder, { recursive: true });
  const sub = path.join(input, 'Gravações'); fs.mkdirSync(sub);
  fs.copyFileSync(media[0], path.join(input, 'antigo.mp4'));
  const project = { id: 'project-watch47', name: 'Equipe Watch', description: '', keywords: ['orçamento'], replacements: [], meeting_preset_id: null };
  fs.writeFileSync(path.join(profile, 'projects.json'), JSON.stringify({ version: 1, projects: [project] }));
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({ options: { output_dir: output, processing_profile: 'cpu_only', model: 'tiny', device: 'cpu', compute_type: 'int8', diarize: false, summarize: false, auto_title: false } }));
  let child = launch(profile); let ui = await connect(profile, child);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function wait(fn, label, timeout = 45000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) { const result = await fn(); if (result) return result; await sleep(100); }
    throw new Error(`RUN-47 timeout: ${label}`);
  }
  const panel = `document.querySelector('[data-testid="watch-folders-panel"]')`;
  async function field(label, value, type = 'input') {
    await ui(`(() => { const label = [...${panel}.querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(label)}); const node = document.getElementById(label.htmlFor); const proto = ${type === 'select' ? 'HTMLSelectElement' : 'HTMLInputElement'}.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(node, ${JSON.stringify(String(value))}); node.dispatchEvent(new Event('${type === 'select' ? 'change' : 'input'}', { bubbles: true })); })()`);
  }
  async function button(text) {
    await ui(`(() => { const b = [...${panel}.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!b || b.disabled) throw new Error('Botão indisponível: ${text}'); b.click(); })()`);
  }
  try {
    await ui(`[...document.querySelectorAll('aside nav button')].find(b => b.textContent.trim() === 'Configurações').click()`);
    await wait(() => ui(`Boolean([...document.querySelectorAll('[role="tablist"][aria-label="Configurações"] button')].find(b => b.textContent === 'Pastas monitoradas'))`), 'aba Pastas monitoradas');
    await ui(`[...document.querySelectorAll('[role="tablist"][aria-label="Configurações"] button')].find(b => b.textContent === 'Pastas monitoradas').click()`);
    await wait(() => ui(`Boolean(${panel}) && [...${panel}.querySelectorAll('option')].some(o => o.value === ${JSON.stringify(project.id)})`), 'painel e projeto');
    await field('Pasta de entrada', input);
    await button('Limpar seleção');
    await ui(`${panel}.querySelector('input[aria-label="Texto corrido em TXT"]').click()`);
    await field('Projeto da pasta', project.id, 'select');
    await field('Estabilidade de escrita (segundos)', 5);
    await ui(`(() => { const label = [...${panel}.querySelectorAll('label')].find(l => l.textContent.trim() === 'Incluir subpastas'); document.getElementById(label.htmlFor).click(); })()`);
    await button('Adicionar monitoramento');
    const status = await wait(async () => { const s = await ui('window.laudaAPI.getWatchFolders()'); return s.rules.length === 1 ? s : null; }, 'regra salva');
    const rule = status.rules[0]; assert.equal(rule.recursive, true); assert.equal(rule.goal, 'custom'); assert.equal(rule.options.model, 'tiny');
    assert.equal(rule.options.project_snapshot.id, project.id); assert.equal(rule.options.output_plan[0].content, 'transcript');
    assert.equal(rule.ignoredPaths.length, 1);
    await wait(() => ui(`document.querySelector('[data-testid="watch-folder-indicator"]')?.textContent.includes('1 pasta')`), 'indicador global');
    const recording = path.join(sub, 'nova gravação.mp4');
    const bytes = fs.readFileSync(media[0]);
    fs.writeFileSync(recording, bytes.subarray(0, Math.floor(bytes.length / 2)));
    await sleep(3000);
    assert.equal((await ui('window.laudaAPI.getQueue()')).items.length, 0);
    fs.appendFileSync(recording, bytes.subarray(Math.floor(bytes.length / 2)));
    await sleep(3000); assert.equal((await ui('window.laudaAPI.getQueue()')).items.length, 0);
    await wait(async () => (await ui('window.laudaAPI.getQueue()')).items.length === 1, 'uma chegada estável');
    let queue = await ui('window.laudaAPI.getQueue()'); assert.equal(queue.running, false); assert.equal(queue.items[0].options.project_snapshot.name, project.name);
    const firstId = queue.items[0].id;
    await ui(`window.laudaAPI.removeJob(${JSON.stringify(firstId)})`);
    await terminateTree(child); await wait(() => child.exitCode !== null, 'fechar primeiro processo');
    fs.rmSync(path.join(resolveProfileUserDataDir(path.join(temporary, 'app-data'), profile), 'DevToolsActivePort'), { force: true });
    child = launch(profile); ui = await connect(profile, child);
    await sleep(10000);
    assert.equal((await ui('window.laudaAPI.getQueue()')).items.length, 0, 'reinício não duplica nem recupera antigos ignorados');
    await ui(`window.laudaAPI.setWatchFolderEnabled(${JSON.stringify(rule.id)}, false)`);
    fs.writeFileSync(path.join(sub, 'pausado.wav'), 'arquivo em pausa'); await sleep(2500);
    assert.equal((await ui('window.laudaAPI.getQueue()')).items.length, 0);
    await ui(`window.laudaAPI.removeWatchFolder(${JSON.stringify(rule.id)})`);
    const renamed = `${input}-liberada`; fs.renameSync(input, renamed); fs.renameSync(renamed, input);
    fs.rmSync(path.join(sub, 'pausado.wav'));
    // New independent folder/rule with autostart. Seed manual work before scheduling.
    const autoInput = path.join(temporary, 'auto-run47'); fs.mkdirSync(autoInput);
    const request = { folder: autoInput, recursive: false, goal: 'technical', autoStart: true, includeExisting: false, stabilitySeconds: 5,
      options: { model: 'tiny', processing_profile: 'cpu_only', device: 'cpu', compute_type: 'int8', output_dir: output, summarize: false, auto_title: false, diarize: false, visual: false, output_plan: [{ content: 'report', format: 'txt', options: {} }, { content: 'data', format: 'json', options: {} }] } };
    const auto = await ui(`window.laudaAPI.addWatchFolder(${JSON.stringify(request)})`);
    await ui('window.laudaAPI.pauseQueue()'); fs.copyFileSync(media[0], path.join(autoInput, 'nova.mp4'));
    await wait(async () => (await ui('window.laudaAPI.getQueue()')).items.length === 1, 'autostart preserva pausa');
    queue = await ui('window.laudaAPI.getQueue()'); assert.equal(queue.paused, true); assert.equal(queue.running, false);
    await ui(`window.laudaAPI.scheduleQueue({startsAt:${JSON.stringify(new Date(Date.now() + 600000).toISOString())},launchWhenClosed:false,wakeComputer:false})`);
    // Different bytes, but still a valid MP4 (a harmless trailing byte).
    fs.writeFileSync(path.join(autoInput, 'agendada.mp4'), Buffer.concat([bytes, Buffer.from([0])]));
    await wait(async () => (await ui('window.laudaAPI.getQueue()')).items.length === 2, 'chegada preserva agendamento');
    queue = await ui('window.laudaAPI.getQueue()'); assert.ok(queue.schedule); assert.equal(queue.running, false);
    await ui('window.laudaAPI.cancelQueueSchedule()'); await ui('window.laudaAPI.startQueue()');
    await wait(async () => { const q = await ui('window.laudaAPI.getQueue()'); return q.items.length === 2 && q.items.every(i => ['done', 'error'].includes(i.status)) ? q : null; }, 'processamento real', 90000);
    queue = await ui('window.laudaAPI.getQueue()'); assert.ok(queue.items.every(i => i.status === 'done'), JSON.stringify(queue));
    assert.ok(queue.items.every(i => fs.existsSync(i.outputs['data.json'])));
    // Queue is now idle; a fresh arrival should start without an explicit command.
    fs.writeFileSync(path.join(autoInput, 'automatica.mp4'), Buffer.concat([bytes, Buffer.from([0, 0])]));
    await wait(async () => { const q = await ui('window.laudaAPI.getQueue()'); return q.items.length === 3 && q.items[2].status === 'done'; }, 'autoinício real', 90000);
    await ui(`window.laudaAPI.removeWatchFolder(${JSON.stringify(auto.rules[0].id)})`);
    assert.ok(fs.readFileSync(path.join(profile, 'logs', 'electron-main.log'), 'utf8').includes('Enfileirado'));
    return { status: 'aprovado', uiAndProject: true, chunksAndStability: true, ignoredOldAfterRestart: true, noDuplicatesAfterQueueRemoval: true, pauseAndSchedulePreserved: true, autoStartRealBackend: true, windowsHandlesReleased: true, auditLog: true };
  } finally { await terminateTree(child); }
}
