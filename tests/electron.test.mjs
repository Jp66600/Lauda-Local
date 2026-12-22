import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { mergePrefs, outputFiles, historyItems } from '../dist/electron/storage.js';

test('trocar o tema preserva opções, modelo e limites', () => {
  const prefs = { theme: 'escuro', options: { output_dir: 'saida', model: 'small' }, limits: { cpu_percent: 25 }, ollama_model: 'qwen3:8b' };
  const next = mergePrefs(prefs, { theme: 'claro', options: { model: 'tiny' } });
  assert.equal(next.options.output_dir, 'saida');
  assert.equal(next.options.model, 'tiny');
  assert.equal(next.limits.cpu_percent, 25);
  assert.equal(next.ollama_model, 'qwen3:8b');
});
test('resultados são encontrados nos formatos antigo e por trabalho', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-test-'));
  try {
    fs.mkdirSync(path.join(root, 'Reunião', '.arquivos'), { recursive: true });
    fs.writeFileSync(path.join(root, 'antigo.report.txt'), 'laudo');
    fs.writeFileSync(path.join(root, 'Reunião', '.arquivos', 'novo.srt'), 'legenda');
    fs.writeFileSync(path.join(root, 'Reunião', 'original.mp4'), 'midia');
    const files = outputFiles(root);
    assert.deepEqual(files.map(f => f.name).sort(), ['antigo.report.txt', 'novo.srt']);
    assert.ok(files.every(f => path.isAbsolute(f.path)));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('histórico Python fornece nomes e datas para o React', () => {
  const [item] = historyItems([{ file_name: 'a.mp4', input_path: 'a.mp4', finished_at: '2026-12-11', duration: 60 }]);
  assert.equal(item.name, 'a.mp4');
  assert.equal(item.processed_at, '2026-12-11');
  assert.equal(item.duration_seconds, 60);
  assert.deepEqual(historyItems({}), []);
});

import { JobQueue } from '../dist/electron/jobs.js';
const option = input_path => ({ input_path, output_dir: path.resolve('saida'), model: 'tiny' });
const tick = () => new Promise(resolve => setImmediate(resolve));
function queueHarness(restored = []) {
  const workers = [];
  const changes = [];
  const queue = new JobQueue((options, event) => {
    let finish;
    const controls = [];
    const done = new Promise(resolve => { finish = resolve; });
    workers.push({ options, event, finish, controls });
    return { done, control: command => controls.push(command) };
  }, state => changes.push(state), restored);
  return { queue, workers, changes };
}
test('fila usa um worker por vez, continua após erro e termina sem duplicar arquivo', async () => {
  const { queue, workers } = queueHarness();
  const a = path.resolve('a.wav'), b = path.resolve('b.wav');
  queue.enqueue([option(a), option(b), option(a)]);
  assert.equal(queue.snapshot().items.length, 2);
  queue.start();
  assert.equal(workers.length, 1);
  workers[0].event({ t: 'error', message: 'arquivo inválido' });
  workers[0].finish(); await tick();
  assert.equal(workers.length, 2);
  assert.equal(queue.snapshot().items[0].message, 'arquivo inválido');
  workers[1].event({ t: 'done', result: { zip: 'b.zip' } });
  workers[1].finish(); await tick();
  assert.equal(queue.snapshot().running, false);
  assert.deepEqual(queue.snapshot().items.map(item => item.status), ['error','done']);
});
test('pausa depende da confirmação do supervisor e parar preserva os próximos arquivos', async () => {
  const { queue, workers } = queueHarness();
  queue.enqueue([option(path.resolve('a.wav')), option(path.resolve('b.wav'))]); queue.start();
  queue.pause(true);
  assert.equal(queue.snapshot().items[0].status, 'running');
  workers[0].event({ t: 'state', kind: 'pausado', message: 'pausado' });
  assert.equal(queue.snapshot().items[0].status, 'paused');
  queue.pause(false);
  workers[0].event({ t: 'state', kind: 'retomado' });
  assert.equal(queue.snapshot().items[0].status, 'running');
  queue.stop(); workers[0].event({ t: 'cancelled' }); workers[0].finish(); await tick();
  assert.deepEqual(workers[0].controls, ['pause','resume','cancel']);
  assert.equal(workers.length, 1);
  assert.equal(queue.snapshot().items[1].status, 'pending');
});
test('fila restaurada não reinicia sozinha nem perde as opções', () => {
  const saved = [{ id: 'old', name: 'a.wav', status: 'paused', options: { ...option(path.resolve('a.wav')), word_timestamps: true }, stage: 'asr', fraction: .5, message: '' }];
  const { queue, workers } = queueHarness(saved);
  assert.equal(queue.snapshot().items[0].status, 'pending');
  assert.equal(queue.snapshot().items[0].options.word_timestamps, true);
  assert.equal(queue.snapshot().running, false);
  assert.equal(workers.length, 0);
});
