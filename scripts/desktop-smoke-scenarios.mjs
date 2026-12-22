import { checkRun40 } from './desktop-smoke-run40.mjs';
import { checkRun46 } from './desktop-smoke-run46.mjs';
import { checkRun37 } from './desktop-smoke-run37.mjs';
import { checkRun38 } from './desktop-smoke-run38.mjs';
import { checkRun39 } from './desktop-smoke-run39.mjs';
import { checkRun41 } from './desktop-smoke-run41.mjs';
import { checkRun42 } from './desktop-smoke-run42.mjs';
import { checkRun43 } from './desktop-smoke-run43.mjs';
import { checkRun44 } from './desktop-smoke-run44.mjs';
import { checkRun45 } from './desktop-smoke-run45.mjs';
import { checkRun47 } from './desktop-smoke-run47.mjs';
import { checkRun51 } from './desktop-smoke-run51.mjs';
import { checkRun52 } from './desktop-smoke-run52.mjs';
import { checkRun53 } from './desktop-smoke-run53.mjs';
import { checkRun60 } from './desktop-smoke-run60.mjs';
import { checkRun61 } from './desktop-smoke-run61.mjs';
import { checkRun62 } from './desktop-smoke-run62.mjs';
import { checkRun63 } from './desktop-smoke-run63.mjs';
import { checkRun64 } from './desktop-smoke-run64.mjs';
import { checkRun65 } from './desktop-smoke-run65.mjs';
import { checkRun67 } from './desktop-smoke-run67.mjs';
import { checkRun69 } from './desktop-smoke-run69.mjs';
import { checkRun70 } from './desktop-smoke-run70.mjs';
import { checkRun71 } from './desktop-smoke-run71.mjs';
import { checkRun73 } from './desktop-smoke-run73.mjs';
import { checkRun74 } from './desktop-smoke-run74.mjs';
import { checkRun75 } from './desktop-smoke-run75.mjs';
import { checkRun76 } from './desktop-smoke-run76.mjs';
import { checkRun77 } from './desktop-smoke-run77.mjs';
import { checkRun59 } from './desktop-smoke-run59.mjs';

