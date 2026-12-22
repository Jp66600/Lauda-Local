import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { JobQueue } from '../dist/electron/jobs.js';

const opts = name => ({
  input_path: path.resolve(name),
  output_dir: path.resolve('saida'),
  model: 'small',
  word_timestamps: true,
  limits: { cpu_percent: 25, ram_percent: 50, gpu_percent: 0, vram_percent: 80 },
});

const settle = () => new Promise(resolve => setImmediate(resolve));

class TestClock {
  constructor(initialMs) {
    this.time = initialMs;
    this.allowed = true;
    this.onBattery = false;
    this.idleSeconds = 0;
    this.timers = new Map();
    this.index = 0;
    this.runtime = {
      now: () => this.time,
      setTimer: (callback, delay) => {
        const id = ++this.index;
        this.timers.set(id, { time: this.time + delay, callback });
        return id;
      },
      clearTimer: id => this.timers.delete(id),
      canStart: () => this.allowed,
      isOnBattery: () => this.onBattery,
      getIdleSeconds: () => this.idleSeconds,
    };
  }

  advance(amount) {
    const end = this.time + amount;
    for (let i = 0; i < 50000; i++) {
      const next = [...this.timers]
        .filter(([, timer]) => timer.time <= end)
        .sort((a, b) => a[1].time - b[1].time)[0];
      if (!next) {
        this.time = end;
        return;
      }
      this.time = next[1].time;
      this.timers.delete(next[0]);
      next[1].callback();
    }
    throw new Error('Timer em loop.');
  }
}

function harness(saved = [], clock = new TestClock(new Date(2026, 11, 17, 20, 0, 0, 0).getTime())) {
  const workers = [];
  const changes = [];
  const queue = new JobQueue(
    (options, event) => {
      let finish;
      const controls = [];
      const done = new Promise(resolve => { finish = resolve; });
      workers.push({ options, event, finish, controls });
      return { done, control: command => controls.push(command) };
    },
    state => changes.push(state),
    saved,
    clock.runtime,
  );
  return { queue, workers, changes, clock };
}

function pendingIds(queue) {
  return queue.snapshot().items.filter(item => item.status === 'pending').map(item => item.id);
}

test('GI-22: recorrência diária com janela noturna pausa no fim da janela, avança para o dia seguinte e limpa ao concluir', async () => {
  const startClock = new TestClock(new Date(2026, 11, 17, 20, 0, 0, 0).getTime());
  const { queue, workers, clock } = harness([], startClock);
  queue.enqueue(['a.wav', 'b.wav'].map(opts));
  queue.activateScheduling();

  const startMs = new Date(2026, 11, 17, 22, 0, 0, 0).getTime();
  const sched = queue.planSchedule(new Date(startMs).toISOString(), true, false, {
    recurrence: 'daily',
    windowEndTime: '06:00',
    pauseAtWindowEnd: true,
  });
  queue.setSchedule(sched);

  // Antes de 22:00 não inicia.
  clock.advance(2 * 3600_000 - 1);
  assert.equal(workers.length, 0);

  // Às 22:00 inicia mantendo a janela ativa até 06:00 do dia seguinte.
  clock.advance(1);
  assert.equal(workers.length, 1);
  assert.equal(queue.snapshot().running, true);
  assert.equal(queue.snapshot().paused, false);
  assert.equal(queue.snapshot().schedule?.id, sched.id);
  assert.equal(Date.parse(queue.snapshot().schedule?.activeWindowEndAt), new Date(2026, 11, 18, 6, 0, 0, 0).getTime());

  // Às 06:00 pausa o worker em memória e avança o próximo início para 18/12 às 22:00.
  clock.advance(8 * 3600_000);
  assert.deepEqual(workers[0].controls, ['pause']);
  workers[0].event({ t: 'state', kind: 'pausado', message: 'Pausado em memória.' });
  assert.equal(queue.snapshot().paused, true);
  assert.equal(queue.snapshot().items[0].status, 'paused');
  assert.equal(Date.parse(queue.snapshot().schedule?.startsAt), new Date(2026, 11, 18, 22, 0, 0, 0).getTime());
  assert.equal(queue.snapshot().schedule?.activeWindowEndAt, null);

  // Às 22:00 do dia 18 retoma o mesmo worker do ponto congelado.
  clock.advance(16 * 3600_000);
  assert.deepEqual(workers[0].controls, ['pause', 'resume']);
  assert.equal(workers.length, 1);
  workers[0].event({ t: 'state', kind: 'retomado' });

  // Conclui ambos os arquivos dentro da janela: recorrência é removida automaticamente.
  workers[0].event({ t: 'done', result: { zip: 'a.zip' } });
  workers[0].finish();
  await settle();
  assert.equal(workers.length, 2);
  workers[1].event({ t: 'done', result: { zip: 'b.zip' } });
  workers[1].finish();
  await settle();

  assert.equal(queue.snapshot().running, false);
  assert.equal(queue.snapshot().schedule, null);
});

