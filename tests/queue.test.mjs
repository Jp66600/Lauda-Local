import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { JobQueue } from '../dist/electron/jobs.js';
import { captureOutputPlan } from '../dist/electron/output-plan.js';
const opts = name => ({ input_path: path.resolve(name), output_dir: path.resolve('saida'), model: 'small', word_timestamps: true, limits: { cpu_percent: 25, ram_percent: 50, gpu_percent: 0, vram_percent: 80 } });
const settle = () => new Promise(resolve => setImmediate(resolve));
class Clock {
  time = Date.parse('2026-12-15T12:00:00-03:00');
  allowed = true;
  timers = new Map();
  index = 0;
  runtime = { now: () => this.time, setTimer: (callback, delay) => { const id = ++this.index; this.timers.set(id, { time: this.time + delay, callback }); return id; }, clearTimer: id => this.timers.delete(id), canStart: () => this.allowed };
  advance(amount) {
    const end = this.time + amount;
    for (let i = 0; i < 10000; i++) {
      const next = [...this.timers].filter(([, timer]) => timer.time <= end).sort((a,b) => a[1].time - b[1].time)[0];
      if (!next) { this.time = end; return; }
      this.time = next[1].time; this.timers.delete(next[0]); next[1].callback();
    }
    throw new Error('Timer em loop.');
  }
}
function harness(saved = [], clock = new Clock()) {
  const workers = [], changes = [];
  const queue = new JobQueue((options, event) => {
    let finish;
    const controls = [];
    const done = new Promise(resolve => { finish = resolve; });
    workers.push({ options, event, finish, controls });
    return { done, control: command => controls.push(command) };
  }, state => changes.push(state), saved, clock.runtime);
  return { queue, workers, changes, clock };
}
function pending(queue) { return queue.snapshot().items.filter(item => item.status === 'pending').map(item => item.id); }
function plan(queue, clock, delay = 60000) { return queue.planSchedule(new Date(clock.time + delay).toISOString(), false); }

test('reordenar durante a transcrição preserva worker, progresso, opções e próximo arquivo', async () => {
  const { queue, workers } = harness();
  queue.enqueue(['a.wav','b.wav','c.wav'].map(opts)); queue.start();
  workers[0].event({ t: 'progress', stage: 'asr', fraction: .63, message: 'Trecho 123' });
  const before = queue.snapshot(), order = pending(queue);
  queue.reorderPending(order.reverse());
  const after = queue.snapshot();
  assert.equal(after.activeId, before.activeId);
  assert.deepEqual(after.items.find(item => item.id === after.activeId), before.items.find(item => item.id === before.activeId));
  assert.equal(workers.length, 1); assert.deepEqual(workers[0].controls, []);
  workers[0].event({ t: 'done' }); workers[0].finish(); await settle();
  assert.equal(workers[1].options.input_path, opts('c.wav').input_path);
});
test('pausar e reordenar mantém o processo congelado até retomar a fila', async () => {
  const { queue, workers } = harness();
  queue.enqueue(['a.wav','b.wav','c.wav'].map(opts)); queue.start(); queue.pauseQueue();
  workers[0].event({ t: 'state', kind: 'pausado' });
  workers[0].event({ t: 'progress', stage: 'asr', fraction: .4 });
  queue.reorderPending(pending(queue).reverse());
  assert.equal(queue.snapshot().paused, true);
  assert.equal(queue.snapshot().items[0].status, 'paused');
  assert.deepEqual(workers[0].controls, ['pause']);
  queue.start(); assert.deepEqual(workers[0].controls, ['pause','resume']);
  assert.equal(workers.length, 1); assert.equal(queue.snapshot().items[0].fraction, .4);
});
test('pausa entre done e close impede o início automático do próximo', async () => {
  const { queue, workers } = harness();
  queue.enqueue(['a.wav','b.wav'].map(opts)); queue.start();
  workers[0].event({ t: 'done' }); queue.pauseQueue(); workers[0].finish(); await settle();
  assert.equal(workers.length, 1); assert.equal(queue.snapshot().paused, true);
  queue.start(); assert.equal(workers.length, 2);
});
test('falha ao congelar é honesta e a pausa ainda bloqueia os próximos arquivos', async () => {
  const { queue, workers } = harness(); queue.enqueue(['a.wav','b.wav'].map(opts)); queue.start(); queue.pauseQueue();
  workers[0].event({ t: 'state', kind: 'pausa_falhou', message: 'Não consegui pausar o processo.' });
  assert.equal(queue.snapshot().items[0].status, 'running');
  workers[0].event({ t: 'done' }); workers[0].finish(); await settle();
  assert.equal(workers.length, 1); assert.equal(queue.snapshot().items[1].status, 'pending');
});

