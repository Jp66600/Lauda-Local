import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { WindowsQueueScheduler, taskName, taskXml, quoteWindowsArgument } from '../dist/electron/windows-scheduler.js';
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
});
test('registro e remoção nativos no Agendador Windows isolam perfil e reportam falhas', { skip: process.platform !== 'win32', timeout: 30000 }, async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-schtasks-test-'));
  const schtasks = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'schtasks.exe');
  const expectedName = taskName(profile, schedule.id);
  const queryHas = name => {
    const out = execFileSync(schtasks, ['/Query', '/FO', 'CSV', '/NH'], { windowsHide: true, encoding: 'utf8' });
    return out.toLowerCase().includes(name.toLowerCase());
  };
  try {
    const scheduler = new WindowsQueueScheduler(profile, process.execPath, ['--lauda-profile-dir=' + profile], profile);
    const registered = await scheduler.register(schedule);
    assert.equal(registered.taskName, expectedName);
    assert.equal(queryHas(expectedName), true);

    await assert.rejects(() => scheduler.remove('LaudaLocal-Queue-000000000000-' + schedule.id), /externo ao perfil/);
    await scheduler.remove(expectedName);
    assert.equal(queryHas(expectedName), false);
    // Remoção idempotente quando a tarefa já foi apagada externamente.
    await scheduler.remove(expectedName);

    const brokenRegister = new WindowsQueueScheduler(profile, process.execPath, [], profile, async (cmd, args, opts) => {
      if (args.includes('/Create')) throw new Error('Acesso negado ao criar tarefa');
      return execute(cmd, args, opts);
    });
    await assert.rejects(() => brokenRegister.register(schedule), /Windows não permitiu criar o agendamento/);

    // Recria a tarefa e verifica falha quando remoção falha enquanto tarefa existe.
    const live = await scheduler.register(schedule);
    assert.equal(queryHas(live.taskName), true);
    const failingDelete = new WindowsQueueScheduler(profile, process.execPath, [], profile, async (cmd, args, opts) => {
      if (args.includes('/Delete')) throw new Error('Acesso negado ao remover tarefa');
      return execute(cmd, args, opts);
    });
    await assert.rejects(() => failingDelete.remove(live.taskName), /Não consegui remover a tarefa/);
    await scheduler.remove(live.taskName);
    assert.equal(queryHas(live.taskName), false);
  } finally {
    try { execFileSync(schtasks, ['/Delete', '/TN', expectedName, '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* noop */ }
    fs.rmSync(profile, { recursive: true, force: true });
  }
});