test('GI-22: recorrência semanal alinha início e pula dias não selecionados', async () => {
  // 2026-12-17 é quinta-feira (getDay() === 4). Seleciona sexta (5) e segunda (1).
  const startClock = new TestClock(new Date(2026, 11, 17, 20, 0, 0, 0).getTime());
  const { queue, workers, clock } = harness([], startClock);
  queue.enqueue(['a.wav'].map(opts));
  queue.activateScheduling();

  const sched = queue.planSchedule(new Date(2026, 11, 17, 22, 0, 0, 0).toISOString(), false, false, {
    recurrence: 'weekly',
    daysOfWeek: [5, 1],
    windowEndTime: '23:00',
    pauseAtWindowEnd: true,
  });
  assert.deepEqual(sched.daysOfWeek, [1, 5]);
  // Alinhou automaticamente de quinta (17) para sexta (18) às 22:00.
  assert.equal(Date.parse(sched.startsAt), new Date(2026, 11, 18, 22, 0, 0, 0).getTime());
  queue.setSchedule(sched);

  // Avança até sexta 22:00 -> inicia.
  clock.advance(26 * 3600_000);
  assert.equal(workers.length, 1);

  // Às 23:00 pausa e avança para segunda (21/12) às 22:00 (pulando sábado e domingo).
  clock.advance(3600_000);
  assert.deepEqual(workers[0].controls, ['pause']);
  assert.equal(Date.parse(queue.snapshot().schedule?.startsAt), new Date(2026, 11, 21, 22, 0, 0, 0).getTime());
});

test('GI-22: suspensão e horário perdido distinguem janela única expirada, janela recorrente perdida e reabertura dentro da janela', () => {
  // 1) Execução única com janela 22:00-06:00 perdida ao reabrir às 09:00: não inicia fora da janela e limpa agendamento.
  const firstClock = new TestClock(new Date(2026, 11, 17, 20, 0, 0, 0).getTime());
  const first = harness([], firstClock);
  first.queue.enqueue([opts('a.wav')]);
  const oneShotWindow = first.queue.planSchedule(new Date(2026, 11, 17, 22, 0, 0, 0).toISOString(), false, false, {
    recurrence: 'once',
    windowEndTime: '06:00',
    pauseAtWindowEnd: true,
  });
  first.queue.setSchedule(oneShotWindow);
  const savedOneShot = JSON.parse(JSON.stringify(first.queue.persisted()));

  const morningClock = new TestClock(new Date(2026, 11, 18, 9, 0, 0, 0).getTime());
  const reopenedMorning = harness(savedOneShot, morningClock);
  reopenedMorning.queue.activateScheduling();
  assert.equal(reopenedMorning.workers.length, 0);
  assert.equal(reopenedMorning.queue.snapshot().paused, true);
  assert.equal(reopenedMorning.queue.snapshot().schedule, null);
  assert.match(reopenedMorning.queue.snapshot().controlMessage || '', /Janela agendada encerrada/);

  // 2) Reabertura às 23:30 (ainda dentro da janela 22:00-06:00): inicia imediatamente e arma fim para 06:00.
  const nightClock = new TestClock(new Date(2026, 11, 17, 23, 30, 0, 0).getTime());
  const reopenedInside = harness(savedOneShot, nightClock);
  reopenedInside.queue.activateScheduling();
  assert.equal(reopenedInside.workers.length, 1);
  assert.equal(
    Date.parse(reopenedInside.queue.snapshot().schedule?.activeWindowEndAt),
    new Date(2026, 11, 18, 6, 0, 0, 0).getTime(),
  );

  // 3) Recorrência diária 22:00-06:00 perdida por 2 dias e reaberta às 10:00: avança para hoje 22:00 sem iniciar às 10:00.
  const recBaseClock = new TestClock(new Date(2026, 11, 17, 20, 0, 0, 0).getTime());
  const recFirst = harness([], recBaseClock);
  recFirst.queue.enqueue([opts('a.wav')]);
  const recSched = recFirst.queue.planSchedule(new Date(2026, 11, 17, 22, 0, 0, 0).toISOString(), false, false, {
    recurrence: 'daily',
    windowEndTime: '06:00',
    pauseAtWindowEnd: true,
  });
  recFirst.queue.setSchedule(recSched);
  const savedRec = JSON.parse(JSON.stringify(recFirst.queue.persisted()));

  const twoDaysLaterMorning = new TestClock(new Date(2026, 11, 19, 10, 0, 0, 0).getTime());
  const recReopenedMorning = harness(savedRec, twoDaysLaterMorning);
  recReopenedMorning.queue.activateScheduling();
  assert.equal(recReopenedMorning.workers.length, 0);
  assert.equal(recReopenedMorning.queue.snapshot().paused, true);
  assert.equal(
    Date.parse(recReopenedMorning.queue.snapshot().schedule?.startsAt),
    new Date(2026, 11, 19, 22, 0, 0, 0).getTime(),
  );

  // 4) Recorrência diária 22:00-06:00 perdida por 2 dias e reaberta às 23:30 (dentro da janela de hoje): inicia hoje!
  const twoDaysLaterNight = new TestClock(new Date(2026, 11, 19, 23, 30, 0, 0).getTime());
  const recReopenedNight = harness(savedRec, twoDaysLaterNight);
  recReopenedNight.queue.activateScheduling();
  assert.equal(recReopenedNight.workers.length, 1);
  assert.equal(
    Date.parse(recReopenedNight.queue.snapshot().schedule?.activeWindowEndAt),
    new Date(2026, 11, 20, 6, 0, 0, 0).getTime(),
  );
});