test('cancelar Ollama preserva saídas e aviso de parada remota e inicia o próximo uma vez', async () => {
  const { queue, workers } = harness(); queue.enqueue(['a.wav','b.wav'].map(opts)); queue.start();
  const outputs = { 'data.json': path.resolve('a.data.json') };
  workers[0].event({ t: 'outputs', result: outputs });
  workers[0].event({ t: 'progress', stage: 'summarize', fraction: .9 });
  queue.cancel();
  workers[0].event({ t: 'state', kind: 'cancelado_local', message: 'Parada no servidor não confirmada.' });
  workers[0].event({ t: 'cancelled' }); workers[0].finish(); await settle();
  const item = queue.snapshot().items[0];
  assert.equal(item.status, 'cancelled'); assert.deepEqual(item.outputs, outputs);
  assert.match(item.message, /não confirmada/); assert.equal(workers.length, 2);
  assert.deepEqual(workers[0].controls, ['cancel']);
});

test('falha parcial do Ollama fica visível com transcrição concluída e fila avança', async () => {
  const { queue, workers } = harness(); queue.enqueue(['a.wav','b.wav'].map(opts)); queue.start();
  workers[0].event({ t: 'done', result: { 'data.json': path.resolve('a.data.json') }, message: 'Concluído com avisos: Resumo: prazo esgotado' });
  workers[0].finish(); await settle();
  assert.equal(queue.snapshot().items[0].status, 'done');
  assert.match(queue.snapshot().items[0].message, /Resumo: prazo/); assert.equal(workers.length, 2);
});
test('reordenações inválidas ou desatualizadas são atômicas', () => {
  const { queue } = harness(); queue.enqueue(['a.wav','b.wav'].map(opts)); const ids = pending(queue), before = queue.snapshot();
  for (const invalid of [[ids[0],ids[0]], ['inexistente',ids[1]], [ids[0]], null]) assert.throws(() => queue.reorderPending(invalid));
  assert.deepEqual(queue.snapshot(), before);
});
test('lote inválido não adiciona parcialmente os arquivos válidos', () => {
  const { queue } = harness(); assert.throws(() => queue.enqueue([opts('a.wav'), { ...opts('b.wav'), input_path: 'relativo.wav' }])); assert.equal(queue.snapshot().items.length, 0);
});
test('agendamento inicia uma única vez no horário, na ordem atualizada', () => {
  const { queue, clock, workers } = harness(); queue.enqueue(['a.wav','b.wav'].map(opts)); queue.activateScheduling();
  queue.setSchedule(plan(queue, clock)); queue.reorderPending(pending(queue).reverse());
  clock.advance(59999); assert.equal(workers.length, 0); clock.advance(1);
  assert.equal(workers.length, 1); assert.equal(workers[0].options.input_path, opts('b.wav').input_path);
  assert.equal(queue.snapshot().schedule, null); clock.advance(60000); assert.equal(workers.length, 1);
});
test('agendar com trabalho ativo pausa e depois retoma o mesmo worker sem reiniciar', () => {
  const { queue, clock, workers } = harness(); queue.enqueue(['a.wav','b.wav'].map(opts)); queue.start();
  workers[0].event({ t: 'progress', stage: 'asr', fraction: .7 });
  const id = queue.snapshot().activeId;
  queue.activateScheduling(); queue.setSchedule(plan(queue, clock));
  workers[0].event({ t: 'state', kind: 'pausado' });
  clock.advance(60000);
  assert.equal(queue.snapshot().activeId, id); assert.equal(workers.length, 1);
  assert.equal(queue.snapshot().items[0].fraction, .7); assert.deepEqual(workers[0].controls, ['pause','resume']);
});
test('cancelar agendamento deixa a fila pausada e não executa no horário antigo', () => {
  const { queue, clock, workers } = harness(); queue.enqueue([opts('a.wav')]); queue.activateScheduling(); queue.setSchedule(plan(queue, clock)); queue.cancelSchedule(); clock.advance(120000);
  assert.equal(workers.length, 0); assert.equal(queue.snapshot().paused, true);
  queue.start(); assert.equal(workers.length, 1);
});
test('início manual substitui agendamento e não dispara outro worker depois', () => {
  const { queue, clock, workers } = harness(); queue.enqueue([opts('a.wav')]); queue.activateScheduling(); queue.setSchedule(plan(queue, clock)); queue.start(); clock.advance(120000);
  assert.equal(workers.length, 1); assert.equal(queue.snapshot().schedule, null);
});
test('agendamento vencido aguarda uma operação de manutenção e retoma quando liberado', () => {
  const { queue, clock, workers } = harness(); queue.enqueue([opts('a.wav')]); queue.activateScheduling(); queue.setSchedule(plan(queue, clock)); clock.allowed = false; clock.advance(60000);
  assert.equal(workers.length, 0); assert.ok(queue.snapshot().schedule);
  clock.allowed = true; queue.checkSchedule(); assert.equal(workers.length, 1);
});
test('arquivo antigo da fila continua legível e uma fila pausada persiste sem auto iniciar', () => {
  const original = harness(); original.queue.enqueue([opts('a.wav')]); original.queue.pauseQueue();
  const restored = harness(original.queue.persisted()); restored.queue.activateScheduling();
  assert.equal(restored.queue.snapshot().paused, true); assert.equal(restored.workers.length, 0);
  const legacy = harness(original.queue.snapshot().items);
  assert.deepEqual(legacy.queue.snapshot().items[0].options, captureOutputPlan(opts('a.wav')));
});
test('reabrir após o horário recupera o agendamento persistido e a ordem', () => {
  const first = harness(); first.queue.enqueue(['a.wav','b.wav'].map(opts)); first.queue.setSchedule(plan(first.queue, first.clock)); first.queue.reorderPending(pending(first.queue).reverse());
  const data = JSON.parse(JSON.stringify(first.queue.persisted())); first.clock.advance(120000);
  const second = harness(data, first.clock); assert.equal(second.workers.length, 0); second.queue.activateScheduling();
  assert.equal(second.workers[0].options.input_path, opts('b.wav').input_path);
});
test('fechar durante pausa agendada põe o atual de volta na fila com opções e progresso', async () => {
  const { queue, clock, workers } = harness(); queue.enqueue(['a.wav','b.wav'].map(opts)); queue.start(); workers[0].event({ t: 'progress', stage: 'asr', fraction: .51 }); queue.setSchedule(plan(queue, clock));
  const schedule = queue.snapshot().schedule; queue.shutdown(); workers[0].event({ t: 'cancelled' }); workers[0].finish(); await settle();
  const store = queue.persisted(); assert.equal(store.items[0].status, 'pending'); assert.equal(store.items[0].fraction, .51); assert.deepEqual(store.items[0].options, captureOutputPlan(opts('a.wav'))); assert.deepEqual(store.schedule, schedule);
});
test('horário inválido, horário passado e fila vazia não criam agendamento', () => {
  const { queue, clock } = harness(); assert.throws(() => plan(queue, clock)); queue.enqueue([opts('a.wav')]);
  assert.throws(() => queue.planSchedule('não é uma data', false)); assert.throws(() => plan(queue, clock, -1)); assert.equal(queue.snapshot().schedule, null);
});
test('remover o último aguardando remove também o agendamento', () => {
  const { queue, clock, workers } = harness(); queue.enqueue([opts('a.wav')]); queue.activateScheduling(); queue.setSchedule(plan(queue, clock)); queue.remove(pending(queue)[0]); clock.advance(120000);
  assert.equal(queue.snapshot().schedule, null); assert.equal(workers.length, 0);
});

