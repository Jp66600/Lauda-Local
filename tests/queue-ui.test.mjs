import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
const compiledDir = fs.mkdtempSync(path.join(root, 'build', 'ui-test-'));

await esbuild.build({
  entryPoints: [
    path.join(root, 'src/components/QueuePanel.tsx'),
    path.join(root, 'src/components/queueState.ts'),
    path.join(root, 'src/components/Header.tsx'),
    path.join(root, 'src/jobOutcome.ts'),
    path.join(root, 'src/pages/SettingsPage.tsx'),
    path.join(root, 'src/pages/LimitsPage.tsx'),
    path.join(root, 'src/pages/JobPage.tsx'),
    path.join(root, 'src/desktop.tsx'),
  ],
  outdir: compiledDir,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
  outExtension: { '.js': '.mjs' },
  logLevel: 'silent',
});

const { QueuePanel } = await import(pathToFileURL(path.join(compiledDir, 'components/QueuePanel.mjs')).href);
const { describeQueueState, capturedJobOptions, formatCapturedOptions, formatScheduleSummary } = await import(pathToFileURL(path.join(compiledDir, 'components/queueState.mjs')).href);
const { SettingsPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/SettingsPage.mjs')).href);
const { LimitsPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/LimitsPage.mjs')).href);
const { JobPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/JobPage.mjs')).href);
const { Desktop, defaults } = await import(pathToFileURL(path.join(compiledDir, 'desktop.mjs')).href);

test.after(() => {
  fs.rmSync(compiledDir, { recursive: true, force: true });
});

const baseOptions = (name, extra = {}) => ({
  input_path: path.resolve(name),
  output_dir: path.resolve('saida'),
  model: 'small',
  language: 'pt',
  device: 'cpu',
  compute_type: 'int8',
  beam_size: 5,
  temperature: 0,
  diarize: false,
  summarize: true,
  auto_title: true,
  visual: false,
  subtitle_density: 'equilibrada',
  ollama_model: 'qwen3:8b',
  processing_profile: 'auto',
  limits: { cpu_percent: 50, ram_percent: 50, gpu_percent: 0, vram_percent: 80 },
  ...extra,
});

function renderWithDesktop(element, overrides = {}) {
  const ctx = {
    prefs: { ...defaults, options: { ...defaults.options, output_dir: path.resolve('saida') } },
    queue: { items: [], running: false, paused: false, activeId: null, schedule: null, controlState: 'idle', controlMessage: null, stopped: false },
    reconciliation: null,
    task: null,
    outputDir: path.resolve('saida'),
    save: async () => {},
    error: () => {},
    runTask: async () => ({ ok: true }),
    reconcileSchedule: async () => ({ status: 'ok', message: '', orphanTasks: [], checkedAt: new Date().toISOString(), canRepair: false, canKeepInApp: false, canRemoveTasks: false }),
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(Desktop.Provider, { value: ctx }, element));
}

function buttonDisabled(html, label) {
  const buttons = [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)];
  const match = buttons.find(([, , inner]) => inner.replace(/<[^>]+>/g, '').trim() === label);
  assert.ok(match, `Botão não encontrado: ${label}`);
  const attrsWithoutClass = match[1].replace(/\s+class="[^"]*"/g, '');
  return /\bdisabled(?:="")?\b/.test(attrsWithoutClass);
}

function statusText(html) {
  const match = html.match(/<p role="status"[^>]*>([^<]+)<\/p>/);
  assert.ok(match, 'Cabeçalho role="status" não encontrado');
  return match[1];
}

test('QueuePanel cobre pausa pendente, confirmada em memória/checkpoint, recusada e retomada recusada', () => {
  const activeItem = (status, message, stage = 'asr') => ({
    id: 'job-1',
    name: 'reuniao.wav',
    options: baseOptions('reuniao.wav'),
    status,
    stage,
    fraction: 0.4,
    message,
  });
  const pendingItem = {
    id: 'job-2',
    name: 'entrevista.mp4',
    options: baseOptions('entrevista.mp4', { model: 'tiny' }),
    status: 'pending',
    stage: 'probe',
    fraction: 0,
    message: 'Na fila',
  };

  // 1) Pausa pendente
  const pendingHtml = renderWithDesktop(React.createElement(QueuePanel), {
    queue: {
      items: [activeItem('running', 'Transcrevendo 40%'), pendingItem],
      running: true,
      paused: true,
      activeId: 'job-1',
      schedule: null,
      controlState: 'pause-pending',
      controlMessage: 'Solicitando pausa em memória do arquivo atual; os próximos aguardam pausados.',
      stopped: false,
    },
  });
  assert.equal(statusText(pendingHtml), 'Pausa solicitada');
  assert.equal(buttonDisabled(pendingHtml, 'Pausar fila'), true);
  assert.equal(buttonDisabled(pendingHtml, 'Retomar fila'), false);

  // 2) Pausa confirmada em memória
  const pausedMemoryHtml = renderWithDesktop(React.createElement(QueuePanel), {
    queue: {
      items: [activeItem('paused', 'Processamento pausado em memória.'), pendingItem],
      running: true,
      paused: true,
      activeId: 'job-1',
      schedule: null,
      controlState: 'paused',
      controlMessage: null,
      stopped: false,
    },
  });
  assert.equal(statusText(pausedMemoryHtml), 'Pausada');
  assert.match(pausedMemoryHtml, /em memória/i);
  assert.match(pausedMemoryHtml, /checkpoints em disco/i);
  assert.equal(buttonDisabled(pausedMemoryHtml, 'Pausar fila'), true);
  assert.equal(buttonDisabled(pausedMemoryHtml, 'Retomar fila'), false);

  // 3) Pausa confirmada entre arquivos (checkpoint em disco, sem worker em memória)
  const pausedCheckpointHtml = renderWithDesktop(React.createElement(QueuePanel), {
    queue: {
      items: [{ ...pendingItem, message: 'Pronto para retomar do último checkpoint salvo em disco (sem worker em memória).' }],
      running: true,
      paused: true,
      activeId: null,
      schedule: null,
      controlState: 'paused',
      controlMessage: null,
      stopped: false,
    },
  });
  assert.equal(statusText(pausedCheckpointHtml), 'Pausada');
  assert.match(pausedCheckpointHtml, /sem worker em memória/i);
  assert.match(pausedCheckpointHtml, /checkpoints salvos em disco/i);

  // 4) Pausa recusada (mesmo após novo evento de progresso)
  const pauseRefusedHtml = renderWithDesktop(React.createElement(QueuePanel), {
    queue: {
      items: [activeItem('running', 'Resumo Ollama em andamento...', 'summarize'), pendingItem],
      running: true,
      paused: true,
      activeId: 'job-1',
      schedule: null,
      controlState: 'pause-failed',
      controlMessage: 'Ollama executa no servidor: próximos aguardando pausados; atual continua até o prazo.',
      stopped: false,
    },
  });
  assert.match(statusText(pauseRefusedHtml), /Pausa recusada/);
  assert.match(statusText(pauseRefusedHtml), /próximos aguardando pausados; atual continua/);
  assert.match(pauseRefusedHtml, /próximos aguardando pausados; atual continua/);
  assert.equal(buttonDisabled(pauseRefusedHtml, 'Pausar fila'), true);
  assert.equal(buttonDisabled(pauseRefusedHtml, 'Retomar fila'), false);
  assert.equal(buttonDisabled(pauseRefusedHtml, 'Cancelar só o atual'), false);

  // 5) Retomada solicitada e retomada recusada
  const resumePendingHtml = renderWithDesktop(React.createElement(QueuePanel), {
    queue: {
      items: [activeItem('paused', 'Processamento pausado em memória.'), pendingItem],
      running: true,
      paused: false,
      activeId: 'job-1',
      schedule: null,
      controlState: 'resume-pending',
      controlMessage: 'Tentando retomar o processamento do ponto em memória.',
      stopped: false,
    },
  });
  assert.equal(statusText(resumePendingHtml), 'Retomando fila');
  assert.equal(buttonDisabled(resumePendingHtml, 'Pausar fila'), false);
  assert.equal(buttonDisabled(resumePendingHtml, 'Retomando fila...'), true);

  const resumeRefusedHtml = renderWithDesktop(React.createElement(QueuePanel), {
    queue: {
      items: [activeItem('paused', 'Não consegui retomar o processo; tentando novamente.'), pendingItem],
      running: true,
      paused: false,
      activeId: 'job-1',
      schedule: null,
      controlState: 'resume-failed',
      controlMessage: 'Não consegui retomar o processo; tentando novamente.',
      stopped: false,
    },
  });
  assert.match(statusText(resumeRefusedHtml), /Retomada recusada/);
  assert.match(resumeRefusedHtml, /tentando novamente/i);
  assert.equal(buttonDisabled(resumeRefusedHtml, 'Pausar fila'), false);
  assert.equal(buttonDisabled(resumeRefusedHtml, 'Retomando fila...'), true);
});

test('QueuePanel cobre fila parada, agendada, concluída e encerrada com erros', () => {
  const pendingItem = {
    id: 'job-1',
    name: 'a.wav',
    options: baseOptions('a.wav'),
    status: 'pending',
    stage: 'probe',
    fraction: 0,
    message: 'Na fila',
  };
  const doneItem = {
    id: 'job-2',
    name: 'b.wav',
    options: baseOptions('b.wav'),
    status: 'done',
    stage: 'done',
    fraction: 1,
    message: 'Concluído',
    outputs: { 'data.json': path.resolve('b.data.json'), zip: path.resolve('b.zip') },
  };
  const errorItem = {
    id: 'job-3',
    name: 'c.wav',
    options: baseOptions('c.wav', { processing_profile: 'cpu_only' }),
    status: 'error',
    stage: 'asr',
    fraction: 0.2,
    message: 'Falha simulada',
  };

  // Fila parando enquanto worker ainda encerra
  const stoppingHtml = renderWithDesktop(React.createElement(QueuePanel), {
    queue: { items: [{ ...pendingItem, id: 'job-0', name: 'ativo.wav', status: 'running' }, pendingItem], running: false, paused: false, activeId: 'job-0', schedule: null, controlState: 'idle', controlMessage: null, stopped: true },
  });
  assert.equal(statusText(stoppingHtml), 'Parando fila...');

  // Fila parada com pendentes
  const stoppedHtml = renderWithDesktop(React.createElement(QueuePanel), {
    queue: { items: [errorItem, pendingItem], running: false, paused: false, activeId: null, schedule: null, controlState: 'idle', controlMessage: null, stopped: true },
  });
  assert.equal(statusText(stoppedHtml), 'Fila parada');
  assert.equal(buttonDisabled(stoppedHtml, 'Iniciar fila'), false);
  assert.equal(buttonDisabled(stoppedHtml, 'Pausar fila'), true);

  // Fila agendada
  const scheduledHtml = renderWithDesktop(React.createElement(QueuePanel), {
    queue: {
      items: [pendingItem],
      running: false,
      paused: true,
      activeId: null,
      schedule: { id: 'sched-1', startsAt: new Date(Date.now() + 3600000).toISOString(), launchWhenClosed: false, wakeComputer: false },
      controlState: 'paused',
      controlMessage: null,
      stopped: false,
    },
  });
  assert.equal(statusText(scheduledHtml), 'Agendada');
  assert.equal(buttonDisabled(scheduledHtml, 'Iniciar agora'), false);
  assert.equal(buttonDisabled(scheduledHtml, 'Pausar fila'), true);

  // Fila concluída
  const doneHtml = renderWithDesktop(React.createElement(QueuePanel), {
    queue: { items: [doneItem], running: false, paused: false, activeId: null, schedule: null, controlState: 'idle', controlMessage: null, stopped: false },
  });
  assert.equal(statusText(doneHtml), 'Fila concluída');
  assert.equal(buttonDisabled(doneHtml, 'Iniciar fila'), true);
  assert.equal(buttonDisabled(doneHtml, 'Pausar fila'), true);
  assert.equal(buttonDisabled(doneHtml, 'Limpar concluídos'), false);

  // Fila encerrada com erros
  const endedHtml = renderWithDesktop(React.createElement(QueuePanel), {
    queue: { items: [doneItem, errorItem], running: false, paused: false, activeId: null, schedule: null, controlState: 'idle', controlMessage: null, stopped: false },
  });
  assert.equal(statusText(endedHtml), 'Fila encerrada');
  assert.match(endedHtml, /1 concluído\(s\), 1 com erro, 0 cancelado\(s\)/);
  assert.equal(buttonDisabled(endedHtml, 'Iniciar fila'), true);
  assert.match(endedHtml, /aria-label="Tentar novamente c\.wav"/);

  // describeQueueState quando agendada com pausa recusada mantém header Agendada + detalhe claro
  const scheduledRefused = describeQueueState({
    items: [{ ...pendingItem, status: 'running' }],
    running: false,
    paused: true,
    activeId: 'job-1',
    schedule: { id: 's2', startsAt: new Date(Date.now() + 60000).toISOString(), launchWhenClosed: false, wakeComputer: false },
    controlState: 'pause-failed',
    controlMessage: 'Falha ao pausar',
    stopped: false,
  });
  assert.equal(scheduledRefused.headerLabel, 'Agendada');
  assert.match(scheduledRefused.detail, /próximos aguardando pausados/);
});

test('Opções capturadas por job e avisos de SettingsPage/LimitsPage/JobPage estão explícitos', () => {
  const captured = baseOptions('audio.wav', { model: 'medium', processing_profile: 'auto', ollama_model: 'qwen3:8b' });
  const summary = formatCapturedOptions(captured);
  assert.match(summary, /modelo medium/);
  assert.match(summary, /ASR cpu/);
  assert.match(summary, /resumo \(qwen3:8b\)/);

  const normalized = capturedJobOptions({ input_path: path.resolve('a.wav'), output_dir: path.resolve('out'), model: 'tiny', language: 'pt', device: 'cpu', compute_type: 'int8', beam_size: 1, temperature: 0, diarize: false, summarize: false, visual: false, subtitle_density: 'equilibrada' });
  assert.equal(normalized.processing_profile, 'auto');
  assert.equal(normalized.ollama_device, 'auto');

  const activeQueue = {
    items: [{ id: '1', name: 'audio.wav', options: captured, status: 'pending', stage: 'probe', fraction: 0, message: 'Na fila' }],
    running: false,
    paused: false,
    activeId: null,
    schedule: null,
  };

  const queueHtml = renderWithDesktop(React.createElement(QueuePanel), { queue: activeQueue });
  assert.match(queueHtml, /Opções capturadas: .*modelo medium/);

  const settingsHtml = renderWithDesktop(React.createElement(SettingsPage), { queue: activeQueue });
  assert.match(settingsHtml, /valem apenas para novos arquivos adicionados/);
  assert.match(settingsHtml, /1 arquivo mantém as opções capturadas ao entrar/);
  assert.doesNotMatch(settingsHtml, /próximos arquivos da fila/i);

  const limitsHtml = renderWithDesktop(React.createElement(LimitsPage), { queue: activeQueue });
  assert.match(limitsHtml, /mantêm os limites capturados ao entrar/);

  const jobHtml = renderWithDesktop(React.createElement(JobPage), { queue: activeQueue });
  assert.match(jobHtml, /As opções são salvas com cada item da fila/);
});

test('GI-22: QueuePanel e describeQueueState exibem recorrência, janela ativa e espera por bateria/ociosidade', () => {
  const runningItem = {
    id: 'job-1',
    name: 'reuniao.wav',
    options: baseOptions('reuniao.wav'),
    status: 'running',
    stage: 'asr',
    fraction: 0.4,
    message: 'Transcrevendo',
  };
  const weeklySchedule = {
    id: 'sched-rec',
    startsAt: new Date(2030, 0, 1, 22, 0, 0, 0).toISOString(),
    localStartTime: '22:00',
    launchWhenClosed: true,
    wakeComputer: false,
    recurrence: 'weekly',
    daysOfWeek: [1, 3, 5],
    windowEndTime: '06:00',
    pauseAtWindowEnd: true,
    requireAcPower: true,
    requireIdle: true,
    idleMinutes: 10,
    pauseWhenConditionsLost: true,
    activeWindowEndAt: new Date(2030, 0, 2, 6, 0, 0, 0).toISOString(),
  };

  assert.match(formatScheduleSummary(weeklySchedule), /Semanal \(Seg, Qua, Sex\)/);
  assert.match(formatScheduleSummary(weeklySchedule), /janela 22:00 às 06:00 \(pausa no fim\)/);
  assert.match(formatScheduleSummary(weeklySchedule), /somente na tomada/);
  assert.match(formatScheduleSummary(weeklySchedule), /ocioso há 10 min/);

  // 1) Em execução dentro da janela agendada: header é Em execução (não Agendada) e Pausar fila fica habilitado.
  const runningWindowHtml = renderWithDesktop(React.createElement(QueuePanel), {
    queue: {
      items: [runningItem],
      running: true,
      paused: false,
      activeId: 'job-1',
      schedule: weeklySchedule,
      controlState: 'idle',
      controlMessage: null,
      stopped: false,
      scheduleWaitReason: null,
    },
  });
  assert.equal(statusText(runningWindowHtml), 'Em execução');
  assert.equal(buttonDisabled(runningWindowHtml, 'Pausar fila'), false);
  assert.match(runningWindowHtml, /Pausar fila manualmente encerra a recorrência\/janela/);
  assert.match(runningWindowHtml, /Janela ativa até/);
  assert.match(runningWindowHtml, /aria-pressed="true"/);

  // 2) Aguardando tomada (bateria).
  const batteryWait = describeQueueState({
    items: [{ ...runningItem, status: 'pending' }],
    running: false,
    paused: true,
    activeId: null,
    schedule: weeklySchedule,
    controlState: 'paused',
    controlMessage: 'Agendamento aguardando alimentação na tomada.',
    stopped: false,
    scheduleWaitReason: 'battery',
  });
  assert.equal(batteryWait.headerLabel, 'Agendada');
  assert.match(batteryWait.detail, /alimentação na tomada/);

  // 3) Aguardando ociosidade.
  const idleWait = describeQueueState({
    items: [{ ...runningItem, status: 'pending' }],
    running: false,
    paused: true,
    activeId: null,
    schedule: weeklySchedule,
    controlState: 'paused',
    controlMessage: null,
    stopped: false,
    scheduleWaitReason: 'idle',
  });
  assert.equal(idleWait.headerLabel, 'Agendada');
  assert.match(idleWait.detail, /10 min de ociosidade/);
});

test('GI-30: JobPage distingue dica de falantes esperados e opção opt-in de forçar contagem', () => {
  const jobHtml = renderWithDesktop(React.createElement(JobPage), { prefs: { ...defaults, ui_mode: 'advanced' } });
  assert.match(jobHtml, /Falantes esperados \(dica\)/);
  assert.match(jobHtml, /Forçar contagem de falantes/);
  assert.match(jobHtml, /divergências são acusadas/);
});

test('GI-71: status de término, ação direta e pill global não mascaram falha do ASR', async () => {
  const { Header } = await import(pathToFileURL(path.join(compiledDir, 'components/Header.mjs')).href);
  const { describeWorkStatus } = await import(pathToFileURL(path.join(compiledDir, 'jobOutcome.mjs')).href);
  const item = (name, status, outcome, message) => ({
    id: name, name, options: baseOptions(name, { output_plan: [{ content: 'video', format: 'mp4', options: {} }] }), status, outcome, stage: 'render', fraction: 1, message,
    outputs: { 'data.json': path.resolve(`${name}.data.json`) },
  });
  const cases = [
    [item('ok.wav', 'done', 'ok', 'Concluído'), 'Concluído', 'success'],
    [item('aviso.wav', 'done', 'warnings', 'Concluído com avisos: Resumo: Ollama fora'), 'Concluído com avisos', 'warning'],
    [item('falha.wav', 'error', 'transcription_failed', "Falha ao carregar o modelo 'large-v3'."), 'Falha na transcrição', 'danger'],
  ];
  for (const [entry, label, tone] of cases) {
    const html = renderWithDesktop(React.createElement(QueuePanel), {
      queue: { items: [entry], running: false, paused: false, activeId: null, schedule: null, controlState: 'idle', controlMessage: null, stopped: false },
    });
    assert.match(html, new RegExp(`data-testid="queue-item-status" data-tone="${tone}"[^>]*>${label}<`));
    const failed = tone === 'danger';
    assert.equal(html.includes(`aria-label="Tentar novamente ${entry.name}"`), failed);
    assert.equal(html.includes(`aria-label="Abrir resultado de ${entry.name}"`), !failed);
    // Repetir resumo/título/vídeo exige uma transcrição salva.
    assert.equal(/Repetir (?:resumo|título|vídeo)/.test(html), !failed);
    if (failed) assert.match(html, /large-v3/);

    const pill = renderWithDesktop(React.createElement(Header, {
      darkMode: false, onToggleTheme() {}, title: 'Ajuda', lastFinishedItem: entry, onOpenQueue() {}, onOpenResult() {}, onDismissFinished() {},
      queue: { items: [entry], running: false, paused: false, activeId: null, schedule: null },
    }));
    assert.match(pill, new RegExp(`data-testid="global-finished-pill" data-tone="${tone}"`));
    assert.ok(pill.includes(`${label}: `) && pill.includes(failed ? 'Ver na fila' : 'Abrir resultado'));
  }
  const queueOf = items => describeQueueState({ items, running: false, paused: false, activeId: null, schedule: null, stopped: false });
  assert.equal(queueOf([cases[0][0], cases[1][0]]).headerLabel, 'Fila concluída com avisos');
  assert.equal(queueOf([cases[0][0], cases[2][0]]).isWarning, true);
  assert.equal(describeWorkStatus({ status: 'erro', outcome: 'transcription_failed' }).label, 'Falha na transcrição');
  assert.equal(describeWorkStatus({ status: 'ok' }).label, 'Concluído');
});
