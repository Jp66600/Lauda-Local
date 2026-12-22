import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import test from 'node:test';
import { WatchFolders, closedFileHash, watchReceipt } from '../dist/electron/watch-folder.js';
import { JobQueue } from '../dist/electron/jobs.js';
import { migrateStore, parseWatchFolderRequest } from '../dist/electron/validation.js';

function fixture(t, extra = {}) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'lauda-watch-'));
  const input = path.join(root, 'entrada'); const output = path.join(root, 'saida');
  fs.mkdirSync(input); fs.mkdirSync(output);
  const file = path.join(root, 'watch-folders.json');
  let now = 0; let saved; let fail = false;
  const calls = [];
  const queue = new JobQueue(options => { calls.push(options); return { control() {}, done: new Promise(() => {}) }; }, () => {
    if (fail) throw new Error('Disco indisponível');
    saved = structuredClone(queue.persisted());
  });
  const options = { input_path: input, output_dir: output, model: 'tiny', diarize: false, output_plan: [{ content: 'transcript', format: 'txt', options: {} }] };
  const request = { folder: input, recursive: true, goal: 'quick', options, autoStart: false, includeExisting: false, stabilitySeconds: 5 };
  const audit = [];
  const deps = { now: () => now, hash: async name => createHash('sha256').update(await fs.promises.readFile(name)).digest('hex'),
    enqueue: (o, r) => queue.enqueueWatched(o, r), hasReceipt: r => queue.hasWatchReceipt(r), canEnqueue: () => true,
    start: () => queue.startFromWatchFolder(), audit: message => audit.push(message), ...extra };
  const watcher = new WatchFolders(file, deps);
  t.after(() => { watcher.dispose(); queue.dispose(); fs.rmSync(root, { recursive: true, force: true }); });
  return { root, input, output, file, options, request, watcher, deps, queue, calls, audit,
    advance: (ms = 5001) => { now += ms; }, saved: () => saved, fail: value => { fail = value; } };
}

test('contrato rejeita caminhos, objetivos, booleanos, opções e confirmação inválidos', t => {
  const f = fixture(t);
  assert.equal(parseWatchFolderRequest(f.request).stabilitySeconds, 5);
  for (const patch of [{ folder: 'relativo' }, { folder: '\\\\server\\share' }, { recursive: 'true' }, { goal: 'outro' }, { stabilitySeconds: 0 }, { stabilitySeconds: 5.5 }, { stabilitySeconds: 301 }, { includeExisting: true }, { unknown: 1 }, { options: { unexpected: 1 } }, { options: { postprocess_from: f.input } }]) {
    assert.throws(() => parseWatchFolderRequest({ ...f.request, ...patch }), undefined, JSON.stringify(patch));
  }
});

test('GI-54: regras salvas com objetivos legados mantêm o plano e as opções capturadas ao reabrir', async t => {
  for (const goal of ['meeting', 'subtitles', 'quick', 'technical', 'custom']) {
    const f = fixture(t);
    const options = { ...f.options, model: 'small', summarize: true, word_timestamps: true,
      output_plan: [{ content: 'speech', format: 'csv', options: { times: false, speakers: false, grouping: 'exact', include_summary: false } }] };
    await f.watcher.add({ ...f.request, goal }, options);
    const savedOptions = f.watcher.snapshot().rules[0].options;
    f.watcher.dispose();
    const restored = new WatchFolders(f.file, f.deps);
    t.after(() => restored.dispose());
    assert.equal(restored.snapshot().error, undefined);
    assert.equal(restored.snapshot().rules[0].goal, goal);
    assert.deepEqual(restored.snapshot().rules[0].options, savedOptions);
    fs.writeFileSync(path.join(f.input, 'chegada.wav'), goal);
    await restored.scan(); f.advance(); await restored.scan();
    const captured = f.queue.snapshot().items[0].options;
    assert.deepEqual(captured.output_plan, options.output_plan);
    assert.equal(captured.model, 'small');
    assert.equal(captured.summarize, true);
    assert.equal(captured.word_timestamps, true);
  }
});

