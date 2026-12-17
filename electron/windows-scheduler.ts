import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { QueueSchedule, ScheduleRecurrence, ScheduleReconciliation, ScheduleWeekday } from './contracts.js';
import { formatLocalTimeOfDay, resolveScheduleOccurrence } from './schedule-rules.js';
const WEEKDAY_XML_TAGS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const execute = (file: string, args: readonly string[], options: { windowsHide?: boolean; timeout?: number }) =>
  new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    childProcess.execFile(file, args, options, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stdout, stderr }));
      else resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
    });
  });
export function taskName(profile: string, id: string) {
  return `LaudaLocal-Queue-${createHash('sha256').update(path.resolve(profile).toLowerCase()).digest('hex').slice(0, 12)}-${id}`;
}
export function profileTaskPrefix(profile: string) {
  return taskName(profile, '');
}
export function isProfileTaskName(profile: string, name: string) {
  const prefix = profileTaskPrefix(profile);
  return name.toLowerCase().startsWith(prefix.toLowerCase()) && /^LaudaLocal-Queue-[a-f0-9]{12}-[a-f0-9-]{36}$/i.test(name);
}
const xml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const unxml = (value: string) => value.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
export function quoteWindowsArgument(value: string) {
  return '"' + value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, '$1$1') + '"';
}
export function splitWindowsArguments(commandLine: string): string[] {
  const args: string[] = [];
  let i = 0;
  while (i < commandLine.length) {
    while (i < commandLine.length && /\s/.test(commandLine[i])) i++;
    if (i >= commandLine.length) break;
    let current = '';
    let inQuotes = false;
    while (i < commandLine.length) {
      const ch = commandLine[i];
      if (!inQuotes && /\s/.test(ch)) break;
      if (ch === '\\') {
        let backslashes = 0;
        while (i < commandLine.length && commandLine[i] === '\\') {
          backslashes++;
          i++;
        }
        if (i < commandLine.length && commandLine[i] === '"') {
          current += '\\'.repeat(Math.floor(backslashes / 2));
          if (backslashes % 2 === 1) {
            current += '"';
          } else {
            inQuotes = !inQuotes;
          }
          i++;
        } else {
          current += '\\'.repeat(backslashes);
        }
        continue;
      }
      if (ch === '"') {
        if (inQuotes && i + 1 < commandLine.length && commandLine[i + 1] === '"') {
          current += '"';
          i += 2;
        } else {
          inQuotes = !inQuotes;
          i++;
        }
        continue;
      }
      current += ch;
      i++;
    }
    args.push(current);
  }
  return args;
}
export function formatNativeFailure(error: unknown): string {
  if (!error || typeof error !== 'object') return String(error || '').trim();
  const record = error as { stderr?: unknown; stdout?: unknown; code?: unknown; message?: unknown };
  const text = (value: unknown) => (Buffer.isBuffer(value) ? value.toString('utf8') : typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim();
  const parts: string[] = [];
  for (const candidate of [text(record.stderr), text(record.stdout), text(record.message)]) {
    if (candidate && !parts.some(existing => existing.includes(candidate) || candidate.includes(existing))) parts.push(candidate);
  }
  if (!parts.length && record.code !== undefined) parts.push(`código ${String(record.code)}`);
  return parts.join(' | ').slice(0, 400);
}
export function parseCsvTaskNames(stdout: string): string[] {
  const names: string[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let firstCol = '';
    if (line.startsWith('"')) {
      let i = 1;
      while (i < line.length) {
        if (line[i] === '"') {
          if (line[i + 1] === '"') {
            firstCol += '"';
            i += 2;
            continue;
          }
          break;
        }
        firstCol += line[i++];
      }
    } else {
      const comma = line.indexOf(',');
      firstCol = comma >= 0 ? line.slice(0, comma) : line;
    }
    const clean = firstCol.trim().replace(/^\\+/, '');
    if (clean) names.push(clean);
  }
  return names;
}
export interface WindowsTaskInspection {
  taskName: string;
  command: string | null;
  args: string | null;
  argsList: string[];
  workingDirectory: string | null;
  startsAt: string | null;
  scheduleId: string | null;
  recurrence: ScheduleRecurrence;
  daysOfWeek: ScheduleWeekday[];
  disallowStartIfOnBatteries: boolean | null;
  wakeToRun: boolean | null;
}
export function parseTaskXml(task: string, rawXml: string): WindowsTaskInspection {
  const clean = rawXml.replace(/\0/g, '').replace(/^\ufeff/, '');
  const tag = (name: string): string | null => {
    const match = clean.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i'));
    return match ? unxml(match[1]).trim() : null;
  };
  const boolTag = (name: string): boolean | null => {
    const value = tag(name);
    if (value === null) return null;
    if (value.toLowerCase() === 'true') return true;
    if (value.toLowerCase() === 'false') return false;
    return null;
  };
  const command = tag('Command');
  const args = tag('Arguments');
  const argsList = args ? splitWindowsArguments(args) : [];
  const workingDirectory = tag('WorkingDirectory');
  const startsAt = tag('StartBoundary');
  const idArg = argsList.find(arg => arg.startsWith('--run-scheduled-queue='));
  const scheduleId = idArg ? idArg.slice('--run-scheduled-queue='.length) : null;
  const hasDaily = /<ScheduleByDay\b/i.test(clean);
  const hasWeekly = /<ScheduleByWeek\b/i.test(clean);
  const recurrence: ScheduleRecurrence = hasWeekly ? 'weekly' : hasDaily ? 'daily' : 'once';
  const daysOfWeek: ScheduleWeekday[] = [];
  if (hasWeekly) {
    WEEKDAY_XML_TAGS.forEach((dayName, idx) => {
      if (new RegExp(`<${dayName}\\s*/?>`, 'i').test(clean)) {
        daysOfWeek.push(idx as ScheduleWeekday);
      }
    });
  }
  return {
    taskName: task,
    command,
    args,
    argsList,
    workingDirectory,
    startsAt,
    scheduleId,
    recurrence,
    daysOfWeek,
    disallowStartIfOnBatteries: boolTag('DisallowStartIfOnBatteries'),
    wakeToRun: boolTag('WakeToRun'),
  };
}
function sameWindowsValue(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}
function sameWindowsPath(a: string, b: string) {
  return sameWindowsValue(path.win32.normalize(a), path.win32.normalize(b));
}
function sameArgList(actual: string[], expected: string[]) {
  if (actual.length !== expected.length) return false;
  return actual.every((val, i) => sameWindowsValue(val, expected[i]));
}
export function taskXml(schedule: QueueSchedule, executable: string, args: string[], workingDirectory: string, sid: string) {
  if (!/^S-\d-(\d+-)+\d+$/.test(sid)) throw new Error('Identificador de usuário Windows inválido.');
  if (!Number.isFinite(Date.parse(schedule.startsAt))) throw new Error('Horário inválido.');
  const startBoundary = xml(new Date(schedule.startsAt).toISOString());
  const recurrence = schedule.recurrence ?? 'once';
  let triggerXml = `<TimeTrigger><StartBoundary>${startBoundary}</StartBoundary><Enabled>true</Enabled></TimeTrigger>`;
  if (recurrence === 'daily') {
    triggerXml = `<CalendarTrigger><StartBoundary>${startBoundary}</StartBoundary><Enabled>true</Enabled><ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger>`;
  } else if (recurrence === 'weekly') {
    const days = [...new Set(schedule.daysOfWeek || [])].sort((a, b) => a - b);
    if (!days.length) throw new Error('Escolha ao menos um dia da semana para o agendamento semanal.');
    const dayTags = days.map(day => `<${WEEKDAY_XML_TAGS[day]} />`).join('');
    triggerXml = `<CalendarTrigger><StartBoundary>${startBoundary}</StartBoundary><Enabled>true</Enabled><ScheduleByWeek><DaysOfWeek>${dayTags}</DaysOfWeek><WeeksInterval>1</WeeksInterval></ScheduleByWeek></CalendarTrigger>`;
  }
  const disallowBattery = schedule.requireAcPower ? 'true' : 'false';
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Iniciar a fila local do Lauda no horário escolhido pelo usuário.</Description></RegistrationInfo>
  <Triggers>${triggerXml}</Triggers>
  <Principals><Principal id="User"><UserId>${xml(sid)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>${disallowBattery}</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><StartWhenAvailable>true</StartWhenAvailable><RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable><AllowStartOnDemand>true</AllowStartOnDemand><Enabled>true</Enabled><Hidden>false</Hidden><WakeToRun>${schedule.wakeComputer ? 'true' : 'false'}</WakeToRun><ExecutionTimeLimit>PT0S</ExecutionTimeLimit></Settings>
  <Actions Context="User"><Exec><Command>${xml(executable)}</Command><Arguments>${xml(args.map(quoteWindowsArgument).join(' '))}</Arguments><WorkingDirectory>${xml(workingDirectory)}</WorkingDirectory></Exec></Actions>
</Task>`;
}
export class WindowsQueueScheduler {
  private tool = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'schtasks.exe');
  constructor(
    private profile: string,
    private executable: string,
    private args: string[],
    private workingDirectory: string,
    private run = execute,
    private platform: NodeJS.Platform = process.platform,
  ) {}
  expectedArgs(scheduleId: string): string[] {
    return [...this.args, `--run-scheduled-queue=${scheduleId}`];
  }
  async register(schedule: QueueSchedule): Promise<QueueSchedule> {
    if (this.platform !== 'win32') throw new Error('A abertura automática com o aplicativo fechado está disponível no Windows.');
    const whoami = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe');
    const name = taskName(this.profile, schedule.id);
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-schedule-'));
    const file = path.join(temporary, 'queue.xml');
    try {
      const identity = await this.run(whoami, ['/user', '/fo', 'csv', '/nh'], { windowsHide: true, timeout: 10000 });
      const sid = identity.stdout.match(/S-\d-(?:\d+-)+\d+/)?.[0];
      if (!sid) throw new Error('Não consegui identificar a sessão do usuário no Windows.');
      const content = taskXml(schedule, this.executable, this.expectedArgs(schedule.id), this.workingDirectory, sid);
      fs.writeFileSync(file, '\ufeff' + content, 'utf16le');
      await this.run(this.tool, ['/Create', '/TN', name, '/XML', file, '/F'], { windowsHide: true, timeout: 20000 });
      return { ...schedule, taskName: name };
    } catch (error) {
      if (error instanceof Error && error.message.includes('sessão do usuário')) throw error;
      const detail = formatNativeFailure(error);
      throw new Error(`O Windows não permitiu criar o agendamento. Tente novamente ou desmarque a abertura automática e mantenha o Lauda aberto.${detail ? ` Causa nativa: ${detail}` : ''}`);
    } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
  }
  async listProfileTasks(): Promise<string[]> {
    if (this.platform !== 'win32') return [];
    try {
      const list = await this.run(this.tool, ['/Query', '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 20000 });
      const seen = new Set<string>();
      const tasks: string[] = [];
      for (const candidate of parseCsvTaskNames(list.stdout)) {
        if (!isProfileTaskName(this.profile, candidate)) continue;
        const key = candidate.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        tasks.push(candidate);
      }
      return tasks;
    } catch (error) {
      const detail = formatNativeFailure(error);
      throw new Error(`Não consegui listar as tarefas do perfil no Agendador do Windows.${detail ? ` Causa nativa: ${detail}` : ''}`);
    }
  }
  async inspectTask(name: string): Promise<WindowsTaskInspection> {
    if (!isProfileTaskName(this.profile, name)) throw new Error('Agendamento externo ao perfil do Lauda.');
    try {
      const result = await this.run(this.tool, ['/Query', '/TN', name, '/XML', 'ONE'], { windowsHide: true, timeout: 20000 });
      return parseTaskXml(name, result.stdout);
    } catch (error) {
      const detail = formatNativeFailure(error);
      throw new Error(`Não consegui inspecionar a tarefa ${name} no Agendador do Windows.${detail ? ` Causa nativa: ${detail}` : ''}`);
    }
  }
  async remove(name: string) {
    if (!isProfileTaskName(this.profile, name)) throw new Error('Agendamento externo ao perfil do Lauda.');
    if (this.platform !== 'win32') return;
    try { await this.run(this.tool, ['/Delete', '/TN', name, '/F'], { windowsHide: true, timeout: 20000 }); }
    catch (deleteError) {
      const detail = formatNativeFailure(deleteError);
      // Não depende do idioma da mensagem do schtasks para aceitar uma tarefa já removida.
      let remaining: string[];
      try { remaining = await this.listProfileTasks(); }
      catch (queryError) {
        const queryDetail = formatNativeFailure(queryError);
        throw new Error(`Não consegui remover a tarefa ${name} do Agendador do Windows.${detail || queryDetail ? ` Causa nativa: ${detail || queryDetail}` : ''}`);
      }
      if (remaining.some(entry => entry.toLowerCase() === name.toLowerCase())) {
        throw new Error(`Não consegui remover a tarefa ${name} do Agendador do Windows.${detail ? ` Causa nativa: ${detail}` : ''}`);
      }
    }
  }
  async reconcile(persistedSchedule: QueueSchedule | null, options: { now?: number; autoRemoveOrphans?: boolean } = {}): Promise<ScheduleReconciliation> {
    const now = options.now ?? Date.now();
    const checkedAt = new Date(now).toISOString();
    const autoRemoveOrphans = options.autoRemoveOrphans ?? true;
    const clean = (message = ''): ScheduleReconciliation => ({
      status: 'ok', message, orphanTasks: [], checkedAt, canRepair: false, canKeepInApp: false, canRemoveTasks: false,
    });
    if (this.platform !== 'win32') return clean();

    let tasks: string[];
    try { tasks = await this.listProfileTasks(); }
    catch (error) {
      return {
        status: 'error',
        message: 'Não consegui consultar as tarefas agendadas deste perfil no Windows.',
        nativeError: error instanceof Error ? error.message : String(error),
        orphanTasks: [],
        checkedAt,
        canRepair: false,
        canKeepInApp: Boolean(persistedSchedule?.launchWhenClosed),
        canRemoveTasks: false,
      };
    }

    const expectsWindowsTask = Boolean(persistedSchedule?.launchWhenClosed);
    const expectedName = expectsWindowsTask && persistedSchedule ? (persistedSchedule.taskName || taskName(this.profile, persistedSchedule.id)) : null;
    const matchingTask = expectedName ? tasks.find(t => t.toLowerCase() === expectedName.toLowerCase()) : undefined;
    const rawOrphans = tasks.filter(t => !expectedName || t.toLowerCase() !== expectedName.toLowerCase());

    const remainingOrphans: string[] = [];
    const orphanErrors: string[] = [];
    if (autoRemoveOrphans) {
      for (const orphan of rawOrphans) {
        try { await this.remove(orphan); }
        catch (error) {
          remainingOrphans.push(orphan);
          orphanErrors.push(error instanceof Error ? error.message : String(error));
        }
      }
    } else {
      remainingOrphans.push(...rawOrphans);
    }
    const nativeError = orphanErrors.join(' | ') || undefined;

    if (!expectsWindowsTask || !persistedSchedule) {
      if (remainingOrphans.length > 0) {
        return {
          status: 'orphan-tasks',
          message: 'Há tarefa(s) antiga(s) deste perfil no Agendador do Windows que não puderam ser removidas.',
          nativeError,
          orphanTasks: remainingOrphans,
          checkedAt,
          canRepair: false,
          canKeepInApp: false,
          canRemoveTasks: true,
        };
      }
      return clean();
    }

    const scheduledMs = Date.parse(persistedSchedule.startsAt);
    const expectedRecurrence = persistedSchedule.recurrence ?? 'once';
    const occ = Number.isFinite(scheduledMs) ? resolveScheduleOccurrence(persistedSchedule, now) : null;
    const inFuture = expectedRecurrence !== 'once'
      ? Boolean(occ)
      : Boolean(occ && occ.phase !== 'expired-window' && (scheduledMs > now || occ.phase === 'in-window'));
    if (!matchingTask) {
      return {
        status: 'missing-task',
        message: inFuture
          ? 'A tarefa agendada no Windows não foi encontrada (pode ter sido apagada manualmente). O horário continua salvo no Lauda.'
          : 'A tarefa agendada no Windows não foi encontrada e o horário previsto já passou.',
        nativeError,
        taskName: expectedName!,
        orphanTasks: remainingOrphans,
        checkedAt,
        canRepair: inFuture,
        canKeepInApp: true,
        canRemoveTasks: remainingOrphans.length > 0,
      };
    }

    let inspected: WindowsTaskInspection;
    try { inspected = await this.inspectTask(matchingTask); }
    catch (error) {
      return {
        status: 'error',
        message: 'A tarefa agendada foi encontrada no Windows, mas não consegui ler suas configurações.',
        nativeError: [error instanceof Error ? error.message : String(error), nativeError].filter(Boolean).join(' | '),
        taskName: matchingTask,
        orphanTasks: remainingOrphans,
        checkedAt,
        canRepair: inFuture,
        canKeepInApp: true,
        canRemoveTasks: true,
      };
    }

    const expectedArgs = this.expectedArgs(persistedSchedule.id);
    const currentCommand = [this.executable, ...expectedArgs.map(quoteWindowsArgument)].join(' ');
    const registeredCommand = [inspected.command || '', inspected.args || ''].filter(Boolean).join(' ');
    const targetMatches = Boolean(inspected.command && sameWindowsPath(inspected.command, this.executable))
      && Boolean(inspected.workingDirectory && sameWindowsPath(inspected.workingDirectory, this.workingDirectory))
      && sameArgList(inspected.argsList, expectedArgs);

    if (!targetMatches) {
      return {
        status: 'stale-target',
        message: 'A tarefa agendada no Windows aponta para outro executável ou pasta do Lauda (por exemplo, após mover ou atualizar o aplicativo).',
        nativeError,
        taskName: matchingTask,
        registeredCommand,
        currentCommand,
        orphanTasks: remainingOrphans,
        checkedAt,
        canRepair: inFuture,
        canKeepInApp: true,
        canRemoveTasks: true,
      };
    }

    const xmlTimeMs = inspected.startsAt ? Date.parse(inspected.startsAt) : NaN;
    const expectedDays = [...new Set(persistedSchedule.daysOfWeek || [])].sort((a, b) => a - b);
    const actualDays = [...new Set(inspected.daysOfWeek)].sort((a, b) => a - b);
    const recurrenceMatches = inspected.recurrence === expectedRecurrence
      && (expectedRecurrence !== 'weekly' || (actualDays.length === expectedDays.length && actualDays.every((day, idx) => day === expectedDays[idx])));
    const expectedLocalStart = persistedSchedule.localStartTime || (Number.isFinite(scheduledMs) ? formatLocalTimeOfDay(scheduledMs) : '');
    const timeMatches = Number.isFinite(xmlTimeMs) && Number.isFinite(scheduledMs) && (
      expectedRecurrence === 'once'
        ? Math.abs(xmlTimeMs - scheduledMs) <= 2000
        : formatLocalTimeOfDay(xmlTimeMs) === expectedLocalStart
    );
    const settingsMatch = (inspected.disallowStartIfOnBatteries === null || inspected.disallowStartIfOnBatteries === Boolean(persistedSchedule.requireAcPower))
      && (inspected.wakeToRun === null || inspected.wakeToRun === Boolean(persistedSchedule.wakeComputer));
    if (!recurrenceMatches || !timeMatches || !settingsMatch) {
      return {
        status: 'time-mismatch',
        message: expectedRecurrence === 'once'
          ? 'O horário ou condições registrados na tarefa do Windows divergem do agendamento salvo no Lauda.'
          : 'A recorrência, horário ou condições registrados na tarefa do Windows divergem do agendamento salvo no Lauda.',
        nativeError,
        taskName: matchingTask,
        orphanTasks: remainingOrphans,
        checkedAt,
        canRepair: inFuture,
        canKeepInApp: true,
        canRemoveTasks: true,
      };
    }

    if (remainingOrphans.length > 0) {
      return {
        status: 'orphan-tasks',
        message: 'O agendamento atual está válido, mas há tarefa(s) antiga(s) deste perfil que não puderam ser removidas do Windows.',
        nativeError,
        taskName: matchingTask,
        orphanTasks: remainingOrphans,
        checkedAt,
        canRepair: false,
        canKeepInApp: false,
        canRemoveTasks: true,
      };
    }
    return clean();
  }
}