async function waitLazyPageReady(ui) {
  for (let i = 0; i < 100; i++) {
    if (await ui(`!document.querySelector('[data-testid="page-loading-fallback"]')`)) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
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
    await openSettingsTab(ui, 'Manutenção e Dados');
  } else {
    await ui(`[...document.querySelectorAll('aside nav button')].find(b => b.getAttribute('aria-label') === ${JSON.stringify(label === 'Log' ? 'Logs' : label)}).click()`);
    await waitLazyPageReady(ui);
  }
}
async function openSettingsTab(ui, label) {
  for (let i = 0; i < 100; i++) {
    if (await ui(`Boolean([...document.querySelectorAll('[role="tablist"][aria-label="Configurações"] button')].find(b => b.textContent === ${JSON.stringify(label)}))`)) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await ui(`[...document.querySelectorAll('[role="tablist"][aria-label="Configurações"] button')].find(b => b.textContent === ${JSON.stringify(label)}).click()`);
}
// Real renderer -> preload -> IPC -> supervisor -> Python pipeline, no models.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { terminateTree } from '../dist/electron/process-tree.js';
import { profileHash, resolveProfileUserDataDir } from '../dist/electron/profile-instance.js';
import { WindowsQueueScheduler, taskName } from '../dist/electron/windows-scheduler.js';
import { packageElectronApp } from './package-electron.mjs';
import { checkRun34 } from './desktop-smoke-run34.mjs';
import { checkRun35 } from './desktop-smoke-run35.mjs';
import { checkRun36 } from './desktop-smoke-run36.mjs';

// O Simples recolhe formatos menos usados: espera o seletor e abre a lista como a pessoa faria.
const OPEN_ALL_FORMATS = `(() => { const more = [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Mostrar mais ') && b.textContent.includes('formato')); if (more) { more.click(); return false; } const rows = [...document.querySelectorAll('section[aria-label="Escolher saídas do trabalho"] [data-output-row]')]; return rows.length === 13 && rows.every(row => !row.hidden); })()`;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = process.env.LAUDA_SMOKE_ROOT;
if (!temporary || path.dirname(path.resolve(temporary)) !== path.resolve(os.tmpdir()) || !path.basename(temporary).startsWith('lauda-smoke-')) {
  throw new Error('Execute npm run test:desktop para criar fixtures isoladas.');
}
const appData = path.join(temporary, 'app-data'); fs.mkdirSync(appData);
const userData = profile => resolveProfileUserDataDir(appData, profile);
const python = process.env.LAUDA_PYTHON || path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const electron = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const children = [], sockets = [];
const reliability = process.argv.includes('--run02');
const run03 = process.argv.includes('--run03');
const run04 = process.argv.includes('--run04');
const run05 = process.argv.includes('--run05');
const run06 = process.argv.includes('--run06');
const run09 = process.argv.includes('--run09');
const run10 = process.argv.includes('--run10');
const run11 = process.argv.includes('--run11');
const run12 = process.argv.includes('--run12');
const run13 = process.argv.includes('--run13');
const run14 = process.argv.includes('--run14');
const run15 = process.argv.includes('--run15');
const run16 = process.argv.includes('--run16');
const run17 = process.argv.includes('--run17');
const run18 = process.argv.includes('--run18');
const run19 = process.argv.includes('--run19');
const run21 = process.argv.includes('--run21');
const run22 = process.argv.includes('--run22');
const run23 = process.argv.includes('--run23');
const run24 = process.argv.includes('--run24');
const run25 = process.argv.includes('--run25');
const run28 = process.argv.includes('--run28');
const run27 = process.argv.includes('--run27') || run28;
const run30 = process.argv.includes('--run30');
const run31 = process.argv.includes('--run31');
const run32 = process.argv.includes('--run32');
const run33 = process.argv.includes('--run33');
const run34 = process.argv.includes('--run34');
const run35 = process.argv.includes('--run35');
const run37 = process.argv.includes('--run37');
const run36 = process.argv.includes('--run36');
const run38 = process.argv.includes('--run38');
const run39 = process.argv.includes('--run39');
const run41 = process.argv.includes('--run41');
const run42 = process.argv.includes('--run42');
const run52 = process.argv.includes('--run52');
let diagnosticServer;
const inspect = reliability || run03 || run04 || run18 || run22 || run24 || run34 || run35 || run36 || run38 || run39 || run41 || run52 || process.argv.includes('--run59') || process.argv.includes('--run60') || process.argv.includes('--run61') || process.argv.includes('--run62') || process.argv.includes('--run63') || process.argv.includes('--run64') || process.argv.includes('--run65') || process.argv.includes('--run67') || process.argv.includes('--run69') || process.argv.includes('--run70') || process.argv.includes('--run71') || process.argv.includes('--run73') || process.argv.includes('--run74') || process.argv.includes('--run75') || process.argv.includes('--run76') || process.argv.includes('--run77');
const deadline = Date.now() + (Number(process.env.LAUDA_SMOKE_DEADLINE_MS) || (process.argv.includes('--run53') ? 360000 : run10 && process.env.LAUDA_OLLAMA_TEST_MODEL ? 240000 : 120000));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label = '') {
  while (Date.now() < deadline) { const value = await fn(); if (value) return value; await sleep(100); }
  const detail = typeof label === 'function' ? label() : label;
  throw new Error(`Timeout de 120s do harness Electron/Python${detail ? ': ' + detail : '.'}`);
}
function launch(profile, extra = [], extraEnv = {}) {
  const profileUserData = userData(profile);
  fs.mkdirSync(profileUserData, { recursive: true });
  const useLinuxCiFlags = process.platform === 'linux' && (process.env.CI || process.env.LAUDA_TEST_NO_SANDBOX === '1');
  const env = {
    ...process.env,
    LAUDA_PYTHON: python,
    LAUDA_PROFILE_DIR: profile,
    LAUDA_TEST_APP_DATA: appData,
    LAUDA_TEST_HIDE: '1',
    LAUDA_OFFLINE: '1',
    HF_HUB_OFFLINE: '1',
    PYTHONUTF8: '1',
    ...(useLinuxCiFlags ? { ELECTRON_DISABLE_SANDBOX: '1' } : {}),
    ...extraEnv,
  };
  delete env.LAUDA_TEST_USER_DATA;
  env.LAUDA_MODELS_DIR = path.join(temporary, 'models');
  delete env.ELECTRON_RUN_AS_NODE;
  const linuxCiFlags = useLinuxCiFlags
    ? ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-gpu-sandbox', '--ozone-platform=x11']
    : [];
  const child = spawn(electron, [root, '--remote-debugging-port=0', `--user-data-dir=${profileUserData}`, ...linuxCiFlags, ...(inspect ? ['--inspect=0'] : []), ...extra], {cwd:root,env,windowsHide:true,detached:process.platform !== 'win32',stdio:['ignore','pipe','pipe']});
  child.stdout.resume();
  if (child.pid) process.send?.({type: 'group-start', pid: child.pid});
  child.once('exit', () => { if (process.connected) process.send?.({type: 'group-exit', pid: child.pid}); });
  child.on('error', error => { child.failure = error; });
  child.stderr.on('data', chunk => { child.logs = ((child.logs || '') + chunk).slice(-8000); child.inspector ||= child.logs.match(/Debugger listening on (ws:\/\/\S+)/)?.[1]; });
  children.push(child); return child;
}
const hasExited = proc => proc.exitCode !== null || proc.signalCode !== null;
async function connect(profile, child) {
  const checkAlive = () => { if (child.failure || hasExited(child)) throw new Error(String(child.failure || child.logs || child.signalCode || child.exitCode)); };
  const port = await until(() => {
    checkAlive();
    try { return Number(fs.readFileSync(path.join(userData(profile),'DevToolsActivePort'),'utf8').split('\n')[0]); } catch { return null; }
  }, () => `DevToolsActivePort (${child.logs || 'no stderr'})`);
  const target = await until(async () => {
    checkAlive();
    try { return (await (await fetch(`http://127.0.0.1:${port}/json`, {signal: AbortSignal.timeout(5000)})).json()).find(t => t.type === 'page' && t.url.startsWith('file:')); }
    catch { return null; }
  }, () => `CDP page target (${child.logs || 'no stderr'})`);
  const evaluate = await connectSocket(target.webSocketDebuggerUrl);
  await until(() => { checkAlive(); return evaluate('Boolean(window.laudaAPI && document.querySelector("button"))'); }, () => `laudaAPI ready (${child.logs || 'no stderr'})`);
  return evaluate;
}
async function connectSocket(url) {
  const socket = new WebSocket(url); sockets.push(socket);
  await new Promise((resolve,reject) => { socket.addEventListener('open',resolve,{once:true}); socket.addEventListener('error',reject,{once:true}); });
  let id = 0; const pending = new Map();
  socket.addEventListener('message', event => { const value = JSON.parse(event.data); if (value.id && pending.has(value.id)) { pending.get(value.id)(value); pending.delete(value.id); } });
  async function cdp(method, params = {}) {
    const key = ++id;
    const reply = new Promise(resolve => pending.set(key, resolve));
    socket.send(JSON.stringify({ id: key, method, params }));
    let timer;
    const response = await Promise.race([reply, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`CDP timeout: ${method}`)), 15000); })]).finally(() => clearTimeout(timer));
    if (response.error || response.result?.exceptionDetails) throw new Error(JSON.stringify(response));
    return response.result;
  }
  async function evaluate(expression) {
    const result = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return result.result.value;
  }
  evaluate.cdp = cdp;
  evaluate.close = () => socket.close();
  return evaluate;
}
try {
  const ffmpeg = execFileSync(python,['-c','from lauda.ffmpeg_tools import resolve_tools; print(resolve_tools().ffmpeg)'],{cwd:root,encoding:'utf8',windowsHide:true}).trim();
  const media = ['first.mp4','second.mp4'].map(name => path.join(temporary,name));
  execFileSync(ffmpeg,['-y','-v','error','-f','lavfi','-i','color=c=black:s=64x64:d=1','-c:v','mpeg4',media[0]],{windowsHide:true}); fs.copyFileSync(media[0],media[1]);
  const profile = path.join(temporary,'profile-a'), otherProfile = path.join(temporary,'profile-b');
  const gate = path.join(temporary, 'pause-gate'); fs.mkdirSync(gate);
  const a = await connect(profile,launch(profile, [], {
    PYTHONPATH: [path.join(root, 'tests/fixtures/desktop_smoke'), path.join(root, 'src')].join(path.delimiter),
    LAUDA_SMOKE_GATE: gate,
  }));
  const b = await connect(otherProfile,launch(otherProfile));
  await a(`window.laudaAPI.savePrefs({options:{processing_profile:'cpu_only',ollama_num_ctx:2048}})`);
  if ((await a('window.laudaAPI.getPrefs()')).options.processing_profile !== 'cpu_only') throw new Error('Preferências não persistiram.');
  const options = media.map(input_path => ({input_path,output_dir:path.join(temporary,'out'),model:'tiny',device:'cpu',compute_type:'int8',language:'auto',beam_size:1,temperature:0,diarize:false,summarize:false,auto_title:false,visual:false,subtitle_density:'equilibrada',write_vtt:true}));
  await a(`window.laudaAPI.enqueueJobs(${JSON.stringify(options)})`);
  if ((await b('window.laudaAPI.getQueue()')).items.length !== 0) throw new Error('Perfis compartilharam fila.');
  const rejected = await a(`window.laudaAPI.savePrefs({options:{ollama_timeout:-1}}).then(()=>false,()=>true)`);
  if (!rejected) throw new Error('IPC aceitou opções inválidas.');
  await a('window.laudaAPI.pauseQueue()');
  await until(() => a('document.querySelectorAll("li[data-queue-id]").length === 2'));
  const originalOrder = (await a('window.laudaAPI.getQueue()')).items.map(item => item.id);
  await a(`document.querySelectorAll('li[data-queue-id]')[1].dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',altKey:true,bubbles:true}))`);
  await until(async () => (await a('window.laudaAPI.getQueue()')).items[0].id === originalOrder[1]);
  await until(() => a(`document.querySelector('li[data-queue-id]')?.dataset.queueId === ${JSON.stringify(originalOrder[1])}`));
  await a(`document.querySelector('button[aria-label^="Descer "]').click()`);
  await until(async () => (await a('window.laudaAPI.getQueue()')).items[0].id === originalOrder[0]);
  const ids = (await a('window.laudaAPI.getQueue()')).items.map(item => item.id).reverse();
  await a(`window.laudaAPI.reorderQueue(${JSON.stringify(ids)})`);
  const schedule = {startsAt:new Date(Date.now()+3600000).toISOString(),launchWhenClosed:false,wakeComputer:false};
  await a(`window.laudaAPI.scheduleQueue(${JSON.stringify(schedule)})`);
  await a('window.laudaAPI.cancelQueueSchedule()');
  for (const [label,title] of [['Resultados','Resultados'],['Logs','Logs'],['Editor de vídeo','Editor de vídeo'],['Configurações','Configurações'],['Desempenho','Desempenho'],['Ajuda','Ajuda'],['Novo trabalho','Novo trabalho']]) {
    await a(`[...document.querySelectorAll('nav button')].find(button => button.getAttribute('aria-label') === ${JSON.stringify(label)}).click()`);
    await until(() => a(`document.querySelector('header h2')?.textContent === ${JSON.stringify(title)}`));
  }
  const duplicate = launch(profile,['--run-scheduled-queue=invalid-token']);
  await until(() => duplicate.exitCode !== null);
  const broken = { ...options[0], input_path:path.join(temporary,'missing.mp4') };
  await a(`window.laudaAPI.enqueueJobs([${JSON.stringify(broken)}])`);
  const beforeStart = await a('window.laudaAPI.getQueue()');
  const errorId = beforeStart.items.find(item => item.options.input_path === broken.input_path).id;
  await a(`window.laudaAPI.reorderQueue(${JSON.stringify([errorId,...beforeStart.items.filter(item => item.id !== errorId).map(item => item.id)])})`);
  const startsAt = new Date(Date.now() + 2000).toISOString();
  const scheduled = await a(`window.laudaAPI.scheduleQueue({startsAt:${JSON.stringify(startsAt)},launchWhenClosed:false,wakeComputer:false})`);
  if (!scheduled.schedule?.id || scheduled.activeId || scheduled.running) throw new Error('Agendamento não aguardou o horário.');
  await until(() => fs.existsSync(path.join(gate, 'entered.jsonl')) && fs.existsSync(path.join(gate, 'pulse')));
  const entered = JSON.parse(fs.readFileSync(path.join(gate, 'entered.jsonl'), 'utf8').trim());
  if (entered.at < Date.parse(startsAt)) throw new Error('Worker iniciou antes do horário agendado.');
  await until(async () => (await a('window.laudaAPI.getQueue()')).items.find(item => item.id === errorId)?.status === 'error');
  await a(`[...document.querySelectorAll('button')].find(button => button.textContent === 'Pausar fila').click()`);
  const paused = await until(async () => {
    const value = await a('window.laudaAPI.getQueue()');
    return value.paused && value.items.find(item => item.id === value.activeId)?.status === 'paused' ? value : null;
  });
  const pulse = fs.statSync(path.join(gate, 'pulse')).size;
  fs.writeFileSync(path.join(gate, 'release'), 'ok');
  await sleep(400);
  if (fs.statSync(path.join(gate, 'pulse')).size !== pulse || (await a('window.laudaAPI.getQueue()')).activeId !== paused.activeId) {
    throw new Error('Worker avançou apesar da pausa confirmada.');
  }
  // Releasing the gate while suspended must not let ffprobe or the next job run.
  try { process.kill(entered.pid, 0); } catch { throw new Error('Pausa encerrou o worker em vez de suspendê-lo.'); }
  await until(() => a(`[...document.querySelectorAll('button')].some(button => button.textContent === 'Retomar fila' && !button.disabled)`));
  await a(`[...document.querySelectorAll('button')].find(button => button.textContent === 'Retomar fila').click()`);
  const state = await until(async () => { const state = await a('window.laudaAPI.getQueue()'); return !state.running && !state.activeId ? state : null; });
  if (state.items.filter(item => item.status === 'done').length !== 2 || state.items.find(item => item.id === errorId)?.status !== 'error') throw new Error(JSON.stringify(state));
  if (fs.readFileSync(path.join(gate, 'entered.jsonl'), 'utf8').trim().split('\n').length !== 1) throw new Error('Retomada reiniciou o worker.');
  for (const item of state.items.filter(item => item.status === 'done')) if (!item.outputs?.['data.json'] || !fs.existsSync(item.outputs['data.json'])) throw new Error('JSON ausente.');
  if (run11) await a(`window.laudaAPI.savePrefs({ollama_think:'medium',options:{ollama_allow_fallback:false,ollama_num_ctx:4096}})`);
  const profileChild = children[0]; await terminateTree(profileChild); await until(() => hasExited(profileChild), 'encerrar profileChild');
  fs.rmSync(path.join(userData(profile),'DevToolsActivePort'),{force:true});
  const reopenedChild = launch(profile);
  const reopened = await connect(profile,reopenedChild);
  if ((await reopened('window.laudaAPI.getQueue()')).items.filter(item => item.status === 'done').length !== 2 || (await reopened('window.laudaAPI.getPrefs()')).options.processing_profile !== 'cpu_only') throw new Error('Reabertura perdeu estado confirmado.');
  if (duplicate.exitCode !== 0) throw new Error('Instância duplicada terminou com erro.');
  const report = {status:'aprovado',scope:'IPC Electron/Python com vídeo sintético sem áudio; pausa com gate no ffprobe; sem inferência/homologação AMD',completed:2,isolatedErrors:1,profiles:2,invalidPayloadRejected:rejected,duplicateExit:duplicate.exitCode,reopened:true,pages:9,keyboardReorder:true,buttonReorder:true,scheduledStart:true,workerSuspended:true,resumedSameWorker:true};
  if (run34) report.run34 = await checkRun34({ temporary, media, launch, connect, connectSocket, terminateTree, until });
  if (run35) report.run35 = await checkRun35({ temporary, media, launch, connect, connectSocket, terminateTree, until });
  if (run37) report.run37 = await checkRun37({ temporary, media, launch, connect, terminateTree, until });
  if (run36) report.run36 = await checkRun36({ temporary, media, launch, connect, connectSocket, terminateTree, until, userData });
  if (run38) report.run38 = await checkRun38({ temporary, launch, connect, connectSocket, terminateTree, until });
  if (process.argv.includes('--run40')) report.run40 = await checkRun40({ temporary, launch, connect, terminateTree, until, python });
  if (process.argv.includes('--run46')) report.run46 = await checkRun46({ temporary, launch, connect, terminateTree, until, python });
  if (run39) report.run39 = await checkRun39({ temporary, launch, connect, connectSocket, terminateTree, until });
  if (run41) report.run41 = await checkRun41({ temporary, launch, connect, connectSocket, terminateTree, until });
  if (run42) report.run42 = await checkRun42({ temporary, launch, connect, terminateTree, until });
if (process.argv.includes('--run43')) report.run43 = await checkRun43({ temporary, launch, connect, terminateTree, until });
if (process.argv.includes('--run44')) report.run44 = await checkRun44({ temporary, launch, connect, terminateTree, until });
if (process.argv.includes('--run45')) report.run45 = await checkRun45({ temporary, launch, connect, terminateTree, until });
if (process.argv.includes('--run47')) report.run47 = await checkRun47({ temporary, media, launch, connect, terminateTree });
if (process.argv.includes('--run51')) report.run51 = await checkRun51({ temporary, launch, connect, terminateTree, python });
if (run52) report.run52 = await checkRun52({ temporary, launch, connect, connectSocket, terminateTree, until });
if (process.argv.includes('--run53')) report.run53 = await checkRun53({ temporary, launch, connect, terminateTree, until, python });
if (process.argv.includes('--run60')) report.run60 = await checkRun60({ temporary, media, launch, connect, connectSocket, terminateTree, until, userData });
if (process.argv.includes('--run61')) report.run61 = await checkRun61({ temporary, media, launch, connect, connectSocket, terminateTree, until });
if (process.argv.includes('--run62')) report.run62 = await checkRun62({ temporary, launch, connect, connectSocket, terminateTree, until, python });
if (process.argv.includes('--run63')) report.run63 = await checkRun63({ temporary, launch, connect, connectSocket, terminateTree, until, python });
if (process.argv.includes('--run64')) report.run64 = await checkRun64({ temporary, launch, connect, connectSocket, terminateTree, until });
if (process.argv.includes('--run65')) report.run65 = await checkRun65({ temporary, launch, connect, connectSocket, terminateTree, until });
if (process.argv.includes('--run67')) report.run67 = await checkRun67({ temporary, media, ffmpeg, launch, connect, connectSocket, terminateTree, until });
if (process.argv.includes('--run69')) report.run69 = await checkRun69({ temporary, media, launch, connect, connectSocket, terminateTree, until, userData });
if (process.argv.includes('--run70')) report.run70 = await checkRun70({ temporary, launch, connect, terminateTree, until, python, userData });
if (process.argv.includes('--run71')) report.run71 = await checkRun71({ temporary, launch, connect, terminateTree, until, python });
if (process.argv.includes('--run73')) report.run73 = await checkRun73({ temporary, media, launch, connect, terminateTree, until, userData });
if (process.argv.includes('--run74')) report.run74 = await checkRun74({ temporary, ffmpeg, launch, connect, terminateTree, python });
if (process.argv.includes('--run75')) report.run75 = await checkRun75({ temporary, launch, connect, connectSocket, until });
if (process.argv.includes('--run76')) report.run76 = await checkRun76({ temporary, media, launch, connect, terminateTree, until });
if (process.argv.includes('--run77')) report.run77 = await checkRun77({ temporary, ffmpeg, launch, connect, connectSocket, terminateTree, until });
if (process.argv.includes('--run59')) report.run59 = await checkRun59({ temporary, launch, connect, connectSocket, terminateTree, until });
  if (run16) {
    if (!process.env.LAUDA_CPU_TEST_MODEL || !process.env.LAUDA_CPU_TEST_MEDIA || !process.env.LAUDA_OLLAMA_TEST_MODEL) throw new Error('RUN-16 exige pesos ASR, fala e Ollama locais explícitos.');
    const model = path.resolve(process.env.LAUDA_CPU_TEST_MODEL);
    const speech = path.resolve(process.env.LAUDA_CPU_TEST_MEDIA);
    const originalHash = createHash('sha256').update(fs.readFileSync(speech)).digest('hex');
    const inputs = ['run16-first.wav','run16-second.wav'].map(name => {
      const target = path.join(temporary,name); fs.copyFileSync(speech,target); return target;
    });
    const host = process.env.LAUDA_OLLAMA_TEST_HOST || 'http://127.0.0.1:11434';
    await reopened('window.laudaAPI.savePrefs('+JSON.stringify({ollama_model:process.env.LAUDA_OLLAMA_TEST_MODEL,ollama_think:'off',options:{processing_profile:'auto',device:'cpu',ollama_device:'auto',ollama_allow_fallback:false,ollama_unload:true,ollama_num_ctx:2048,cpu_threads:4,ollama_timeout:120,ollama_title_timeout:60,ollama_host:host}})+')');
    const jobs = inputs.map(input_path => ({...options[0],input_path,model,language:'en',processing_profile:'auto',device:'cpu',summarize:true,auto_title:true}));
    await reopened('window.laudaAPI.enqueueJobs('+JSON.stringify(jobs)+')');
    const captured = (await reopened('window.laudaAPI.getQueue()')).items.filter(item=>item.status==='pending');
    if (captured.length !== 2 || captured.some(item=>item.options.device !== 'cpu' || item.options.processing_profile !== 'auto' || item.options.ollama_device !== 'auto' || item.options.ollama_model !== process.env.LAUDA_OLLAMA_TEST_MODEL)) throw new Error('Políticas ASR/Ollama não são independentes.');
    await reopened('window.laudaAPI.startQueue()');
    const done = await until(async () => {
      const queue = await reopened('window.laudaAPI.getQueue()');
      return !queue.running && !queue.activeId ? queue.items.filter(item=>captured.some(c=>c.id===item.id)) : null;
    }, 'RUN-16 duas entradas reais');
    if (done.length !== 2 || new Set(done.map(item=>item.outputs?.['data.json'])).size !== 2) throw new Error('Fila duplicou/perdeu resultados.');
    const results = done.map(item=>{
      if (item.status !== 'done') throw new Error(JSON.stringify(item));
      const data = JSON.parse(fs.readFileSync(item.outputs['data.json'],'utf8'));
      if (!data.text.trim() || !data.summary.available || data.partial_failures.length || data.processing.device !== 'cpu') throw new Error('ASR/resumo incompletos: '+JSON.stringify(data.partial_failures));
      const calls = [...data.summary.runtime.calls,...data.processing.title_runtime.calls];
      if (calls.length < 2 || calls.some(call=>call.device !== (process.env.LAUDA_OLLAMA_EXPECT_DEVICE || 'gpu') || !call.generation_completed || !call.unload?.requested)) throw new Error('Inferência/descarga Ollama não confirmada.');
      for (const key of ['report.txt','transcript.txt','data.json','srt','vtt','zip']) if (!fs.statSync(item.outputs[key]).size) throw new Error('Formato ausente: '+key);
      if (!data.segments.length || data.segments.some(seg=>!(seg.start >= 0 && seg.end > seg.start && seg.end <= data.probe.duration))) throw new Error('Tempos ASR inválidos.');
      return {id:item.id,asr:data.processing.device,ollama:calls.map(call=>call.device),options:data.processing.effective_options,stages:data.processing.stages};
    });
    const loaded = await (await fetch(host+'/api/ps',{signal:AbortSignal.timeout(5000)})).json();
    if (!Array.isArray(loaded.models) || loaded.models.some(item=>item.name===process.env.LAUDA_OLLAMA_TEST_MODEL)) throw new Error('Modelo Ollama retido após segundo job.');
    if (createHash('sha256').update(fs.readFileSync(speech)).digest('hex') !== originalHash) throw new Error('Mídia original alterada.');
    report.run16 = {status:'aprovado',completed:done.length,asrCpuExplicit:true,ollamaAutomatic:true,modelAbsentAfterQueue:true,sourcePreserved:true,results,scope:'Fila Electron/preload/IPC/Python real; ASR CPU + Ollama GPU. Fabricante/backend correlacionados separadamente por logs no ensaio Python.'};
  }
  if (run17) {
    if (!process.env.LAUDA_CPU_TEST_MODEL || !process.env.LAUDA_CPU_TEST_MEDIA || !process.env.LAUDA_OLLAMA_TEST_MODEL) {
      throw new Error('RUN-17 exige pesos ASR, fala e Ollama locais explícitos.');
    }
    const model = path.resolve(process.env.LAUDA_CPU_TEST_MODEL);
    const speech = path.resolve(process.env.LAUDA_CPU_TEST_MEDIA);
    const originalHash = createHash('sha256').update(fs.readFileSync(speech)).digest('hex');
    const audio = path.join(temporary, 'run17-audio.wav');
    fs.copyFileSync(speech, audio);
    const video = path.join(temporary, 'run17-video.mp4');
    execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=10', '-i', audio, '-shortest', '-c:v', 'mpeg4', '-c:a', 'aac', video], { windowsHide: true, timeout: 30000 });
    const noOllamaAudio = path.join(temporary, 'run17-no-ollama.wav');
    fs.copyFileSync(speech, noOllamaAudio);
    const cancelAudio = path.join(temporary, 'run17-cancel.wav');
    fs.copyFileSync(speech, cancelAudio);
    const host = process.env.LAUDA_OLLAMA_TEST_HOST || 'http://127.0.0.1:11434';
    await reopened('window.laudaAPI.savePrefs(' + JSON.stringify({
      ollama_model: process.env.LAUDA_OLLAMA_TEST_MODEL,
      ollama_think: 'off',
      options: {
        processing_profile: 'cpu_only',
        device: 'cpu',
        ollama_device: 'cpu',
        ollama_allow_fallback: false,
        ollama_unload: true,
        ollama_num_ctx: 2048,
        cpu_threads: 4,
        ollama_timeout: 120,
        ollama_title_timeout: 60,
        ollama_host: host,
      },
    }) + ')');
    const cpuJobs = [audio, video].map(input_path => ({
      ...options[0],
      input_path,
      model,
      language: 'en',
      processing_profile: 'cpu_only',
      device: 'cpu',
      ollama_device: 'cpu',
      summarize: true,
      auto_title: true,
      move_original: false,
    }));
    await reopened('window.laudaAPI.enqueueJobs(' + JSON.stringify(cpuJobs) + ')');
    const pendingCpu = (await reopened('window.laudaAPI.getQueue()')).items.filter(item => item.status === 'pending');
    if (pendingCpu.length !== 2) throw new Error('RUN-17 não enfileirou os dois arquivos CPU.');
    await reopened('window.laudaAPI.startQueue()');
    await until(async () => {
      const q = await reopened('window.laudaAPI.getQueue()');
      return q.running && q.activeId === pendingCpu[0].id ? q : null;
    }, 'RUN-17 início fila CPU');
    await reopened('window.laudaAPI.pauseQueue()');
    await until(async () => (await reopened('window.laudaAPI.getQueue()')).paused, 'RUN-17 pausa durante fila CPU');
    await reopened('window.laudaAPI.startQueue()');
    const doneCpu = await until(async () => {
      const q = await reopened('window.laudaAPI.getQueue()');
      return !q.running && !q.activeId ? q.items.filter(item => pendingCpu.some(c => c.id === item.id)) : null;
    }, 'RUN-17 conclusão fila CPU');
    const cpuResults = doneCpu.map(item => {
      if (item.status !== 'done') throw new Error(JSON.stringify(item));
      const data = JSON.parse(fs.readFileSync(item.outputs['data.json'], 'utf8'));
      if (!data.text.trim() || !data.summary.available || data.partial_failures.length || data.processing.device !== 'cpu') {
        throw new Error('RUN-17 fila CPU incompleta: ' + JSON.stringify(data.partial_failures));
      }
      const calls = [...data.summary.runtime.calls, ...data.processing.title_runtime.calls];
      if (calls.length < 2 || calls.some(c => c.device !== 'cpu' || c.cpu_policy !== 'confirmada' || !c.generation_completed)) {
        throw new Error('RUN-17 política CPU não confirmada em resumo/título.');
      }
      for (const key of ['report.txt', 'transcript.txt', 'data.json', 'srt', 'vtt', 'zip']) {
        if (!fs.statSync(item.outputs[key]).size) throw new Error('Formato ausente em RUN-17: ' + key);
      }
      return { id: item.id, asr: data.processing.device, ollama: calls.map(c => c.device), stages: data.processing.stages };
    });

    const noOllamaJob = {
      ...options[0],
      input_path: noOllamaAudio,
      model,
      language: 'en',
      processing_profile: 'cpu_only',
      device: 'cpu',
      summarize: false,
      auto_title: false,
      ollama_host: 'http://127.0.0.1:9',
      move_original: false,
    };
    await reopened('window.laudaAPI.enqueueJobs(' + JSON.stringify([noOllamaJob]) + ')');
    const noOllamaId = (await reopened('window.laudaAPI.getQueue()')).items.find(item => item.status === 'pending')?.id;
    await reopened('window.laudaAPI.startQueue()');
    const doneNoOllama = await until(async () => {
      const q = await reopened('window.laudaAPI.getQueue()');
      return !q.running && !q.activeId ? q.items.find(item => item.id === noOllamaId) : null;
    }, 'RUN-17 sem Ollama');
    if (doneNoOllama?.status !== 'done') throw new Error(JSON.stringify(doneNoOllama));
    const noOllamaData = JSON.parse(fs.readFileSync(doneNoOllama.outputs['data.json'], 'utf8'));
    if (!noOllamaData.text.trim() || noOllamaData.summary.available || noOllamaData.partial_failures.length) {
      throw new Error('RUN-17 conclusão sem Ollama falhou: ' + JSON.stringify(noOllamaData.partial_failures));
    }

    const cancelJob = {
      ...options[0],
      input_path: cancelAudio,
      model,
      language: 'en',
      processing_profile: 'cpu_only',
      device: 'cpu',
      summarize: true,
      auto_title: true,
      move_original: false,
    };
    await reopened('window.laudaAPI.enqueueJobs(' + JSON.stringify([cancelJob]) + ')');
    const cancelId = (await reopened('window.laudaAPI.getQueue()')).items.find(item => item.status === 'pending')?.id;
    await reopened('window.laudaAPI.startQueue()');
    await until(async () => {
      const q = await reopened('window.laudaAPI.getQueue()');
      return q.running && q.activeId === cancelId ? q : null;
    }, 'RUN-17 início cancelamento');
    await reopened('window.laudaAPI.cancelJob()');
    const cancelled = await until(async () => {
      const q = await reopened('window.laudaAPI.getQueue()');
      return !q.running && !q.activeId ? q.items.find(item => item.id === cancelId) : null;
    }, 'RUN-17 após cancelamento');
    if (cancelled?.status !== 'cancelled') throw new Error('RUN-17 cancelamento não confirmou estado cancelled.');
    if (createHash('sha256').update(fs.readFileSync(speech)).digest('hex') !== originalHash) {
      throw new Error('RUN-17 alterou mídia original.');
    }
    report.run17 = {
      status: 'aprovado',
      cpuAsrCpuOllamaFiles: cpuResults.length,
      pauseResumed: true,
      noOllamaCompleted: true,
      cancelledCleanly: true,
      offline: true,
      sourcePreserved: true,
      cpuResults,
      scope: 'Matriz Electron/preload/IPC/Python offline: 2 arquivos CPU ASR + CPU Ollama (resumo+título), Ollama ausente sem resumo/título e cancelamento.',
    };
  }

  if (run15) {
    let vram = 50;
    let installed = true;
    diagnosticServer = createServer((req, res) => {
      const name = installed ? 'chosen:1' : 'other:1';
      const payload = req.url === '/api/version' ? {version:'run15-fixture'}
        : req.url === '/api/tags' ? {models:[{name}]}
        : req.url === '/api/ps' ? {models:[{name,size:100,size_vram:vram,context_length:2048,details:{quantization_level:'Q4_K_M'}}]}
        : {details:{quantization_level:'Q4_K_M'},model_info:{'fixture.context_length':4096}};
      res.writeHead(200, {'Content-Type':'application/json'}); res.end(JSON.stringify(payload));
    });
    await new Promise(resolve => diagnosticServer.listen(0, '127.0.0.1', resolve));
    await reopened(`window.laudaAPI.savePrefs({options:{ollama_host:'http://127.0.0.1:${diagnosticServer.address().port}',ollama_model:'chosen:1',ollama_allow_fallback:false}})`);
    await reopened(`[...document.querySelectorAll('nav button')].find(button => button.textContent === 'Configurações').click()`);
    await openSettingsTab(reopened, 'Resumo e IA (Ollama)');
    const states = [];
    for (const [bytes, expected] of [[50,'misto'],[0,'cpu'],[100,'gpu'],[null,'desconhecido']]) {
      vram = bytes;
      await reopened(`[...document.querySelectorAll('button')].find(button => button.textContent === 'Verificar').click()`);
      await until(() => reopened(`document.querySelector('[aria-label="Diagnóstico Ollama"]')?.textContent.includes('chosen:1 · ${expected} · VRAM')`), `RUN-15 alocação ${expected}`);
      const text = await reopened(`document.querySelector('[aria-label="Diagnóstico Ollama"]').textContent`);
      if (!text.includes('Inferência nesta consulta: não testada') || !text.includes('fabricante: não verificável') || !text.includes('contexto: 2048')) throw new Error('RUN-15 confunde alocação, fabricante ou inferência.');
      states.push(expected);
    }
    installed = false;
    await reopened(`[...document.querySelectorAll('button')].find(button => button.textContent === 'Verificar').click()`);
    await until(() => reopened(`document.querySelector('[aria-label="Estado do modelo preferido"]')?.textContent.includes('não instalado')`), 'RUN-15 preferido ausente');
    await new Promise(resolve => diagnosticServer.close(resolve)); diagnosticServer = null;
    const missing = await reopened('window.laudaAPI.listOllamaModels()');
    if (missing.available || missing.diagnosis.selected_models[0].state !== 'não verificável') throw new Error('RUN-15 servidor ausente parece apto.');
    report.run15 = {allocationStates:states,unrelatedModelNotReady:true,serverAbsentUnknown:true,inferenceNotClaimed:true,scope:'HTTP sintético pelo renderer/preload/IPC/Python; inferência real registrada separadamente.'};
  }
  if (run13) {
    await openSection(reopened, 'Desempenho');
    await reopened(`[...document.querySelectorAll('summary')].find(s => s.textContent === 'Ajuste fino do motor').click()`);
    const label = 'Janelas ASR para retomada (0 = contínuo)';
    await until(() => reopened(`Boolean(document.querySelector('[aria-label=${JSON.stringify(label)}]'))`));
    await reopened(`(() => { const input = document.querySelector('[aria-label=${JSON.stringify(label)}]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'30'); input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    await reopened(`[...document.querySelectorAll('button')].find(button => button.textContent === 'Salvar limites').click()`);
    await until(async () => (await reopened('window.laudaAPI.getPrefs()')).options.asr_chunk_seconds === 30);
    if (!await reopened(`window.laudaAPI.savePrefs({options:{asr_chunk_seconds:15}}).then(()=>false,()=>true)`)) throw new Error('IPC aceitou janela menor que 30s.');
    await reopened(`window.laudaAPI.enqueueJobs([${JSON.stringify(options[0])}])`);
    const pending = (await reopened('window.laudaAPI.getQueue()')).items.find(item => item.status === 'pending');
    if (pending?.options.asr_chunk_seconds !== 30) throw new Error('Fila perdeu janela salva.');
    await reopened('window.laudaAPI.savePrefs({options:{asr_chunk_seconds:60}})');
    await terminateTree(reopenedChild); await until(() => hasExited(reopenedChild));
    fs.rmSync(path.join(userData(profile),'DevToolsActivePort'),{force:true});
    const windowed = await connect(profile,launch(profile));
    if ((await windowed('window.laudaAPI.getPrefs()')).options.asr_chunk_seconds !== 60) throw new Error('Reabertura perdeu preferência.');
    if ((await windowed('window.laudaAPI.getQueue()')).items.find(item => item.id === pending.id)?.options.asr_chunk_seconds !== 30) throw new Error('Reabertura alterou janela capturada.');
    await windowed('window.laudaAPI.startQueue()');
    const done = await until(async () => {
      const queue = await windowed('window.laudaAPI.getQueue()');
      return !queue.running && !queue.activeId ? queue.items.find(item => item.id === pending.id) : null;
    });
    if (done.status !== 'done') throw new Error(JSON.stringify(done));
    const data = JSON.parse(fs.readFileSync(done.outputs['data.json'],'utf8'));
    if (data.processing.effective_options.asr_chunk_seconds !== 30) throw new Error('Worker perdeu janela capturada.');
    report.run13 = {rendererSaved:true,invalidWindowRejected:true,reopened:true,jobOptionsPreserved:true,workerOptionsRecorded:true,scope:'Contrato Electron/Python com vídeo sem áudio; inferência e retomada reais em test_incremental_asr_real.py.'};
  }
  if (run14) {
    if (!process.env.LAUDA_CPU_TEST_MODEL || !process.env.LAUDA_CPU_TEST_MEDIA || !process.env.LAUDA_OLLAMA_TEST_MODEL) throw new Error('RUN-14 exige pesos ASR, fala e Ollama locais explícitos.');
    const speech = path.join(temporary, 'run14-15min.wav');
    execFileSync(ffmpeg, ['-y','-v','error','-stream_loop','-1','-i',path.resolve(process.env.LAUDA_CPU_TEST_MEDIA),'-t','900','-ac','1','-ar','16000',speech], {windowsHide:true,timeout:30000});
    const originalHash = createHash('sha256').update(fs.readFileSync(speech)).digest('hex');
    const settings = {...options[0],input_path:speech,model:path.resolve(process.env.LAUDA_CPU_TEST_MODEL),
      language:'en',beam_size:1,asr_chunk_seconds:30,processing_profile:'cpu_only',cpu_threads:2,
      summarize:true,auto_title:false,ollama_model:process.env.LAUDA_OLLAMA_TEST_MODEL,
      ollama_host:process.env.LAUDA_OLLAMA_TEST_HOST || 'http://127.0.0.1:11434',
      ollama_num_ctx:1024,ollama_timeout:1,ollama_allow_fallback:false};
    const queued = await reopened(`window.laudaAPI.enqueueJobs(${JSON.stringify([settings,{...options[0],summarize:false,auto_title:false}])})`);
    const active = queued.items.find(item => item.options.input_path === speech);
    const next = queued.items.find(item => item.status === 'pending' && item.id !== active.id);
    await reopened('window.laudaAPI.startQueue()');
    await until(async () => {
      const item = (await reopened('window.laudaAPI.getQueue()')).items.find(item => item.id === active.id);
      return item?.stage === 'asr' && item.fraction >= 0.3 && item.fraction < 0.7;
    }, 'RUN-14 progresso ASR real');
    const pauseStarted = Date.now();
    await reopened(`[...document.querySelectorAll('button')].find(button => button.textContent === 'Pausar fila').click()`);
    await until(async () => (await reopened('window.laudaAPI.getQueue()')).items.find(item => item.id === active.id)?.status === 'paused');
    const pauseMs = Date.now() - pauseStarted;
    const snapshotFiles = fs.readdirSync(path.join(profile,'checkpoints'),{recursive:true}).filter(name => name.endsWith('asr-windows.json'));
    if (snapshotFiles.length !== 1) throw new Error('RUN-14 não encontrou snapshot único.');
    const snapshotPath = path.join(profile,'checkpoints',snapshotFiles[0]);
    const frozen = fs.readFileSync(snapshotPath,'utf8');
    const committed = JSON.parse(frozen).windows.length;
    if (committed < 1 || committed >= 30) throw new Error('RUN-14 sem progresso parcial confirmado.');
    await sleep(500);
    if (fs.readFileSync(snapshotPath,'utf8') !== frozen) throw new Error('ASR gravou enquanto pausado.');
    const resumeStarted = Date.now();
    await reopened(`[...document.querySelectorAll('button')].find(button => button.textContent === 'Retomar fila').click()`);
    await until(async () => (await reopened('window.laudaAPI.getQueue()')).items.find(item => item.id === active.id)?.status === 'running');
    const resumeMs = Date.now() - resumeStarted;
    await reopened('window.laudaAPI.pauseQueue()');
    await until(async () => (await reopened('window.laudaAPI.getQueue()')).items.find(item => item.id === active.id)?.status === 'paused');
    const cancelStarted = Date.now();
    await reopened('window.laudaAPI.cancelJob()');
    await until(async () => {
      const queue = await reopened('window.laudaAPI.getQueue()');
      return !queue.activeId && queue.items.find(item => item.id === active.id)?.status === 'cancelled';
    });
    const cancelMs = Date.now() - cancelStarted;
    const savedWindows = JSON.parse(fs.readFileSync(snapshotPath,'utf8')).windows.length;
    if (Math.max(pauseMs,resumeMs,cancelMs) >= 5000) throw new Error('RUN-14 controle excedeu limite prévio de 5s.');
    await terminateTree(reopenedChild); await until(() => hasExited(reopenedChild));
    fs.rmSync(path.join(userData(profile),'DevToolsActivePort'),{force:true});
    const afterRestart = await connect(profile,launch(profile));
    const restored = await afterRestart('window.laudaAPI.getQueue()');
    if (!restored.paused || restored.items.find(item => item.id === next.id)?.status !== 'pending' || !fs.existsSync(snapshotPath)) throw new Error('RUN-14 perdeu fila/checkpoint no reinício.');
    const retry = await afterRestart(`window.laudaAPI.enqueueJobs([${JSON.stringify(settings)}])`);
    const retryId = retry.items.find(item => item.status === 'pending' && item.options.input_path === speech).id;
    await afterRestart(`window.laudaAPI.reorderQueue(${JSON.stringify([retryId,next.id])})`);
    await afterRestart(`window.run14Events=[]; window.laudaAPI.onQueueChanged(queue => {const item=queue.items.find(item=>item.id===${JSON.stringify(retryId)}); if(item) window.run14Events.push({stage:item.stage,message:item.message});});`);
    await afterRestart('window.laudaAPI.startQueue()');
    const finished = await until(async () => {const queue=await afterRestart('window.laudaAPI.getQueue()'); return !queue.running && !queue.activeId ? queue : null;}, 'RUN-14 conclusão após reinício');
    const done = finished.items.find(item => item.id === retryId);
    if (done?.status !== 'done' || finished.items.find(item => item.id === next.id)?.status !== 'done') throw new Error(JSON.stringify(finished));
    const recovered = await afterRestart('window.run14Events.filter(event=>event.message.endsWith("recuperada")).length');
    if (recovered < savedWindows) throw new Error(`RUN-14 só recuperou ${recovered}/${savedWindows} janelas.`);
    const result = JSON.parse(fs.readFileSync(done.outputs['data.json'],'utf8'));
    if (!result.text || result.summary.available || !result.partial_failures.some(note => note.startsWith('Resumo:') && note.toLowerCase().includes('prazo'))) throw new Error('RUN-14 timeout real não preservou ASR/falha parcial.');
    for (const key of ['report.txt','transcript.txt','data.json','srt','vtt','zip']) if (!fs.statSync(done.outputs[key]).size) throw new Error(`RUN-14 artefato vazio: ${key}`);
    if (createHash('sha256').update(fs.readFileSync(speech)).digest('hex') !== originalHash) throw new Error('RUN-14 alterou original.');
    if (new Set(result.segments.map(segment=>segment.id)).size !== result.segments.length || result.segments.some(segment=>segment.start < 0 || segment.end > 900 || segment.end <= segment.start)) throw new Error('RUN-14 segmentos duplicados/tempos inválidos.');
    report.run14 = {pauseMs,resumeMs,cancelMs,controlLimitMs:5000,savedWindows,recovered,
      durationSeconds:900,restarted:true,nextJobCompleted:true,originalPreserved:true,
      timeoutPreservedAsr:true,formats:6,scope:'Inferência real CPU tiny/2 threads e timeout Ollama real; máquina de 32 GB, sem homologação de 8/16 GB.'};
  }
  if (run12) {
    // Synthetic saved ASR; every control, IPC, supervisor and HTTP request is real.
    let mode = 'hang', chats = 0;
    const connections = new Set();
    diagnosticServer = createServer((req,res) => {
      req.resume();
      const send = (value,code=200) => {res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
      if (req.url === '/api/chat') {
        chats++;
        if (mode === 'hang') return;
        if (mode === 'title-error') return send({error:'fixture title failed'},500);
        return send({model:'fixture:1',done:true,message:{content:JSON.stringify({resumo:'Resumo válido preservado.',titulo:'Projeto local'})}});
      }
      send(req.url === '/api/tags' ? {models:[{name:'fixture:1'}]} : req.url === '/api/ps' ? {models:[]} : {});
    });
    diagnosticServer.on('connection', socket => { connections.add(socket); socket.on('close',()=>connections.delete(socket)); });
    await new Promise(resolve => diagnosticServer.listen(0,'127.0.0.1',resolve));
    const host = `http://127.0.0.1:${diagnosticServer.address().port}`;
    const savedItems = state.items.filter(item => item.status === 'done');
    const originals = savedItems.map(item => createHash('sha256').update(fs.readFileSync(item.options.input_path)).digest('hex'));
    const text = 'A equipe decidiu revisar as legendas e preparar o manual do projeto local. '.repeat(4);
    for (const item of savedItems) {
      const file = item.outputs['data.json'], data = JSON.parse(fs.readFileSync(file,'utf8'));
      data.text = text; data.segments = [{id:0,start:0,end:2,text}]; data.partial_failures = [];
      data.summary = {available:true,summary:'Resumo anterior válido',runtime:{}};
      fs.writeFileSync(file,JSON.stringify(data));
    }
    await reopened('window.laudaAPI.savePrefs('+JSON.stringify({ollama_model:'fixture:1',ollama_think:'off',options:{ollama_host:host,ollama_allow_fallback:false,ollama_timeout:30,ollama_title_timeout:2,ollama_retries:2}})+')');
    const retryOptions = savedItems.map(item => ({...item.options,postprocess_from:item.outputs['data.json'],summarize:true,auto_title:false,move_original:false}));
    await reopened('window.laudaAPI.enqueueJobs('+JSON.stringify(retryOptions)+')');
    await reopened('window.laudaAPI.startQueue()');
    await until(()=>chats === 1,'RUN-12 inferência HTTP em andamento');
    await reopened(`[...document.querySelectorAll('button')].find(button => button.textContent === 'Pausar fila').click()`);
    const paused = await until(async()=>{const q=await reopened('window.laudaAPI.getQueue()');return q.paused && q.items.find(i=>i.id===q.activeId)?.message.includes('Ollama executa') ? q : null;},'RUN-12 pausa recusada no servidor');
    const cancelledId = paused.activeId;
    if (paused.items.find(item=>item.id===cancelledId).status !== 'running' || chats !== 1) throw new Error('Pausa duplicou ou suspendeu inferência remota.');
    await reopened('window.laudaAPI.startQueue()'); mode='valid';
    const cancelStarted=Date.now();
    await reopened('window.laudaAPI.cancelJob()');
    const after = await until(async()=>{const q=await reopened('window.laudaAPI.getQueue()');return !q.running&&!q.activeId?q:null;},'RUN-12 cancelar e avançar');
    const cancelled=after.items.find(item=>item.id===cancelledId);
    if (cancelled.status !== 'cancelled' || !cancelled.message.includes('não confirmada') || !cancelled.outputs?.['data.json'] || chats !== 2) throw new Error('Cancelamento perdeu aviso/ASR ou duplicou inferência: '+JSON.stringify(after));
    const cancelMs=Date.now()-cancelStarted;
    // The following job includes startup and metadata; allow 8s for this complete sequence.
    if (cancelMs > 8000) throw new Error('Cancelamento/avanço demorou '+cancelMs+'ms.');
    const successful=after.items.filter(item=>item.options.postprocess_from&&item.status==='done').at(-1);
    const summary=JSON.parse(fs.readFileSync(successful.outputs['data.json'],'utf8')).summary;
    if (!summary.available || summary.summary !== 'Resumo válido preservado.') throw new Error('Próximo job não concluiu.');
    await reopened('window.laudaAPI.clearFinished()');
    await reopened('window.laudaAPI.enqueueJobs('+JSON.stringify([retryOptions[1]])+')');
    mode='valid'; await reopened('window.laudaAPI.startQueue()');
    const base=await until(async()=>{const q=await reopened('window.laudaAPI.getQueue()');return !q.running&&!q.activeId?q.items[0]:null;});
    mode='title-error';
    await until(()=>reopened(`!!document.querySelector('[data-queue-id="${base.id}"]')`));
    await reopened(`[...document.querySelector('[data-queue-id="${base.id}"]').querySelectorAll('button')].find(b=>b.textContent==='Repetir título').click()`);
    const failed=await until(async()=>{const q=await reopened('window.laudaAPI.getQueue()');return q.items.length===2&&!q.running&&!q.activeId?q.items.at(-1):null;},'RUN-12 repetir título');
    const data=JSON.parse(fs.readFileSync(failed.outputs['data.json'],'utf8'));
    if (failed.status!=='done'||!failed.message.includes('Concluído com avisos')||!data.summary.available||data.summary.summary!==summary.summary||data.text!==text) throw new Error('Falha do título perdeu resumo/ASR/aviso.');
    for (let i=0;i<savedItems.length;i++) if (createHash('sha256').update(fs.readFileSync(savedItems[i].options.input_path)).digest('hex')!==originals[i]) throw new Error('Repetição alterou original.');
    for (const connection of connections) connection.destroy();
    report.run12={cancelledWithRemoteWarning:true,earlyOutputsPreserved:true,pauseHonest:true,nextJobCompleted:true,noDuplicateInference:true,titleRetryFromRenderer:true,partialFailureVisible:true,summaryAndOriginalPreserved:true,cancelAndNextJobMs:cancelMs,scope:'ASR sintético salvo; falhas HTTP de fixture, sem homologação CPU/AMD'};
  }
  if (run11) {
    const real = !!(process.env.LAUDA_OLLAMA_TEST_MODEL && process.env.LAUDA_CPU_TEST_MODEL && process.env.LAUDA_CPU_TEST_MEDIA);
    const reserve = process.env.LAUDA_OLLAMA_TEST_MODEL || 'fixture:1';
    const preferred = 'lauda-run11-inexistente:fixture';
    await reopened(`[...document.querySelectorAll('nav button')].find(button => button.textContent === 'Configurações').click()`);
    await openSettingsTab(reopened, 'Resumo e IA (Ollama)');
    await reopened(`[...document.querySelectorAll('summary')].find(s => s.textContent.startsWith('Parâmetros avançados')).click()`);
    await until(() => reopened(`!!document.querySelector('[aria-label="Modelo preferido"]')`));
    const fields = {'Modelo preferido':preferred,'Modelo de reserva':reserve,'Contexto (tokens; 0 = automático)':'2048','Prazo total do resumo (s; 0 = automático)':'120','Prazo do título (s)':'60','Repetições por modelo (0 a 2)':'0'};
    for (const [label,value] of Object.entries(fields)) await reopened(`(() => {const input = document.querySelector('[aria-label=${JSON.stringify(label)}]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)}); input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await reopened(`(() => {const select = document.querySelector('[aria-label="Raciocínio do resumo"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'off'); select.dispatchEvent(new Event('change',{bubbles:true})); const toggle = [...document.querySelectorAll('label')].find(item => item.textContent.startsWith('Permitir troca para a reserva instalada')).control; if (!toggle.checked) toggle.click();})()`);
    await reopened(`[...document.querySelectorAll('button')].find(button => button.textContent === 'Salvar configurações').click()`);
    await until(async () => (await reopened('window.laudaAPI.getPrefs()')).ollama_model === preferred, 'RUN-11 salvar pela interface');
    const saved = await reopened('window.laudaAPI.getPrefs()');
    if (saved.options.ollama_num_ctx !== 2048 || saved.options.ollama_title_timeout !== 60 || saved.options.ollama_fallback_model !== reserve || !saved.options.ollama_allow_fallback) throw new Error('Controles RUN-11 não persistiram: '+JSON.stringify(saved));
    if (!await reopened('window.laudaAPI.savePrefs({options:{ollama_num_ctx:256}}).then(()=>false,()=>true)')) throw new Error('Contexto inválido aceito.');
    let inputs = [media[0]], asrModel = 'tiny';
    if (real) {
      asrModel = path.resolve(process.env.LAUDA_CPU_TEST_MODEL);
      const audio = path.join(temporary,'run11-audio.wav'); fs.copyFileSync(process.env.LAUDA_CPU_TEST_MEDIA,audio);
      const video = path.join(temporary,'run11-video.mp4');
      execFileSync(ffmpeg,['-y','-v','error','-f','lavfi','-i','color=c=black:s=64x64:r=10','-i',audio,'-shortest','-c:v','mpeg4','-c:a','aac',video],{windowsHide:true,timeout:30000});
      inputs = [audio,video];
      const diagnosis = await reopened('window.laudaAPI.listOllamaModels()');
      if (!diagnosis.models.includes(reserve) || !diagnosis.diagnosis.assessments.some(item => item.model === reserve && item.weights_bytes > 0)) throw new Error('Modelo real/avaliação de memória indisponível.');
      await reopened(`[...document.querySelectorAll('button')].find(button => button.textContent === 'Verificar').click()`);
      await until(() => reopened(`document.querySelector('[aria-label=${JSON.stringify('Memória do modelo '+reserve)}]')?.textContent.includes('estimativa')`), 'RUN-11 memória visível');
    }
    await openSection(reopened, 'Desempenho');
    await reopened(`[...document.querySelectorAll('summary')].find(s => s.textContent === 'Ajuste fino do motor').click()`);
    await reopened(`(() => {const input = document.querySelector('[aria-label="Threads por motor (0 = limite de CPU)"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'4'); input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await reopened(`[...document.querySelectorAll('button')].find(button => button.textContent === 'Salvar limites').click()`);
    await until(async () => (await reopened('window.laudaAPI.getPrefs()')).options.cpu_threads === 4, 'RUN-11 salvar threads');
    await reopened(`window.laudaAPI.enqueueJobs(${JSON.stringify(inputs.map(input_path => ({...options[0],input_path,model:asrModel,summarize:real,auto_title:real})))})`);
    const captured = (await reopened('window.laudaAPI.getQueue()')).items.filter(item => item.status === 'pending');
    await reopened('window.laudaAPI.savePrefs({options:{ollama_num_ctx:4096}})');
    await terminateTree(reopenedChild); await until(() => hasExited(reopenedChild));
    fs.rmSync(path.join(userData(profile),'DevToolsActivePort'),{force:true});
    const worker = await connect(profile,launch(profile));
    const queue = await worker('window.laudaAPI.getQueue()');
    if (captured.length !== inputs.length || captured.some(item => item.options.ollama_num_ctx !== 2048 || item.options.ollama_model !== preferred || item.options.ollama_think !== 'off') || queue.items.filter(item => captured.some(c => c.id === item.id)).some(item => item.options.ollama_num_ctx !== 2048)) throw new Error('Fila/reabertura alterou opções Ollama capturadas.');
    await worker('window.laudaAPI.startQueue()');
    const done = await until(async () => {const q = await worker('window.laudaAPI.getQueue()'); return !q.running && !q.activeId ? q.items.filter(item => captured.some(c => c.id === item.id)) : null;}, 'RUN-11 worker');
    const calls = [];
    if (new Set(done.map(item => item.outputs?.['data.json'])).size !== done.length) throw new Error('Jobs do ensaio compartilharam o mesmo JSON.');
    for (const item of done) {
      if (item.status !== 'done') throw new Error(JSON.stringify(item));
      const data = JSON.parse(fs.readFileSync(item.outputs['data.json'],'utf8'));
      if (data.processing.effective_options.input_path !== item.options.input_path) throw new Error('Resultado não corresponde à entrada do job.');
      if (data.processing.effective_options.ollama_num_ctx !== 2048 || data.processing.effective_options.ollama_model !== preferred) throw new Error('Worker perdeu opções Ollama.');
      if (real) {
        if (!data.text.trim() || !data.summary.available || data.partial_failures.length) throw new Error('Pipeline real incompleto: '+JSON.stringify({failures:data.partial_failures,text:data.text,options:data.processing.effective_options}));
        const evidence = [...data.summary.runtime.calls,...data.processing.title_runtime.calls];
        if (evidence.length < 2 || evidence.some(c => c.model !== reserve || c.device !== 'cpu' || !c.fallback || c.context_requested !== 2048 || c.think !== false || !c.generation_completed)) throw new Error('Evidência real não confirmou reserva/CPU/contexto/raciocínio.');
        calls.push(...evidence);
        for (const key of ['report.txt','transcript.txt','data.json','srt','vtt','zip']) if (!fs.statSync(item.outputs[key]).size) throw new Error('Formato ausente: '+key);
      }
    }
    report.run11 = {uiSettingsSaved:true,invalidContextRejected:true,capturedSettingsAfterRestart:true,workerSettingsRecorded:true,realPipeline:real,completed:done.length,calls};
  }
  if (run10) {
    await reopened(`window.laudaAPI.savePrefs({options:{processing_profile:'auto',device:'cuda',ollama_device:'auto',cpu_threads:2}})`);
    // App navigation is blocked in production; reopen to hydrate saved prefs.
    await terminateTree(reopenedChild); await until(() => hasExited(reopenedChild));
    fs.rmSync(path.join(userData(profile),'DevToolsActivePort'),{force:true});
    const settingsChild = launch(profile);
    const settings = await connect(profile,settingsChild);
    await settings(`[...document.querySelectorAll('nav button')].find(button => button.textContent === 'Configurações').click()`);
    await openSettingsTab(settings, 'Resumo e IA (Ollama)');
    await until(() => settings(`document.querySelector('[aria-label="Perfil de processamento"]')?.value === 'auto'`), 'RUN-10 configurações');
    await settings(`(() => { const select = document.querySelector('[aria-label="Perfil de processamento"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'cpu_only'); select.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    await until(() => settings(`document.querySelector('[aria-label="Dispositivo do Ollama"]')?.disabled && document.querySelector('[aria-label="Dispositivo do Ollama"]').value === 'cpu'`), 'RUN-10 seleção CPU');
    await settings(`[...document.querySelectorAll('button')].find(button => button.textContent === 'Salvar configurações').click()`);
    await until(async () => (await settings('window.laudaAPI.getPrefs()')).options.processing_profile === 'cpu_only');
    await settings(`window.laudaAPI.enqueueJobs([${JSON.stringify({...options[0],device:'cuda'})}])`);
    const captured = (await settings('window.laudaAPI.getQueue()')).items.find(item => item.status === 'pending');
    if (!captured || captured.options.processing_profile !== 'cpu_only' || captured.options.cpu_threads !== 2) throw new Error('Fila perdeu o perfil CPU ou threads salvos.');
    const confirmed = (await settings('window.laudaAPI.getQueue()')).items.filter(item => item.id !== captured.id);
    if (JSON.stringify(confirmed) !== JSON.stringify(state.items)) throw new Error('Preferências alteraram jobs anteriores.');
    await settings('window.laudaAPI.savePrefs({options:{cpu_threads:4}})');
    await terminateTree(settingsChild); await until(() => hasExited(settingsChild));
    fs.rmSync(path.join(userData(profile),'DevToolsActivePort'),{force:true});
    const cpuChild = launch(profile);
    const cpu = await connect(profile,cpuChild);
    const prefs = await cpu('window.laudaAPI.getPrefs()');
    const pending = (await cpu('window.laudaAPI.getQueue()')).items.find(item => item.id === captured.id);
    if (prefs.options.processing_profile !== 'cpu_only' || prefs.options.cpu_threads !== 4 || pending?.options.cpu_threads !== 2 || pending.options.processing_profile !== 'cpu_only') throw new Error('Reabertura alterou opções capturadas pelo job.');
    await until(() => cpu(`document.querySelector('[aria-label="Dispositivo da transcrição"]')?.disabled && document.querySelector('[aria-label="Dispositivo da transcrição"]').value === 'cpu' && /perfil Somente CPU/i.test(document.body.textContent)`), 'RUN-10 dispositivo bloqueado pelo perfil CPU');
    await cpu('window.laudaAPI.startQueue()');
    const done = await until(async () => {
      const queue = await cpu('window.laudaAPI.getQueue()');
      return !queue.running && !queue.activeId ? queue.items.find(item => item.id === captured.id) : null;
    });
    if (done.status !== 'done') throw new Error(JSON.stringify(done));
    const result = JSON.parse(fs.readFileSync(done.outputs['data.json'],'utf8'));
    if (result.processing.device !== 'cpu' || result.processing.cpu_threads !== 2 || result.processing.effective_options.processing_profile !== 'cpu_only') throw new Error('Worker ignorou perfil/threads capturados.');
    report.run10 = {cpuProfileSelectedInRenderer:true,ollamaOverrideVisible:true,asrOverrideVisible:true,jobOptionsCaptured:true,reopenedProfile:true,workerOptionsRecorded:true,scope:'contrato real Electron/Python com vídeo sem áudio; não comprova inferência CPU Ollama'};
    if (process.env.LAUDA_CPU_TEST_MODEL && process.env.LAUDA_CPU_TEST_MEDIA) {
      const model = path.resolve(process.env.LAUDA_CPU_TEST_MODEL);
      const speech = path.resolve(process.env.LAUDA_CPU_TEST_MEDIA);
      const ollamaModel = process.env.LAUDA_OLLAMA_TEST_MODEL || '';
      const ollamaHost = process.env.LAUDA_OLLAMA_TEST_HOST || 'http://127.0.0.1:11434';
      if (!fs.statSync(path.join(model,'model.bin')).size || !fs.statSync(speech).size) throw new Error('Modelo/fala locais incompletos; nenhum download será feito.');
      const audio = path.join(temporary,'cpu-speech.wav'); fs.copyFileSync(speech,audio);
      const video = path.join(temporary,'cpu-speech.mp4');
      execFileSync(ffmpeg,['-y','-v','error','-f','lavfi','-i','color=c=black:s=64x64:r=10','-i',audio,'-shortest','-c:v','mpeg4','-c:a','aac',video],{windowsHide:true,timeout:30000});
      if (ollamaModel) {
        await cpu(`window.laudaAPI.savePrefs(${JSON.stringify({ollama_model:ollamaModel,ollama_think:'off',options:{ollama_host:ollamaHost,ollama_allow_fallback:false,ollama_num_ctx:2048,ollama_timeout:120,ollama_title_timeout:60}})})`);
      }
      async function runSpeechQueue(evaluate, withOllama = false) {
        const speechJobs = [audio,video].map(input_path => ({
          ...options[0],
          input_path,
          model,
          device:'cuda',
          ollama_device:'auto',
          write_txt:true,
          write_transcript:true,
          write_json:true,
          write_srt:true,
          write_vtt:true,
          summarize:withOllama,
          auto_title:withOllama,
          ...(withOllama ? {ollama_model:ollamaModel,ollama_host:ollamaHost,ollama_allow_fallback:false,ollama_num_ctx:2048,ollama_think:'off',ollama_timeout:120,ollama_title_timeout:60} : {}),
        }));
        await evaluate(`window.laudaAPI.enqueueJobs(${JSON.stringify(speechJobs)})`);
        const ids = (await evaluate('window.laudaAPI.getQueue()')).items.filter(item => item.status === 'pending').map(item => item.id);
        if (ids.length !== 2) throw new Error('Fila de fala não capturou áudio e vídeo.');
        await evaluate('window.laudaAPI.startQueue()');
        const done = await until(async () => {
          const queue = await evaluate('window.laudaAPI.getQueue()');
          return !queue.running && !queue.activeId ? queue.items.filter(item => ids.includes(item.id)) : null;
        }, 'RUN-10 fila ASR real');
        for (const item of done) {
          if (item.status !== 'done') throw new Error(JSON.stringify(item));
          for (const key of ['report.txt','transcript.txt','data.json','srt','vtt','zip']) if (!item.outputs[key] || !fs.statSync(item.outputs[key]).size) throw new Error(`Formato ${key} ausente na fila CPU.`);
          const data = JSON.parse(fs.readFileSync(item.outputs['data.json'],'utf8'));
          if (!data.text.trim() || !data.segments.length || data.processing.device !== 'cpu' || data.processing.cpu_threads !== 4 || data.partial_failures.length) throw new Error('Inferência ASR CPU não produziu resultado íntegro: ' + JSON.stringify(data.partial_failures));
          if (data.segments.some(segment => segment.start < 0 || segment.end <= segment.start)) throw new Error('ASR real devolveu tempos inválidos.');
          if (withOllama) {
            if (data.processing.effective_options.processing_profile !== 'cpu_only') {
              throw new Error('Perfil Somente CPU não prevaleceu sobre opções Ollama.');
            }
            if (!data.summary?.available || !(data.summary.summary || '').trim()) {
              throw new Error('Resumo CPU real indisponível: ' + JSON.stringify(data.summary));
            }
            const calls = [...(data.summary.runtime?.calls || []), ...(data.processing.title_runtime?.calls || [])];
            if (!data.summary.runtime?.calls?.length || !data.processing.title_runtime?.calls?.length) {
              throw new Error('Evidência de chamadas Ollama CPU ausente no JSON.');
            }
            for (const call of calls) {
              if (call.requested_device !== 'cpu' || call.device !== 'cpu' || call.cpu_policy !== 'confirmada' || call.vram_bytes !== 0 || !call.generation_completed) {
                throw new Error('Chamada Ollama não comprovou CPU/zero VRAM: ' + JSON.stringify(call));
              }
            }
          }
        }
      }
      await runSpeechQueue(cpu, false);
      if (ollamaModel) {
        await runSpeechQueue(cpu, true);
      }
      await terminateTree(cpuChild); await until(() => hasExited(cpuChild));
      fs.rmSync(path.join(userData(profile),'DevToolsActivePort'),{force:true});
      const secondCpu = await connect(profile,launch(profile));
      if (ollamaModel) {
        const persisted = await secondCpu('window.laudaAPI.getPrefs()');
        if (persisted.options.processing_profile !== 'cpu_only' || persisted.ollama_model !== ollamaModel) {
          throw new Error('Preferências CPU/Ollama não sobreviveram ao reinício.');
        }
      }
      await runSpeechQueue(secondCpu, Boolean(ollamaModel));
      report.run10.realAsr = {completed: ollamaModel ? 6 : 4, audioAndVideo:true, allFormats:true, offline:true, secondRunAfterRestart:true, device:'cpu', threads:4};
      if (ollamaModel) {
        report.run10.realOllama = {completed:4, audioAndVideo:true, summaryAndTitleOnAndOff:true, secondRunAfterRestart:true, model:ollamaModel, device:'cpu', cpuPolicy:'confirmada'};
        report.run10.scope = 'inferência ASR + Ollama (resumo/título ligados e desligados) reais em CPU, filas de áudio/vídeo offline com reinício';
      } else {
        report.run10.scope = 'inferência ASR real em CPU, duas filas de áudio/vídeo offline com reinício; resumo/título desligados, sem homologação CPU Ollama';
      }
    }
  }
  if (run09) {
    const calls = [];
    diagnosticServer = createServer((req, res) => {
      calls.push([req.method, req.url]);
      const body = req.url === '/api/version' ? {version:'fixture-run09'} : req.url === '/api/tags' ? {models:[{name:'fixture:1'}]} : {models:[]};
      res.writeHead(200, {'Content-Type':'application/json'}); res.end(JSON.stringify(body));
    });
    await new Promise(resolve => diagnosticServer.listen(0, '127.0.0.1', resolve));
    const host = `http://127.0.0.1:${diagnosticServer.address().port}`;
    await reopened(`window.laudaAPI.savePrefs({limits:{cpu_percent:60,ram_percent:50,gpu_percent:0,vram_percent:80},options:{model:'tiny',ollama_host:${JSON.stringify(host)},summarize:false,auto_title:false}})`);
    const diagnosis = await reopened('window.laudaAPI.listOllamaModels()');
    if (diagnosis.diagnosis.endpoint.host !== host || !diagnosis.diagnosis.endpoint.local || diagnosis.models[0] !== 'fixture:1') throw new Error('Destino salvo não chegou ao diagnóstico real.');
    const hw = await reopened('window.laudaAPI.getHardwareInfo()');
    const checks = hw.environment.checks;
    if (checks.find(item => item.item === 'Aceleração ASR')?.path !== 'cpu') throw new Error('Diagnóstico ignorou limite GPU salvo.');
    if (checks.find(item => item.item === 'Ollama')?.required) throw new Error('Ollama virou obrigatório sem resumo/título.');
    const changed = await reopened('window.laudaAPI.getHardwareInfo({summarize:true,auto_title:false})');
    if (!changed.environment.checks.find(item => item.item === 'Ollama')?.required) throw new Error('Diagnóstico ignorou opções da seleção.');
    if (!await reopened('window.laudaAPI.getHardwareInfo({ollama_host:"file:///bad"}).then(()=>false,()=>true)')) throw new Error('Diagnóstico aceitou opções IPC inválidas.');
    // Reload to read saved preferences and exercise the initial renderer report.
    await reopened('location.reload(); true');
    await until(() => reopened(`document.querySelector('[aria-label="Verificação inicial do ambiente"]')?.textContent.includes(${JSON.stringify(host)})`));
    const initial = await reopened(`document.querySelector('[aria-label="Verificação inicial do ambiente"]').textContent`);
    if (!initial.includes('Pesos ASR') || !initial.includes('texto')) throw new Error('Tela inicial omitiu pesos ou destino do texto.');
    if (calls.some(([method, route]) => method !== 'GET' || !['/api/version','/api/tags','/api/ps'].includes(route))) throw new Error('Diagnóstico fez mutação no serviço.');
    const count = calls.length;
    await new Promise(resolve => diagnosticServer.close(resolve)); diagnosticServer = null;
    const unavailable = await reopened('window.laudaAPI.listOllamaModels()');
    if (unavailable.available || unavailable.diagnosis.endpoint.host !== host) throw new Error('Serviço ausente perdeu destino ou parece disponível.');
    report.run09 = {savedEndpointVisible:true,savedLimitsUsed:true,selectionOptionsUsed:true,initialDiagnosticsVisible:true,missingWeightsVisible:true,readOnlyRequests:count,serviceAbsentHandled:true,invalidIpcRejected:true};
  }
  if (reliability) {
    // Inject only through the test inspector; no production fault-injection hooks.
    const main = await connectSocket(await until(() => reopenedChild.inspector));
    await reopened(`window.laudaAPI.enqueueJobs(${JSON.stringify(options)})`);
    const first = (await reopened('window.laudaAPI.getQueue()')).items.find(item => item.status === 'pending').id;
    await main(`(() => { const fs = process.getBuiltinModule('fs'); globalThis.run02Rename = fs.renameSync; fs.renameSync = (source,target) => { if (target === ${JSON.stringify(path.join(profile,'electron-queue.json'))} && JSON.parse(fs.readFileSync(source,'utf8')).items.some(item => item.id === ${JSON.stringify(first)} && item.status === 'done')) throw new Error('RUN02 escrita recusada no resultado'); return globalThis.run02Rename(source,target); }; return true; })()`);
    await reopened('window.laudaAPI.startQueue()');
    const failed = await until(async () => { const value = await reopened('window.laudaAPI.getQueue()'); return !value.activeId && value.paused ? value : null; });
    if (failed.running || failed.items.find(item => item.id === first)?.status === 'done' || failed.items.filter(item => item.status === 'pending').length !== 1) throw new Error('Falha interna confirmou resultado ou iniciou o próximo job.');
    await until(() => reopened(`document.querySelector('[role="alert"]')?.textContent.includes('RUN02 escrita recusada')`));
    const mainLog = path.join(profile,'logs','electron-main.log');
    if (!fs.readFileSync(mainLog,'utf8').includes('Falha interna do consumidor')) throw new Error('Falha interna sem log persistente.');
    if (!(await reopened('window.laudaAPI.getLogs()')).appLog.includes('Falha interna do consumidor')) throw new Error('Log principal ausente da tela Registro.');
    const persisted = JSON.parse(fs.readFileSync(path.join(profile,'electron-queue.json'),'utf8'));
    if (persisted.items.find(item => item.id === first)?.status === 'done') throw new Error('Resultado recusado persistiu como concluído.');
    await main(`process.getBuiltinModule('fs').renameSync = globalThis.run02Rename; true`);
    await reopened(`window.laudaAPI.savePrefs({theme:'escuro'})`);
    await reopened(`window.laudaAPI.savePrefs({theme:'claro'})`);
    fs.writeFileSync(path.join(profile,'ui.json'),'{truncated');
    if ((await reopened('window.laudaAPI.getPrefs()')).theme !== 'escuro') throw new Error('Recuperação não usou backup.');
    await until(() => reopened(`document.querySelector('[role="alert"]')?.textContent.includes('Recuperado do backup')`));
    if (JSON.parse(fs.readFileSync(path.join(profile,'ui.json'),'utf8')).theme !== 'escuro' || !fs.readdirSync(profile).some(name => name.startsWith('ui.json.corrupt-'))) throw new Error('Recuperação não preservou corrupção ou não reparou principal.');
    fs.writeFileSync(path.join(profile,'ui.json'),'{truncated-again');
    await reopened(`window.laudaAPI.savePrefs({theme:'claro'})`);
    if ((await reopened('window.laudaAPI.getPrefs()')).theme !== 'claro' || fs.readFileSync(mainLog,'utf8').split('Recuperação do perfil').length < 3) throw new Error('Recuperação durante escrita não foi registrada.');
    for (const [code,message] of [[`setTimeout(() => { throw new Error('RUN02 exceção global'); }, 0); true`,'RUN02 exceção global'],[`Promise.reject(new Error('RUN02 rejeição global')); true`,'RUN02 rejeição global']]) {
      await main(code);
      await until(() => reopened(`document.querySelector('[role="alert"]')?.textContent.includes(${JSON.stringify(message)})`));
      if (!fs.readFileSync(mainLog,'utf8').includes(message)) throw new Error('Exceção global sem log.');
    }
    report.run02 = {consumerErrorVisible:true,unconfirmedResultRejected:true,nextJobHeld:true,backupRecoveryVisible:true,globalErrorsVisible:true};
  }
  if (run03) {
    const isWin = process.platform === 'win32';
    const schtasks = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'schtasks.exe');
    const profileHash = createHash('sha256').update(path.resolve(profile).toLowerCase()).digest('hex').slice(0, 12);
    const taskMatcher = new RegExp(`LaudaLocal-Queue-${profileHash}-[a-f0-9-]{36}`, 'gi');
    const listProfileTasks = () => {
      if (!isWin) return [];
      const out = execFileSync(schtasks, ['/Query', '/FO', 'CSV', '/NH'], { windowsHide: true, encoding: 'utf8' });
      return [...new Set(out.match(taskMatcher) || [])];
    };
    const aclEnv = { ...process.env, LAUDA_ACL_FIXTURE: profile };
    const ps = code => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; ${code}`], { env: aclEnv, windowsHide: true, encoding: 'utf8' }).trim();
    let aclDescriptor = null;
    try {
      const main = await connectSocket(await until(() => reopenedChild.inspector));
      await reopened(`window.laudaAPI.enqueueJobs(${JSON.stringify(options)})`);
      const s1When = new Date(Date.now() + 3600000).toISOString();
      const s1State = await reopened(`window.laudaAPI.scheduleQueue({startsAt:${JSON.stringify(s1When)},launchWhenClosed:${isWin},wakeComputer:false})`);
      const s1 = s1State.schedule;
      if (!s1?.id || (isWin && !s1.taskName)) throw new Error('Agendamento base S1 não foi salvo.');
      if (isWin && JSON.stringify(listProfileTasks()) !== JSON.stringify([s1.taskName])) throw new Error('Tarefa S1 não foi registrada no Windows.');
      await until(() => reopened(`document.querySelector('[role="status"]')?.textContent === 'Agendada'`));

      // 1) Disco cheio (ENOSPC) ao escrever electron-queue.json.*.tmp
      await main(`(() => { const fs = process.getBuiltinModule('fs'); globalThis.run03Open = fs.openSync; globalThis.run03Write = fs.writeFileSync; globalThis.run03Fds = new Set(); fs.openSync = (file, ...rest) => { const fd = globalThis.run03Open(file, ...rest); if (String(file).includes('electron-queue.json.') && String(file).endsWith('.tmp')) globalThis.run03Fds.add(fd); return fd; }; fs.writeFileSync = (target, ...rest) => { if (typeof target === 'number' && globalThis.run03Fds.has(target)) { globalThis.run03Fds.delete(target); throw Object.assign(new Error('ENOSPC: disco cheio simulado'), { code: 'ENOSPC' }); } return globalThis.run03Write(target, ...rest); }; return true; })()`);
      const enospcWhen = new Date(Date.now() + 5400000).toISOString();
      const enospcRejected = await reopened(`window.laudaAPI.scheduleQueue({startsAt:${JSON.stringify(enospcWhen)},launchWhenClosed:${isWin},wakeComputer:false}).then(()=>false,()=>true)`);
      await main(`(() => { const fs = process.getBuiltinModule('fs'); fs.openSync = globalThis.run03Open; fs.writeFileSync = globalThis.run03Write; return true; })()`);
      if (!enospcRejected) throw new Error('Agendamento aceitou escrita com ENOSPC.');
      await until(() => reopened(`document.querySelector('[role="alert"]')?.textContent.includes('ENOSPC')`));
      if (isWin && JSON.stringify(listProfileTasks()) !== JSON.stringify([s1.taskName])) throw new Error('Tarefa fantasma criada ou S1 perdida após ENOSPC.');
      if ((await reopened('window.laudaAPI.getQueue()')).schedule?.id !== s1.id) throw new Error('S1 perdida em memória após ENOSPC.');
      if (JSON.parse(fs.readFileSync(path.join(profile, 'electron-queue.json'), 'utf8')).schedule?.id !== s1.id) throw new Error('S1 perdida em disco após ENOSPC.');

      // 2) Erro de rename ao atualizar electron-queue.json
      await main(`(() => { const fs = process.getBuiltinModule('fs'); globalThis.run03Rename = fs.renameSync; fs.renameSync = (src, dst) => { if (dst === ${JSON.stringify(path.join(profile, 'electron-queue.json'))}) throw Object.assign(new Error('EPERM: rename recusado'), { code: 'EPERM' }); return globalThis.run03Rename(src, dst); }; return true; })()`);
      const renameWhen = new Date(Date.now() + 7200000).toISOString();
      const renameRejected = await reopened(`window.laudaAPI.scheduleQueue({startsAt:${JSON.stringify(renameWhen)},launchWhenClosed:${isWin},wakeComputer:false}).then(()=>false,()=>true)`);
      await main(`process.getBuiltinModule('fs').renameSync = globalThis.run03Rename; true`);
      if (!renameRejected) throw new Error('Agendamento aceitou erro de rename.');
      await until(() => reopened(`document.querySelector('[role="alert"]')?.textContent.includes('EPERM')`));
      if (isWin && JSON.stringify(listProfileTasks()) !== JSON.stringify([s1.taskName])) throw new Error('Tarefa fantasma ou perda de S1 após erro de rename.');

      // 3) ACL nativa Windows negando criação de arquivos no perfil
      if (isWin) {
        aclDescriptor = ps('$acl=[System.IO.Directory]::GetAccessControl($env:LAUDA_ACL_FIXTURE); $acl.Sddl');
        ps("$acl=[System.IO.Directory]::GetAccessControl($env:LAUDA_ACL_FIXTURE); $sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User; $rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::CreateFiles,[System.Security.AccessControl.AccessControlType]::Deny); $acl.AddAccessRule($rule); [System.IO.Directory]::SetAccessControl($env:LAUDA_ACL_FIXTURE,$acl)");
        try {
          const aclWhen = new Date(Date.now() + 8000000).toISOString();
          const aclRejected = await reopened(`window.laudaAPI.scheduleQueue({startsAt:${JSON.stringify(aclWhen)},launchWhenClosed:true,wakeComputer:false}).then(()=>false,()=>true)`);
          if (!aclRejected) throw new Error('Agendamento aceitou ACL negada.');
        } finally {
          aclEnv.LAUDA_ACL_DESCRIPTOR = aclDescriptor;
          ps('$acl=[System.IO.Directory]::GetAccessControl($env:LAUDA_ACL_FIXTURE); $acl.SetSecurityDescriptorSddlForm($env:LAUDA_ACL_DESCRIPTOR,[System.Security.AccessControl.AccessControlSections]::Access); [System.IO.Directory]::SetAccessControl($env:LAUDA_ACL_FIXTURE,$acl)');
          aclDescriptor = null;
        }
        if (JSON.stringify(listProfileTasks()) !== JSON.stringify([s1.taskName])) throw new Error('Tarefa fantasma ou perda de S1 após ACL negada.');
        if ((await reopened('window.laudaAPI.getQueue()')).schedule?.id !== s1.id) throw new Error('S1 perdida após ACL negada.');

        // 4) Falha nativa de registro no schtasks.exe (XML rejeitado)
        await main(`(() => { const fs = process.getBuiltinModule('fs'); globalThis.run03XmlWrite = fs.writeFileSync; fs.writeFileSync = (target, data, ...rest) => { if (typeof target === 'string' && target.includes('lauda-schedule-') && target.endsWith('queue.xml')) return globalThis.run03XmlWrite(target, '<broken', ...rest); return globalThis.run03XmlWrite(target, data, ...rest); }; return true; })()`);
        const regWhen = new Date(Date.now() + 9000000).toISOString();
        const regRejected = await reopened(`window.laudaAPI.scheduleQueue({startsAt:${JSON.stringify(regWhen)},launchWhenClosed:true,wakeComputer:false}).then(()=>false,()=>true)`);
        await main(`process.getBuiltinModule('fs').writeFileSync = globalThis.run03XmlWrite; true`);
        if (!regRejected) throw new Error('Agendamento aceitou falha nativa de registro.');
        await until(() => reopened(`document.querySelector('[role="alert"]')?.textContent.includes('Windows não permitiu')`));
        if (JSON.stringify(listProfileTasks()) !== JSON.stringify([s1.taskName])) throw new Error('S1 alterada após falha de registro.');
      }

      // 5) Com fila ativa, falha de persistência ao agendar não pausa nem altera running/paused
      await reopened('window.laudaAPI.cancelQueueSchedule()');
      if (isWin) await until(() => listProfileTasks().length === 0);
      for (const item of (await reopened('window.laudaAPI.getQueue()')).items.filter(item => item.status === 'pending')) {
        await reopened(`window.laudaAPI.removeJob(${JSON.stringify(item.id)})`);
      }
      const slowMedia = path.join(temporary, 'slow.mp4');
      execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=4', '-c:v', 'mpeg4', slowMedia], { windowsHide: true });
      const slowOpt = { ...options[0], input_path: slowMedia };
      await reopened(`window.laudaAPI.enqueueJobs([${JSON.stringify(slowOpt)}])`);
      await reopened('window.laudaAPI.startQueue()');
      await until(async () => {
        const current = await reopened('window.laudaAPI.getQueue()');
        return current.running && current.items.some(item => item.options.input_path === slowMedia && item.status === 'running');
      });
      await main(`(() => { const fs = process.getBuiltinModule('fs'); globalThis.run03Open = fs.openSync; globalThis.run03Write = fs.writeFileSync; globalThis.run03Fds = new Set(); fs.openSync = (file, ...rest) => { const fd = globalThis.run03Open(file, ...rest); if (String(file).includes('electron-queue.json.') && String(file).endsWith('.tmp')) globalThis.run03Fds.add(fd); return fd; }; fs.writeFileSync = (target, ...rest) => { if (typeof target === 'number' && globalThis.run03Fds.has(target)) { globalThis.run03Fds.delete(target); throw Object.assign(new Error('ENOSPC: disco cheio em execução'), { code: 'ENOSPC' }); } return globalThis.run03Write(target, ...rest); }; return true; })()`);
      const activeRejected = await reopened(`window.laudaAPI.scheduleQueue({startsAt:${JSON.stringify(new Date(Date.now() + 9600000).toISOString())},launchWhenClosed:false,wakeComputer:false}).then(()=>false,()=>true)`);
      await main(`(() => { const fs = process.getBuiltinModule('fs'); fs.openSync = globalThis.run03Open; fs.writeFileSync = globalThis.run03Write; return true; })()`);
      if (!activeRejected) throw new Error('Agendamento em execução aceitou ENOSPC.');
      const activeAfter = await reopened('window.laudaAPI.getQueue()');
      if (!activeAfter.running || activeAfter.paused || activeAfter.schedule !== null) throw new Error('Falha ao agendar pausou fila ativa ou deixou agendamento fantasma.');
      await until(async () => { const stateNow = await reopened('window.laudaAPI.getQueue()'); return !stateNow.running && !stateNow.activeId; });

      // 6) Reabertura confirma na tela o último estado confirmado
      await reopened(`window.laudaAPI.enqueueJobs([${JSON.stringify(options[0])}])`);
      const finalSchedule = (await reopened(`window.laudaAPI.scheduleQueue({startsAt:${JSON.stringify(new Date(Date.now() + 10800000).toISOString())},launchWhenClosed:${isWin},wakeComputer:false})`)).schedule;
      if (!finalSchedule?.id) throw new Error('Agendamento final não foi confirmado.');
      await terminateTree(reopenedChild); await until(() => hasExited(reopenedChild));
      fs.rmSync(path.join(userData(profile), 'DevToolsActivePort'), { force: true });
      const third = await connect(profile, launch(profile));
      const restoredState = await third('window.laudaAPI.getQueue()');
      if (restoredState.schedule?.id !== finalSchedule.id || restoredState.schedule?.startsAt !== finalSchedule.startsAt) throw new Error('Reabertura não preservou o agendamento confirmado.');
      await until(() => third(`document.querySelector('[role="status"]')?.textContent === 'Agendada'`));
      await third('window.laudaAPI.cancelQueueSchedule()');
      if (isWin) await until(() => listProfileTasks().length === 0);
      report.run03 = { enospcRollback: true, renameRollback: true, aclRollback: isWin, registerFailurePreserved: isWin, activeWorkerPreserved: true, reopenedMatchesScreen: true, schtasksCleaned: true };
    } finally {
      if (aclDescriptor) {
        aclEnv.LAUDA_ACL_DESCRIPTOR = aclDescriptor;
        try { ps('$acl=[System.IO.Directory]::GetAccessControl($env:LAUDA_ACL_FIXTURE); $acl.SetSecurityDescriptorSddlForm($env:LAUDA_ACL_DESCRIPTOR,[System.Security.AccessControl.AccessControlSections]::Access); [System.IO.Directory]::SetAccessControl($env:LAUDA_ACL_FIXTURE,$acl)'); } catch { /* noop */ }
      }
      if (isWin) {
        for (const task of listProfileTasks()) {
          try { execFileSync(schtasks, ['/Delete', '/TN', task, '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* noop */ }
        }
      }
    }
  }
  if (run04) {
    const pidAlive = pid => {
      try { process.kill(pid, 0); return true; }
      catch (error) { return error?.code === 'EPERM'; }
    };
    const hookDir = path.join(temporary, 'run04-hook');
    const ctrlDir = path.join(temporary, 'run04-ctrl');
    fs.mkdirSync(hookDir, { recursive: true });
    fs.mkdirSync(ctrlDir, { recursive: true });
    const controlFile = path.join(ctrlDir, 'control.json');
    const sitecustomize = `
import json, os, pathlib, subprocess, sys, time

ctrl_dir = os.environ.get('LAUDA_RUN04_CONTROL')
if ctrl_dir:
    ctrl_path = pathlib.Path(ctrl_dir) / 'control.json'
    if ctrl_path.exists():
        cfg = json.loads(ctrl_path.read_text(encoding='utf-8'))
        is_bridge = any(a.endswith('request.json') for a in sys.argv)
        is_worker = any(a.endswith('.json') and not a.endswith('request.json') for a in sys.argv)
        def spawn_grandchild(tag, extra_pids=None):
            held = pathlib.Path(ctrl_dir) / f'{tag}.lock'
            pids_path = pathlib.Path(ctrl_dir) / f'{tag}.pids.json'
            code = (
                "import json, os, pathlib, sys, time\\n"
                "f = open(sys.argv[1], 'w', encoding='utf-8')\\n"
                "f.write('locked'); f.flush()\\n"
                "info = json.loads(sys.argv[3])\\n"
                "info['grandchild'] = os.getpid()\\n"
                "pathlib.Path(sys.argv[2]).write_text(json.dumps(info), encoding='utf-8')\\n"
                "time.sleep(60)\\n"
            )
            info = {'ppid': os.getppid(), **(extra_pids or {})}
            subprocess.Popen(
                [sys.executable, '-c', code, str(held), str(pids_path), json.dumps(info)],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
            )
            return held, pids_path

        if is_bridge and cfg.get('mode') == 'info-hang' and 'hardware' in sys.argv:
            import lauda.hardware as lh
            def fake_detect():
                spawn_grandchild(cfg['tag'], {'bridge': os.getpid()})
                time.sleep(60)
                return lh._real_detect()
            lh._real_detect = lh.detect_hardware
            lh.detect_hardware = fake_detect
        elif is_bridge and cfg.get('mode') == 'cancel-escalation' and 'run' in sys.argv:
            import lauda.runner as lr
            def fake_run_with_recovery(options, progress=None, **_kwargs):
                if progress:
                    progress('asr', 0.25, 'run04-escalating')
                spawn_grandchild(cfg['tag'], {'bridge': os.getpid()})
                time.sleep(60)
                raise RuntimeError('unreachable')
            lr.run_with_recovery = fake_run_with_recovery
        elif is_bridge and cfg.get('mode') in ('cancel-tree', 'quit-tree', 'parent-kill-tree') and 'run' in sys.argv:
            pathlib.Path(ctrl_dir, f"{cfg['tag']}.bridge.json").write_text(
                json.dumps({'bridge': os.getpid(), 'bridgeParent': os.getppid()}), encoding='utf-8'
            )
        elif is_worker and cfg.get('mode') in ('cancel-tree', 'quit-tree', 'parent-kill-tree'):
            import lauda.pipeline as lp
            def fake_process(options, progress=None, **_kwargs):
                if pathlib.Path(options.input_path).name == cfg.get('holdFile'):
                    if progress:
                        progress('asr', 0.25, 'run04-holding')
                    spawn_grandchild(cfg['tag'], {'worker': os.getpid(), 'workerParent': os.getppid()})
                    time.sleep(60)
                return lp._real_process_media(options, progress=progress, **_kwargs)
            lp._real_process_media = lp.process_media
            lp.process_media = fake_process
`;
    fs.writeFileSync(path.join(hookDir, 'sitecustomize.py'), sitecustomize.trimStart(), 'utf8');

    const profile4 = path.join(temporary, 'profile-run04');
    const run04Env = {
      PYTHONPATH: [hookDir, path.join(root, 'src'), process.env.PYTHONPATH || ''].filter(Boolean).join(path.delimiter),
      LAUDA_RUN04_CONTROL: ctrlDir,
    };
    const child4 = launch(profile4, [], run04Env);
    const ui4 = await connect(profile4, child4);
    const main4 = await connectSocket(await until(() => child4.inspector));

    const waitPids = async tag => {
      const pidsFile = path.join(ctrlDir, `${tag}.pids.json`);
      await until(() => fs.existsSync(pidsFile));
      return { pids: JSON.parse(fs.readFileSync(pidsFile, 'utf8')), held: path.join(ctrlDir, `${tag}.lock`), pidsFile };
    };
    const assertTreeDead = async (pids, heldFile) => {
      await until(() => Object.values(pids).every(pid => typeof pid !== 'number' || !pidAlive(pid)));
      fs.unlinkSync(heldFile);
    };

    // 1) Cancelamento de execução com filho + neto + próximo arquivo sem sobreposição.
    const slow4 = path.join(temporary, 'run04-slow.mp4');
    fs.copyFileSync(media[0], slow4);
    fs.writeFileSync(controlFile, JSON.stringify({ mode: 'cancel-tree', tag: 'cancel', holdFile: 'run04-slow.mp4' }), 'utf8');
    await ui4(`window.laudaAPI.enqueueJobs(${JSON.stringify([{ ...options[0], input_path: slow4 }, options[1]])})`);
    await ui4('window.laudaAPI.startQueue()');
    const cancelInfo = await waitPids('cancel');
    const bridgeInfo1 = JSON.parse(fs.readFileSync(path.join(ctrlDir, 'cancel.bridge.json'), 'utf8'));
    const allCancelPids = { ...bridgeInfo1, ...cancelInfo.pids };
    await ui4('window.laudaAPI.cancelJob()');
    await assertTreeDead(allCancelPids, cancelInfo.held);
    const afterCancel = await until(async () => {
      const s = await ui4('window.laudaAPI.getQueue()');
      return !s.running && !s.activeId ? s : null;
    });
    if (afterCancel.items[0].status !== 'cancelled' || afterCancel.items[1].status !== 'done') {
      throw new Error(`Cancelamento/fila pós-cancelamento inesperado: ${JSON.stringify(afterCancel)}`);
    }

    // 2) Ponte ignora cancelamento por stdin: Electron escala após graceMs e mata toda a árvore.
    fs.writeFileSync(controlFile, JSON.stringify({ mode: 'cancel-escalation', tag: 'escalate' }), 'utf8');
    await ui4(`window.laudaAPI.enqueueJobs(${JSON.stringify([options[0]])})`);
    await ui4('window.laudaAPI.startQueue()');
    const escInfo = await waitPids('escalate');
    await ui4('window.laudaAPI.stopQueue()');
    await assertTreeDead(escInfo.pids, escInfo.held);
    await until(async () => {
      const s = await ui4('window.laudaAPI.getQueue()');
      return !s.activeId && !s.running ? s : null;
    });
    await ui4('window.laudaAPI.clearFinished()');

    // 3) Timeout de info() com ponte + neto travado: terminateTree encerra árvore e libera arquivo.
    fs.writeFileSync(controlFile, JSON.stringify({ mode: 'info-hang', tag: 'timeout' }), 'utf8');
    await main4(`(() => { globalThis.run04OrigTimeout = globalThis.setTimeout; globalThis.setTimeout = (fn, ms, ...rest) => globalThis.run04OrigTimeout(fn, ms === 60000 ? 400 : ms, ...rest); return true; })()`);
    const infoFailed = await ui4('window.laudaAPI.getHardwareInfo().then(() => false, () => true)');
    await main4(`globalThis.setTimeout = globalThis.run04OrigTimeout; true`);
    fs.writeFileSync(controlFile, JSON.stringify({ mode: 'none' }), 'utf8');
    if (!infoFailed) throw new Error('info() travado não falhou no timeout.');
    const timeoutInfo = await waitPids('timeout');
    await assertTreeDead(timeoutInfo.pids, timeoutInfo.held);
    const hwAfter = await ui4('window.laudaAPI.getHardwareInfo()');
    if (!hwAfter?.cpu_count) throw new Error('info() subsequente falhou após timeout.');

    // 4) Saída normal (window-all-closed -> app.quit -> will-quit) com worker + neto ativos: Electron aguarda e limpa árvore.
    fs.writeFileSync(controlFile, JSON.stringify({ mode: 'quit-tree', tag: 'quit', holdFile: 'run04-slow.mp4' }), 'utf8');
    await ui4(`window.laudaAPI.enqueueJobs(${JSON.stringify([{ ...options[0], input_path: slow4 }])})`);
    await ui4('window.laudaAPI.startQueue()');
    const quitInfo = await waitPids('quit');
    const quitBridge = JSON.parse(fs.readFileSync(path.join(ctrlDir, 'quit.bridge.json'), 'utf8'));
    await main4(`(() => { const e = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json')('electron'); for (const w of e.BrowserWindow.getAllWindows()) w.destroy(); e.app.quit(); return true; })()`);
    for (const s of sockets.splice(0)) s.close();
    await until(() => child4.exitCode !== null);
    await assertTreeDead({ ...quitBridge, ...quitInfo.pids }, quitInfo.held);

    // 5) Morte excepcional do pai Electron (SIGKILL sem /T) com worker + neto ativos: zero órfãos.
    const profile4Kill = path.join(temporary, 'profile-run04-kill');
    const child4Kill = launch(profile4Kill, [], run04Env);
    const ui4Kill = await connect(profile4Kill, child4Kill);
    fs.writeFileSync(controlFile, JSON.stringify({ mode: 'parent-kill-tree', tag: 'parentkill', holdFile: 'run04-slow.mp4' }), 'utf8');
    await ui4Kill(`window.laudaAPI.enqueueJobs(${JSON.stringify([{ ...options[0], input_path: slow4 }])})`);
    await ui4Kill('window.laudaAPI.startQueue()');
    const pkInfo = await waitPids('parentkill');
    const pkBridge = JSON.parse(fs.readFileSync(path.join(ctrlDir, 'parentkill.bridge.json'), 'utf8'));
    process.kill(child4Kill.pid, 'SIGKILL');
    await until(() => child4Kill.exitCode !== null || child4Kill.signalCode !== null);
    await assertTreeDead({ ...pkBridge, ...pkInfo.pids }, pkInfo.held);

    report.run04 = {
      cancelWithGrandchildAndQueue: true,
      cancelEscalation: true,
      infoTimeoutZeroOrphans: true,
      willQuitZeroOrphans: true,
      parentCrashZeroOrphans: true,
    };
  }
  if (run05) {
    const isWin = process.platform === 'win32';
    const profile5a = path.join(temporary, 'profile-run05-a');
    const profile5b = path.join(temporary, 'profile-run05-b');
    const out5a = path.join(temporary, 'out-run05-a');
    const out5b = path.join(temporary, 'out-run05-b');
    const slow5 = path.join(temporary, 'run05-slow.mp4');
    execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=3', '-c:v', 'mpeg4', slow5], { windowsHide: true });

    const child5a = launch(profile5a);
    const ui5a = await connect(profile5a, child5a);
    await ui5a(`window.laudaAPI.savePrefs({options:{output_dir:${JSON.stringify(out5a)}}})`);
    await ui5a(`window.laudaAPI.enqueueJobs([${JSON.stringify({ ...options[0], input_path: slow5, output_dir: out5a })}])`);
    const a5FirstSchedule = (await ui5a(`window.laudaAPI.scheduleQueue({startsAt:${JSON.stringify(new Date(Date.now() + 60000).toISOString())},launchWhenClosed:false,wakeComputer:false})`)).schedule;
    if (!a5FirstSchedule?.id) throw new Error('Agendamento inicial de A não foi salvo.');

    // Disparo duplicado com token inválido não inicia fila nem cancela agendamento de A.
    const dupInvalid = launch(profile5a, ['--run-scheduled-queue=invalid-token']);
    await until(() => dupInvalid.exitCode !== null);
    if (dupInvalid.exitCode !== 0) throw new Error(`Duplicata com token inválido encerrou com código ${dupInvalid.exitCode}.`);
    const a5AfterInvalid = await ui5a('window.laudaAPI.getQueue()');
    if (a5AfterInvalid.running || a5AfterInvalid.schedule?.id !== a5FirstSchedule.id) {
      throw new Error('Disparo duplicado com token inválido alterou estado de A.');
    }

    // Perfil A aberto não bloqueia execução agendada de B (mesmo com LAUDA_PROFILE_DIR=profile5a no ambiente).
    const child5b = launch(profile5b);
    const ui5b = await connect(profile5b, child5b);
    await ui5b(`window.laudaAPI.savePrefs({options:{output_dir:${JSON.stringify(out5b)}}})`);
    await ui5b(`window.laudaAPI.enqueueJobs([${JSON.stringify({ ...options[0], output_dir: out5b })}])`);
    const b5Schedule = (await ui5b(`window.laudaAPI.scheduleQueue({startsAt:${JSON.stringify(new Date(Date.now() + 2500).toISOString())},launchWhenClosed:false,wakeComputer:false})`)).schedule;
    if (!b5Schedule?.id) throw new Error('Agendamento de B não foi salvo.');
    await terminateTree(child5b);
    await until(() => child5b.exitCode !== null);
    fs.rmSync(path.join(userData(profile5b), 'DevToolsActivePort'), { force: true });

    const waitB = Date.parse(b5Schedule.startsAt) - Date.now() + 200;
    if (waitB > 0) await sleep(waitB);

    const child5bScheduled = launch(profile5b, [`--lauda-profile-dir=${profile5b}`, `--run-scheduled-queue=${b5Schedule.id}`], { LAUDA_PROFILE_DIR: profile5a });
    const ui5bScheduled = await connect(profile5b, child5bScheduled);
    const b5Done = await until(async () => {
      const s = await ui5bScheduled('window.laudaAPI.getQueue()');
      return !s.running && !s.activeId && s.items[0]?.status === 'done' ? s : null;
    });
    if (b5Done.items.length !== 1 || !fs.existsSync(path.join(profile5b, 'history.json'))) {
      throw new Error('Perfil B agendado não concluiu isoladamente com A aberto.');
    }
    const a5StillWaiting = await ui5a('window.laudaAPI.getQueue()');
    if (a5StillWaiting.running || a5StillWaiting.items[0]?.status !== 'pending' || a5StillWaiting.schedule?.id !== a5FirstSchedule.id) {
      throw new Error('Execução agendada de B interferiu no perfil A.');
    }
    await terminateTree(child5bScheduled);
    await until(() => child5bScheduled.exitCode !== null);

    // Disparos duplicados concorrentes do mesmo perfil A (no horário e durante execução) não iniciam dois workers nem misturam dados.
    const a5DueSchedule = (await ui5a(`window.laudaAPI.scheduleQueue({startsAt:${JSON.stringify(new Date(Date.now() + 2200).toISOString())},launchWhenClosed:false,wakeComputer:false})`)).schedule;
    const waitA = Date.parse(a5DueSchedule.startsAt) - Date.now() + 150;
    if (waitA > 0) await sleep(waitA);
    const dupA1 = launch(profile5a, [`--lauda-profile-dir=${profile5a}`, `--run-scheduled-queue=${a5DueSchedule.id}`]);
    const dupA2 = launch(profile5a, [`--lauda-profile-dir=${profile5a}`, `--run-scheduled-queue=${a5DueSchedule.id}`]);
    await until(() => dupA1.exitCode !== null && dupA2.exitCode !== null);
    if (dupA1.exitCode !== 0 || dupA2.exitCode !== 0) {
      throw new Error(`Duplicatas concorrentes de A falharam: ${dupA1.exitCode}, ${dupA2.exitCode}`);
    }
    await until(async () => {
      const s = await ui5a('window.laudaAPI.getQueue()');
      return s.running && s.items[0]?.status === 'running' ? s : null;
    });
    const dupDuringRun = launch(profile5a, [`--lauda-profile-dir=${profile5a}`, `--run-scheduled-queue=${a5DueSchedule.id}`]);
    await until(() => dupDuringRun.exitCode !== null);
    if (dupDuringRun.exitCode !== 0) throw new Error(`Duplicata durante execução encerrou com ${dupDuringRun.exitCode}.`);
    const a5Done = await until(async () => {
      const s = await ui5a('window.laudaAPI.getQueue()');
      return !s.running && !s.activeId && s.items[0]?.status === 'done' ? s : null;
    });
    const a5History = JSON.parse(fs.readFileSync(path.join(profile5a, 'history.json'), 'utf8'));
    if (a5Done.items.length !== 1 || a5History.length !== 1) {
      throw new Error(`Disparos duplicados em A duplicaram resultados: queue=${a5Done.items.length}, history=${a5History.length}`);
    }
    const a5MainLogPath = path.join(profile5a, 'logs', 'electron-main.log');
    if (fs.existsSync(a5MainLogPath) && fs.readFileSync(a5MainLogPath, 'utf8').trim()) {
      throw new Error(`Disparos duplicados gravaram erros inesperados em electron-main.log: ${fs.readFileSync(a5MainLogPath, 'utf8')}`);
    }

    // Disparo nativo via Agendador de Tarefas do Windows para o perfil B com o perfil A ainda aberto.
    let nativeScheduledB = false;
    if (isWin) {
      const schtasks = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'schtasks.exe');
      const profile5WinB = path.join(temporary, 'profile-run05-win-b');
      const out5WinB = path.join(temporary, 'out-run05-win-b');
      const winBHash = profileHash(profile5WinB);
      const winBTaskMatcher = new RegExp(`LaudaLocal-Queue-${createHash('sha256').update(path.resolve(profile5WinB).toLowerCase()).digest('hex').slice(0, 12)}-[a-f0-9-]{36}`, 'gi');
      const listWinBTasks = () => {
        const out = execFileSync(schtasks, ['/Query', '/FO', 'CSV', '/NH'], { windowsHide: true, encoding: 'utf8' });
        return [...new Set(out.match(winBTaskMatcher) || [])];
      };
      const killProfileElectron = targetProfile => {
        const ps = [
          "$ErrorActionPreference='SilentlyContinue'",
          `$p=${JSON.stringify(path.resolve(targetProfile))}`,
          "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($p) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }",
        ].join('; ');
        try { execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, stdio: 'ignore' }); } catch { /* noop */ }
      };
      let bWinTaskName = '';
      try {
        const childWinB = launch(profile5WinB);
        const uiWinB = await connect(profile5WinB, childWinB);
        await uiWinB(`window.laudaAPI.savePrefs({options:{output_dir:${JSON.stringify(out5WinB)}}})`);
        await uiWinB(`window.laudaAPI.enqueueJobs([${JSON.stringify({ ...options[0], output_dir: out5WinB })}])`);
        const winBSchedule = (await uiWinB(`window.laudaAPI.scheduleQueue({startsAt:${JSON.stringify(new Date(Date.now() + 4000).toISOString())},launchWhenClosed:true,wakeComputer:false})`)).schedule;
        if (!winBSchedule?.taskName) throw new Error('Agendamento Windows de B não registrou taskName.');
        bWinTaskName = winBSchedule.taskName;
        if (!listWinBTasks().includes(bWinTaskName)) throw new Error('Tarefa Windows de B não encontrada no schtasks.');
        await terminateTree(childWinB);
        await until(() => childWinB.exitCode !== null);

        // Aguarda o disparo real do Agendador de Tarefas do Windows no horário agendado, com o perfil A ainda aberto.
        await until(() => {
          const queueFile = path.join(profile5WinB, 'electron-queue.json');
          if (!fs.existsSync(queueFile)) return false;
          try {
            const parsed = JSON.parse(fs.readFileSync(queueFile, 'utf8'));
            return parsed.items?.[0]?.status === 'done' && parsed.schedule === null && listWinBTasks().length === 0;
          } catch {
            return false;
          }
        });
        const winBHistory = JSON.parse(fs.readFileSync(path.join(profile5WinB, 'history.json'), 'utf8'));
        if (winBHistory.length !== 1) throw new Error('Histórico do disparo nativo de B inválido.');
        nativeScheduledB = true;
      } finally {
        killProfileElectron(profile5WinB);
        for (const task of listWinBTasks()) {
          try { execFileSync(schtasks, ['/Delete', '/TN', task, '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* noop */ }
        }
        if (process.env.APPDATA) {
          const realAppDataProfile = path.join(process.env.APPDATA, 'lauda-profiles', winBHash);
          for (let attempt = 0; attempt < 10; attempt++) {
            try { fs.rmSync(realAppDataProfile, { recursive: true, force: true }); break; } catch { await sleep(100); }
          }
        }
      }
    }

    report.run05 = {
      profileAOpenAllowsScheduledB: true,
      cliOverridesEnvProfile: true,
      duplicateInvalidTokenExitZero: true,
      concurrentDuplicatesSingleWorker: true,
      duplicateDuringRunExitZero: true,
      nativeWindowsScheduledBWithAOpen: nativeScheduledB,
    };
  }
  if (run06) {
    // 1) Migração v1 -> v2 e preservação de chaves legadas em ui.json, mais recusa de payloads IPC inválidos sem mutação.
    const profile6a = path.join(temporary, 'profile-run06-a');
    const out6a = path.join(temporary, 'out-run06-a');
    fs.mkdirSync(profile6a, { recursive: true });
    const legacyQueue = [{
      id: 'legacy-1',
      name: path.basename(media[0]),
      options: { ...options[0], output_dir: out6a },
      status: 'paused',
      stage: 'probe',
      fraction: 0.25,
      message: 'Pausado',
    }];
    const legacyUi = {
      theme: 'escuro',
      limits: { cpu_percent: 50, ram_percent: 50, gpu_percent: 0, vram_percent: 80 },
      options: { output_dir: out6a },
      job: { srt: true },
      gpu_bench: { 'gpu|small': { gpu: 'gpu', model: 'small', onnx_speed: 2, ctranslate2_speed: 4, measured_at: '2026-12-16' } },
    };
    fs.writeFileSync(path.join(profile6a, 'electron-queue.json'), JSON.stringify(legacyQueue, null, 2));
    fs.writeFileSync(path.join(profile6a, 'ui.json'), JSON.stringify(legacyUi, null, 2));

    const child6a = launch(profile6a);
    const ui6a = await connect(profile6a, child6a);
    const initialPrefs6a = await ui6a('window.laudaAPI.getPrefs()');
    if (initialPrefs6a.theme !== 'escuro') throw new Error('Preferências com chaves legadas falharam ao carregar.');
    await ui6a('window.laudaAPI.savePrefs({ open_folder: false })');
    const savedUi6a = JSON.parse(fs.readFileSync(path.join(profile6a, 'ui.json'), 'utf8'));
    if (savedUi6a.job?.srt !== true || !savedUi6a.gpu_bench?.['gpu|small'] || savedUi6a.open_folder !== false) {
      throw new Error('savePrefs perdeu chaves legadas de ui.json ou não gravou open_folder.');
    }
    const restored6a = await ui6a('window.laudaAPI.getQueue()');
    if (restored6a.items.length !== 1 || restored6a.items[0].id !== 'legacy-1' || restored6a.items[0].status !== 'pending') {
      throw new Error('Fila legada v1 não migrou em memória corretamente.');
    }

    const beforeInvalidQueue = JSON.stringify(await ui6a('window.laudaAPI.getQueue()'));
    const beforeInvalidPrefs = JSON.stringify(await ui6a('window.laudaAPI.getPrefs()'));
    const invalidCalls = [
      'window.laudaAPI.savePrefs({ unknown_key: true })',
      "window.laudaAPI.savePrefs({ open_folder: 'false' })",
      'window.laudaAPI.enqueueJobs([])',
      'window.laudaAPI.enqueueJobs([null])',
      `window.laudaAPI.enqueueJobs([${JSON.stringify({ ...options[0], output_dir: out6a, hf_token: 'secret' })}])`,
      `window.laudaAPI.enqueueJobs([${JSON.stringify({ ...options[0], input_path: media[1], output_dir: out6a })}, ${JSON.stringify({ ...options[0], input_path: 'relativo.mp4', output_dir: out6a })}])`,
      "window.laudaAPI.pauseJob('false')",
      "window.laudaAPI.removeJob('')",
      'window.laudaAPI.reorderQueue([123])',
      "window.laudaAPI.mediaFromPaths(['relativo.mp4'])",
      "window.laudaAPI.runTask('backfill', { output_dir: 'relativo' })",
      "window.laudaAPI.runTask('pull-model', { model: 'bad model' })",
      `window.laudaAPI.runTask('plan-migration', { old_root: ${JSON.stringify(out6a)}, new_root: ${JSON.stringify(out6a)} })`,
      "window.laudaAPI.runTask('apply-migration', { planToken: '' })",
      "window.laudaAPI.runTask('invalid-action', {})",
    ];
    for (const call of invalidCalls) {
      const rejectedCall = await ui6a(`${call}.then(()=>false,()=>true)`);
      if (!rejectedCall) throw new Error(`Chamada IPC inválida foi aceita: ${call}`);
    }
    if (JSON.stringify(await ui6a('window.laudaAPI.getQueue()')) !== beforeInvalidQueue) {
      throw new Error('Payload IPC inválido causou mutação parcial na fila.');
    }
    if (JSON.stringify(await ui6a('window.laudaAPI.getPrefs()')) !== beforeInvalidPrefs) {
      throw new Error('Payload IPC inválido causou mutação parcial nas preferências.');
    }

    // Mutação válida grava backup v1 e migra electron-queue.json para version 2, concluindo normalmente.
    await ui6a('window.laudaAPI.startQueue()');
    const done6a = await until(async () => {
      const s = await ui6a('window.laudaAPI.getQueue()');
      return !s.running && !s.activeId && s.items[0]?.status === 'done' ? s : null;
    });
    const migratedFile = JSON.parse(fs.readFileSync(path.join(profile6a, 'electron-queue.json'), 'utf8'));
    if (migratedFile.version !== 2 || done6a.items[0].status !== 'done' || !fs.readdirSync(profile6a).some(name => name.startsWith('electron-queue.v1-'))) {
      throw new Error('Migração v1 -> v2 em disco não gerou backup ou formato v2.');
    }
    await terminateTree(child6a);
    await until(() => child6a.exitCode !== null);

    // 2) Versão desconhecida na fila bloqueia mutações e preserva arquivo intacto.
    const profile6b = path.join(temporary, 'profile-run06-b');
    fs.mkdirSync(profile6b, { recursive: true });
    const unknownStoreRaw = JSON.stringify({ version: 3, items: [], paused: false, schedule: null }, null, 2);
    fs.writeFileSync(path.join(profile6b, 'electron-queue.json'), unknownStoreRaw);
    const child6b = launch(profile6b);
    const ui6b = await connect(profile6b, child6b);
    await until(() => ui6b(`document.querySelector('[role="alert"]')?.textContent.includes('versão desconhecida')`));
    for (const blocked of [
      `window.laudaAPI.enqueueJobs([${JSON.stringify({ ...options[0], output_dir: out6a })}])`,
      'window.laudaAPI.savePrefs({ theme: "claro" })',
      'window.laudaAPI.startQueue()',
      `window.laudaAPI.runTask('backfill', { output_dir: ${JSON.stringify(out6a)} })`,
    ]) {
      const blockedOk = await ui6b(`${blocked}.then(()=>false,()=>true)`);
      if (!blockedOk) throw new Error(`Mutação foi permitida com fila v3 bloqueada: ${blocked}`);
    }
    if (fs.readFileSync(path.join(profile6b, 'electron-queue.json'), 'utf8') !== unknownStoreRaw) {
      throw new Error('Arquivo de fila v3 foi alterado apesar do bloqueio.');
    }
    if (!fs.readFileSync(path.join(profile6b, 'logs', 'electron-main.log'), 'utf8').includes('Falha ao carregar fila')) {
      throw new Error('Falha de versão desconhecida sem registro em electron-main.log.');
    }
    await terminateTree(child6b);
    await until(() => child6b.exitCode !== null);

    // 3) ui.json com schema inválido recusa getPrefs/savePrefs e preserva arquivo em disco.
    const profile6c = path.join(temporary, 'profile-run06-c');
    fs.mkdirSync(profile6c, { recursive: true });
    const badUiRaw = JSON.stringify({ theme: 123, open_folder: 'no' }, null, 2);
    fs.writeFileSync(path.join(profile6c, 'ui.json'), badUiRaw);
    const child6c = launch(profile6c);
    const ui6c = await connect(profile6c, child6c);
    const prefsReadRejected = await ui6c('window.laudaAPI.getPrefs().then(()=>false,()=>true)');
    const prefsSaveRejected = await ui6c("window.laudaAPI.savePrefs({ theme: 'claro' }).then(()=>false,()=>true)");
    if (!prefsReadRejected || !prefsSaveRejected) {
      throw new Error('ui.json inválido não bloqueou leitura/escrita de preferências.');
    }
    if (fs.readFileSync(path.join(profile6c, 'ui.json'), 'utf8') !== badUiRaw) {
      throw new Error('ui.json inválido foi sobrescrito.');
    }
    await terminateTree(child6c);
    await until(() => child6c.exitCode !== null);

    report.run06 = {
      legacyQueueMigratedToV2: true,
      legacyTkKeysPreserved: true,
      malformedIpcRejectedNoMutation: true,
      unknownStoreVersionBlocked: true,
      invalidPrefsBlockedAndPreserved: true,
    };
  }
  if (run18) {
    if (process.platform !== 'win32') {
      const recon = await reopened('window.laudaAPI.getScheduleReconciliation()');
      if (recon?.status !== 'ok') throw new Error(`Reconciliação inesperada fora do Windows: ${JSON.stringify(recon)}`);
      report.run18 = {
        status: 'não aplicável fora do Windows',
        platform: process.platform,
        nonWindowsReconciliationOk: true,
        scope: 'Agendador nativo Windows e reconciliação de tarefas exigem Windows.',
      };
    } else {
      const schtasks = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'schtasks.exe');
      const profile18 = path.join(temporary, 'profile-run18');
      const out18 = path.join(temporary, 'out-run18');
      const decoyProfile18 = path.join(temporary, 'profile-run18-decoy');
      const hash18 = profileHash(profile18);
      const decoyHash18 = profileHash(decoyProfile18);
      process.send?.({ type: 'win-profile', profile: profile18, hash: hash18 });
      process.send?.({ type: 'win-profile', profile: decoyProfile18, hash: decoyHash18 });
      const waitStep = async (fn, label, maxMs = 35000) => {
        const limit = Math.min(deadline, Date.now() + maxMs);
        while (Date.now() < limit) {
          const val = await fn();
          if (val) return val;
          await sleep(150);
        }
        throw new Error(`Timeout (${maxMs}ms) em ${label}.`);
      };
      const listTasksFor = targetProfile => {
        const prefix = taskName(targetProfile, '');
        const matcher = new RegExp(`${prefix}[a-f0-9-]{36}`, 'gi');
        const out = execFileSync(schtasks, ['/Query', '/FO', 'CSV', '/NH'], { windowsHide: true, encoding: 'utf8' });
        return [...new Set(out.match(matcher) || [])];
      };
      const hasProfileProcess = targetProfile => {
        const ps = [
          "$ErrorActionPreference='SilentlyContinue'",
          "if (Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Contains($env:LAUDA_PROBE_PROFILE) }) { 'YES' } else { 'NO' }",
        ].join('; ');
        try {
          return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
            env: { ...process.env, LAUDA_PROBE_PROFILE: path.resolve(targetProfile) },
            windowsHide: true, encoding: 'utf8',
          }).trim() === 'YES';
        } catch { return false; }
      };
      const killProfileElectron = async targetProfile => {
        const ps = [
          "$ErrorActionPreference='SilentlyContinue'",
          "Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Contains($env:LAUDA_PROBE_PROFILE) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }",
        ].join('; ');
        try {
          execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
            env: { ...process.env, LAUDA_PROBE_PROFILE: path.resolve(targetProfile) },
            windowsHide: true, stdio: 'ignore',
          });
        } catch { /* noop */ }
        await waitStep(() => !hasProfileProcess(targetProfile), 'RUN-18 encerramento do processo do perfil', 15000);
      };
      const decoyScheduler = new WindowsQueueScheduler(decoyProfile18, electron, [root, `--lauda-profile-dir=${decoyProfile18}`], root);
      let decoyTask = '';
      const assertDecoyIntact = () => {
        if (!decoyTask || !listTasksFor(decoyProfile18).some(name => name.toLowerCase() === decoyTask.toLowerCase())) {
          throw new Error('Reconciliação tocou em tarefa de outro perfil.');
        }
      };

      try {
        const decoyReg = await decoyScheduler.register({
          id: '99999999-9999-4999-8999-999999999999',
          startsAt: '2030-01-01T02:30:00-03:00',
          launchWhenClosed: true,
          wakeComputer: false,
        });
        decoyTask = decoyReg.taskName;
        assertDecoyIntact();

        // Parte A (GI-07): fechar app, disparar via Agendador Windows na ordem persistida, remover tarefa e reabrir.
        console.error('[run18] Parte A: iniciando perfil 18');
        const child18a = launch(profile18);
        const ui18a = await connect(profile18, child18a);
        await ui18a(`window.laudaAPI.savePrefs({options:{output_dir:${JSON.stringify(out18)}}})`);
        const jobs18 = media.map(input_path => ({ ...options[0], input_path, output_dir: out18 }));
        const enqueued18 = await ui18a(`window.laudaAPI.enqueueJobs(${JSON.stringify(jobs18)})`);
        const firstId18 = enqueued18.items[0].id;
        const secondId18 = enqueued18.items[1].id;
        await ui18a('window.laudaAPI.pauseQueue()');
        await ui18a(`window.laudaAPI.reorderQueue(${JSON.stringify([secondId18, firstId18])})`);
        const triggerAt = new Date(Date.now() + 6000).toISOString();
        const sched18 = (await ui18a(`window.laudaAPI.scheduleQueue({startsAt:${JSON.stringify(triggerAt)},launchWhenClosed:true,wakeComputer:false})`)).schedule;
        if (!sched18?.taskName || listTasksFor(profile18).length !== 1) throw new Error('Tarefa Windows GI-07 não registrada.');
        await terminateTree(child18a);
        await waitStep(() => child18a.exitCode !== null, 'RUN-18 saída do processo antes do disparo', 15000);
        await waitStep(() => !hasProfileProcess(profile18), 'RUN-18 app fechado antes do disparo', 15000);
        fs.rmSync(path.join(userData(profile18), 'DevToolsActivePort'), { force: true });

        console.error('[run18] Parte A: aguardando disparo do Agendador Windows');
        await waitStep(() => {
          const queueFile = path.join(profile18, 'electron-queue.json');
          const historyFile = path.join(profile18, 'history.json');
          if (!fs.existsSync(queueFile) || !fs.existsSync(historyFile)) return false;
          try {
            const q = JSON.parse(fs.readFileSync(queueFile, 'utf8'));
            const h = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
            return q.items?.length === 2 && q.items.every(item => item.status === 'done') && q.schedule === null && h.length === 2;
          } catch { return false; }
        }, 'RUN-18 disparo nativo com aplicativo fechado', 45000);
        await waitStep(() => listTasksFor(profile18).length === 0, 'RUN-18 remoção automática da tarefa após disparo', 15000);

        const queueAfterRun = JSON.parse(fs.readFileSync(path.join(profile18, 'electron-queue.json'), 'utf8'));
        const historyAfterRun = JSON.parse(fs.readFileSync(path.join(profile18, 'history.json'), 'utf8'));
        if (queueAfterRun.items.map(i => i.name).join(',') !== 'second.mp4,first.mp4' || historyAfterRun.map(h => h.file_name).join(',') !== 'second.mp4,first.mp4') {
          throw new Error(`Ordem persistida não foi seguida no disparo agendado: queue=${JSON.stringify(queueAfterRun.items.map(i => i.name))}, history=${JSON.stringify(historyAfterRun.map(h => h.file_name))}`);
        }
        assertDecoyIntact();
        await killProfileElectron(profile18);

        // Reabrir após disparo e confirmar estado limpo na UI.
        console.error('[run18] Parte A concluída; reabrindo para verificar UI');
        const child18b = launch(profile18);
        const ui18b = await connect(profile18, child18b);
        const reopenedAfterRun = await ui18b('window.laudaAPI.getQueue()');
        const reconAfterRun = await ui18b('window.laudaAPI.getScheduleReconciliation()');
        if (reopenedAfterRun.items.filter(i => i.status === 'done').length !== 2 || reopenedAfterRun.schedule !== null || reconAfterRun?.status !== 'ok') {
          throw new Error(`Reabertura após disparo agendado não preservou conclusão limpa: queue=${JSON.stringify(reopenedAfterRun)}, recon=${JSON.stringify(reconAfterRun)}`);
        }

        // Parte B1 (GI-15): tarefa apagada manualmente -> detectar missing-task e recriar na UI.
        console.error('[run18] Parte B1: tarefa apagada manualmente');
        await ui18b(`window.laudaAPI.enqueueJobs([${JSON.stringify({ ...options[0], output_dir: out18 })}])`);
        const futureAt = new Date(Date.now() + 3600000).toISOString();
        const schedMissing = (await ui18b(`window.laudaAPI.scheduleQueue({startsAt:${JSON.stringify(futureAt)},launchWhenClosed:true,wakeComputer:false})`)).schedule;
        if (!schedMissing?.taskName) throw new Error('Agendamento base para teste de reconciliação falhou.');
        await terminateTree(child18b);
        await waitStep(() => child18b.exitCode !== null, 'RUN-18 fechamento para apagar tarefa', 15000);
        fs.rmSync(path.join(userData(profile18), 'DevToolsActivePort'), { force: true });
        execFileSync(schtasks, ['/Delete', '/TN', schedMissing.taskName, '/F'], { windowsHide: true });

        const child18c = launch(profile18);
        const ui18c = await connect(profile18, child18c);
        await waitStep(async () => (await ui18c('window.laudaAPI.getScheduleReconciliation()'))?.status === 'missing-task', 'RUN-18 detecção de tarefa apagada', 20000);
        await waitStep(() => ui18c(`Boolean(document.querySelector('[aria-label="Reconciliação do agendamento Windows"]'))`), 'RUN-18 alerta de tarefa apagada', 15000);
        if ((await ui18c('window.laudaAPI.getQueue()')).schedule?.id !== schedMissing.id) throw new Error('Agendamento salvo foi perdido após tarefa apagada.');
        assertDecoyIntact();
        await ui18c(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Recriar tarefa no Windows').click()`);
        await waitStep(async () => (await ui18c('window.laudaAPI.getScheduleReconciliation()'))?.status === 'ok', 'RUN-18 reparo de tarefa apagada', 20000);
        if (!listTasksFor(profile18).some(name => name.toLowerCase() === schedMissing.taskName.toLowerCase())) {
          throw new Error('Recriar tarefa não registrou no Agendador Windows.');
        }
        await terminateTree(child18c);
        await waitStep(() => child18c.exitCode !== null, 'RUN-18 fechamento para simular app movido', 15000);
        fs.rmSync(path.join(userData(profile18), 'DevToolsActivePort'), { force: true });

        // Parte B2 (GI-15): aplicativo/clone movido -> detectar stale-target e atualizar para caminho atual.
        console.error('[run18] Parte B2: aplicativo/clone movido');
        const movedScheduler = new WindowsQueueScheduler(profile18, 'C:\\LaudaMovido\\electron.exe', ['C:\\LaudaMovido', `--lauda-profile-dir=${profile18}`], 'C:\\LaudaMovido');
        await movedScheduler.register(schedMissing);
        const child18d = launch(profile18);
        const ui18d = await connect(profile18, child18d);
        await waitStep(async () => (await ui18d('window.laudaAPI.getScheduleReconciliation()'))?.status === 'stale-target', 'RUN-18 detecção de aplicativo movido', 20000);
        const staleRecon = await ui18d('window.laudaAPI.getScheduleReconciliation()');
        if (!staleRecon.registeredCommand?.includes('LaudaMovido') || !staleRecon.canRepair) {
          throw new Error(`Reconciliação inválida para aplicativo movido: ${JSON.stringify(staleRecon)}`);
        }
        assertDecoyIntact();
        await waitStep(() => ui18d(`[...document.querySelectorAll('button')].some(b => b.textContent === 'Atualizar tarefa no Windows')`), 'RUN-18 botão atualizar tarefa', 15000);
        await ui18d(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Atualizar tarefa no Windows').click()`);
        await waitStep(async () => (await ui18d('window.laudaAPI.getScheduleReconciliation()'))?.status === 'ok', 'RUN-18 atualização de tarefa movida', 20000);
        const repairedXml = execFileSync(schtasks, ['/Query', '/TN', schedMissing.taskName, '/XML', 'ONE'], { windowsHide: true, encoding: 'utf8' });
        if (repairedXml.includes('LaudaMovido')) throw new Error('Tarefa reparada ainda aponta para caminho movido.');

        // Parte B3 (GI-15): remoção negada -> causa nativa real visível e no log, depois remoção recuperada.
        console.error('[run18] Parte B3: remoção negada');
        const prefix18 = taskName(profile18, '');
        const main18 = await connectSocket(await waitStep(() => child18d.inspector, 'RUN-18 inspector', 15000));
        await main18(`(() => { const cp = process.getBuiltinModule('child_process'); globalThis.run18ExecFile = cp.execFile; cp.execFile = (file, args, opts, cb) => { if (typeof opts === 'function') { cb = opts; opts = {}; } if (Array.isArray(args) && args.includes('/Delete') && args.some(a => String(a).toLowerCase().includes(${JSON.stringify(prefix18.toLowerCase())}))) { const err = Object.assign(new Error('Command failed'), { code: 1, stderr: 'ERRO: Acesso negado simulado na tarefa.' }); return cb(err, '', err.stderr); } return globalThis.run18ExecFile(file, args, opts, cb); }; return true; })()`);
        await ui18d('window.laudaAPI.cancelQueueSchedule()');
        await waitStep(async () => (await ui18d('window.laudaAPI.getScheduleReconciliation()'))?.status === 'orphan-tasks', 'RUN-18 detecção de remoção negada', 20000);
        const orphanRecon = await ui18d('window.laudaAPI.getScheduleReconciliation()');
        if (!orphanRecon.nativeError?.includes('Acesso negado simulado na tarefa') || orphanRecon.orphanTasks.length !== 1) {
          throw new Error(`Reconciliação não preservou causa nativa da remoção negada: ${JSON.stringify(orphanRecon)}`);
        }
        const mainLog18 = fs.readFileSync(path.join(profile18, 'logs', 'electron-main.log'), 'utf8');
        if (!mainLog18.includes('Acesso negado simulado na tarefa')) throw new Error('Log principal não registrou causa nativa real.');
        assertDecoyIntact();

        await main18('process.getBuiltinModule("child_process").execFile = globalThis.run18ExecFile; true');
        await waitStep(() => ui18d(`[...document.querySelectorAll('button')].some(b => b.textContent === 'Tentar remover novamente')`), 'RUN-18 botão tentar remover novamente', 15000);
        await ui18d(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Tentar remover novamente').click()`);
        await waitStep(async () => (await ui18d('window.laudaAPI.getScheduleReconciliation()'))?.status === 'ok', 'RUN-18 limpeza após remoção negada', 20000);
        if (listTasksFor(profile18).length !== 0) throw new Error('Tarefa órfã não foi removida após nova tentativa.');
        assertDecoyIntact();
        await terminateTree(child18d);
        await waitStep(() => child18d.exitCode !== null, 'RUN-18 encerramento final', 15000);

        report.run18 = {
          status: 'aprovado',
          closedAppScheduledOnce: true,
          persistedReorderFollowed: true,
          isolatedProfileUsed: true,
          scheduledTaskSelfRemoved: true,
          reopenedVerified: true,
          missingTaskDetectedAndRepaired: true,
          movedTargetDetectedAndUpdated: true,
          deniedRemovalNativeCauseLoggedAndRecovered: true,
          decoyProfileUntouched: true,
          scope: 'Fluxo completo Windows com aplicativo fechado, disparo nativo via schtasks.exe, reabertura e reconciliação (sem suspensão/logout físico).',
        };
      } finally {
        await killProfileElectron(profile18);
        for (const task of [...listTasksFor(profile18), ...listTasksFor(decoyProfile18)]) {
          try { execFileSync(schtasks, ['/Delete', '/TN', task, '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* noop */ }
        }
        if (process.env.APPDATA) {
          const realAppDataProfile = path.join(process.env.APPDATA, 'lauda-profiles', hash18);
          for (let attempt = 0; attempt < 10; attempt++) {
            try { fs.rmSync(realAppDataProfile, { recursive: true, force: true }); break; } catch { await sleep(100); }
          }
        }
      }
    }
  }
  if (run19) {
    const profile19 = path.join(temporary, 'profile-run19');
    const out19 = path.join(temporary, 'out-run19');
    const hookDir19 = path.join(temporary, 'run19-hook');
    const ctrlDir19 = path.join(temporary, 'run19-ctrl');
    fs.mkdirSync(hookDir19, { recursive: true });
    fs.mkdirSync(ctrlDir19, { recursive: true });
    fs.mkdirSync(out19, { recursive: true });
    const modeFile19 = path.join(ctrlDir19, 'mode.json');
    const releaseFile19 = path.join(ctrlDir19, 'release.txt');
    const sitecustomize19 = `
import json, os, pathlib, sys, time
ctrl = os.environ.get('LAUDA_RUN19_CONTROL')
if ctrl and any(a.endswith('request.json') for a in sys.argv) and 'run' in sys.argv:
    cfg_path = pathlib.Path(ctrl) / 'mode.json'
    import lauda.runner as lr
    def read_cfg():
        return json.loads(cfg_path.read_text(encoding='utf-8')) if cfg_path.exists() else {}
    def fake_run(options, progress=None, *, pause=None, cancel=None, on_event=None, **_kw):
        if progress:
            progress('asr', 0.2, 'aguardando controle run19')
        release = pathlib.Path(ctrl) / 'release.txt'
        pausing = False
        notified_resume_fail = False
        n = 0
        while not release.exists():
            if cancel is not None and cancel.is_set():
                raise lr.RecoveryFailed('Processamento cancelado.')
            cfg = read_cfg()
            if pause is not None and pause.is_set():
                if not pausing:
                    pausing = True
                    if cfg.get('refusePause'):
                        if on_event:
                            on_event('pausa_falhou', 'Não consegui pausar; próximos aguardando pausados; atual continua.')
                    else:
                        if on_event:
                            on_event('pausado', 'Processamento pausado em memória.')
                elif cfg.get('refusePause') and progress:
                    n += 1
                    progress('asr', 0.35, f'progresso após recusa {n}')
            elif pausing and (pause is None or not pause.is_set()):
                if cfg.get('refuseResume'):
                    if not notified_resume_fail and on_event:
                        notified_resume_fail = True
                        on_event('retoma_falhou', 'Não consegui retomar o processo; tentando novamente.')
                else:
                    pausing = False
                    notified_resume_fail = False
                    if on_event:
                        on_event('retomado', 'Processamento retomado do mesmo ponto.')
            time.sleep(0.05)
        from lauda.pipeline import process_media
        res = process_media(options, progress=progress)
        return res, [lr.Attempt(number=1, exit_code=0)]
    lr.run_with_recovery = fake_run
`;
    fs.writeFileSync(path.join(hookDir19, 'sitecustomize.py'), sitecustomize19.trimStart(), 'utf8');
    const run19Env = {
      PYTHONPATH: [hookDir19, path.join(root, 'src'), process.env.PYTHONPATH || ''].filter(Boolean).join(path.delimiter),
      LAUDA_RUN19_CONTROL: ctrlDir19,
    };
    const child19 = launch(profile19, [], run19Env);
    const ui19 = await connect(profile19, child19);
    const status19 = () => ui19(`document.querySelector('section[aria-label="Fila de processamento"] [role="status"]')?.textContent || ''`);
    const wait19 = async (fn, label) => {
      const limit = Date.now() + 20000;
      while (Date.now() < limit) {
        const value = await fn();
        if (value) return value;
        await sleep(100);
      }
      throw new Error(`Timeout run19 (${label}); status=${await status19()}; queue=${JSON.stringify(await ui19('window.laudaAPI.getQueue()'))}`);
    };
    const job19a = { ...options[0], output_dir: out19, model: 'tiny' };
    const job19b = { ...options[1], output_dir: out19, model: 'tiny' };

    // 1) Enfileira 2 arquivos, verifica opções capturadas e aviso em Configurações.
    console.error('[run19] step 1: enqueue + settings');
    fs.writeFileSync(modeFile19, JSON.stringify({ refusePause: false, refuseResume: true }), 'utf8');
    await ui19(`window.laudaAPI.enqueueJobs(${JSON.stringify([job19a, job19b])})`);
    await wait19(() => ui19(`Boolean([...document.querySelectorAll('li[data-queue-id] details summary')].find(s => s.textContent.includes('Detalhes')))`), 'queue details summary');
    await ui19(`[...document.querySelectorAll('li[data-queue-id] details summary')].find(s => s.textContent.includes('Detalhes')).click()`);
    await wait19(() => ui19(`document.body.innerText.includes('Opções capturadas:') && document.body.innerText.includes('modelo tiny')`), 'captured options');
    await ui19(`[...document.querySelectorAll('nav button')].find(b => b.textContent === 'Configurações').click()`);
    await wait19(() => ui19(`document.querySelector('header h2')?.textContent === 'Configurações' && !document.querySelector('[data-testid="page-loading-fallback"]')`), 'open settings');
    await ui19(`[...document.querySelectorAll('label')].find(b => b.textContent === 'Criar ZIP das entregas por padrão').control.click()`);
    await ui19(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Salvar configurações').click()`);
    await wait19(() => ui19(`document.body.innerText.includes('Configurações salvas.') && document.body.innerText.includes('novos arquivos adicionados') && document.body.innerText.includes('mantêm as opções capturadas ao entrar')`), 'settings message');
    await openSection(ui19, 'Novo trabalho');
    await wait19(() => ui19(`document.querySelector('header h2')?.textContent === 'Novo trabalho'`), 'back to job');

    // 2) Pausa confirmada em memória -> Retomada recusada -> Retomado -> Concluído.
    console.error('[run19] step 2: pause + resume refused + resume');
    await ui19('window.laudaAPI.startQueue()');
    await wait19(async () => (await status19()) === 'Em execução', 'running');
    await ui19(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Pausar fila').click()`);
    await wait19(async () => (await status19()) === 'Pausada' && (await ui19(`document.body.innerText.includes('Pausa em memória confirmada')`)), 'paused in memory');
    await ui19(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Retomar fila').click()`);
    await wait19(async () => (await status19()).includes('Retomada recusada'), 'resume refused');
    fs.writeFileSync(modeFile19, JSON.stringify({ refusePause: false, refuseResume: false }), 'utf8');
    await wait19(async () => (await status19()) === 'Em execução', 'resumed');

    // 3) Pausa recusada mesmo com progresso contínuo, mantendo próximo item aguardando.
    console.error('[run19] step 3: pause refused + progress');
    fs.writeFileSync(modeFile19, JSON.stringify({ refusePause: true, refuseResume: false }), 'utf8');
    await ui19(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Pausar fila').click()`);
    await wait19(async () => (await status19()).includes('Pausa recusada') && (await status19()).includes('próximos aguardando pausados; atual continua'), 'pause refused');
    await wait19(() => ui19(`document.body.innerText.includes('progresso após recusa')`), 'progress after pause refused');
    if (!(await status19()).includes('Pausa recusada')) throw new Error('Progresso posterior sobrescreveu cabeçalho de pausa recusada.');

    // 4) Parar a fila e confirmar estado Fila parada; depois agendar e concluir.
    console.error('[run19] step 4: stop + schedule + conclude');
    await ui19('window.laudaAPI.stopQueue()');
    await wait19(async () => (await status19()) === 'Fila parada', 'stopped');
    await ui19(`window.laudaAPI.scheduleQueue({startsAt:${JSON.stringify(new Date(Date.now() + 3600000).toISOString())},launchWhenClosed:false,wakeComputer:false})`);
    await wait19(async () => (await status19()) === 'Agendada', 'scheduled');
    await ui19('window.laudaAPI.cancelQueueSchedule()');
    fs.writeFileSync(releaseFile19, 'ok', 'utf8');
    await ui19('window.laudaAPI.clearFinished()');
    await ui19('window.laudaAPI.startQueue()');
    await wait19(async () => (await status19()) === 'Fila concluída', 'concluded');
    await terminateTree(child19);
    await until(() => child19.exitCode !== null);
    report.run19 = {
      status: 'aprovado',
      capturedOptionsVisible: true,
      settingsMessageAccurate: true,
      memoryPauseConfirmed: true,
      resumeRefusedVisible: true,
      pauseRefusedPersistedAcrossProgress: true,
      stoppedStateVisible: true,
      scheduledStateVisible: true,
      concludedStateVisible: true,
    };
  }
  if (run21) {
    const pkgOutDir = path.join(temporary, 'pkg-electron', 'Lauda Local');
    const pkgSummary = packageElectronApp({
      root,
      outDir: pkgOutDir,
      allowMissingBackend: true,
      allowSystemFfmpeg: true,
    });
    const profile21 = path.join(temporary, 'profile-run21');
    const pkgEnv = {
      ...process.env,
      LAUDA_PROFILE_DIR: profile21,
      LAUDA_TEST_APP_DATA: appData,
      LAUDA_TEST_HIDE: '1',
      LAUDA_OFFLINE: '1',
      HF_HUB_OFFLINE: '1',
      PYTHONUTF8: '1',
    };
    delete pkgEnv.LAUDA_TEST_USER_DATA;
    delete pkgEnv.ELECTRON_RUN_AS_NODE;
    const pkgChild = spawn(pkgSummary.executable, ['--remote-debugging-port=0'], {
      cwd: pkgOutDir,
      env: pkgEnv,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    pkgChild.stdout.resume();
    if (pkgChild.pid) process.send?.({ type: 'group-start', pid: pkgChild.pid });
    pkgChild.once('exit', () => { if (process.connected) process.send?.({ type: 'group-exit', pid: pkgChild.pid }); });
    pkgChild.on('error', error => { pkgChild.failure = error; });
    pkgChild.stderr.on('data', chunk => { pkgChild.logs = ((pkgChild.logs || '') + chunk).slice(-8000); });
    children.push(pkgChild);

    const ui21 = await connect(profile21, pkgChild);
    const title21 = await ui21(`document.querySelector('header h2')?.textContent || ''`);
    if (title21 !== 'Novo trabalho') {
      throw new Error(`Aplicativo empacotado não carregou a tela inicial: ${title21}`);
    }
    await ui21(`window.laudaAPI.savePrefs({ theme: 'escuro' })`);
    const savedTheme = JSON.parse(fs.readFileSync(path.join(profile21, 'ui.json'), 'utf8')).theme;
    if (savedTheme !== 'escuro') throw new Error('Aplicativo empacotado não persistiu ui.json no perfil.');
    const missingBackendError = await ui21(`window.laudaAPI.getHardwareInfo().then(() => '', err => String(err))`);
    if (!missingBackendError.includes('O motor Python não está no pacote')) {
      throw new Error(`Modo empacotado não acionou backendCommand esperado: ${missingBackendError}`);
    }
    const exeSuffix = process.platform === 'win32' ? '.exe' : '';
    const hasFfmpeg = fs.existsSync(path.join(pkgSummary.ffmpegDir, `ffmpeg${exeSuffix}`))
      && fs.existsSync(path.join(pkgSummary.ffmpegDir, `ffprobe${exeSuffix}`));
    if (!hasFfmpeg) throw new Error('ffmpeg/ffprobe ausentes em resources/ffmpeg/.');
    if (!fs.existsSync(path.join(root, 'dist', 'renderer', 'index.html'))) {
      throw new Error('Empacotamento removeu dist/ do frontend.');
    }
    await terminateTree(pkgChild);
    await until(() => pkgChild.exitCode !== null);
    report.run21 = {
      status: 'aprovado',
      packagedExecutableLaunched: true,
      prefsPersistedInProfile: true,
      missingBackendHandled: true,
      ffmpegStaged: true,
      distPreserved: true,
    };
  }
  if (run22) {
    console.error('[run22] preparing large fixtures');
    const profile22 = path.join(temporary, 'profile-run22');
    const out22 = path.join(temporary, 'out-run22');
    const logs22 = path.join(profile22, 'logs');
    const hookDir22 = path.join(temporary, 'run22-hook');
    fs.mkdirSync(logs22, { recursive: true });
    fs.mkdirSync(out22, { recursive: true });
    fs.mkdirSync(hookDir22, { recursive: true });
    fs.writeFileSync(path.join(profile22, 'ui.json'), JSON.stringify({ theme: 'auto', options: { output_dir: out22 } }), 'utf8');

    // 1) Biblioteca grande: 500 pastas x 4 arquivos = 2.000 resultados, incluindo .srt de 2.500 blocos e .data.json de 2.500 trechos com words[].
    const srtBlocks = [];
    const dataSegments = [];
    for (let i = 1; i <= 2500; i++) {
      srtBlocks.push(`${i}\n00:00:01,000 --> 00:00:02,000\nLegenda longa ${i}\n`);
      dataSegments.push({
        start: i,
        end: i + 0.8,
        text: `Segmento longo ${i}`,
        speaker: 'LOCUTOR 1',
        words: [{ word: `Segmento`, start: i, end: i + 0.4 }, { word: `longo`, start: i + 0.4, end: i + 0.8 }],
      });
    }
    const bigSrt = srtBlocks.join('\n');
    const bigDataJson = JSON.stringify({ segments: dataSegments, outputs: { zip: path.join(out22, 'job-0000', '.arquivos', 'pacote.zip') } });
    for (let i = 0; i < 500; i++) {
      const sub = path.join(out22, `job-${String(i).padStart(4, '0')}`, '.arquivos');
      fs.mkdirSync(sub, { recursive: true });
      fs.writeFileSync(path.join(sub, 'item.report.txt'), i === 0 ? Array.from({ length: 800 }, (_, n) => `Linha laudo ${n + 1}`).join('\n') : `Laudo ${i}`);
      fs.writeFileSync(path.join(sub, 'item.transcript.txt'), i === 0 ? 'Transcrição longa inicial' : `Transcrição ${i}`);
      fs.writeFileSync(path.join(sub, 'item.srt'), i === 0 ? bigSrt : `1\n00:00:00,000 --> 00:00:01,000\nBloco ${i}\n`);
      fs.writeFileSync(path.join(sub, 'item.data.json'), i === 0 ? bigDataJson : '{}');
    }

    // 2) Log grande (~8 MB) para validar leitura por cauda e polling incremental.
    const workerLog22 = path.join(logs22, 'lauda-worker.log');
    const logChunk = '2026-12-17T13:00:00Z INFO Linha de processamento de áudio com acentuação çãé\n'.repeat(500);
    const logFd = fs.openSync(workerLog22, 'w');
    for (let i = 0; i < 200; i++) fs.writeSync(logFd, logChunk);
    fs.closeSync(logFd);

    // 3) Fila grande (220 itens) + hook emitindo 50 progressos na mesma etapa antes de concluir.
    const sitecustomize22 = `
import pathlib, sys, time
if any(a.endswith('request.json') for a in sys.argv) and 'run' in sys.argv:
    import lauda.runner as lr
    from lauda.pipeline import process_media
    def fake_run(options, progress=None, **_kw):
        for i in range(1, 51):
            if progress:
                progress('asr', round(i / 60, 4), f'Janela {i}')
            time.sleep(0.004)
        res = process_media(options, progress=progress)
        return res, [lr.Attempt(number=1, exit_code=0)]
    lr.run_with_recovery = fake_run
`;
    fs.writeFileSync(path.join(hookDir22, 'sitecustomize.py'), sitecustomize22.trimStart(), 'utf8');
    const run22Env = {
      PYTHONPATH: [hookDir22, path.join(root, 'src'), process.env.PYTHONPATH || ''].filter(Boolean).join(path.delimiter),
    };

    const child22 = launch(profile22, [], run22Env);
    const ui22 = await connect(profile22, child22);
    const main22 = await connectSocket(await until(() => child22.inspector, 'inspector run22'));
    const wait22 = async (fn, label) => {
      const limit = Date.now() + 20000;
      while (Date.now() < limit) {
        const value = await fn();
        if (value) return value;
        await sleep(100);
      }
      throw new Error(`Timeout run22 (${label})`);
    };

    // Espia escritas reais no electron-queue.json sem alterar comportamento.
    await main22(`(() => {
      const fsMod = process.getBuiltinModule('fs');
      const queuePath = ${JSON.stringify(path.join(profile22, 'electron-queue.json'))};
      globalThis.run22QueueWrites = 0;
      const origRename = fsMod.renameSync;
      fsMod.renameSync = (src, dst) => {
        if (dst === queuePath) globalThis.run22QueueWrites++;
        return origRename(src, dst);
      };
      return true;
    })()`);

    console.error('[run22] step 1: subtitles pagination');
    await openSection(ui22, 'Legendas');
    await ui22(`(()=>{const e=document.querySelector('[aria-label="Buscar trabalhos"]');const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(e,'job-0000');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await wait22(() => ui22(`document.querySelectorAll('[aria-label="Trabalhos disponíveis"] button[aria-pressed]').length === 1`), 'buscar primeiro trabalho');
    await ui22(`document.querySelector('[aria-label="Trabalhos disponíveis"] button[aria-pressed]').click()`);
    await wait22(() => ui22(`document.body.innerText.includes('Mostrando 1–100 de 2500 legendas')`), 'subtitles pagination');
    const cueRowsRendered = await ui22(`document.querySelectorAll('tbody tr').length`);
    if (cueRowsRendered !== 100) throw new Error(`Esperadas 100 linhas de legenda paginadas; obtido ${cueRowsRendered}`);

    console.error('[run22] step 2: transcript pagination');
    await openSection(ui22, 'Transcrição');
    await wait22(() => ui22(`document.body.innerText.includes('Mostrando 1–100 de 2500 trechos')`), 'transcript pagination');

    console.error('[run22] step 3: log tail + incremental');
    await openSection(ui22, 'Log');
    await wait22(() => ui22(`document.body.innerText.includes('Exibindo 400 de')`), 'log tail pagination');
    const idleLogs = await ui22(`(async () => { const a = await window.laudaAPI.getLogs(); const b = await window.laudaAPI.getLogs(a.cursor); return { tailLen: a.workerLog.length, idleChanged: b.changed }; })()`);
    if (idleLogs.tailLen > 530000 || idleLogs.idleChanged !== false) {
      throw new Error(`Leitura de cauda/incremental de log inválida: ${JSON.stringify(idleLogs)}`);
    }
    fs.appendFileSync(workerLog22, '2026-12-17T13:05:00Z WARN Linha incremental RUN22\n', 'utf8');
    await wait22(() => ui22(`document.body.innerText.includes('Linha incremental RUN22')`), 'incremental log append');

    console.error('[run22] step 4: 220-item queue pagination + batched progress');
    await ui22(`[...document.querySelectorAll('nav button')].find(b => b.textContent === 'Novo trabalho').click()`);
    await wait22(() => ui22(`document.querySelector('header h2')?.textContent === 'Novo trabalho'`), 'back to job');
    const batch22 = Array.from({ length: 220 }, (_, i) => ({
      ...options[0],
      input_path: i === 0 ? options[0].input_path : path.join(temporary, `run22-media-${i}.wav`),
      output_dir: out22,
      model: 'tiny',
    }));
    await ui22(`window.laudaAPI.enqueueJobs(${JSON.stringify(batch22)})`);
    await wait22(() => ui22(`document.body.innerText.includes('Mostrando 1–100 de 220 itens')`), 'queue pagination');
    const queueRowsRendered = await ui22(`document.querySelectorAll('[data-queue-id]').length`);
    if (queueRowsRendered !== 100) throw new Error(`Esperados 100 itens paginados na fila; obtido ${queueRowsRendered}`);

    await ui22(`window.laudaAPI.startQueue()`);
    await wait22(async () => {
      const q = await ui22('window.laudaAPI.getQueue()');
      return q.items[0]?.status === 'done';
    }, 'first job done');
    await ui22(`window.laudaAPI.stopQueue()`);
    const writesCount = await main22('globalThis.run22QueueWrites');
    // 1 enqueue + 2 start/next + 1 done + 1 stop (+ eventuais transições de item 1 se iniciado) << 50+ writes!
    if (writesCount >= 18) {
      throw new Error(`Progresso causou escritas excessivas em electron-queue.json: ${writesCount}`);
    }
    const alerts22 = await ui22(`document.querySelector('[role="alert"]')?.textContent || ''`);
    if (alerts22) throw new Error(`Erro inesperado na UI durante RUN-22: ${alerts22}`);

    await terminateTree(child22);
    await until(() => child22.exitCode !== null);
    report.run22 = {
      status: 'aprovado',
      outputPaginationBounded: true,
      transcriptSummaryWithoutWords: true,
      logTailAndIncrementalOk: true,
      queuePaginationBounded: true,
      queueWritesFor50Progresses: writesCount,
    };
  }
  if (run23) {
    console.error('[run23] preparing isolated history + checkpoints fixtures');
    const profile23 = path.join(temporary, 'profile-run23');
    const out23 = path.join(temporary, 'out-run23');
    const media23 = path.join(temporary, 'media-run23');
    const cpRoot23 = path.join(profile23, 'checkpoints');
    fs.mkdirSync(out23, { recursive: true });
    fs.mkdirSync(media23, { recursive: true });
    fs.mkdirSync(cpRoot23, { recursive: true });

    const origRecent = path.join(media23, 'recente.wav');
    const origExpired = path.join(media23, 'antigo.mp4');
    const reportRecent = path.join(out23, 'recente.report.txt');
    const reportExpired = path.join(out23, 'antigo.report.txt');
    fs.writeFileSync(origRecent, 'ORIG-RECENTE', 'utf8');
    fs.writeFileSync(origExpired, 'ORIG-ANTIGO', 'utf8');
    fs.writeFileSync(reportRecent, 'LAUDO-RECENTE', 'utf8');
    fs.writeFileSync(reportExpired, 'LAUDO-ANTIGO', 'utf8');

    fs.writeFileSync(path.join(profile23, 'ui.json'), JSON.stringify({ theme: 'auto', history_max_entries: 60, options: { output_dir: out23 } }), 'utf8');
    const seedHistory = [
      {
        finished_at: '2026-12-16T09:00:00',
        file_name: 'antigo.mp4',
        subject: 'reuniao antiga',
        input_path: origExpired,
        output_dir: out23,
        report_path: reportExpired,
        transcript_path: path.join(out23, 'antigo.transcript.txt'),
        status: 'ok',
        duration: 420,
        model: 'small',
        device: 'cpu',
        realtime_factor: 3.1,
        coverage: 0.94,
        gaps: 1,
        gap_seconds: 2.5,
        failures: 0,
        summarized: true,
        confidence: -0.31,
      },
      {
        finished_at: '2026-12-17T10:00:00',
        file_name: 'recente.wav',
        subject: 'depoimento recente',
        input_path: origRecent,
        output_dir: out23,
        report_path: reportRecent,
        transcript_path: path.join(out23, 'recente.transcript.txt'),
        status: 'ok',
        duration: 180,
        model: 'tiny',
        device: 'cpu',
        realtime_factor: 5.0,
        coverage: 0.99,
        gaps: 0,
        gap_seconds: 0,
        failures: 0,
        summarized: false,
        confidence: -0.19,
      },
      {
        finished_at: '2026-12-17T11:00:00',
        file_name: 'erro.wav',
        input_path: path.join(media23, 'erro.wav'),
        status: 'erro',
        detail: 'falha simulada run23',
      },
    ];
    fs.writeFileSync(path.join(profile23, 'history.json'), JSON.stringify(seedHistory, null, 2), 'utf8');

    const recentKey = 'aaa111-run23recent';
    const expiredKey = 'bbb222-run23expired';
    fs.mkdirSync(path.join(cpRoot23, recentKey), { recursive: true });
    fs.mkdirSync(path.join(cpRoot23, expiredKey), { recursive: true });
    const nowSec = Math.floor(Date.now() / 1000);
    fs.writeFileSync(
      path.join(cpRoot23, recentKey, 'state.json'),
      JSON.stringify({
        format_version: 1,
        key: recentKey,
        stage: 'asr',
        attempts: 1,
        saved_at: nowSec - 1800,
        wav: path.join(cpRoot23, recentKey, 'audio.wav'),
        result: {
          source: { name: 'recente.wav', path: origRecent },
          processing: { model: 'tiny', device: 'cpu' },
          segments: [{ id: 0, text: 'trecho salvo' }],
        },
      }),
      'utf8',
    );
    fs.writeFileSync(path.join(cpRoot23, recentKey, 'audio.wav'), Buffer.alloc(4096, 1));
    fs.writeFileSync(path.join(cpRoot23, recentKey, 'asr-windows.json'), '{"windows":[]}', 'utf8');

    fs.writeFileSync(
      path.join(cpRoot23, expiredKey, 'state.json'),
      JSON.stringify({
        format_version: 1,
        key: expiredKey,
        stage: 'extract',
        attempts: 2,
        saved_at: nowSec - (8 * 24 * 3600),
        wav: origExpired,
        result: {
          source: { name: 'antigo.mp4', path: origExpired },
          processing: { model: 'small', device: 'cpu' },
          segments: [],
          outputs: { 'report.txt': reportExpired },
        },
      }),
      'utf8',
    );
    fs.writeFileSync(path.join(cpRoot23, expiredKey, 'audio.wav'), Buffer.alloc(8192, 2));

    const child23 = launch(profile23);
    const ui23 = await connect(profile23, child23);

    await openSection(ui23, 'Arquivos');
    await until(() => ui23(`document.body.innerText.includes('Política atual: até 60 registros') && document.body.innerText.includes('Pontos de retomada (Checkpoints)')`), 'RUN-23 página Arquivos');

    // 1) Exporta histórico preservando todos os campos.
    const exportPath23 = path.join(temporary, 'run23-history-export.json');
    const exported23 = await ui23(`window.laudaAPI.exportHistory(${JSON.stringify(exportPath23)})`);
    if (exported23.canceled || exported23.count !== 3) throw new Error('Exportação RUN-23 falhou: ' + JSON.stringify(exported23));

    // 2) Limpa histórico via diálogo nativo na UI.
    await ui23(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Limpar histórico').click()`);
    await until(() => ui23(`Boolean(document.querySelector('#clear-history-title')?.closest('dialog')?.open)`), 'diálogo limpar histórico');
    await ui23(`[...document.querySelectorAll('dialog button')].find(b => b.textContent.trim() === 'Limpar somente o histórico').click()`);
    await until(async () => (await ui23('window.laudaAPI.getHistory()')).length === 0, 'histórico limpo');

    // 3) Prévia + importação preservando campos (subject, confidence, coverage, report_path).
    console.error('[run23] step 3: preview + import');
    const previewImport23 = await ui23(`window.laudaAPI.previewHistoryImport(${JSON.stringify(exportPath23)})`);
    if (previewImport23.canceled || previewImport23.preview?.totalInFile !== 3) throw new Error('Prévia de importação RUN-23 inválida.');
    const imported23 = await ui23(`window.laudaAPI.importHistory(${JSON.stringify(exportPath23)}, 'merge')`);
    if (imported23.total !== 3) throw new Error('Importação RUN-23 não restaurou 3 entradas.');
    const restoredHistory = await ui23('window.laudaAPI.getHistory()');
    if (restoredHistory[0].subject !== 'reuniao antiga' || Math.abs(restoredHistory[0].confidence - (-0.31)) > 1e-6 || restoredHistory[0].report_path !== reportExpired) {
      throw new Error('Importação RUN-23 perdeu campos: ' + JSON.stringify(restoredHistory[0]));
    }
    await ui23(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Atualizar').click()`);
    await until(() => ui23(`document.body.innerText.includes('Guardado: 3 registro(s)')`), 'UI atualizada com 3 registros');

    // 4) Redução de retenção com confirmação explícita.
    console.error('[run23] step 4: retention dialog');
    await ui23(`(() => { const input = document.querySelector('#history-retention-input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '2'); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await until(() => ui23(`document.querySelector('#history-retention-input')?.value === '2'`), 'input retenção = 2');
    await ui23(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Salvar retenção').click()`);
    await until(() => ui23(`Boolean(document.querySelector('#retention-confirm-title')?.closest('dialog')?.open)`), 'diálogo confirmação retenção');
    await ui23(`[...document.querySelectorAll('dialog button')].find(b => b.textContent.includes('Aplicar agora')).click()`);
    await until(async () => (await ui23('window.laudaAPI.getHistory()')).length === 2, 'retenção aplicada');

    // 5) Checkpoints: exibe espaço e idade, seleciona vencido, abre prévia e apaga seletivamente.
    console.error('[run23] step 5: selective checkpoint cleanup');
    await ui23(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Selecionar vencidos')).click()`);
    await ui23(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Pré-visualizar limpeza')).click()`);
    await until(() => ui23(`Boolean(document.querySelector('#checkpoint-preview-title')?.closest('dialog')?.open) && document.body.innerText.includes('antigo.mp4')`), 'diálogo prévia checkpoint');
    await ui23(`[...document.querySelectorAll('dialog button')].find(b => b.textContent.trim() === 'Confirmar exclusão dos checkpoints').click()`);
    await until(async () => (await ui23('window.laudaAPI.listCheckpoints()')).items.length === 1, 'exclusão seletiva checkpoint');

    if (fs.existsSync(path.join(cpRoot23, expiredKey)) || !fs.existsSync(path.join(cpRoot23, recentKey))) {
      throw new Error('Limpeza seletiva removeu o checkpoint errado.');
    }
    if (fs.readFileSync(origRecent, 'utf8') !== 'ORIG-RECENTE' || fs.readFileSync(origExpired, 'utf8') !== 'ORIG-ANTIGO' || fs.readFileSync(reportRecent, 'utf8') !== 'LAUDO-RECENTE' || fs.readFileSync(reportExpired, 'utf8') !== 'LAUDO-ANTIGO') {
      throw new Error('Originais ou resultados foram modificados na limpeza seletiva!');
    }
    const alerts23 = await ui23(`document.querySelector('[role="alert"]')?.textContent || ''`);
    if (alerts23) throw new Error(`Erro inesperado na UI durante RUN-23: ${alerts23}`);

    await terminateTree(child23);
    await until(() => child23.exitCode !== null);
    report.run23 = {
      status: 'aprovado',
      historyExportImportPreservedFields: true,
      retentionPolicyAppliedWithConfirmation: true,
      checkpointSpaceAndAgeDisplayed: true,
      checkpointPreviewAndSelectiveDeleteOk: true,
      originalsAndResultsPreserved: true,
    };
  }
  if (run24) {
    console.error('[run24] starting accessibility and keyboard smoke');
    const profile24 = path.join(temporary, 'profile-run24');
    const outDir24 = path.join(temporary, 'out-run24');
    const cpRoot24 = path.join(profile24, 'checkpoints');
    fs.mkdirSync(outDir24, { recursive: true });
    fs.mkdirSync(cpRoot24, { recursive: true });

    const jobDir24 = path.join(outDir24, '2026-12-17_auditoria');
    fs.mkdirSync(jobDir24, { recursive: true });
    const srtA = path.join(jobDir24, 'sessao_a.srt');
    const srtB = path.join(jobDir24, 'sessao_b.srt');
    const dataA = path.join(jobDir24, 'sessao_a.data.json');
    fs.writeFileSync(srtA, '1\n00:01:23,450 --> 00:01:27,800\nPrimeira legenda\n', 'utf8');
    fs.writeFileSync(srtB, '1\n00:00:05,000 --> 00:00:09,000\nSegunda legenda\n', 'utf8');
    fs.writeFileSync(dataA, JSON.stringify({ segments: [{ start: 83, end: 87, speaker: 'SPEAKER_00', text: 'Primeira fala' }], outputs: {} }), 'utf8');

    const hist24 = [
      {
        finished_at: '2026-12-17T14:30:00',
        file_name: 'sessao_a.wav',
        input_path: path.join(temporary, 'sessao_a.wav'),
        output_dir: jobDir24,
        report_path: srtA,
        transcript_path: srtA,
        status: 'ok',
        duration: 180,
        model: 'small',
        device: 'cpu',
        realtime_factor: 1.5,
        coverage: 0.98,
      },
      {
        finished_at: '2026-12-17T15:00:00',
        file_name: 'sessao_b.wav',
        input_path: path.join(temporary, 'sessao_b.wav'),
        output_dir: jobDir24,
        report_path: srtB,
        transcript_path: srtB,
        status: 'ok',
        duration: 90,
        model: 'tiny',
        device: 'cpu',
        realtime_factor: 2.1,
        coverage: 0.95,
      },
    ];
    fs.writeFileSync(path.join(profile24, 'history.json'), JSON.stringify(hist24, null, 2), 'utf8');
    fs.writeFileSync(path.join(profile24, 'ui.json'), JSON.stringify({ options: { output_dir: outDir24 } }, null, 2), 'utf8');

    const child24 = launch(profile24);
    const ui24 = await connect(profile24, child24);
    await until(() => ui24('Boolean(window.laudaAPI && document.querySelector("a.skip-link"))'), 'RUN-24 pronto');

    const sendKey = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
      await ui24.cdp('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key,
        code,
        windowsVirtualKeyCode,
        modifiers,
        ...(key === 'Enter' ? { text: '\r', unmodifiedText: '\r' } : {}),
      });
      await ui24.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, modifiers });
    };
    const wait24 = async (fn, label) => {
      const limit = Date.now() + 10000;
      while (Date.now() < limit) {
        const value = await fn();
        if (value) return value;
        await sleep(80);
      }
      throw new Error(`Timeout RUN-24 (10s): ${label}`);
    };

    // 1) Skip link é o primeiro foco de Tab e move o foco para #main-content.
    console.error('[run24] step 1: skip link');
    await ui24(`document.body.focus()`);
    await sendKey('Tab', 'Tab', 9);
    const skipFocused = await ui24(`document.activeElement?.classList.contains('skip-link')`);
    if (!skipFocused) throw new Error('Skip link não recebeu o primeiro Tab.');
    await ui24(`document.activeElement.click()`);
    const mainFocused = await ui24(`document.activeElement?.id === 'main-content'`);
    if (!mainFocused) throw new Error('Skip link não moveu foco para #main-content.');

    // 2) Navegação por setas na Sidebar + atualização de document.title e aria-current.
    console.error('[run24] step 2: sidebar arrow nav');
    await ui24(`document.querySelector('nav[aria-label="Navegação principal"] button')?.focus()`);
    await sendKey('ArrowDown', 'ArrowDown', 40);
    await sendKey('Enter', 'Enter', 13);
    await wait24(() => ui24(`document.title.startsWith('Resultados') && document.querySelector('nav button[aria-current="page"]')?.textContent === 'Resultados'`), 'Sidebar ArrowDown + Enter');

    // 3) Fila: Alt+ArrowUp mantém o foco no item movido e anuncia a posição.
    console.error('[run24] step 3: queue Alt+ArrowUp');
    await ui24(`document.querySelector('nav button')?.click()`);
    await wait24(() => ui24(`document.title.startsWith('Novo trabalho')`), 'volta para Novo Trabalho');
    await ui24(`window.laudaAPI.pauseQueue()`);
    const qOpts24 = media.map(input_path => ({
      input_path, output_dir: outDir24, model: 'tiny', device: 'cpu', compute_type: 'int8',
      language: 'auto', beam_size: 1, temperature: 0, diarize: false, summarize: false,
      auto_title: false, visual: false, subtitle_density: 'equilibrada',
    }));
    await ui24(`window.laudaAPI.enqueueJobs(${JSON.stringify(qOpts24)})`);
    await wait24(() => ui24(`document.querySelectorAll('li[data-queue-id]').length === 2`), 'fila RUN-24 com 2 itens');
    const secondId24 = await ui24(`document.querySelectorAll('li[data-queue-id]')[1].dataset.queueId`);
    await ui24(`document.querySelectorAll('li[data-queue-id]')[1].focus()`);
    await sendKey('ArrowUp', 'ArrowUp', 38, 1); // Alt+ArrowUp
    await wait24(() => ui24(`document.querySelector('li[data-queue-id]')?.dataset.queueId === ${JSON.stringify(secondId24)}`), 'Alt+ArrowUp reordenou fila');
    await wait24(() => ui24(`document.activeElement?.dataset?.queueId === ${JSON.stringify(secondId24)}`), 'Alt+ArrowUp preservou foco no item');
    await wait24(() => ui24(`[...document.querySelectorAll('[role="status"]')].some(el => el.textContent.includes('posição 1 de 2'))`), 'anúncio de posição na fila');

    // RUN-49: edição por teclado não reordena a fila nem submete outro formulário.
    await ui24(`document.querySelector('li[data-queue-id] button[aria-label^="Falantes deste vídeo"]').click()`);
    await ui24(`[...document.querySelector('li[data-queue-id] fieldset').querySelectorAll('button')].find(b => b.textContent.includes('Adicionar falante')).click()`);
    await wait24(() => ui24(`document.activeElement?.getAttribute('aria-label')?.startsWith('Falante 1 em ')`), 'lista de falantes foca novo campo');
    await sendKey('Enter', 'Enter', 13);
    await wait24(() => ui24(`document.activeElement?.getAttribute('aria-label')?.startsWith('Falante 2 em ')`), 'Enter cria segunda linha');
    await sendKey('Tab', 'Tab', 9);
    await wait24(() => ui24(`document.activeElement?.getAttribute('aria-label')?.startsWith('Remover falante 2 em ')`), 'Tab acessa Remover');
    await sendKey('Enter', 'Enter', 13);
    await wait24(() => ui24(`document.activeElement?.getAttribute('aria-label')?.startsWith('Falante 1 em ')`), 'Remover devolve foco ao campo anterior');
    const speakerTargets24 = await ui24(`(() => {
      const editor = document.querySelector('li[data-queue-id] fieldset');
      return [...editor.querySelectorAll('button')].every(button => {
        const rect = button.getBoundingClientRect();
        return rect.width >= 24 && rect.height >= 24 && Boolean(button.getAttribute('aria-label') || button.textContent.trim());
      }) && [...editor.querySelectorAll('input')].every(input => document.getElementById(input.getAttribute('aria-describedby')) || input.getAttribute('aria-label'));
    })()`);
    assert.equal(speakerTargets24, true, 'Editor deve ter alvos >= 24px e nomes acessíveis');
    assert.equal(await ui24(`document.querySelector('li[data-queue-id]').dataset.queueId`), secondId24);

    // 4) Legendas: tabela com caption, scope="col", leitura de horário falada, navegação por setas e feedback ao copiar.
    console.error('[run24] step 4: subtitles + file tabs');
    await openSection(ui24, 'Legendas');
    await ui24(`[...document.querySelectorAll('[aria-label="Trabalhos disponíveis"] button')].find(b => b.textContent.includes('sessao_a')).click()`);
    await wait24(() => ui24(`document.querySelectorAll('[role="tabpanel"]:not([hidden]) [aria-label="Arquivos de resultado disponíveis"] button').length === 1`), '2 arquivos de legenda');
    await wait24(() => ui24(`document.querySelector('[role="tabpanel"]:not([hidden]) table tbody td .sr-only')?.textContent.includes('1 minuto e 23 segundos')`), 'conteúdo da legenda selecionada carregado');
    const subtitleCheck = await ui24(`(() => {
      const table = document.querySelector('[role="tabpanel"]:not([hidden]) table');
      const caption = table?.querySelector('caption')?.textContent || '';
      const cols = [...(table?.querySelectorAll('th[scope="col"]') || [])].map(th => th.textContent);
      const spoken = table?.querySelector('tbody td .sr-only')?.textContent || '';
      return { hasCaption: Boolean(caption), cols, spoken };
    })()`);
    if (!subtitleCheck.hasCaption || subtitleCheck.cols.join(',') !== 'Tempo,Legenda' || !subtitleCheck.spoken.includes('De 1 minuto e 23 segundos até 1 minuto e 28 segundos')) {
      throw new Error('Tabela de legendas sem acessibilidade/leitura esperada: ' + JSON.stringify(subtitleCheck));
    }
    await ui24(`document.querySelector('[role="tabpanel"]:not([hidden]) [aria-label="Arquivos de resultado disponíveis"] button')?.focus()`);
    await sendKey('ArrowRight', 'ArrowRight', 39);
    const secondTabFocused = await ui24(`document.activeElement?.closest('[aria-label="Arquivos de resultado disponíveis"]') !== null`);
    if (!secondTabFocused) throw new Error('Navegação por setas entre abas de resultado falhou.');
    const main24 = await connectSocket(await until(() => child24.inspector, 'inspetor RUN-24'));
    await main24(`(() => { const clipboard = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json')('electron').clipboard; clipboard.writeText = text => { globalThis.run24Copied = text; }; })()`);
    await ui24(`[...document.querySelectorAll('[role="tabpanel"]:not([hidden]) button')].find(b => b.textContent.includes('Copiar')).click()`);
    await wait24(() => ui24(`[...document.querySelectorAll('[role="status"]')].some(el => el.textContent.includes('Copiado para a área de transferência.'))`), 'feedback de cópia ausente');
    assert.ok(await main24(`Boolean(globalThis.run24Copied)`));

    // 5) Arquivos: setas na tabela, diálogo nativo foca botão seguro Cancelar e Esc devolve foco ao disparador.
    console.error('[run24] step 5: files table + dialog');
    await openSection(ui24, 'Arquivos');
    await wait24(() => ui24(`document.querySelectorAll('tbody button').length === 2`), '2 linhas de histórico');
    await ui24(`document.querySelector('tbody button')?.focus()`);
    await sendKey('ArrowDown', 'ArrowDown', 40);
    await sendKey('Enter', 'Enter', 13);
    await wait24(() => ui24(`document.querySelectorAll('tbody button')[1]?.getAttribute('aria-pressed') === 'true'`), 'seleção no histórico via teclado');
    await ui24(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Limpar histórico').focus()`);
    await ui24(`document.activeElement.click()`);
    await wait24(() => ui24(`Boolean(document.querySelector('#clear-history-title')?.closest('dialog')?.open)`), 'diálogo limpar histórico abriu');
    const cancelFocused = await ui24(`document.activeElement?.textContent?.trim() === 'Cancelar'`);
    if (!cancelFocused) throw new Error('Foco inicial do diálogo não foi para o botão seguro Cancelar.');
    await sendKey('Escape', 'Escape', 27);
    await wait24(() => ui24(`!document.querySelector('#clear-history-title')?.closest('dialog')?.open`), 'Esc fechou diálogo');
    const focusReturned = await ui24(`document.activeElement?.textContent?.trim() === 'Limpar histórico'`);
    if (!focusReturned) throw new Error('Foco não retornou ao botão disparador após Esc.');

    // 6) Auditoria de nomes acessíveis, tamanho mínimo de alvo (>= 24x24) e zoom 200% / viewport 960x680.
    console.error('[run24] step 6: all pages audit + zoom');
    const auditPage = async (pageLabel, settingsTab) => {
      await openSection(ui24, pageLabel);
      if (settingsTab) await openSettingsTab(ui24, settingsTab);
      await sleep(80);
      return ui24(`(() => {
        const badButtons = [];
        for (const btn of document.querySelectorAll('button')) {
          const rect = btn.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;
          const label = (btn.getAttribute('aria-label') || btn.textContent || '').trim();
          if (!label) badButtons.push({ html: btn.outerHTML.slice(0, 80), reason: 'no-name' });
          if (rect.width < 24 || rect.height < 24) badButtons.push({ label, width: rect.width, height: rect.height, reason: 'small-target' });
        }
        const badInputs = [];
        for (const el of document.querySelectorAll('input, select, textarea')) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;
          const hasFor = el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
          const hasWrap = el.closest('label');
          const hasAria = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby');
          if (!hasFor && !hasWrap && !hasAria) badInputs.push(el.outerHTML.slice(0, 80));
        }
        return { badButtons, badInputs };
      })()`);
    };

    const pageAudits = {};
    for (const label of ['Novo trabalho', 'Resultados', 'Editor de vídeo', 'Logs', 'Transcrição', 'Legendas', 'Arquivos', 'Desempenho', 'Configurações', 'Ajuda']) {
      const res = await auditPage(label);
      if (res.badButtons.length || res.badInputs.length) {
        throw new Error(`Falha de acessibilidade em ${label}: ${JSON.stringify(res)}`);
      }
      pageAudits[label] = true;
    }
    for (const tab of ['Resumo e IA (Ollama)', 'Pessoas e Vozes', 'Manutenção e Dados']) {
      const res = await auditPage('Configurações', tab);
      if (res.badButtons.length || res.badInputs.length) throw new Error(`Falha de acessibilidade em ${tab}: ${JSON.stringify(res)}`);
      pageAudits[tab] = true;
    }

    await ui24.cdp('Emulation.setDeviceMetricsOverride', { width: 640, height: 453, deviceScaleFactor: 2, mobile: false });
    await sleep(100);
    const zoomAudit = await ui24(`(() => {
      const rootOverflow = document.documentElement.scrollWidth > window.innerWidth + 1;
      const aside = document.querySelector('aside');
      const asideOverflow = getComputedStyle(aside).overflowY;
      return { rootOverflow, asideOverflow, innerWidth: window.innerWidth };
    })()`);
    if (zoomAudit.rootOverflow || !['auto', 'scroll'].includes(zoomAudit.asideOverflow)) {
      throw new Error('Layout falhou em zoom/escala reduzida: ' + JSON.stringify(zoomAudit));
    }

    await terminateTree(child24);
    await until(() => child24.exitCode !== null);
    report.run24 = {
      status: 'aprovado',
      skipLinkAndMainFocus: true,
      sidebarArrowNavigationAndTitle: true,
      queueReorderPreservedFocus: true,
      speakerListKeyboardFocusAndTargets: true,
      subtitlesSpokenTimeRangeAndCopyStatus: true,
      historyArrowsDialogFocusAndEscapeReturn: true,
      allPagesNamedAndTargetSized: Object.keys(pageAudits).length,
      zoomAndScaleNoOverflow: true,
    };
  }
  if (run25) {
    console.error('[run25] starting recurrence, windows, and conditions smoke');
    const profile25 = path.join(temporary, 'profile-run25');
    const outDir25 = path.join(temporary, 'out-run25');
    fs.mkdirSync(profile25, { recursive: true });
    fs.mkdirSync(outDir25, { recursive: true });
    fs.writeFileSync(path.join(profile25, 'ui.json'), JSON.stringify({ options: { output_dir: outDir25 } }, null, 2), 'utf8');

    const child25 = launch(profile25);
    const ui25 = await connect(profile25, child25);
    await until(() => ui25('Boolean(window.laudaAPI && document.querySelector("details summary"))'), 'RUN-25 pronto');

    const qOpts25 = media.map(input_path => ({
      input_path, output_dir: outDir25, model: 'tiny', device: 'cpu', compute_type: 'int8',
      language: 'auto', beam_size: 1, temperature: 0, diarize: false, summarize: false,
      auto_title: false, visual: false, subtitle_density: 'equilibrada',
    }));
    await ui25(`window.laudaAPI.enqueueJobs(${JSON.stringify(qOpts25)})`);
    await until(() => ui25(`document.querySelectorAll('li[data-queue-id]').length === 2`), 'fila RUN-25 com 2 itens');

    // 1) Configura recorrência semanal + janela + condições pela UI e salva.
    console.error('[run25] step 1: configure weekly + window + conditions');
    await ui25(`(() => {
      const details = document.querySelector('details');
      if (details) details.open = true;
      const setChecked = (labelText, next) => {
        const label = [...document.querySelectorAll('label')].find(l => l.textContent.includes(labelText));
        const input = label?.htmlFor ? document.getElementById(label.htmlFor) : label?.querySelector('input[type="checkbox"]');
        if (!input) throw new Error('Checkbox não encontrado: ' + labelText);
        if (input.checked !== next) input.click();
      };
      const setVal = (el, val) => {
        const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const future = new Date(Date.now() + 3600000);
      const localDt = new Date(future.getTime() - future.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      setVal(document.querySelector('input[aria-label="Data e hora de início da fila"]'), localDt);
      setVal(document.querySelector('select[aria-label="Recorrência do agendamento"]'), 'weekly');
      setChecked('Limitar janela de execução', true);
      setChecked('Somente na tomada', true);
      setChecked('Aguardar computador ocioso', true);
      setChecked('Abrir o Lauda automaticamente no Windows', false);
    })()`);
    await until(() => ui25(`Boolean(document.querySelector('input[aria-label="Horário de encerramento da janela"]') && document.querySelector('input[aria-label="Minutos de ociosidade"]'))`), 'campos de janela e ociosidade visíveis');
    console.error('[run25] step 1b: fill window + idle and submit schedule');
    await ui25(`(() => {
      const setVal = (el, val) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setVal(document.querySelector('input[aria-label="Horário de encerramento da janela"]'), '06:00');
      setVal(document.querySelector('input[aria-label="Minutos de ociosidade"]'), '7');
    })()`);
    await until(() => ui25(`document.querySelector('input[aria-label="Minutos de ociosidade"]')?.value === '7'`), 'React atualizou minutos de ociosidade');
    await ui25(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Agendar fila').click()`);
    await until(() => ui25(`document.body.innerText.includes('Semanal') && document.body.innerText.includes('somente na tomada') && document.body.innerText.includes('ocioso há 7 min')`), 'resumo semanal/janela/condições na UI');
    console.error('[run25] step 1c: check disk persistence');

    // Confirma persistência em disco.
    const queueFile25 = path.join(profile25, 'electron-queue.json');
    await until(() => fs.existsSync(queueFile25) && JSON.parse(fs.readFileSync(queueFile25, 'utf8')).schedule?.recurrence === 'weekly', 'electron-queue.json persistido');
    const saved25 = JSON.parse(fs.readFileSync(queueFile25, 'utf8'));
    if (saved25.schedule.windowEndTime !== '06:00' || !saved25.schedule.requireAcPower || !saved25.schedule.requireIdle || saved25.schedule.idleMinutes !== 7) {
      throw new Error('Campos de recorrência/janela/condições não persistidos: ' + JSON.stringify(saved25.schedule));
    }

    // 2) Reordenação preserva agendamento recorrente.
    console.error('[run25] step 2: reorder');
    const beforeIds25 = await ui25(`[...document.querySelectorAll('li[data-queue-id]')].map(el => el.dataset.queueId)`);
    await ui25(`document.querySelectorAll('button[aria-label^="Subir "]')[1].click()`);
    await until(async () => {
      const ids = await ui25(`[...document.querySelectorAll('li[data-queue-id]')].map(el => el.dataset.queueId)`);
      return ids[0] === beforeIds25[1];
    }, 'reordenação com agendamento recorrente');
    const stateAfterReorder = await ui25('window.laudaAPI.getQueue()');
    if (stateAfterReorder.schedule?.id !== saved25.schedule.id) {
      throw new Error('Reordenação alterou ou apagou o agendamento recorrente.');
    }

    // 3) Cancelamento/pausa manual remove o agendamento e mantém pausada.
    await ui25(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancelar agendamento').click()`);
    await until(async () => (await ui25('window.laudaAPI.getQueue()')).schedule === null, 'cancelamento de agendamento recorrente');

    await terminateTree(child25);
    await until(() => child25.exitCode !== null);

    // 4) Reabertura após janela única expirada não executa fora da janela e informa pausa.
    console.error('[run25] step 4: reopen after expired window');
    const expiredStart = new Date(Date.now() - 4 * 3600000);
    const expiredEnd = new Date(Date.now() - 2 * 3600000);
    const endClock = `${String(expiredEnd.getHours()).padStart(2, '0')}:${String(expiredEnd.getMinutes()).padStart(2, '0')}`;
    const startClock = `${String(expiredStart.getHours()).padStart(2, '0')}:${String(expiredStart.getMinutes()).padStart(2, '0')}`;
    const diskStore = JSON.parse(fs.readFileSync(queueFile25, 'utf8'));
    diskStore.paused = false;
    diskStore.schedule = {
      id: 'expired-window-run25',
      startsAt: expiredStart.toISOString(),
      localStartTime: startClock,
      launchWhenClosed: false,
      wakeComputer: false,
      recurrence: 'once',
      windowEndTime: endClock === startClock ? `${String((expiredEnd.getHours() + 1) % 24).padStart(2, '0')}:${String(expiredEnd.getMinutes()).padStart(2, '0')}` : endClock,
      pauseAtWindowEnd: true,
    };
    fs.writeFileSync(queueFile25, JSON.stringify(diskStore, null, 2), 'utf8');

    fs.rmSync(path.join(userData(profile25), 'DevToolsActivePort'), { force: true });
    const child25b = launch(profile25);
    const ui25b = await connect(profile25, child25b);
    await until(() => ui25b(`document.body.innerText.includes('Janela agendada encerrada')`), 'aviso de janela expirada na reabertura');
    const reopenedQueue25 = await ui25b('window.laudaAPI.getQueue()');
    if (!reopenedQueue25.paused || reopenedQueue25.running || reopenedQueue25.schedule !== null) {
      throw new Error('Janela única expirada não manteve fila pausada com segurança: ' + JSON.stringify(reopenedQueue25));
    }

    await terminateTree(child25b);
    await until(() => child25b.exitCode !== null);
    report.run25 = {
      status: 'aprovado',
      weeklyWindowAndConditionsPersisted: true,
      reorderPreservedSchedule: true,
      expiredOneShotWindowPausedSafely: true,
    };
  }
  if (run27) {
    console.error('[run27] starting transcript editor, audio clip player, and re-export smoke');
    const profile27 = path.join(temporary, 'profile-run27');
    const outDir27 = path.join(temporary, 'out-run27');
    const jobDir27 = path.join(outDir27, 'reuniao');
    const workDir27 = path.join(jobDir27, '.arquivos');
    fs.mkdirSync(profile27, { recursive: true });
    fs.mkdirSync(workDir27, { recursive: true });
    fs.writeFileSync(path.join(profile27, 'ui.json'), JSON.stringify({ options: { output_dir: outDir27 } }, null, 2), 'utf8');

    const media27 = path.join(jobDir27, 'reuniao.wav');
    const sr = 16000;
    const frames = sr * 4;
    const wavBuf = Buffer.alloc(44 + frames * 2);
    wavBuf.write('RIFF', 0, 'ascii');
    wavBuf.writeUInt32LE(36 + frames * 2, 4);
    wavBuf.write('WAVE', 8, 'ascii');
    wavBuf.write('fmt ', 12, 'ascii');
    wavBuf.writeUInt32LE(16, 16);
    wavBuf.writeUInt16LE(1, 20);
    wavBuf.writeUInt16LE(1, 22);
    wavBuf.writeUInt32LE(sr, 24);
    wavBuf.writeUInt32LE(sr * 2, 28);
    wavBuf.writeUInt16LE(2, 32);
    wavBuf.writeUInt16LE(16, 34);
    wavBuf.write('data', 36, 'ascii');
    wavBuf.writeUInt32LE(frames * 2, 40);
    for (let i = 0; i < frames; i++) {
      wavBuf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / sr) * 10000), 44 + i * 2);
    }
    fs.writeFileSync(media27, wavBuf);
    const mediaShaBefore27 = createHash('sha256').update(wavBuf).digest('hex');

    const data27Path = path.join(workDir27, 'reuniao.data.json');
    const seedScript = `
import json, sys
from pathlib import Path
from lauda.archive import write_archive
from lauda.config import JobOptions, OutputPaths
from lauda.pipeline import _write_outputs
from lauda.report import write_report
from lauda.serialize import write_json
from lauda.types import (
    AudioDiagnostics, DiarizationInfo, JobResult, LanguageInfo, ProbeResult,
    ProcessingInfo, SegmentInfo, SourceInfo, SpeakerStat, SummaryInfo, VisualInfo,
)

media = Path(sys.argv[1])
out_dir = Path(sys.argv[2])
job_dir = Path(sys.argv[3])
work_dir = Path(sys.argv[4])

result = JobResult(
    source=SourceInfo(path=str(media), name=media.name, size_bytes=media.stat().st_size, size_human="125 KB", sha256=sys.argv[5], modified_at="2026-12-17T12:00:00"),
    probe=ProbeResult(duration=4.0),
    processing=ProcessingInfo(app_name="Lauda Local", app_version="0.22.0-beta", engine="faster-whisper", model="tiny", device="cpu", compute_type="int8", finished_at="2026-12-17T12:01:00"),
    language=LanguageInfo(code="pt", probability=0.99, source="auto"),
    diagnostics=AudioDiagnostics(),
    text="Bom dia equipe. Vamos revisar o plano.",
    segments=[
        SegmentInfo(id=0, start=0.0, end=1.8, text="Bom dia equipe.", speaker="SPEAKER_00"),
        SegmentInfo(id=1, start=2.0, end=3.8, text="Vamos revisar o plano.", speaker="SPEAKER_01"),
    ],
    diarization=DiarizationInfo(
        available=True, backend="ecapa", speaker_count=2,
        speakers=[SpeakerStat(speaker="SPEAKER_00", seconds=1.8, ratio=0.5, segments=1), SpeakerStat(speaker="SPEAKER_01", seconds=1.8, ratio=0.5, segments=1)],
    ),
    summary=SummaryInfo(available=False, reason="desligado"),
    visual=VisualInfo(enabled=False, reason="desligada"),
)
opts = JobOptions(input_path=media, output_dir=out_dir, write_txt=True, write_transcript=True, write_json=True, write_srt=True, write_vtt=False)
result.processing.effective_options = opts.to_dict()
paths = OutputPaths(base_dir=work_dir, stem="reuniao", job_dir=job_dir, job_name="reuniao")
outputs = _write_outputs(paths, result, opts)
outputs["zip"] = str(paths.archive)
outputs["original"] = str(media)
result.outputs = outputs
write_json(paths.data_json, result)
write_report(paths.report_txt, result)
write_archive(paths)
`;
    execFileSync(python, ['-c', seedScript, media27, outDir27, jobDir27, workDir27, mediaShaBefore27], {
      cwd: root,
      env: { ...process.env, PYTHONPATH: path.join(root, 'src'), PYTHONUTF8: '1' },
    });

    if (run28) {
      const data = JSON.parse(fs.readFileSync(data27Path, 'utf8'));
      data.asr_reviews = [{ segment_index: 1, segment_id: 1, start: 2, end: 3.8,
        reasons: ['avg_logprob'], pass1: { text: 'Vamos revisar o plano.' },
        pass2: { text: 'Vamos conferir o plano.' }, delta_avg_logprob: 0.25,
        status: 'review', automatically_applied: false }];
      fs.writeFileSync(data27Path, JSON.stringify(data), 'utf8');
    }
    const child27 = launch(profile27);
    const ui27 = await connect(profile27, child27);
    await until(() => ui27('Boolean(window.laudaAPI && document.querySelector("nav button"))'), 'RUN-27 pronto');

    // Abre a aba Texto Corrido (Transcrição) e entra no modo Editar.
    await openSection(ui27, 'Transcrição');
    await until(() => ui27(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Editar'))`), 'botão Editar visível');
    if (run28) {
      await until(() => ui27(`Boolean(document.querySelector('section[aria-label="Revisão da segunda passada"] details'))`), 'comparação seletiva visível');
      await ui27(`document.querySelector('section[aria-label="Revisão da segunda passada"] summary').click()`);
      assert.ok(await ui27(`document.querySelector('section[aria-label="Revisão da segunda passada"]').innerText.includes('Vamos conferir o plano.')`));
    }
    await ui27(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Editar').click()`);
    await until(() => ui27(`Boolean(document.querySelector('button[aria-label^="Ouvir trecho 1"]'))`), 'editor aberto');

    // 1) Ouve o trecho 1 e confirma <audio> contínuo carregado via streaming local autenticado.
    await ui27(`document.querySelector('button[aria-label^="Ouvir trecho 1"]').click()`);
    await until(() => ui27(`(() => { const a = document.querySelector('section[aria-label="Player contínuo sincronizado"] audio'); return Boolean(a && a.src.startsWith('http://127.0.0.1:') && a.readyState >= 1 && a.duration >= 3.5); })()`), 'player contínuo de áudio carregado');

    // 2) Renomeia SPEAKER_00 -> Maria globalmente.
    await ui27(`(() => {
      const setVal = (el, val) => {
        const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const sel = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Falante atual');
      const selectEl = document.getElementById(sel.htmlFor);
      setVal(selectEl, 'SPEAKER_00');
      const toLbl = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Novo nome');
      setVal(document.getElementById(toLbl.htmlFor), 'Maria');
    })()`);
    await ui27(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Renomear falante').click()`);
    await until(() => ui27(`document.body.innerText.includes('renomeado para "Maria"')`), 'renomeação global aplicada');

    // 3) Seleciona trecho 2 e atribui João em lote + edita fala do trecho 2.
    await ui27(`document.querySelector('input[type="checkbox"][aria-label^="Selecionar trecho 2"]').click()`);
    await ui27(`(() => {
      const setVal = (el, val, proto) => {
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const batchLbl = [...document.querySelectorAll('label')].find(l => l.textContent.includes('Falante para 1 selecionado'));
      setVal(document.getElementById(batchLbl.htmlFor), 'João', HTMLInputElement.prototype);
      const txtLbl = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Fala do trecho 2');
      setVal(document.getElementById(txtLbl.htmlFor), 'Texto revisado no editor.', HTMLTextAreaElement.prototype);
    })()`);
    await ui27(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Aplicar aos selecionados').click()`);

    // 4) Testa proteção de alterações não salvas via <dialog> antes de sair do modo Editar.
    await ui27(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Ver texto').click()`);
    await until(() => ui27(`Boolean(document.querySelector('dialog[open]'))`), 'diálogo de alterações não salvas aberto');
    await ui27(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === 'Continuar editando').click()`);
    await until(() => ui27(`!document.querySelector('dialog[open]')`), 'diálogo fechado mantendo edições');

    // 5) Marca .vtt e salva atomically + regera todas as saídas e o ZIP.
    await ui27(`(() => {
      const lbl = [...document.querySelectorAll('label')].find(l => l.textContent.includes('Também gerar/atualizar .vtt'));
      const cb = document.getElementById(lbl.htmlFor);
      if (!cb.checked) cb.click();
    })()`);
    await ui27(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Salvar e regerar saídas')).click()`);
    await until(() => ui27(`document.body.innerText.includes('Transcrição salva')`), 'salvamento e regeneração concluídos');

    const verifyScript = `
import json, hashlib, zipfile, sys
from pathlib import Path
work_dir = Path(sys.argv[1])
job_dir = Path(sys.argv[2])
media = Path(sys.argv[3])
expected_sha = sys.argv[4]

assert hashlib.sha256(media.read_bytes()).hexdigest() == expected_sha
bak = json.loads((work_dir / "reuniao.data.json.bak").read_text(encoding="utf-8"))
assert bak["segments"][0]["speaker"] == "SPEAKER_00"
data = json.loads((work_dir / "reuniao.data.json").read_text(encoding="utf-8"))
assert data["segments"][0]["speaker"] == "Maria"
assert data["segments"][1]["speaker"] == "João"
assert data["segments"][1]["text"] == "Texto revisado no editor."
for ext in ("report.txt", "transcript.txt", "srt", "vtt"):
    text = (work_dir / f"reuniao.{ext}").read_text(encoding="utf-8")
    assert "Texto revisado no editor." in text, ext
    if ext != "transcript.txt":
        assert "Maria" in text and "João" in text and "SPEAKER_00" not in text, ext
with zipfile.ZipFile(job_dir / "reuniao.zip", "r") as zf:
    assert "Texto revisado no editor." in zf.read("reuniao/reuniao.srt").decode("utf-8")
    assert "João" in zf.read("reuniao/reuniao.vtt").decode("utf-8")
    assert "Maria" in zf.read("reuniao/reuniao.report.txt").decode("utf-8")
`;
    execFileSync(python, ['-c', verifyScript, workDir27, jobDir27, media27, mediaShaBefore27], {
      cwd: root,
      env: { ...process.env, PYTHONPATH: path.join(root, 'src'), PYTHONUTF8: '1' },
    });

    await terminateTree(child27);
    await until(() => child27.exitCode !== null);
    if (run28) {
      const edited = JSON.parse(fs.readFileSync(data27Path, 'utf8'));
      assert.equal(edited.asr_reviews[0].pass1.text, 'Vamos revisar o plano.');
      assert.equal(edited.asr_reviews[0].pass2.text, 'Vamos conferir o plano.');
      report.run28 = { status: 'aprovado', independentHypothesesVisible: true, reviewsPreservedAfterEdit: true };
    }
    report.run27 = {
      status: 'aprovado',
      audioClipPlayerVerified: true,
      globalRenameAndBatchAssignVerified: true,
      unsavedDialogGuardVerified: true,
      backupAndAllOutputsRegeneratedInZip: true,
      originalMediaUntouched: true,
    };
  }
  if (run30) {
    console.error('[run30] presets de reunião, fila capturada e aprendizado de voz');
    const wait30 = async (fn, label, ms = 20000) => {
      const limit = Date.now() + ms;
      while (Date.now() < limit) {
        const value = await fn();
        if (value) return value;
        await sleep(100);
      }
      throw new Error(`Timeout RUN-30 (${label})`);
    };
    // Pesos e falas locais explícitos: o cenário nunca baixa modelos.
    const ecapa30 = path.resolve(process.env.LAUDA_ECAPA_DIR || path.join(root, 'models', 'speechbrain', 'spkrec-ecapa-voxceleb'));
    const voices30 = path.resolve(process.env.LAUDA_VOICE_FIXTURES || path.join(root, 'build', 'run29-media'));
    const ecapaFiles30 = ['hyperparams.yaml', 'embedding_model.ckpt', 'mean_var_norm_emb.ckpt', 'classifier.ckpt', 'label_encoder.ckpt'];
    const speech30 = ['voice-0-0.wav', 'voice-0-1.wav', 'voice-1-0.wav', 'voice-1-1.wav'].map(name => path.join(voices30, name));
    if (!ecapaFiles30.every(name => fs.existsSync(path.join(ecapa30, name))) || !speech30.every(file => fs.existsSync(file))) {
      throw new Error('RUN-30 exige pesos ECAPA locais (LAUDA_ECAPA_DIR) e falas de scripts/voice-test-fixtures.ps1 (LAUDA_VOICE_FIXTURES).');
    }
    const models30 = path.join(temporary, 'models', 'speechbrain', 'spkrec-ecapa-voxceleb');
    fs.mkdirSync(models30, { recursive: true });
    for (const name of ecapaFiles30) fs.copyFileSync(path.join(ecapa30, name), path.join(models30, name));

    const profile30 = path.join(temporary, 'profile-run30');
    const outDir30 = path.join(temporary, 'out-run30');
    const jobDir30 = path.join(outDir30, 'reuniao30');
    const workDir30 = path.join(jobDir30, '.arquivos');
    fs.mkdirSync(profile30, { recursive: true });
    fs.mkdirSync(workDir30, { recursive: true });
    fs.writeFileSync(path.join(profile30, 'ui.json'), JSON.stringify({ options: { output_dir: outDir30 } }, null, 2), 'utf8');
    const ffmpeg30 = execFileSync(python, ['-c', 'from lauda.ffmpeg_tools import resolve_tools; print(resolve_tools().ffmpeg)'], { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, PYTHONPATH: path.join(root, 'src') } }).trim();
    // Reunião sintética: Hazel (voz 0) seguida de Zira (voz 1).
    const media30 = path.join(jobDir30, 'reuniao30.wav');
    execFileSync(ffmpeg30, ['-y', '-v', 'error', '-i', speech30[0], '-i', speech30[2], '-filter_complex', '[0:a][1:a]concat=n=2:v=0:a=1[a]', '-map', '[a]', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', media30], { windowsHide: true });
    const queued30 = path.join(temporary, 'run30-entrada.wav');
    fs.copyFileSync(speech30[1], queued30);
    const sha30 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

    const child30 = launch(profile30);
    const ui30 = await connect(profile30, child30);
    const sendKey30 = async (key, code, windowsVirtualKeyCode) => {
      await ui30.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, ...(key === 'Enter' ? { text: '\r', unmodifiedText: '\r' } : {}) });
      await ui30.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
    };
    const typeInto30 = async (selector, text) => {
      await ui30(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); el.select?.(); return document.activeElement === el; })()`);
      await ui30.cdp('Input.insertText', { text });
    };
    const setValue30 = (labelText, value) => ui30(`(() => {
      const label = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(labelText)});
      const el = document.getElementById(label.htmlFor);
      const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return el.value === ${JSON.stringify(value)};
    })()`);
    const clickButton30 = text => ui30(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)} || b.getAttribute('aria-label') === ${JSON.stringify(text)}); if (!b || b.disabled) return false; b.click(); return true; })()`);
    const library30 = () => ui30('window.laudaAPI.getVoiceProfiles()');
    const nav30 = async (label, title) => {
      await openSection(ui30, label);
      title = ['Relatório', 'Transcrição', 'Legendas'].includes(label) ? 'Resultados' : label === 'Novo trabalho' ? 'Novo trabalho' : title;
      await wait30(() => ui30(`document.querySelector('header h2')?.textContent === ${JSON.stringify(title)} && !document.querySelector('[data-testid="page-loading-fallback"]')`), `página ${title}`);
    };

    console.error('[run30] step 1: pessoas por teclado e exclusão com <dialog>');
    await nav30('Configurações', 'Configurações');
    await openSettingsTab(ui30, 'Pessoas e Vozes');
    await wait30(() => ui30(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Atualizar pessoas e presets'); return Boolean(b && !b.disabled); })()`), 'banco de voz carregado');
    for (const name of ['Ana', 'Bia', 'Temporário']) {
      await typeInto30('input[aria-label="Nome da pessoa"]', name);
      await sendKey30('Enter', 'Enter', 13);
      await wait30(async () => (await library30()).people.some(p => p.name === name), `pessoa ${name} salva`);
      await wait30(() => ui30(`document.querySelector('input[aria-label="Nome da pessoa"]').value === ''`), `formulário limpo após ${name}`);
    }
    const temp30 = (await library30()).people.find(p => p.name === 'Temporário');
    await wait30(() => clickButton30('Excluir pessoa Temporário'), 'abrir exclusão');
    await wait30(() => ui30(`Boolean(document.querySelector('dialog[open]')?.textContent.includes('Excluir Temporário?'))`), 'diálogo de exclusão');
    const dialogFocus30 = await ui30(`document.activeElement?.textContent.trim() === 'Cancelar'`);
    await sendKey30('Escape', 'Escape', 27);
    await wait30(() => ui30(`!document.querySelector('dialog[open]')`), 'Esc fecha sem excluir');
    assert.ok((await library30()).people.some(p => p.id === temp30.id), 'Esc não pode excluir a pessoa');
    await wait30(() => clickButton30('Excluir pessoa Temporário'), 'reabrir exclusão');
    await wait30(() => ui30(`Boolean(document.querySelector('dialog[open]'))`), 'diálogo reaberto');
    await ui30(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === 'Confirmar exclusão').click()`);
    await wait30(async () => !(await library30()).people.some(p => p.id === temp30.id), 'pessoa excluída');

    console.error('[run30] step 2: preset por mouse');
    await typeInto30('input[aria-label="Nome do preset"]', 'Equipe');
    await ui30(`(() => {
      const fieldset = [...document.querySelectorAll('fieldset')].find(f => f.querySelector('legend')?.textContent === 'Participantes esperados');
      for (const label of fieldset.querySelectorAll('label')) if (/^(Ana|Bia)/.test(label.textContent)) label.querySelector('input').click();
    })()`);
    await wait30(() => clickButton30('Salvar preset'), 'salvar preset');
    await wait30(async () => (await library30()).presets.some(p => p.name === 'Equipe' && p.person_ids.length === 2), 'preset salvo');
    let bank30 = await library30();
    const ana30 = bank30.people.find(p => p.name === 'Ana');
    const bia30 = bank30.people.find(p => p.name === 'Bia');
    const preset30 = bank30.presets.find(p => p.name === 'Equipe');

    console.error('[run30] step 3: JobPage captura o preset ao enfileirar por arrastar e soltar');
    await nav30('Novo trabalho', 'Novo Trabalho');
    await ui30(`(() => { const label = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Identificar quem fala'); const input = document.getElementById(label.htmlFor); if (!input.checked) input.click(); })()`);
    await wait30(() => ui30(`(() => { const label = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Preset de reunião'); const el = label && document.getElementById(label.htmlFor); return Boolean(el && [...el.options].some(o => o.value === ${JSON.stringify(preset30.id)})); })()`), 'preset listado na JobPage');
    const presetDescribed30 = await ui30(`(() => { const label = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Preset de reunião'); const el = document.getElementById(label.htmlFor); return el.tagName === 'SELECT' && Boolean(el.getAttribute('aria-describedby')); })()`);
    assert.ok(presetDescribed30, 'seletor de preset sem label/dica associados');
    await wait30(() => setValue30('Preset de reunião', preset30.id), 'selecionar preset');
    const drop30 = await ui30(`(() => { const area = document.querySelector('section[aria-label="Selecionar arquivos para a fila"]'); area.scrollIntoView({ block: 'center' }); const r = area.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await ui30.cdp('Input.dispatchDragEvent', { type, x: drop30.x, y: drop30.y, data: { items: [], files: [queued30], dragOperationsMask: 1 } });
    }
    await wait30(() => ui30(`document.body.innerText.includes('1 arquivo(s) selecionado(s)')`), 'arquivo solto na JobPage');
    await wait30(() => clickButton30('Adicionar à fila'), 'adicionar à fila');
    const queue30 = await wait30(async () => { const q = await ui30('window.laudaAPI.getQueue()'); return q.items.length === 1 ? q : null; }, 'item enfileirado');
    const captured30 = queue30.items[0].options.meeting_preset;
    assert.equal(captured30.id, preset30.id);
    assert.deepEqual(captured30.participants.map(p => [p.name, p.samples, p.embedding]), [['Ana', 0, null], ['Bia', 0, null]]);
    assert.equal(queue30.running, false, 'Adicionar à fila não deve iniciar a fila');
    const prefs30 = await ui30('window.laudaAPI.getPrefs()');
    assert.equal(prefs30.meeting_preset_id, preset30.id);
    assert.ok(prefs30.options.meeting_preset == null, 'preferências não devem guardar snapshot com vetores');

    console.error('[run30] step 4: renomear no banco não altera o item capturado');
    await nav30('Configurações', 'Configurações');
    await openSettingsTab(ui30, 'Pessoas e Vozes');
    await wait30(() => clickButton30('Editar pessoa Bia'), 'editar Bia');
    await wait30(() => setValue30('Nome da pessoa', 'Beatriz'), 'novo nome Beatriz');
    await wait30(() => clickButton30('Salvar pessoa'), 'salvar Beatriz');
    await wait30(async () => (await library30()).people.some(p => p.id === bia30.id && p.name === 'Beatriz'), 'Beatriz salva');
    assert.equal((await ui30('window.laudaAPI.getQueue()')).items[0].options.meeting_preset.participants[1].name, 'Bia');

    console.error('[run30] step 5: Editor aceita sugestão e corrige identificação');
    const seed30 = `
import sys, wave
from pathlib import Path
from lauda.archive import write_archive
from lauda.config import JobOptions, OutputPaths
from lauda.pipeline import _write_outputs
from lauda.report import write_report
from lauda.serialize import write_json
from lauda.types import (AudioDiagnostics, DiarizationInfo, JobResult, LanguageInfo, ProbeResult,
    ProcessingInfo, SegmentInfo, SourceInfo, SpeakerStat, SummaryInfo, VisualInfo)

media, out_dir, job_dir, work_dir, first, ana, bia = sys.argv[1:8]
media = Path(media)
with wave.open(first, "rb") as w:
    split = w.getnframes() / w.getframerate()
with wave.open(str(media), "rb") as w:
    total = w.getnframes() / w.getframerate()
half = round(split / 2, 3)
guest = "Convidado / SPEAKER_00"
segments = [
    SegmentInfo(id=0, start=0.0, end=half, text="Revisamos o cronograma do projeto.", speaker=guest),
    SegmentInfo(id=1, start=half, end=round(split - 0.05, 3), text="Enviem as notas antes da reunião.", speaker=guest),
    SegmentInfo(id=2, start=round(split + 0.05, 3), end=round(total, 3), text="Discutimos o orçamento da tarde.", speaker="Beatriz"),
]
result = JobResult(
    source=SourceInfo(path=str(media), name=media.name, size_bytes=media.stat().st_size, size_human="1 MB", sha256="0" * 64, modified_at="2026-12-17T12:00:00"),
    probe=ProbeResult(duration=total),
    processing=ProcessingInfo(app_name="Lauda Local", app_version="0.22.0-beta", engine="faster-whisper", model="tiny", device="cpu", compute_type="int8", finished_at="2026-12-17T12:01:00"),
    language=LanguageInfo(code="pt", probability=0.99, source="auto"),
    diagnostics=AudioDiagnostics(),
    text=" ".join(s.text for s in segments),
    segments=segments,
    diarization=DiarizationInfo(
        available=True, backend="ecapa", speaker_count=2,
        speakers=[SpeakerStat(speaker=guest, seconds=split, ratio=0.5, segments=2), SpeakerStat(speaker="Beatriz", seconds=total - split, ratio=0.5, segments=1)],
        voice_matches=[
            {"speaker": "SPEAKER_00", "person_id": ana, "name": "Ana", "similarity": 0.71, "status": "suggestion", "label": guest},
            {"speaker": "SPEAKER_01", "person_id": bia, "name": "Beatriz", "similarity": 0.93, "status": "confirmed", "label": "Beatriz"},
        ],
    ),
    summary=SummaryInfo(available=False, reason="desligado"),
    visual=VisualInfo(enabled=False, reason="desligada"),
)
opts = JobOptions(input_path=media, output_dir=Path(out_dir), write_txt=True, write_transcript=True, write_json=True, write_srt=True, write_vtt=False)
result.processing.effective_options = opts.to_dict()
paths = OutputPaths(base_dir=Path(work_dir), stem="reuniao30", job_dir=Path(job_dir), job_name="reuniao30")
outputs = _write_outputs(paths, result, opts)
outputs["zip"] = str(paths.archive)
outputs["original"] = str(media)
result.outputs = outputs
write_json(paths.data_json, result)
write_report(paths.report_txt, result)
write_archive(paths)
`;
    const pyEnv30 = { ...process.env, PYTHONPATH: path.join(root, 'src'), PYTHONUTF8: '1', LAUDA_MODELS_DIR: path.join(temporary, 'models'), HF_HUB_OFFLINE: '1', LAUDA_OFFLINE: '1' };
    execFileSync(python, ['-c', seed30, media30, outDir30, jobDir30, workDir30, speech30[0], ana30.id, bia30.id], { cwd: root, env: pyEnv30, windowsHide: true });
    const data30 = path.join(workDir30, 'reuniao30.data.json');
    const mediaSha30 = sha30(media30);
    await nav30('Transcrição', 'Transcrição');
    await wait30(() => clickButton30('Editar'), 'modo Editar');
    const panel30 = 'section[aria-label="Identificação e aprendizado de voz"]';
    await wait30(() => ui30(`Boolean(document.querySelector('${panel30}')?.innerText.includes('Aceitar sugestão: Ana'))`), 'sugestão visível');
    const panelText30 = await ui30(`document.querySelector('${panel30}').innerText`);
    assert.ok(panelText30.includes('0.710') && panelText30.includes('0.930') && panelText30.includes('não é probabilidade'), panelText30);
    await wait30(() => clickButton30('Aceitar sugestão: Ana'), 'aceitar sugestão');
    await wait30(() => ui30(`document.body.innerText.includes('2 trecho(s) atualizados')`), 'sugestão aplicada aos rascunhos');
    await wait30(() => ui30(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Salvar e regerar saídas')); if (!b || b.disabled) return false; b.click(); return true; })()`), 'salvar revisão');
    await wait30(() => ui30(`document.body.innerText.includes('Transcrição salva')`), 'revisão salva', 60000);
    const reviewed30 = JSON.parse(fs.readFileSync(data30, 'utf8'));
    assert.deepEqual(reviewed30.segments.map(s => s.speaker), ['Ana', 'Ana', 'Beatriz']);
    assert.equal(reviewed30.diarization.voice_matches[0].review_status, 'accepted');
    assert.equal(reviewed30.diarization.voice_matches[0].reviewed_name, 'Ana');
    assert.equal(reviewed30.diarization.voice_matches[0].similarity, 0.71);
    assert.equal(reviewed30.diarization.voice_matches[0].status, 'suggestion');
    await wait30(() => ui30(`document.querySelector('${panel30}')?.innerText.includes('Revisão: accepted')`), 'revisão refletida no painel');
    await wait30(() => clickButton30('Corrigir identificação de SPEAKER_01'), 'corrigir SPEAKER_01');
    const correctFocus30 = await wait30(() => ui30(`(() => {
      const to = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Novo nome');
      const from = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Falante atual');
      return document.activeElement?.id === to.htmlFor && document.getElementById(from.htmlFor).value === 'Beatriz';
    })()`), 'foco no novo nome para corrigir');

    console.error('[run30] step 6: associar voz revisada com ECAPA real (sem download)');
    const dataSha30 = sha30(data30);
    for (const n of [1, 2]) await ui30(`document.querySelector('input[type="checkbox"][aria-label^="Selecionar trecho ${n}"]').click()`);
    await wait30(() => setValue30('Pessoa para associar voz', ana30.id), 'escolher Ana');
    await ui30(`(() => { const label = [...document.querySelectorAll('label')].find(l => l.textContent.startsWith('Ouvi e revisei os trechos')); document.getElementById(label.htmlFor).click(); })()`);
    await wait30(() => clickButton30('Associar voz ao perfil de Ana'), 'associar voz');
    await wait30(() => ui30(`document.querySelector('${panel30}')?.innerText.includes('Voz associada ao perfil')`), 'aprendizado concluído', 240000);
    bank30 = await library30();
    const learned30 = bank30.people.find(p => p.id === ana30.id);
    assert.equal(learned30.samples, 1);
    assert.equal(learned30.embedding.length, 192);
    assert.ok(Math.abs(Math.hypot(...learned30.embedding) - 1) < 1e-4);
    assert.equal(sha30(data30), dataSha30, 'aprendizado não altera o resultado revisado');
    assert.equal(sha30(media30), mediaSha30, 'aprendizado não altera a mídia original');
    const leftovers30 = fs.readdirSync(profile30).filter(name => /\.(wav|mp3|flac|ogg|m4a)$/i.test(name));
    assert.deepEqual(leftovers30, [], 'perfil não retém áudio');
    const after30 = (await ui30('window.laudaAPI.getQueue()')).items[0].options.meeting_preset;
    assert.deepEqual(after30, captured30, 'item da fila permanece com o snapshot capturado');

    // O perfil aprendido distingue as mesmas vozes em passagens não usadas no aprendizado.
    const verify30 = `
import json, sys
from pathlib import Path
from lauda.config import JobOptions
from lauda.diarize import encode_segments
from lauda.extract import wav_duration_seconds
from lauda import voice_profiles
from lauda.types import SegmentInfo
bank = voice_profiles.load(Path(sys.argv[1]))
preset = voice_profiles.snapshot(bank, sys.argv[2])
centroids = {}
for speaker, wav in (("SPEAKER_00", Path(sys.argv[3])), ("SPEAKER_01", Path(sys.argv[4]))):
    options = JobOptions(input_path=wav, output_dir=wav.parent, processing_profile="cpu_only", cpu_threads=2)
    matrix, kept = encode_segments(wav, options, [SegmentInfo(id=0, start=0, end=wav_duration_seconds(wav), text="x")])
    centroids[speaker] = voice_profiles.normalize(sum(matrix).tolist())
print(json.dumps(voice_profiles.match(centroids, preset)))
`;
    const matches30 = JSON.parse(execFileSync(python, ['-c', verify30, path.join(profile30, 'voice_profiles.json'), preset30.id, speech30[1], speech30[3]], { cwd: root, env: pyEnv30, encoding: 'utf8', windowsHide: true }).trim().split('\n').pop());
    const hazel30 = matches30.find(m => m.speaker === 'SPEAKER_00'), zira30 = matches30.find(m => m.speaker === 'SPEAKER_01');
    assert.equal(hazel30.person_id, ana30.id, JSON.stringify(matches30));
    assert.notEqual(hazel30.status, 'guest', JSON.stringify(matches30));
    assert.equal(zira30.status, 'guest', JSON.stringify(matches30));

    await terminateTree(child30);
    await wait30(() => child30.exitCode !== null, 'encerrar RUN-30');
    report.run30 = {
      status: 'aprovado',
      peopleByKeyboard: 3, deleteDialogEscKeepsPerson: true, deleteDialogInitialFocusCancel: dialogFocus30,
      presetSavedByMouse: true, presetSelectLabelled: presetDescribed30, dragDropEnqueue: true,
      capturedSnapshotImmutable: true, prefsKeepOnlyPresetId: true,
      suggestionAcceptedWithScorePreserved: true, correctionFocusesRename: Boolean(correctFocus30),
      realEcapaLearning: { samples: learned30.samples, heldOutMatch: { hazel: [hazel30.status, hazel30.similarity], zira: [zira30.status, zira30.similarity] } },
      resultAndMediaUntouched: true, noAudioRetained: true,
    };
  }
  if (run31) {
    console.error('[run31] plano de 1 a N saídas: migração, UI, captura, falha parcial e repetição');
    const wait31 = async (fn, label, ms = 30000) => {
      const limit = Date.now() + ms;
      while (Date.now() < limit) { const value = await fn(); if (value) return value; await sleep(150); }
      throw new Error(`Timeout RUN-31 (${label})`);
    };
    // ASR real (faster-whisper tiny em CPU) sobre fala sintética local; nada é baixado.
    const models31 = path.resolve(process.env.LAUDA_MODELS_SOURCE || path.join(root, 'models'));
    const voices31 = path.resolve(process.env.LAUDA_VOICE_FIXTURES || path.join(root, 'build', 'run29-media'));
    const speech31 = path.join(voices31, 'voice-1-0.wav');
    if (!fs.existsSync(path.join(models31, 'models--Systran--faster-whisper-tiny')) || !fs.existsSync(speech31)) {
      throw new Error('RUN-31 exige o modelo faster-whisper tiny local (LAUDA_MODELS_SOURCE) e falas de scripts/voice-test-fixtures.ps1 (LAUDA_VOICE_FIXTURES).');
    }
    const profile31 = path.join(temporary, 'profile-run31');
    const outDir31 = path.join(temporary, 'out-run31');
    fs.mkdirSync(profile31, { recursive: true });
    // Preferências antigas: só write_* (sem plano). A UI precisa migrar sem perder escolhas.
    fs.writeFileSync(path.join(profile31, 'ui.json'), JSON.stringify({ options: { output_dir: outDir31, write_txt: false, write_transcript: true, write_json: false, write_srt: false, write_vtt: true, create_zip: true, subtitle_density: 'longa', processing_profile: 'cpu_only', model: 'tiny', device: 'cpu', compute_type: 'int8', language: 'pt', beam_size: 1, models_dir: models31 } }, null, 2), 'utf8');
    const folderName31 = execFileSync(python, ['-c', 'import sys; from pathlib import Path; from lauda.organize import job_folder_name; print(job_folder_name(None, Path(sys.argv[1]), None))', speech31], { cwd: root, env: { ...process.env, PYTHONPATH: path.join(root, 'src') }, encoding: 'utf8', windowsHide: true }).trim();
    const work31 = path.join(outDir31, 'Lauda-Transcrições', folderName31.replace(/^voice-1-0/, 'reuniao31'));
    fs.mkdirSync(work31, { recursive: true });
    const media31 = path.join(work31, 'reuniao31.wav');
    const single31 = path.join(temporary, 'unica31.wav');
    fs.copyFileSync(speech31, media31); fs.copyFileSync(speech31, single31);
    const sha31 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    const mediaSha31 = sha31(media31);

    const child31 = launch(profile31);
    const ui31 = await connect(profile31, child31);
    const box31 = label => ui31(`(() => { const el = document.querySelector('input[aria-label=${JSON.stringify(label)}]'); return el ? { checked: el.checked, disabled: el.disabled } : null; })()`);
    const mouse31 = async selector => {
      const point = await ui31(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      if (!point) return false;
      for (const type of ['mousePressed', 'mouseReleased']) await ui31.cdp('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 });
      return true;
    };
    const toggle31 = label => mouse31(`input[aria-label=${JSON.stringify(label)}]`);
    const buttonByText31 = text => ui31(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(text)}); return b ? { disabled: b.disabled } : null; })()`);

    console.error('[run31] step 1: preferências antigas migradas para o plano na JobPage');
    await wait31(() => ui31(OPEN_ALL_FORMATS), 'seletor de saídas');
    await wait31(async () => (await box31('Texto corrido em TXT'))?.checked, 'migração texto corrido');
    assert.deepEqual(await box31('Legendas em VTT'), { checked: true, disabled: false });
    assert.deepEqual(await box31('Laudo técnico em TXT'), { checked: false, disabled: false });
    assert.deepEqual(await box31('Dados estruturados em JSON'), { checked: false, disabled: false });
    assert.equal(await ui31(`document.querySelector('select[aria-label="Tamanho das legendas VTT"]').value`), 'longa');
    assert.deepEqual(await box31('Falas com horários e falantes em PDF'), { checked: false, disabled: false });
    assert.deepEqual(await box31('Falas com horários e falantes em DOCX'), { checked: false, disabled: false });
    assert.deepEqual(await box31('Vídeo com legenda gravada em MP4'), { checked: false, disabled: false });

    console.error('[run31] step 2: zero saídas bloqueia; várias saídas por mouse/teclado');
    const drop31 = await ui31(`(() => { const area = document.querySelector('section[aria-label="Selecionar arquivos para a fila"]'); area.scrollIntoView({ block: 'center' }); const r = area.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    for (const type of ['dragEnter', 'dragOver', 'drop']) await ui31.cdp('Input.dispatchDragEvent', { type, x: drop31.x, y: drop31.y, data: { items: [], files: [media31], dragOperationsMask: 1 } });
    await wait31(() => ui31(`document.body.innerText.includes('1 arquivo(s) selecionado(s)')`), 'arquivo solto');
    await toggle31('Texto corrido em TXT'); await toggle31('Legendas em VTT');
    await wait31(() => ui31(`[...document.querySelectorAll('[role="alert"]')].some(n => n.textContent.includes('Escolha ao menos uma saída'))`), 'alerta de zero saídas');
    assert.equal((await buttonByText31('Adicionar à fila')).disabled, true, 'zero saídas deveria bloquear Adicionar à fila');
    assert.equal((await buttonByText31('Processar seleção')).disabled, true, 'zero saídas deveria bloquear Processar');
    // Teclado: foco no checkbox e Espaço.
    await ui31(`document.querySelector('input[aria-label="Laudo técnico em TXT"]').focus()`);
    await ui31.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
    await ui31.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    await wait31(async () => (await box31('Laudo técnico em TXT'))?.checked, 'laudo por teclado');
    for (const label of ['Texto corrido em TXT', 'Legendas em SRT', 'Legendas em VTT', 'Dados estruturados em JSON']) await toggle31(label);
    await wait31(() => ui31(`document.body.innerText.includes('O que será gerado (5 entregas)')`), 'resumo de 5 entregas');
    await ui31(`(() => { const el = document.querySelector('select[aria-label="Tamanho das legendas SRT"]'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(el, 'curta'); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await wait31(() => ui31(`document.querySelector('select[aria-label="Tamanho das legendas SRT"]')?.value === 'curta' && document.body.innerText.includes('Legendas (SRT) — dinâmico / redes (19 cps)')`), 'densidade própria do SRT');
    await wait31(async () => { const b = await buttonByText31('Adicionar à fila'); if (b && !b.disabled) { await ui31(`[...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Adicionar à fila').click()`); return true; } return false; }, 'adicionar à fila');
    const queued31 = await wait31(async () => { const q = await ui31('window.laudaAPI.getQueue()'); return q.items.find(i => i.options.input_path === media31) ? q : null; }, 'item enfileirado');
    const item31 = queued31.items.find(i => i.options.input_path === media31);
    const planIds31 = item31.options.output_plan.map(e => `${e.content}.${e.format}`);
    assert.deepEqual(planIds31, ['report.txt', 'transcript.txt', 'subtitles.srt', 'subtitles.vtt', 'data.json']);
    assert.equal(item31.options.output_plan[2].options.density, 'curta');
    assert.equal(item31.options.output_plan[3].options.density, 'longa');
    assert.deepEqual(item31.deliveries.map(d => d.status), ['pending', 'pending', 'pending', 'pending', 'pending']);
    const prefs31 = await ui31('window.laudaAPI.getPrefs()');
    assert.equal(prefs31.options.output_plan.length, 5, 'preferência guarda o novo plano');

    console.error('[run31] step 3: mudar a UI não altera o item capturado; IPC recusa zero saídas');
    await toggle31('Dados estruturados em JSON');
    await wait31(() => ui31(`document.body.innerText.includes('O que será gerado (4 entregas)')`), 'UI alterada');
    assert.equal((await ui31('window.laudaAPI.getQueue()')).items.find(i => i.id === item31.id).options.output_plan.length, 5);
    const before31 = JSON.stringify((await ui31('window.laudaAPI.getQueue()')).items);
    const base31 = { output_dir: outDir31, model: 'tiny', device: 'cpu', compute_type: 'int8', language: 'pt', beam_size: 1, temperature: 0, diarize: false, summarize: false, auto_title: false, visual: false, subtitle_density: 'equilibrada', models_dir: models31 };
    for (const bad of [{ output_plan: [] }, { output_plan: [{ content: 'video', format: 'avi' }] }, { output_plan: null, write_txt: false, write_transcript: false, write_json: false, write_srt: false, write_vtt: false }]) {
      const refused = await ui31(`window.laudaAPI.enqueueJobs([${JSON.stringify({ ...base31, ...bad, input_path: single31 })}]).then(() => '', e => String(e.message || e))`);
      assert.ok(refused, `IPC aceitou plano inválido: ${JSON.stringify(bad)}`);
    }
    assert.equal(JSON.stringify((await ui31('window.laudaAPI.getQueue()')).items), before31, 'recusa mutou a fila');

    // Uma única saída, enfileirada pela IPC com o mesmo motor real.
    await ui31(`window.laudaAPI.enqueueJobs([${JSON.stringify({ ...base31, create_zip: true, input_path: single31, output_plan: [{ content: 'transcript', format: 'txt' }] })}])`);
    // Falha parcial real: o destino do VTT é ocupado por uma pasta.
    fs.mkdirSync(path.join(work31, 'reuniao31.vtt'), { recursive: true });

    console.error('[run31] step 4: processar com ASR real; VTT falha sem apagar as demais');
    assert.equal(item31.options.model, 'tiny');
    assert.equal(item31.options.models_dir, models31);
    await ui31('window.laudaAPI.startQueue()');
    const done31 = await wait31(async () => { const q = await ui31('window.laudaAPI.getQueue()'); return q.items.length >= 2 && q.items.every(i => ['done', 'error', 'cancelled'].includes(i.status)) ? q : null; }, 'processamento real', 240000);
    const multi31 = done31.items.find(i => i.options.input_path === media31);
    const one31 = done31.items.find(i => i.options.input_path === single31);
    assert.equal(multi31.status, 'done', multi31.message);
    assert.equal(one31.status, 'done', one31.message);
    const states31 = Object.fromEntries(multi31.deliveries.map(d => [d.id, d.status]));
    assert.deepEqual(states31, { 'report.txt': 'done', 'transcript.txt': 'done', 'subtitles.srt': 'done', 'subtitles.vtt': 'failed', 'data.json': 'done' });
    assert.match(multi31.message, /Legendas \(VTT\): falhou/);
    for (const d of multi31.deliveries.filter(x => x.status === 'done')) assert.ok(fs.statSync(d.path).size > 0, d.path);
    const data31 = JSON.parse(fs.readFileSync(multi31.outputs['data.json'], 'utf8'));
    const text31 = data31.text.trim();
    assert.ok(text31.length > 5, 'ASR real deveria produzir texto');
    const srtBefore31 = fs.statSync(multi31.outputs.srt).mtimeMs;
    assert.deepEqual(one31.deliveries.map(d => [d.id, d.status]), [['transcript.txt', 'done']]);
    assert.ok(!one31.outputs['report.txt'] && !one31.outputs.srt, 'saída única gerou extras');
    const zipList31 = file => execFileSync(python, ['-c', 'import sys, zipfile; print("\\n".join(zipfile.ZipFile(sys.argv[1]).namelist()))', file], { encoding: 'utf8' }).trim().split(/\r?\n/);
    assert.deepEqual(zipList31(one31.outputs.zip).map(n => n.split('.').slice(-2).join('.')), ['transcript.txt']);
    assert.ok(!zipList31(multi31.outputs.zip).some(n => n.endsWith('.vtt')), 'VTT falho não deve estar no ZIP');
    await wait31(() => ui31(`Boolean([...document.querySelectorAll('li[data-queue-id] details summary')].find(s => s.textContent.includes('Detalhes')))`), 'resumo de entregas');
    await ui31(`[...document.querySelectorAll('li[data-queue-id] details summary')].filter(s => s.textContent.includes('Detalhes')).forEach(s => { if (!s.parentElement.open) s.click(); })`);
    await wait31(() => ui31(`document.body.innerText.includes('Legendas (VTT): falhou')`), 'estado por entrega na fila');

    console.error('[run31] step 5: repetir só o que faltou, sem mídia original e sem ASR');
    fs.rmSync(path.join(work31, 'reuniao31.vtt'), { recursive: true });
    const moved31 = media31 + '.longe';
    fs.renameSync(media31, moved31);
    await wait31(() => ui31(`Boolean([...document.querySelectorAll('li[data-queue-id] details summary')].find(s => s.getAttribute('aria-label')?.includes('reuniao31.wav')))`), 'menu Mais ações de reuniao31.wav');
    await ui31(`[...document.querySelectorAll('li[data-queue-id] details summary')].find(s => s.getAttribute('aria-label')?.includes('reuniao31.wav')).click()`);
    await wait31(() => mouse31(`button[aria-label="Repetir saídas que faltaram de reuniao31.wav"]`), 'botão Repetir saídas que faltaram');
    const retry31 = await wait31(async () => { const q = await ui31('window.laudaAPI.getQueue()'); const r = q.items.filter(i => i.options.retry_outputs); return r.length && r.every(i => ['done', 'error'].includes(i.status)) ? r[0] : null; }, 'repetição', 60000);
    assert.equal(retry31.status, 'done', retry31.message);
    assert.equal(retry31.options.postprocess_from, multi31.outputs['data.json']);
    assert.equal(Object.fromEntries(retry31.deliveries.map(d => [d.id, d.status]))['subtitles.vtt'], 'done');
    assert.ok(fs.readFileSync(retry31.outputs.vtt, 'utf8').startsWith('WEBVTT'));
    assert.equal(fs.statSync(multi31.outputs.srt).mtimeMs, srtBefore31, 'SRT válido foi regravado');
    const dataAfter31 = JSON.parse(fs.readFileSync(multi31.outputs['data.json'], 'utf8'));
    assert.equal(dataAfter31.text.trim(), text31, 'texto mudou na repetição');
    assert.deepEqual(dataAfter31.segments.map(s => s.text), data31.segments.map(s => s.text));
    assert.ok(zipList31(multi31.outputs.zip).some(n => n.endsWith('.vtt')), 'ZIP não recebeu o VTT repetido');
    assert.ok(!fs.existsSync(media31), 'mídia original não deveria ter sido usada');
    fs.renameSync(moved31, media31);
    assert.equal(sha31(media31), mediaSha31);

    await terminateTree(child31);
    await wait31(() => child31.exitCode !== null, 'encerrar RUN-31');
    report.run31 = {
      status: 'aprovado',
      legacyPrefsMigrated: true, plannedOutputsDisabled: true, zeroOutputsBlockedUiAndIpc: true,
      fiveOutputsSelectedByMouseAndKeyboard: true, perOutputDensity: ['curta', 'longa'],
      capturedPlanImmutable: true, singleOutputJob: one31.deliveries.length === 1,
      realAsr: { model: 'tiny', device: 'cpu', chars: text31.length },
      partialFailure: states31, retryOnlyMissingWithoutMedia: true, textPreserved: true,
    };
  }
  if (run32) {
    console.error('[run32] falas com horários e falantes em TXT/MD/JSON/CSV/DOCX/PDF com diarização e preset reais');
    const wait32 = async (fn, label, ms = 30000) => {
      const limit = Date.now() + ms;
      while (Date.now() < limit) { const value = await fn(); if (value) return value; await sleep(150); }
      throw new Error(`Timeout RUN-32 (${label})`);
    };
    const models32 = path.resolve(process.env.LAUDA_MODELS_SOURCE || path.join(root, 'models'));
    const ecapa32 = path.resolve(process.env.LAUDA_ECAPA_DIR || path.join(models32, 'speechbrain', 'spkrec-ecapa-voxceleb'));
    const voices32 = path.resolve(process.env.LAUDA_VOICE_FIXTURES || path.join(root, 'build', 'run29-media'));
    const speech32 = [path.join(voices32, 'voice-0-0.wav'), path.join(voices32, 'voice-1-0.wav')];
    const learnSample32 = path.join(voices32, 'voice-0-1.wav');
    const ecapaFiles32 = ['hyperparams.yaml', 'embedding_model.ckpt', 'mean_var_norm_emb.ckpt', 'classifier.ckpt', 'label_encoder.ckpt'];
    if (!fs.existsSync(path.join(models32, 'models--Systran--faster-whisper-tiny')) || !ecapaFiles32.every(n => fs.existsSync(path.join(ecapa32, n))) || !speech32.every(f => fs.existsSync(f)) || !fs.existsSync(learnSample32)) {
      throw new Error('RUN-32 exige faster-whisper tiny local, pesos ECAPA locais e falas de scripts/voice-test-fixtures.ps1.');
    }
    const profile32 = path.join(temporary, 'profile-run32');
    const outDir32 = path.join(temporary, 'out-run32');
    fs.mkdirSync(profile32, { recursive: true });
    // Semeia banco de voz com Ana (embedding real de voice-0-1) + Bia (sem amostra) num preset de reunião.
    const seedVoice32 = `
import json, sys
from pathlib import Path
from lauda import voice_profiles
from lauda.config import JobOptions
from lauda.diarize import encode_segments
from lauda.extract import wav_duration_seconds
from lauda.types import SegmentInfo

profile_dir = Path(sys.argv[1])
sample_wav = Path(sys.argv[2])
models_dir = Path(sys.argv[3])
bank_file = profile_dir / "voice_profiles.json"
bank = voice_profiles.change("save-person", {"name": "Ana"}, path=bank_file)
ana = bank["people"][0]
bank = voice_profiles.change("save-person", {"name": "Bia"}, path=bank_file)
bia = [p for p in bank["people"] if p["name"] == "Bia"][0]
opts = JobOptions(input_path=sample_wav, output_dir=profile_dir, processing_profile="cpu_only", cpu_threads=2, models_dir=models_dir)
dur = wav_duration_seconds(sample_wav)
matrix, _ = encode_segments(sample_wav, opts, [SegmentInfo(id=0, start=0.0, end=dur, text="amostra")])
vec = voice_profiles.normalize(matrix[0].tolist())
bank = voice_profiles.change("learn", {"id": ana["id"], "embedding": vec, "confirmed": True}, path=bank_file)
bank = voice_profiles.change("save-preset", {"name": "Equipe32", "person_ids": [ana["id"], bia["id"]]}, path=bank_file)
preset = bank["presets"][0]
print(json.dumps({"preset_id": preset["id"], "ana_id": ana["id"]}))
`;
    const seeded32 = JSON.parse(execFileSync(python, ['-c', seedVoice32, profile32, learnSample32, models32], { cwd: root, env: { ...process.env, PYTHONPATH: path.join(root, 'src'), PYTHONUTF8: '1', HF_HUB_OFFLINE: '1', LAUDA_OFFLINE: '1' }, encoding: 'utf8', windowsHide: true }).trim().split('\n').pop());
    fs.writeFileSync(path.join(profile32, 'ui.json'), JSON.stringify({
      meeting_preset_id: seeded32.preset_id,
      options: {
        output_dir: outDir32, processing_profile: 'cpu_only', model: 'tiny', device: 'cpu', compute_type: 'int8',
        language: 'en', beam_size: 1, models_dir: models32, diarize: true, diarize_backend: 'ecapa',
        output_plan: [{ content: 'report', format: 'txt' }],
      },
    }, null, 2), 'utf8');
    const ffmpeg32 = execFileSync(python, ['-c', 'from lauda.ffmpeg_tools import resolve_tools; print(resolve_tools().ffmpeg)'], { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, PYTHONPATH: path.join(root, 'src') } }).trim();
    const media32 = path.join(temporary, 'reuniao32.wav');
    execFileSync(ffmpeg32, ['-y', '-v', 'error', '-i', speech32[0], '-i', speech32[1], '-filter_complex', '[0:a][1:a]concat=n=2:v=0:a=1[a]', '-map', '[a]', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', media32], { windowsHide: true });
    const child32 = launch(profile32);
    const ui32 = await connect(profile32, child32);
    const box32 = label => ui32(`(() => { const el = document.querySelector('input[aria-label=${JSON.stringify(label)}]'); return el ? { checked: el.checked, disabled: el.disabled } : null; })()`);
    const mouse32 = async selector => {
      const point = await ui32(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      if (!point) return false;
      for (const type of ['mousePressed', 'mouseReleased']) await ui32.cdp('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 });
      return true;
    };
    await wait32(() => ui32(OPEN_ALL_FORMATS), 'seletor').catch(async error => { throw new Error(`${error.message}: ${(await ui32('document.body.innerText')).slice(0, 600)}`); });
    assert.deepEqual(await box32('Falas com horários e falantes em PDF'), { checked: false, disabled: false });
    for (const fmt of ['TXT', 'MD', 'JSON', 'CSV', 'DOCX', 'PDF']) await mouse32(`input[aria-label="Falas com horários e falantes em ${fmt}"]`);
    await wait32(() => ui32(`document.body.innerText.includes('O que será gerado (7 entregas)')`), '7 entregas');
    // Opção própria: CSV/JSON sempre trazem colunas; TXT sem horários.
    await wait32(() => ui32(`(() => { const input = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Incluir horários')?.querySelector('input'); if (!input) return false; input.dataset.run32 = 'times'; return true; })()`), 'opção incluir horários');
    await mouse32('input[data-run32="times"]');
    await wait32(async () => (await ui32(`[...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Incluir horários')?.querySelector('input')?.checked`)) === false, 'horários desligados');
    const drop32 = await ui32(`(() => { const area = document.querySelector('section[aria-label="Selecionar arquivos para a fila"]'); area.scrollIntoView({ block: 'center' }); const r = area.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    for (const type of ['dragEnter', 'dragOver', 'drop']) await ui32.cdp('Input.dispatchDragEvent', { type, x: drop32.x, y: drop32.y, data: { items: [], files: [media32], dragOperationsMask: 1 } });
    await wait32(() => ui32(`document.body.innerText.includes('1 arquivo(s) selecionado(s)')`), 'arquivo solto');
    await wait32(() => ui32(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Processar seleção'); if (!b || b.disabled) return false; b.click(); return true; })()`), 'processar');
    const item32 = await wait32(async () => { const q = await ui32('window.laudaAPI.getQueue()'); const i = q.items.find(x => x.options.input_path === media32); return i && ['done', 'error', 'cancelled'].includes(i.status) ? i : null; }, 'processamento real', 240000);
    assert.equal(item32.status, 'done', item32.message);
    const speechIds32 = ['txt', 'md', 'json', 'csv', 'docx', 'pdf'].map(f => `speech.${f}`);
    assert.deepEqual(item32.options.output_plan.filter(e => e.content === 'speech').map(e => e.options), Array(6).fill({ times: false, speakers: true, grouping: 'grouped', include_summary: true }));
    const del32 = Object.fromEntries(item32.deliveries.map(d => [d.id, d]));
    for (const id of speechIds32) assert.equal(del32[id]?.status, 'done', id);
    const data32 = JSON.parse(fs.readFileSync(item32.outputs['data.json'], 'utf8'));
    assert.equal(data32.diarization.available, true, 'diarização ECAPA deve rodar');
    assert.ok(data32.diarization.speaker_count >= 2, `esperados >=2 falantes, obtido ${data32.diarization.speaker_count}`);
    const texts32 = data32.segments.map(s => s.text);
    assert.ok(texts32.join('').trim().length > 5, 'ASR real deveria produzir texto');
    const json32 = JSON.parse(fs.readFileSync(del32['speech.json'].path, 'utf8'));
    assert.deepEqual(json32.turns.map(t => t.text), texts32);
    assert.ok(json32.turns.some(t => t.speaker.includes('Ana')), `preset deve identificar Ana: ${JSON.stringify(json32.speakers)}`);
    assert.ok(json32.turns.some(t => t.speaker.includes('SPEAKER_')), `outra voz deve permanecer anônima/convidado: ${JSON.stringify(json32.speakers)}`);
    const txt32 = fs.readFileSync(del32['speech.txt'].path, 'utf8');
    assert.ok(!/\[\d\d:\d\d/.test(txt32), 'TXT sem horários pedido');
    for (const t of texts32) assert.ok(txt32.includes(t), t);
    const csvRows32 = execFileSync(python, ['-c', 'import csv,json,sys; rows=list(csv.reader(open(sys.argv[1], encoding="utf-8-sig", newline=""))); print(json.dumps(rows))', del32['speech.csv'].path], { encoding: 'utf8' });
    assert.deepEqual(JSON.parse(csvRows32).slice(1).map(r => r.at(-1)), texts32);
    const docx32 = execFileSync(python, ['-c', 'import sys,zipfile,re; x=zipfile.ZipFile(sys.argv[1]).read("word/document.xml").decode(); print("".join(re.findall(r"<w:t[^>]*>([^<]*)</w:t>", x)))', del32['speech.docx'].path], { encoding: 'utf8' });
    for (const t of texts32) assert.ok(docx32.includes(t.replace(/&/g, '&amp;').replace(/</g, '&lt;')), t);
    const pdfBytes32 = fs.readFileSync(del32['speech.pdf'].path);
    assert.ok(pdfBytes32.subarray(0, 8).toString('latin1').startsWith('%PDF-1.4'), 'PDF cabeçalho inválido');
    assert.ok(pdfBytes32.subarray(-32).toString('latin1').includes('%%EOF'), 'PDF sem EOF');

    console.error('[run32] re-exportação pela UI do TranscriptEditor, sem Whisper');
    await openSection(ui32, 'Transcrição');
    await wait32(() => ui32(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Editar'))`), 'botão Editar na Transcrição');
    await ui32(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Editar').click()`);
    await wait32(() => ui32(`Boolean([...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Fala do trecho 1'))`), 'campo fala 1 no editor');
    await ui32(`(() => {
      const setVal = (el, val, proto) => {
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const txtLbl = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Fala do trecho 1');
      setVal(document.getElementById(txtLbl.htmlFor), 'Fala revisada — ção 🎙️', HTMLTextAreaElement.prototype);
      const spkLbl = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Falante do trecho 1');
      setVal(document.getElementById(spkLbl.htmlFor), 'Ana Revisada', HTMLInputElement.prototype);
    })()`);
    await ui32(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Salvar e regerar saídas')).click()`);
    await wait32(() => ui32(`document.body.innerText.includes('Transcrição salva')`), 're-exportação concluída pela UI', 60000);
    const json32b = JSON.parse(fs.readFileSync(del32['speech.json'].path, 'utf8'));
    assert.equal(json32b.turns[0].text, 'Fala revisada — ção 🎙️');
    assert.equal(json32b.turns[0].speaker, 'Ana Revisada');
    assert.deepEqual(json32b.turns.slice(1).map(t => t.text), texts32.slice(1));
    assert.ok(fs.readFileSync(del32['speech.md'].path, 'utf8').includes('**Ana Revisada**'));
    const pdfReexported32 = fs.readFileSync(del32['speech.pdf'].path);
    assert.ok(pdfReexported32.subarray(0, 8).toString('latin1').startsWith('%PDF-1.4'));

    await terminateTree(child32);
    await wait32(() => child32.exitCode !== null, 'encerrar RUN-32');
    report.run32 = {
      status: 'aprovado', formats: speechIds32, pdfEnabled: true, timesOptionOff: true,
      realAsr: { model: 'tiny', device: 'cpu', segments: texts32.length },
      realDiarizeSpeakers: data32.diarization.speaker_count,
      matchesCanonical: true, noInventedSpeakers: true, reexportViaEditorUi: true,
    };
  }
  if (run33) {
    console.error('[run33] vídeo legendado: estilo/prévia na UI, presets, proteção de área segura, áudio-only, edição e re-render');
    const wait33 = async (fn, label, ms = 30000) => {
      const limit = Date.now() + ms;
      while (Date.now() < limit) { const value = await fn(); if (value) return value; await sleep(150); }
      throw new Error(`Timeout RUN-33 (${label})`);
    };
    const models33 = path.resolve(process.env.LAUDA_MODELS_SOURCE || path.join(root, 'models'));
    const voices33 = path.resolve(process.env.LAUDA_VOICE_FIXTURES || path.join(root, 'build', 'run29-media'));
    const speech33 = path.join(voices33, 'voice-0-0.wav');
    if (!fs.existsSync(path.join(models33, 'models--Systran--faster-whisper-tiny')) || !fs.existsSync(speech33)) {
      throw new Error('RUN-33 exige faster-whisper tiny local (LAUDA_MODELS_SOURCE) e falas de scripts/voice-test-fixtures.ps1.');
    }
    const profile33 = path.join(temporary, 'profile-run33');
    const outDir33 = path.join(temporary, 'out-run33');
    fs.mkdirSync(profile33, { recursive: true });
    fs.writeFileSync(path.join(profile33, 'ui.json'), JSON.stringify({
      options: {
        output_dir: outDir33, processing_profile: 'cpu_only', model: 'tiny', device: 'cpu', compute_type: 'int8',
        language: 'en', beam_size: 1, models_dir: models33,
        output_plan: [{ content: 'report', format: 'txt' }],
      },
    }, null, 2), 'utf8');
    const ffmpeg33 = execFileSync(python, ['-c', 'from lauda.ffmpeg_tools import resolve_tools; print(resolve_tools().ffmpeg)'], { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, PYTHONPATH: path.join(root, 'src') } }).trim();
    const video33 = path.join(temporary, 'reuniao33.mp4');
    const audio33 = path.join(temporary, 'soaudio33.wav');
    execFileSync(ffmpeg33, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x101820:s=640x360:d=4.5:r=24', '-i', speech33, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video33], { windowsHide: true });
    fs.copyFileSync(speech33, audio33);
    const sha33 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    const videoShaBefore33 = sha33(video33);

    const child33 = launch(profile33);
    const ui33 = await connect(profile33, child33);
    const mouse33 = async selector => {
      const point = await ui33(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      if (!point) return false;
      for (const type of ['mousePressed', 'mouseReleased']) await ui33.cdp('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 });
      return true;
    };

    await wait33(() => ui33(OPEN_ALL_FORMATS), 'seletor RUN-33');
    await mouse33('input[aria-label="Vídeo com legenda gravada em MP4"]');
    await wait33(() => ui33(`Boolean([...document.querySelectorAll('summary')].find(s => s.textContent.startsWith('Personalizar estilo e prévia')))`), 'resumo de estilo visível');
    const siblingHeightsBefore33 = await ui33(`(() => {
      const picker = document.querySelector('section[aria-label="Escolher saídas do trabalho"]');
      const fieldsets = [...picker.querySelectorAll('fieldset[aria-describedby]')].filter(fs => !fs.querySelector('summary'));
      return fieldsets.map(fs => ({ legend: fs.querySelector('legend')?.textContent?.trim(), height: Math.round(fs.getBoundingClientRect().height) }));
    })()`);
    await wait33(() => ui33(`(() => { const summary = [...document.querySelectorAll('summary')].find(s => s.textContent.startsWith('Personalizar estilo e prévia')); if (!summary) return false; if (!summary.parentElement.open) summary.click(); return true; })()`), 'expandir estilo sob demanda');
    await wait33(() => ui33(`document.body.innerText.includes('Estilo e prévia do vídeo legendado')`), 'painel de estilo visível');
    await wait33(() => ui33(`Boolean(document.querySelector('img[alt*="Prévia real"]'))`), 'prévia PNG real renderizada', 30000);

    // GI-60 (RUN-56): layout em largura cheia, sem esticar cards vizinhos, sem colisões/clipping em resoluções reais e temas claro/escuro.
    const siblingHeightsAfter33 = await ui33(`(() => {
      const picker = document.querySelector('section[aria-label="Escolher saídas do trabalho"]');
      const fieldsets = [...picker.querySelectorAll('fieldset[aria-describedby]')].filter(fs => !fs.querySelector('summary'));
      return fieldsets.map(fs => ({ legend: fs.querySelector('legend')?.textContent?.trim(), height: Math.round(fs.getBoundingClientRect().height) }));
    })()`);
    assert.deepEqual(siblingHeightsAfter33, siblingHeightsBefore33, 'abrir estilo de vídeo não deve esticar cards vizinhos');

    const checkVideoStyleGeometry = async (viewportLabel, width, height, deviceScaleFactor, themeLabel) => {
      await ui33.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
      await sleep(120);
      const geomAudit = await ui33(`(() => {
        const panel = document.querySelector('section[aria-label="Estilo e prévia do vídeo legendado"]');
        const picker = document.querySelector('section[aria-label="Escolher saídas do trabalho"]');
        const details = panel?.closest('details');
        if (!panel || !picker || !details) return { missing: true };
        const pRect = panel.getBoundingClientRect();
        const pkRect = picker.getBoundingClientRect();
        const dRect = details.getBoundingClientRect();
        const docOverflow = document.documentElement.scrollWidth > window.innerWidth + 1;
        const panelOverflow = panel.scrollWidth > panel.clientWidth + 1;
        const widthRatio = pkRect.width > 0 ? pRect.width / pkRect.width : 0;
        const detailsRatio = dRect.width > 0 ? pRect.width / dRect.width : 0;
        const clipped = [];
        for (const el of panel.querySelectorAll('input, select, button, label, legend')) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (r.left < pRect.left - 1 || r.right > pRect.right + 1) {
            clipped.push({ tag: el.tagName, text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40), left: r.left, right: r.right, pLeft: pRect.left, pRight: pRect.right });
          }
        }
        const overlaps = [];
        for (const fs of panel.querySelectorAll('fieldset')) {
          const boxes = [];
          for (const el of fs.querySelectorAll('label, input, select, button')) {
            if (el.tagName === 'INPUT' && el.closest('label')) continue;
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            boxes.push({ el, r, label: (el.textContent || el.getAttribute('aria-label') || el.id || el.tagName).trim().slice(0, 35) });
          }
          for (let i = 0; i < boxes.length; i++) {
            for (let j = i + 1; j < boxes.length; j++) {
              const a = boxes[i], b = boxes[j];
              if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
              const ix = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
              const iy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
              if (ix > 2 && iy > 2) overlaps.push({ a: a.label, b: b.label, ix: Math.round(ix), iy: Math.round(iy) });
            }
          }
        }
        const frame = panel.querySelector('img[alt*="Prévia real"], svg[aria-label*="Prévia vetorial"]');
        const fRect = frame?.getBoundingClientRect();
        return {
          docOverflow,
          panelOverflow,
          widthRatio: Number(widthRatio.toFixed(2)),
          detailsRatio: Number(detailsRatio.toFixed(2)),
          clipped,
          overlaps,
          frameWidth: fRect ? Math.round(fRect.width) : 0,
          frameHeight: fRect ? Math.round(fRect.height) : 0,
          isDark: document.documentElement.classList.contains('dark'),
        };
      })()`);
      assert.equal(geomAudit.missing, undefined, `${viewportLabel} (${themeLabel}): painel presente`);
      assert.equal(geomAudit.docOverflow, false, `${viewportLabel} (${themeLabel}): sem overflow horizontal global: ${JSON.stringify(geomAudit)}`);
      assert.equal(geomAudit.panelOverflow, false, `${viewportLabel} (${themeLabel}): sem overflow interno no painel: ${JSON.stringify(geomAudit)}`);
      assert.ok(geomAudit.detailsRatio >= 0.9, `${viewportLabel} (${themeLabel}): painel deve ocupar toda a largura do bloco expansível (${geomAudit.detailsRatio})`);
      assert.ok(geomAudit.widthRatio >= (width < 800 ? 0.78 : 0.9), `${viewportLabel} (${themeLabel}): painel deve ocupar largura cheia (${geomAudit.widthRatio})`);
      assert.deepEqual(geomAudit.clipped, [], `${viewportLabel} (${themeLabel}): sem cortes horizontais`);
      assert.deepEqual(geomAudit.overlaps, [], `${viewportLabel} (${themeLabel}): sem colisões entre controles/rótulos`);
      assert.ok(geomAudit.frameWidth >= 180 && geomAudit.frameHeight >= 100, `${viewportLabel} (${themeLabel}): quadro de prévia legível (${geomAudit.frameWidth}x${geomAudit.frameHeight})`);
      assert.equal(geomAudit.isDark, themeLabel === 'escuro', `${viewportLabel} (${themeLabel}): tema correspondente`);
      return geomAudit;
    };

    const layoutMatrix33 = [];
    const firstTheme33 = await ui33(`document.documentElement.classList.contains('dark') ? 'escuro' : 'claro'`);
    const secondTheme33 = firstTheme33 === 'escuro' ? 'claro' : 'escuro';
    for (const [vpLabel, w, h, dsf] of [
      ['1280x720', 1280, 720, 1],
      ['1366x768', 1366, 768, 1],
      ['1920x1080', 1920, 1080, 1],
      ['zoom-640x453', 640, 453, 2],
    ]) {
      layoutMatrix33.push({ viewport: vpLabel, theme: firstTheme33, ...await checkVideoStyleGeometry(vpLabel, w, h, dsf, firstTheme33) });
    }
    await ui33(`document.querySelector('button[aria-label*="alternar tema da interface"]').click()`);
    await wait33(() => ui33(`document.documentElement.classList.contains('dark') === ${secondTheme33 === 'escuro'}`), `tema ${secondTheme33} ativado`);
    for (const [vpLabel, w, h, dsf] of [
      ['1280x720', 1280, 720, 1],
      ['1920x1080', 1920, 1080, 1],
    ]) {
      layoutMatrix33.push({ viewport: vpLabel, theme: secondTheme33, ...await checkVideoStyleGeometry(vpLabel, w, h, dsf, secondTheme33) });
    }
    await ui33(`document.querySelector('button[aria-label*="alternar tema da interface"]').click()`);
    await wait33(() => ui33(`document.documentElement.classList.contains('dark') === ${firstTheme33 === 'escuro'}`), `tema ${firstTheme33} restaurado`);
    await ui33.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await sleep(100);

    // Salva preset reutilizável pela UI.
    await ui33(`(() => {
      const lbl = [...document.querySelectorAll('label')].find(l => l.textContent.includes('Salvar estilo atual como preset'));
      const inp = document.getElementById(lbl.htmlFor);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, 'PresetSmoke33');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await ui33(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Salvar preset').click()`);
    await wait33(() => ui33(`document.body.innerText.includes('PresetSmoke33')`), 'preset salvo visível');
    assert.ok(fs.existsSync(path.join(profile33, 'video_presets.json')), 'video_presets.json deve existir');

    // Configura combinação impossível na prévia (320x240 + margem 45% + min 100 + 1 linha) e verifica recusa.
    await ui33(`(() => {
      const setInp = (labelText, val) => {
        const lbl = [...document.querySelectorAll('label')].find(l => l.textContent.includes(labelText));
        const el = document.getElementById(lbl.htmlFor);
        const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setInp('Quadro da prévia', 'low_res');
      setInp('Margem horizontal', 45);
      setInp('Máximo de linhas', 1);
      setInp('Tamanho (1080p)', 120);
      setInp('Mínimo legível', 100);
    })()`);
    await wait33(() => ui33(`document.body.innerText.includes('Configuração recusada na prévia')`), 'recusa na prévia');

    // Restaura padrão e solta vídeo + processa junto com Laudo TXT e Texto corrido TXT.
    await ui33(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Restaurar padrão').click()`);
    await wait33(() => ui33(`!document.body.innerText.includes('Configuração recusada na prévia')`), 'prévia válida restaurada');
    await mouse33('input[aria-label="Texto corrido em TXT"]');
    const drop33 = await ui33(`(() => { const area = document.querySelector('section[aria-label="Selecionar arquivos para a fila"]'); area.scrollIntoView({ block: 'center' }); const r = area.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    for (const type of ['dragEnter', 'dragOver', 'drop']) await ui33.cdp('Input.dispatchDragEvent', { type, x: drop33.x, y: drop33.y, data: { items: [], files: [video33], dragOperationsMask: 1 } });
    await wait33(() => ui33(`document.body.innerText.includes('1 arquivo(s) selecionado(s)')`), 'vídeo solto');
    await wait33(() => ui33(`document.body.innerText.includes('Espaço estimado')`), 'estimativa de espaço visível');
    await wait33(() => ui33(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Processar seleção'); if (!b || b.disabled) return false; b.click(); return true; })()`), 'processar RUN-33');

    const item33 = await wait33(async () => { const q = await ui33('window.laudaAPI.getQueue()'); const i = q.items.find(x => x.options.input_path === video33); return i && ['done', 'error', 'cancelled'].includes(i.status) ? i : null; }, 'vídeo legendado concluído', 240000);
    assert.equal(item33.status, 'done', item33.message);
    const del33 = Object.fromEntries(item33.deliveries.map(d => [d.id, d]));
    assert.equal(del33['report.txt']?.status, 'done');
    assert.equal(del33['transcript.txt']?.status, 'done');
    assert.equal(del33['video.mp4']?.status, 'done');
    const outMp4 = del33['video.mp4'].path;
    assert.ok(fs.existsSync(outMp4) && fs.statSync(outMp4).size > 1000, 'MP4 legendado deve existir');
    assert.equal(sha33(video33), videoShaBefore33, 'original deve permanecer intacto');
    const reportMtimeBefore = fs.statSync(del33['report.txt'].path).mtimeMs;
    const mp4MtimeBefore = fs.statSync(outMp4).mtimeMs;

    // Edita fala na UI e regera somente o vídeo legendado.
    await openSection(ui33, 'Transcrição');
    await wait33(() => ui33(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Editar'))`), 'Editar na Transcrição');
    await ui33(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Editar').click()`);
    await wait33(() => ui33(`Boolean([...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Fala do trecho 1'))`), 'campo fala 1');
    await ui33(`(() => {
      const lbl = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Fala do trecho 1');
      const el = document.getElementById(lbl.htmlFor);
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, 'Legenda revisada na UI 33 — ação!');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await ui33(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Salvar e regerar saídas')).click()`);
    await wait33(() => ui33(`document.body.innerText.includes('Transcrição salva')`), 'salvo no editor', 60000);
    const reportMtimeAfterEdit = fs.statSync(del33['report.txt'].path).mtimeMs;
    await wait33(() => ui33(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Regerar vídeo legendado'); if (!b || b.disabled) return false; b.click(); return true; })()`), 'Regerar vídeo legendado');
    const retryVid33 = await wait33(async () => { const q = await ui33('window.laudaAPI.getQueue()'); const r = q.items.filter(x => x.options.retry_video); return r.length && r.every(x => ['done', 'error'].includes(x.status)) ? r[0] : null; }, 're-render de vídeo concluído', 120000);
    assert.equal(retryVid33.status, 'done', retryVid33.message);
    assert.ok(fs.statSync(outMp4).mtimeMs > mp4MtimeBefore, 'vídeo legendado deve ter sido atualizado');
    assert.equal(fs.statSync(del33['report.txt'].path).mtimeMs, reportMtimeAfterEdit, 'report.txt não deve ser refeito em retry_video');
    assert.ok(reportMtimeBefore <= reportMtimeAfterEdit);

    // Áudio puro com video.mp4 no plano: pula video.mp4 com explicação clara sem criar arquivo.
    await ui33(`window.laudaAPI.enqueueJobs([${JSON.stringify({
      input_path: audio33, output_dir: outDir33, processing_profile: 'cpu_only', model: 'tiny', device: 'cpu', compute_type: 'int8',
      language: 'en', beam_size: 1, models_dir: models33, summarize: false, auto_title: false, visual: false,
      output_plan: [{ content: 'transcript', format: 'txt' }, { content: 'video', format: 'mp4', options: { density: 'equilibrada', profile: 'auto' } }],
    })}])`);
    await ui33('window.laudaAPI.startQueue()');
    const audioItem33 = await wait33(async () => { const q = await ui33('window.laudaAPI.getQueue()'); const i = q.items.find(x => x.options.input_path === audio33); return i && ['done', 'error'].includes(i.status) ? i : null; }, 'áudio puro processado', 120000);
    assert.equal(audioItem33.status, 'done', audioItem33.message);
    const audioDel33 = Object.fromEntries(audioItem33.deliveries.map(d => [d.id, d]));
    assert.equal(audioDel33['transcript.txt']?.status, 'done');
    assert.equal(audioDel33['video.mp4']?.status, 'skipped');
    assert.match(audioDel33['video.mp4']?.error || '', /apenas de áudio/);

    await terminateTree(child33);
    await wait33(() => child33.exitCode !== null, 'encerrar RUN-33');
    report.run33 = {
      status: 'aprovado',
      styleAndRealPreviewInUi: true,
      presetSaved: true,
      impossibleConfigRefusedInUi: true,
      simultaneousTextAndVideo: true,
      reencodeAndSpaceEstimateShown: true,
      originalUntouched: true,
      rerenderOnlyVideoAfterEdit: true,
      audioOnlyExplainedAndSkipped: true,
      videoStyleLayoutMatrix: layoutMatrix33,
    };
  }
  console.log(JSON.stringify(report));
} finally {
  if (diagnosticServer) await new Promise(resolve => diagnosticServer.close(resolve));
  for (const socket of sockets) socket.close();
  await Promise.all(children.map(child => terminateTree(child)));
}
import assert from 'node:assert/strict';
