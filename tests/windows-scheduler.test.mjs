import assert from 'node:assert/strict';
import test from 'node:test';
import { taskName, taskXml, quoteWindowsArgument } from '../dist/electron/windows-scheduler.js';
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