test('GI-16: controla estados de pausa pendente, confirmada, recusada, retomada recusada, parada e concluída', async () => {
  const { queue, workers } = harness();
  queue.enqueue(['a.wav', 'b.wav'].map(opts));
  queue.start();
  assert.equal(queue.snapshot().controlState, 'idle');

  // Pausa pendente -> recusada; progresso posterior não apaga pausa recusada.
  queue.pauseQueue();
  assert.equal(queue.snapshot().controlState, 'pause-pending');
  workers[0].event({ t: 'state', kind: 'pausa_falhou', message: 'Não consegui pausar; próximos aguardando pausados; atual continua.' });
  assert.equal(queue.snapshot().controlState, 'pause-failed');
  assert.match(queue.snapshot().controlMessage, /próximos aguardando pausados/);
  workers[0].event({ t: 'progress', stage: 'asr', fraction: 0.5, message: 'Transcrevendo metade' });
  assert.equal(queue.snapshot().controlState, 'pause-failed');
  assert.equal(queue.snapshot().items[0].message, 'Transcrevendo metade');

  // Ao terminar o atual enquanto pausa global está ativa, b.wav fica pausado entre arquivos.
  workers[0].event({ t: 'done', result: { zip: 'a.zip' } });
  workers[0].finish();
  await settle();
  assert.equal(workers.length, 1);
  assert.equal(queue.snapshot().paused, true);
  assert.equal(queue.snapshot().controlState, 'paused');

  // Retoma b.wav -> pausa em memória confirmada -> retomada pendente -> retomada recusada -> re-pausa -> retomada ok.
  queue.start();
  assert.equal(workers.length, 2);
  queue.pauseQueue();
  workers[1].event({ t: 'state', kind: 'pausado', message: 'Processamento pausado em memória.' });
  assert.equal(queue.snapshot().controlState, 'paused');
  assert.equal(queue.snapshot().items[1].status, 'paused');

  queue.start();
  assert.equal(queue.snapshot().controlState, 'resume-pending');
  workers[1].event({ t: 'state', kind: 'retoma_falhou', message: 'Não consegui retomar o processo; tentando novamente.' });
  assert.equal(queue.snapshot().controlState, 'resume-failed');
  assert.equal(queue.snapshot().items[1].status, 'paused');

  // Pausar novamente durante retoma_falhou volta para paused sem perder worker.
  queue.pauseQueue();
  assert.equal(queue.snapshot().controlState, 'paused');
  queue.start();
  assert.equal(queue.snapshot().controlState, 'resume-pending');
  workers[1].event({ t: 'state', kind: 'retomado', message: 'Retomado' });
  assert.equal(queue.snapshot().controlState, 'idle');
  assert.equal(queue.snapshot().items[1].status, 'running');

  // Parar a fila marca stopped=true.
  queue.stop();
  assert.equal(queue.snapshot().stopped, true);
  workers[1].event({ t: 'cancelled' });
  workers[1].finish();
  await settle();
  assert.equal(queue.snapshot().running, false);
  assert.equal(queue.snapshot().stopped, true);

  // Novo item concluído limpa stopped e encerra pausa/running ao fim.
  queue.enqueue([opts('c.wav')]);
  assert.equal(queue.snapshot().stopped, false);
  queue.start();
  queue.pauseQueue();
  workers[2].event({ t: 'state', kind: 'pausa_falhou', message: 'Falhou pausa no último item' });
  workers[2].event({ t: 'done', result: { zip: 'c.zip' } });
  workers[2].finish();
  await settle();
  assert.equal(queue.snapshot().running, false);
  assert.equal(queue.snapshot().paused, false);
  assert.equal(queue.snapshot().controlState, 'idle');
});