test('escrita em chunks reinicia a estabilidade; captura plano/projeto e ignora temporários', async t => {
  const f = fixture(t);
  const project = { id: 'p1', name: 'Equipe', description: '', keywords: ['Orçamento'], replacements: [], meeting_preset_id: null };
  await f.watcher.add(f.request, { ...f.options, project_snapshot: project });
  const media = path.join(f.input, 'reunião.wav');
  fs.writeFileSync(media, 'chunk 1');
  for (const name of ['.oculto.wav', '~gravacao.wav', 'parte.tmp.wav', 'parte.wav.part', 'parte.wav.crdownload', 'texto.txt']) fs.writeFileSync(path.join(f.input, name), 'ignorar');
  fs.mkdirSync(path.join(f.input, '.oculta')); fs.writeFileSync(path.join(f.input, '.oculta', 'voz.wav'), 'oculto');
  await f.watcher.scan(); f.advance(); fs.appendFileSync(media, ' chunk 2');
  await f.watcher.scan(); assert.equal(f.queue.snapshot().items.length, 0);
  f.advance(4999); await f.watcher.scan(); assert.equal(f.queue.snapshot().items.length, 0);
  f.advance(2); await f.watcher.scan();
  assert.equal(f.queue.snapshot().items.length, 1);
  assert.deepEqual(f.queue.snapshot().items[0].options.project_snapshot, project);
  assert.equal(f.queue.snapshot().items[0].options.output_plan[0].content, 'transcript');
  f.advance(); await f.watcher.scan(); assert.equal(f.queue.snapshot().items.length, 1);
  assert.ok(f.audit.some(x => /Detectado/.test(x))); assert.ok(f.audit.some(x => /Enfileirado/.test(x)));
});

test('deduplicação atômica sobrevive a reinício, renomeação e remoção do item da fila', async t => {
  const f = fixture(t); await f.watcher.add(f.request, f.options);
  fs.writeFileSync(path.join(f.input, 'a.wav'), 'mesmo conteúdo');
  await f.watcher.scan(); f.advance(); await f.watcher.scan();
  const item = f.queue.snapshot().items[0]; f.queue.remove(item.id);
  const store = migrateStore(f.queue.persisted()).store;
  assert.equal(store.items.length, 0); assert.equal(store.watchReceipts.length, 1);
  f.watcher.dispose();
  const restored = new JobQueue(() => { throw new Error('não iniciar'); }, () => {}, store);
  const next = new WatchFolders(f.file, { ...f.deps, hasReceipt: r => restored.hasWatchReceipt(r), enqueue: (o, r) => restored.enqueueWatched(o, r) });
  t.after(() => { next.dispose(); restored.dispose(); });
  fs.copyFileSync(path.join(f.input, 'a.wav'), path.join(f.input, 'copia.wav'));
  await next.scan(); f.advance(); await next.scan();
  assert.equal(restored.snapshot().items.length, 0);
  assert.equal(restored.persisted().watchReceipts.length, 1);
});

test('arquivos antigos continuam ignorados ao reiniciar e opção explícita inclui existentes', async t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.input, 'antigo.wav'), 'antigo');
  await f.watcher.add(f.request, f.options); f.watcher.dispose();
  const next = new WatchFolders(f.file, f.deps); t.after(() => next.dispose());
  await next.scan(); f.advance(); await next.scan(); assert.equal(f.queue.snapshot().items.length, 0);
  next.remove(next.snapshot().rules[0].id);
  await next.add({ ...f.request, includeExisting: true, confirmExisting: true }, f.options);
  await next.scan(); f.advance(); await next.scan(); assert.equal(f.queue.snapshot().items.length, 1);
});

test('subpastas opcionais, raízes sobrepostas, saída em entrada e links são recusados', async t => {
  const f = fixture(t);
  const sub = path.join(f.input, 'sub'); fs.mkdirSync(sub); fs.writeFileSync(path.join(sub, 'voz.wav'), 'voz');
  await f.watcher.add({ ...f.request, recursive: false, includeExisting: true, confirmExisting: true }, f.options);
  await f.watcher.scan(); f.advance(); await f.watcher.scan(); assert.equal(f.queue.snapshot().items.length, 0);
  await assert.rejects(f.watcher.add({ ...f.request, folder: sub }, f.options), /sobrepor/);
  f.watcher.remove(f.watcher.snapshot().rules[0].id);
  await assert.rejects(f.watcher.add(f.request, { ...f.options, output_dir: sub }), /saídas/);
  const outputLink = path.join(f.root, 'saida-link'); fs.symlinkSync(sub, outputLink, 'junction');
  await assert.rejects(f.watcher.add(f.request, { ...f.options, output_dir: outputLink }), /saídas/);
  const link = path.join(f.root, 'atalho'); fs.symlinkSync(f.input, link, 'junction');
  await assert.rejects(f.watcher.add({ ...f.request, folder: link }, f.options), /links|junções/);
});