test('GI-22: condições de tomada e ociosidade aguardam, pausam se perdidas e retomam dentro da janela', () => {
  const startClock = new TestClock(new Date(2026, 11, 17, 21, 50, 0, 0).getTime());
  startClock.onBattery = true;
  startClock.idleSeconds = 30;
  const { queue, workers, clock } = harness([], startClock);
  queue.enqueue([opts('a.wav')]);
  queue.activateScheduling();

  const sched = queue.planSchedule(new Date(2026, 11, 17, 22, 0, 0, 0).toISOString(), false, false, {
    recurrence: 'daily',
    windowEndTime: '06:00',
    pauseAtWindowEnd: true,
    requireAcPower: true,
    requireIdle: true,
    idleMinutes: 5,
    pauseWhenConditionsLost: true,
  });
  queue.setSchedule(sched);

  // Chega às 22:00 na bateria -> não inicia e expõe scheduleWaitReason === 'battery'.
  clock.advance(10 * 60_000);
  assert.equal(workers.length, 0);
  assert.equal(queue.snapshot().scheduleWaitReason, 'battery');

  // Conecta na tomada, mas ainda não está ocioso há 5 min (30s < 300s).
  clock.onBattery = false;
  clock.advance(15_000);
  assert.equal(workers.length, 0);
  assert.equal(queue.snapshot().scheduleWaitReason, 'idle');

  // Atinge 300s de ociosidade -> inicia o worker!
  clock.idleSeconds = 300;
  clock.advance(5_000);
  assert.equal(workers.length, 1);
  assert.equal(queue.snapshot().running, true);
  assert.equal(queue.snapshot().paused, false);
  assert.equal(queue.snapshot().scheduleWaitReason, null);

  // Usuário mexe no mouse (idleSeconds = 0) -> pausa automaticamente preservando o agendamento!
  clock.idleSeconds = 0;
  clock.advance(5_000);
  assert.deepEqual(workers[0].controls, ['pause']);
  workers[0].event({ t: 'state', kind: 'pausado' });
  assert.equal(queue.snapshot().paused, true);
  assert.equal(queue.snapshot().scheduleWaitReason, 'idle');
  assert.ok(queue.snapshot().schedule);

  // Passa para bateria enquanto ocioso e depois volta à tomada + ocioso -> retoma o mesmo worker!
  clock.onBattery = true;
  clock.idleSeconds = 300;
  clock.advance(5_000);
  assert.equal(queue.snapshot().scheduleWaitReason, 'battery');
  assert.deepEqual(workers[0].controls, ['pause']);

  clock.onBattery = false;
  queue.checkSchedule();
  assert.deepEqual(workers[0].controls, ['pause', 'resume']);
  assert.equal(queue.snapshot().running, true);
  assert.equal(queue.snapshot().paused, false);
});