test('GI-71: fila distingue sucesso integral, avisos e falha da transcrição', async () => {
  const { queue, workers } = harness(); queue.enqueue(['a.wav','b.wav','c.wav','d.wav'].map(opts)); queue.start();
  const result = { 'data.json': path.resolve('a.data.json') };
  workers[0].event({ t: 'done', outcome: 'ok', result, message: 'Concluído. Observações: GPU desligada' }); workers[0].finish(); await settle();
  workers[1].event({ t: 'done', outcome: 'warnings', result, message: 'Concluído com avisos: Resumo: prazo esgotado' }); workers[1].finish(); await settle();
  const srt = { id: 'subtitles.srt', content: 'subtitles', format: 'srt', label: 'SRT', status: 'failed', error: 'Não gerada: a transcrição falhou.' };
  workers[2].event({ t: 'error', outcome: 'transcription_failed', kind: 'TranscriptionFailed', result, deliveries: [srt], message: "Falha ao carregar o modelo 'large-v3'." });
  workers[2].finish(); await settle();
  const items = queue.snapshot().items;
  assert.deepEqual(items.slice(0, 3).map(item => [item.status, item.outcome]), [['done', 'ok'], ['done', 'warnings'], ['error', 'transcription_failed']]);
  assert.deepEqual(items[2].outputs, result);
  assert.equal(items[2].deliveries.find(entry => entry.id === srt.id).error, srt.error);
  assert.equal(workers.length, 4, 'a falha não interrompe os próximos arquivos');
});

test('GI-71: código de saída do motor não apaga a causa da falha', async () => {
  let emit, fail;
  const queue = new JobQueue((_options, event) => {
    emit = event;
    return { done: new Promise((_, reject) => { fail = reject; }), control() {} };
  }, () => {});
  queue.enqueue([opts('a.wav')]); queue.start();
  emit({ t: 'error', outcome: 'transcription_failed', message: "Falha ao carregar o modelo 'large-v3'." });
  fail(new Error('O motor encerrou com código 1.')); await settle(); await settle();
  assert.equal(queue.snapshot().items[0].message, "Falha ao carregar o modelo 'large-v3'.");
});

test('GI-71: fila antiga com falha de ASR deixa de aparecer como concluída', () => {
  const item = (id, message) => ({ id, name: `${id}.wav`, options: opts(`${id}.wav`), status: 'done', stage: 'render', fraction: 1, message });
  const { queue } = harness({ version: 2, paused: false, schedule: null, items: [
    item('a', "Concluído com avisos: Transcrição: Falha ao carregar o modelo 'large-v3'."),
    item('b', "Concluído com avisos: Retomado de um ponto salvo: vad.; Transcrição: Erro durante a transcrição."),
    item('c', 'Concluído com avisos: Resumo: Ollama fora'),
    item('d', 'Concluído'),
  ] });
  const items = queue.snapshot().items;
  assert.deepEqual(items.map(entry => [entry.status, entry.outcome]), [
    ['error', 'transcription_failed'], ['error', 'transcription_failed'], ['done', 'warnings'], ['done', 'ok'],
  ]);
  assert.equal(items[0].message, "Transcrição: Falha ao carregar o modelo 'large-v3'.");
});