test('pausar/remover aborta hash ativo e permite liberar a pasta no Windows', async t => {
  let hashing;
  const entered = new Promise(resolve => { hashing = resolve; });
  const f = fixture(t, { hash: (_file, signal) => new Promise((_resolve, reject) => { hashing(); signal.addEventListener('abort', () => reject(new Error('abortado')), { once: true }); }) });
  await f.watcher.add(f.request, f.options); fs.writeFileSync(path.join(f.input, 'a.wav'), 'a');
  await f.watcher.scan(); f.advance(); const scanning = f.watcher.scan(); await entered;
  const id = f.watcher.snapshot().rules[0].id;
  f.watcher.setEnabled(id, false); await scanning;
  assert.equal(f.queue.snapshot().items.length, 0); assert.equal(f.watcher.snapshot().active, 0);
  f.watcher.remove(id); fs.renameSync(f.input, `${f.input}-livre`);
  assert.equal(f.watcher.snapshot().rules.length, 0);
});

test('retomada processa chegadas enquanto pausado após nova estabilidade', async t => {
  const f = fixture(t); await f.watcher.add(f.request, f.options);
  const id = f.watcher.snapshot().rules[0].id; f.watcher.setEnabled(id, false);
  fs.writeFileSync(path.join(f.input, 'novo.wav'), 'novo');
  await f.watcher.scan(); f.advance(); await f.watcher.scan(); assert.equal(f.queue.snapshot().items.length, 0);
  f.watcher.setEnabled(id, true); await f.watcher.scan(); assert.equal(f.queue.snapshot().items.length, 0);
  f.advance(); await f.watcher.scan(); assert.equal(f.queue.snapshot().items.length, 1);
});

test('falha de persistência desfaz item e recibo e próxima varredura recupera', async t => {
  const f = fixture(t); await f.watcher.add(f.request, f.options);
  fs.writeFileSync(path.join(f.input, 'a.wav'), 'a');
  await f.watcher.scan(); f.advance(); f.fail(true); await f.watcher.scan();
  assert.equal(f.queue.snapshot().items.length, 0); assert.equal(f.queue.persisted().watchReceipts, undefined);
  f.fail(false); await f.watcher.scan(); assert.equal(f.queue.snapshot().items.length, 1);
  assert.equal(f.saved().watchReceipts.length, 1);
});

test('autoinício respeita pausa, parada, agendamento e canStart de manutenção', async t => {
  for (const mode of ['idle', 'paused', 'stopped', 'scheduled', 'maintenance']) {
    const f = fixture(t); await f.watcher.add({ ...f.request, autoStart: true }, f.options);
    if (mode === 'paused') f.queue.pauseQueue();
    if (mode === 'stopped') f.queue.stop();
    if (mode === 'scheduled') { f.queue.enqueue([{ ...f.options, input_path: path.join(f.root, 'manual.wav') }]); f.queue.setSchedule(f.queue.planSchedule(new Date(Date.now() + 600000).toISOString(), false)); }
    if (mode === 'maintenance') f.deps.canEnqueue = () => false;
    fs.writeFileSync(path.join(f.input, `${mode}.wav`), mode);
    await f.watcher.scan(); f.advance(); await f.watcher.scan();
    assert.equal(f.calls.length, mode === 'idle' ? 1 : 0, mode);
    if (mode === 'stopped') assert.equal(f.queue.snapshot().stopped, true);
    if (mode === 'scheduled') assert.ok(f.queue.snapshot().schedule);
    if (mode === 'maintenance') { assert.equal(f.queue.snapshot().items.length, 0); f.deps.canEnqueue = () => true; await f.watcher.scan(); assert.equal(f.calls.length, 1); }
  }
});