test('GI-22: pauseAtWindowEnd=false e pauseWhenConditionsLost=false permitem continuar após o início', () => {
  const startClock = new TestClock(new Date(2026, 11, 17, 21, 55, 0, 0).getTime());
  const { queue, workers, clock } = harness([], startClock);
  queue.enqueue([opts('a.wav')]);
  queue.activateScheduling();

  const sched = queue.planSchedule(new Date(2026, 11, 17, 22, 0, 0, 0).toISOString(), false, false, {
    recurrence: 'daily',
    windowEndTime: '23:00',
    pauseAtWindowEnd: false,
    requireAcPower: true,
    pauseWhenConditionsLost: false,
  });
  queue.setSchedule(sched);

  clock.advance(5 * 60_000);
  assert.equal(workers.length, 1);

  // Perder tomada e ultrapassar fim da janela NÃO pausa quando as duas flags estão false.
  clock.onBattery = true;
  clock.advance(65 * 60_000);
  assert.deepEqual(workers[0].controls, []);
  assert.equal(queue.snapshot().running, true);
  assert.equal(queue.snapshot().paused, false);
  // Próxima ocorrência diária avançou sem pausar o trabalho atual.
  assert.equal(Date.parse(queue.snapshot().schedule?.startsAt), new Date(2026, 11, 18, 22, 0, 0, 0).getTime());
});

test('GI-22: pausa manual, início manual e reordenação prevalecem de modo previsível sobre janela e recorrência', async () => {
  const startClock = new TestClock(new Date(2026, 11, 17, 21, 55, 0, 0).getTime());
  const { queue, workers, clock } = harness([], startClock);
  queue.enqueue(['a.wav', 'b.wav', 'c.wav'].map(opts));
  queue.activateScheduling();

  const sched = queue.planSchedule(new Date(2026, 11, 17, 22, 0, 0, 0).toISOString(), false, false, {
    recurrence: 'daily',
    windowEndTime: '23:00',
    pauseAtWindowEnd: true,
    requireAcPower: true,
  });
  queue.setSchedule(sched);

  // 1) Reordenar enquanto aguarda a janela preserva agendamento e executa na nova ordem.
  const orderBefore = pendingIds(queue);
  queue.reorderPending([orderBefore[2], orderBefore[1], orderBefore[0]]);
  assert.equal(queue.snapshot().schedule?.id, sched.id);

  // 2) Entra na janela às 22:00 iniciando c.wav.
  clock.advance(5 * 60_000);
  assert.equal(workers.length, 1);
  assert.equal(workers[0].options.input_path, opts('c.wav').input_path);

  // 3) Reordenar os pendentes enquanto executa dentro da janela não altera o ativo nem a janela.
  const remainingIds = pendingIds(queue);
  queue.reorderPending([remainingIds[1], remainingIds[0]]); // a.wav antes de b.wav
  assert.equal(workers.length, 1);
  assert.equal(queue.snapshot().schedule?.id, sched.id);

  // 4) Pausa manual durante a janela cancela recorrência/janela: nem bateria/tomada nem dia seguinte retomam sozinhos.
  queue.pauseQueue();
  assert.equal(queue.snapshot().paused, true);
  assert.equal(queue.snapshot().schedule, null);
  assert.deepEqual(workers[0].controls, ['pause']);
  workers[0].event({ t: 'state', kind: 'pausado' });

  clock.advance(48 * 3600_000);
  assert.deepEqual(workers[0].controls, ['pause']);
  assert.equal(queue.snapshot().paused, true);

  // 5) Novo agendamento com pausa manual vs início manual ("Iniciar agora"):
  // início manual substitui agendamento e ignora bateria/janela de encerramento.
  clock.onBattery = true;
  const secondSched = queue.planSchedule(new Date(clock.time + 60_000).toISOString(), false, false, {
    recurrence: 'daily',
    windowEndTime: '23:00',
    pauseAtWindowEnd: true,
    requireAcPower: true,
  });
  queue.setSchedule(secondSched);
  queue.start(); // Iniciar agora manualmente!
  assert.equal(queue.snapshot().schedule, null);
  assert.equal(queue.snapshot().paused, false);
  assert.deepEqual(workers[0].controls, ['pause', 'pause', 'resume']);

  workers[0].event({ t: 'done' });
  workers[0].finish();
  await settle();
  // Próximo item segue a ordem reordenada (a.wav antes de b.wav) mesmo na bateria.
  assert.equal(workers.length, 2);
  assert.equal(workers[1].options.input_path, opts('a.wav').input_path);
});
