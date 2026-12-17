import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import {
  WindowsQueueScheduler,
  formatNativeFailure,
  isProfileTaskName,
  parseCsvTaskNames,
  quoteWindowsArgument,
  splitWindowsArguments,
  taskName,
  taskXml,
} from '../dist/electron/windows-scheduler.js';
const execute = promisify(execFile);
const schedule = { id: '4e368be3-2971-4414-b48e-3a095f7de7c0', startsAt: '2030-01-01T02:30:00-03:00', launchWhenClosed: true, wakeComputer: false };
test('tarefa Windows usa o horário absoluto, sessão interativa, sem senha nem elevação', () => {
  const xml = taskXml(schedule, 'C:\\Lauda & Cia\\electron.exe', ['C:\\Meu Projeto', '--run-scheduled-queue=' + schedule.id], 'C:\\Meu Projeto', 'S-1-5-21-123-456-789-1001');
  assert.ok(xml.includes('<StartBoundary>2030-01-01T05:30:00.000Z</StartBoundary>'));
  assert.ok(xml.includes('<LogonType>InteractiveToken</LogonType>'));
  assert.ok(xml.includes('<RunLevel>LeastPrivilege</RunLevel>'));
  assert.ok(xml.includes('<StartWhenAvailable>true</StartWhenAvailable>'));
  assert.ok(xml.includes('<WakeToRun>false</WakeToRun>'));
  assert.ok(xml.includes('Lauda &amp; Cia'));
  assert.ok(xml.includes('&quot;C:\\Meu Projeto&quot;'));
  assert.ok(xml.includes('--run-scheduled-queue=' + schedule.id));
  assert.ok(!xml.includes('<Password>'));
});
test('solicitar acordar o PC é explícito e nomes isolam perfis e agendamentos', () => {
  assert.ok(taskXml({ ...schedule, wakeComputer: true }, 'C:\\app.exe', [], 'C:\\app', 'S-1-5-21-1-2-3-1001').includes('<WakeToRun>true</WakeToRun>'));
  assert.notEqual(taskName('perfil-a', schedule.id), taskName('perfil-b', schedule.id));
  assert.notEqual(taskName('perfil-a', schedule.id), taskName('perfil-a', 'outro-id'));
});
test('aspas e barras finais de argumentos Windows não quebram o caminho', () => {
  assert.equal(quoteWindowsArgument('C:\\Pasta com espaço\\'), '"C:\\Pasta com espaço\\\\"');
  assert.equal(quoteWindowsArgument('a"b'), '"a\\"b"');
  const sample = ['C:\\Lauda & Cia\\app', '--lauda-profile-dir=C:\\Meu Perfil\\', 'a"b', '--run-scheduled-queue=' + schedule.id];
  assert.deepEqual(splitWindowsArguments(sample.map(quoteWindowsArgument).join(' ')), sample);
});
test('parser CSV, filtro por perfil e causa nativa ignoram tarefas alheias e preservam diagnóstico', () => {
  const csv = [
    '"\\BomDiaEmail","N/A","Ready"',
    `"\\${taskName('perfil-a', schedule.id)}","N/A","Ready"`,
    `"\\${taskName('perfil-b', schedule.id)}","N/A","Ready"`,
    '"\\LaudaLocal-Queue-000000000000-not-a-uuid","N/A","Ready"',
  ].join('\r\n');
  assert.equal(parseCsvTaskNames(csv).length, 4);
  assert.equal(isProfileTaskName('perfil-a', taskName('perfil-a', schedule.id)), true);
  assert.equal(isProfileTaskName('perfil-a', taskName('perfil-b', schedule.id)), false);
  assert.equal(isProfileTaskName('perfil-a', 'BomDiaEmail'), false);
  const nativeMsg = formatNativeFailure({ code: 1, stderr: Buffer.from('ERRO: Acesso negado.\r\n'), message: 'Command failed' });
  assert.match(nativeMsg, /Acesso negado/);
});
test('reconciliação detecta tarefa ausente, aplicativo movido, horário divergente e remoção negada sem tocar em tarefas alheias', async () => {
  const profileA = 'C:\\Perfis\\PerfilA';
  const profileB = 'C:\\Perfis\\PerfilB';
  const exe = 'C:\\Lauda\\electron.exe';
  const workDir = 'C:\\Lauda';
  const args = [workDir, `--lauda-profile-dir=${profileA}`];
  const ownTask = taskName(profileA, schedule.id);
  const oldOwnTask = taskName(profileA, '11111111-1111-4111-8111-111111111111');
  const otherProfileTask = taskName(profileB, schedule.id);

  const tasks = new Map();
  let denyDeleteFor = null;
  const deleted = [];
  const runner = async (cmd, cmdArgs) => {
    if (cmdArgs.includes('/user')) return { stdout: '"S-1-5-21-1-2-3-1001"\r\n', stderr: '' };
    if (cmdArgs.includes('/Query') && cmdArgs.includes('CSV')) {
      const lines = ['"\\SistemaWindows","N/A","Ready"', `"\\${otherProfileTask}","N/A","Ready"`];
      for (const name of tasks.keys()) lines.push(`"\\${name}","N/A","Ready"`);
      return { stdout: lines.join('\r\n'), stderr: '' };
    }
    if (cmdArgs.includes('/Query') && cmdArgs.includes('/XML')) {
      const name = cmdArgs[cmdArgs.indexOf('/TN') + 1];
      if (!tasks.has(name)) throw Object.assign(new Error('not found'), { stderr: 'ERROR: The system cannot find the file specified.' });
      return { stdout: tasks.get(name), stderr: '' };
    }
    if (cmdArgs.includes('/Delete')) {
      const name = cmdArgs[cmdArgs.indexOf('/TN') + 1];
      if (denyDeleteFor === name) throw Object.assign(new Error('Command failed'), { stderr: 'ERRO: Acesso negado ao remover tarefa.' });
      deleted.push(name);
      tasks.delete(name);
      return { stdout: '', stderr: '' };
    }
    return { stdout: '', stderr: '' };
  };

  const scheduler = new WindowsQueueScheduler(profileA, exe, args, workDir, runner, 'win32');
  const sid = 'S-1-5-21-1-2-3-1001';
  const activeSchedule = { ...schedule, taskName: ownTask };
  const now = Date.parse('2026-12-17T12:00:00Z');

  // 1) Tarefa consistente + órfã removida automaticamente; tarefa do perfil B permanece intacta.
  tasks.set(ownTask, taskXml(activeSchedule, exe, scheduler.expectedArgs(schedule.id), workDir, sid));
  tasks.set(oldOwnTask, taskXml(activeSchedule, exe, scheduler.expectedArgs('11111111-1111-4111-8111-111111111111'), workDir, sid));
  const ok = await scheduler.reconcile(activeSchedule, { now });
  assert.equal(ok.status, 'ok');
  assert.deepEqual(deleted, [oldOwnTask]);
  assert.deepEqual(await scheduler.listProfileTasks(), [ownTask]);

  // 2) Aplicativo/clone movido (caminho diferente) -> stale-target com repair possível.
  tasks.set(ownTask, taskXml(activeSchedule, 'C:\\OutroCaminho\\electron.exe', ['C:\\OutroCaminho', `--lauda-profile-dir=${profileA}`, `--run-scheduled-queue=${schedule.id}`], 'C:\\OutroCaminho', sid));
  const moved = await scheduler.reconcile(activeSchedule, { now });
  assert.equal(moved.status, 'stale-target');
  assert.equal(moved.canRepair, true);
  assert.equal(moved.canKeepInApp, true);
  assert.match(moved.registeredCommand, /OutroCaminho/);

  // 3) Horário divergente -> time-mismatch.
  tasks.set(ownTask, taskXml({ ...activeSchedule, startsAt: '2030-01-01T08:00:00.000Z' }, exe, scheduler.expectedArgs(schedule.id), workDir, sid));
  const drifted = await scheduler.reconcile(activeSchedule, { now });
  assert.equal(drifted.status, 'time-mismatch');

  // 4) Tarefa apagada manualmente -> missing-task.
  tasks.delete(ownTask);
  const missing = await scheduler.reconcile(activeSchedule, { now });
  assert.equal(missing.status, 'missing-task');
  assert.equal(missing.canRepair, true);
  assert.equal(missing.canKeepInApp, true);

  // 5) Remoção negada de órfã registra causa nativa real e permite nova tentativa.
  tasks.set(oldOwnTask, taskXml(activeSchedule, exe, scheduler.expectedArgs('11111111-1111-4111-8111-111111111111'), workDir, sid));
  denyDeleteFor = oldOwnTask;
  const denied = await scheduler.reconcile(null, { now });
  assert.equal(denied.status, 'orphan-tasks');
  assert.deepEqual(denied.orphanTasks, [oldOwnTask]);
  assert.match(denied.nativeError, /Acesso negado ao remover tarefa/);
  assert.equal(denied.canRemoveTasks, true);
  denyDeleteFor = null;
  const healed = await scheduler.reconcile(null, { now });
  assert.equal(healed.status, 'ok');
});
test('registro, inspeção, reconciliação e remoção nativos no Agendador Windows isolam perfil e reportam falhas', { skip: process.platform !== 'win32', timeout: 30000 }, async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-schtasks-test-'));
  const otherProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-schtasks-other-'));
  const schtasks = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'schtasks.exe');
  const expectedName = taskName(profile, schedule.id);
  const otherName = taskName(otherProfile, schedule.id);
  const queryHas = name => {
    const out = execFileSync(schtasks, ['/Query', '/FO', 'CSV', '/NH'], { windowsHide: true, encoding: 'utf8' });
    return out.toLowerCase().includes(name.toLowerCase());
  };
  try {
    const scheduler = new WindowsQueueScheduler(profile, process.execPath, ['--lauda-profile-dir=' + profile], profile);
    const otherScheduler = new WindowsQueueScheduler(otherProfile, process.execPath, ['--lauda-profile-dir=' + otherProfile], otherProfile);
    const registered = await scheduler.register(schedule);
    await otherScheduler.register(schedule);
    assert.equal(registered.taskName, expectedName);
    assert.equal(queryHas(expectedName), true);
    assert.equal(queryHas(otherName), true);
    assert.deepEqual(await scheduler.listProfileTasks(), [expectedName]);
    assert.equal((await scheduler.reconcile(registered)).status, 'ok');

    // Simula aplicativo/clone movido sem tocar na tarefa do outro perfil.
    const movedScheduler = new WindowsQueueScheduler(profile, 'C:\\LaudaMovido\\electron.exe', ['--lauda-profile-dir=' + profile], profile);
    const stale = await movedScheduler.reconcile(registered);
    assert.equal(stale.status, 'stale-target');
    assert.equal(queryHas(otherName), true);

    await assert.rejects(() => scheduler.remove('LaudaLocal-Queue-000000000000-' + schedule.id), /externo ao perfil/);
    await scheduler.remove(expectedName);
    assert.equal(queryHas(expectedName), false);
    assert.equal((await scheduler.reconcile(registered)).status, 'missing-task');
    assert.equal(queryHas(otherName), true);
    // Remoção idempotente quando a tarefa já foi apagada externamente.
    await scheduler.remove(expectedName);

    const brokenRegister = new WindowsQueueScheduler(profile, process.execPath, [], profile, async (cmd, args, opts) => {
      if (args.includes('/Create')) throw Object.assign(new Error('Acesso negado ao criar tarefa'), { stderr: 'ERRO: Acesso negado.' });
      return execute(cmd, args, opts);
    });
    await assert.rejects(() => brokenRegister.register(schedule), /Windows não permitiu criar o agendamento.*Acesso negado/);

    // Recria a tarefa e verifica falha quando remoção falha enquanto tarefa existe.
    const live = await scheduler.register(schedule);
    assert.equal(queryHas(live.taskName), true);
    const failingDelete = new WindowsQueueScheduler(profile, process.execPath, [], profile, async (cmd, args, opts) => {
      if (args.includes('/Delete')) throw Object.assign(new Error('Acesso negado ao remover tarefa'), { stderr: 'ERRO: Acesso negado.' });
      return execute(cmd, args, opts);
    });
    await assert.rejects(() => failingDelete.remove(live.taskName), /Não consegui remover a tarefa.*Acesso negado/);
    await scheduler.remove(live.taskName);
    assert.equal(queryHas(live.taskName), false);
    await otherScheduler.remove(otherName);
    assert.equal(queryHas(otherName), false);
  } finally {
    for (const target of [expectedName, otherName]) {
      try { execFileSync(schtasks, ['/Delete', '/TN', target, '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* noop */ }
    }
    fs.rmSync(profile, { recursive: true, force: true });
    fs.rmSync(otherProfile, { recursive: true, force: true });
  }
});