test('apenas adicionar mantém fila ociosa e fila já ativa conserva o worker', async t => {
  const f = fixture(t); await f.watcher.add(f.request, f.options);
  fs.writeFileSync(path.join(f.input, 'a.wav'), 'a'); await f.watcher.scan(); f.advance(); await f.watcher.scan();
  assert.equal(f.calls.length, 0); f.queue.start();
  const activeId = f.queue.snapshot().activeId;
  fs.writeFileSync(path.join(f.input, 'b.wav'), 'b'); await f.watcher.scan(); f.advance(); await f.watcher.scan();
  assert.equal(f.queue.snapshot().activeId, activeId); assert.equal(f.calls.length, 1); assert.equal(f.queue.snapshot().items.length, 2);
});

test('arquivo muda durante hash, indisponibilidade e corrupção não perdem segurança', async t => {
  let mutate = true;
  const f = fixture(t, { hash: async file => { if (mutate) fs.appendFileSync(file, 'novo'); return 'a'.repeat(64); } });
  await f.watcher.add(f.request, f.options); fs.writeFileSync(path.join(f.input, 'a.wav'), 'a');
  await f.watcher.scan(); f.advance(); await f.watcher.scan(); assert.equal(f.queue.snapshot().items.length, 0);
  mutate = false; await f.watcher.scan(); f.advance(); await f.watcher.scan(); assert.equal(f.queue.snapshot().items.length, 1);
  fs.renameSync(f.input, `${f.input}-gone`); await f.watcher.scan(); assert.ok(f.audit.some(x => /Pasta indisponível/.test(x)));
  const invalid = path.join(f.root, 'corrupt.json'); fs.writeFileSync(invalid, '{invalid');
  const broken = new WatchFolders(invalid, f.deps); t.after(() => broken.dispose());
  assert.match(broken.snapshot().error, /bloqueado/); await assert.rejects(broken.add(f.request, f.options), /bloqueado/);
  assert.equal(fs.readFileSync(invalid, 'utf8'), '{invalid');
});

test('recibos inválidos são recusados e formato v2 antigo continua compatível', () => {
  const store = { version: 2, items: [], paused: false, schedule: null };
  assert.deepEqual(migrateStore(store).store, store);
  for (const value of [['x'], 'x', [null], Array(50001).fill('a'.repeat(64))]) assert.throws(() => migrateStore({ ...store, watchReceipts: value }));
  assert.match(watchReceipt('regra', 'a'.repeat(64)), /^[a-f0-9]{64}$/);
});

test('leitura exclusiva real recusa gravador aberto e libera após fechamento', { skip: process.platform !== 'win32', timeout: 20000 }, async t => {
  const f = fixture(t); const file = path.join(f.input, "gravação ' especial.wav"); fs.writeFileSync(file, 'mídia real');
  const script = "$s=[IO.File]::Open($env:LAUDA_WATCH_FILE,[IO.FileMode]::Open,[IO.FileAccess]::Write,[IO.FileShare]::ReadWrite); try { [Console]::WriteLine('READY'); [Console]::Out.Flush(); [Console]::ReadLine() | Out-Null } finally { $s.Dispose() }";
  const writer = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { env: { ...process.env, LAUDA_WATCH_FILE: file }, windowsHide: true });
  t.after(() => writer.kill());
  await new Promise((resolve, reject) => { writer.stdout.on('data', data => { if (data.toString().includes('READY')) resolve(); }); writer.on('error', reject); });
  await assert.rejects(closedFileHash(file, new AbortController().signal));
  const exited = new Promise(resolve => writer.once('exit', resolve)); writer.stdin.end('\n'); await exited;
  assert.equal(await closedFileHash(file, new AbortController().signal), createHash('sha256').update('mídia real').digest('hex'));
  execFileSync('attrib.exe', ['+H', file], { windowsHide: true });
  await assert.rejects(closedFileHash(file, new AbortController().signal));
  execFileSync('attrib.exe', ['-H', file], { windowsHide: true });
  fs.renameSync(file, `${file}.livre`);
});
