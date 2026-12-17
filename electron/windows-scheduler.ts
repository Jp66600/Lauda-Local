import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { QueueSchedule } from './contracts.js';
const execute = promisify(execFile);
export function taskName(profile: string, id: string) {
  return `LaudaLocal-Queue-${createHash('sha256').update(path.resolve(profile).toLowerCase()).digest('hex').slice(0, 12)}-${id}`;
}
const xml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
export function quoteWindowsArgument(value: string) {
  return '"' + value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, '$1$1') + '"';
}
export function taskXml(schedule: QueueSchedule, executable: string, args: string[], workingDirectory: string, sid: string) {
  if (!/^S-\d-(\d+-)+\d+$/.test(sid)) throw new Error('Identificador de usuário Windows inválido.');
  if (!Number.isFinite(Date.parse(schedule.startsAt))) throw new Error('Horário inválido.');
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Iniciar a fila local do Lauda no horário escolhido pelo usuário.</Description></RegistrationInfo>
  <Triggers><TimeTrigger><StartBoundary>${xml(new Date(schedule.startsAt).toISOString())}</StartBoundary><Enabled>true</Enabled></TimeTrigger></Triggers>
  <Principals><Principal id="User"><UserId>${xml(sid)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><StartWhenAvailable>true</StartWhenAvailable><RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable><AllowStartOnDemand>true</AllowStartOnDemand><Enabled>true</Enabled><Hidden>false</Hidden><WakeToRun>${schedule.wakeComputer ? 'true' : 'false'}</WakeToRun><ExecutionTimeLimit>PT0S</ExecutionTimeLimit></Settings>
  <Actions Context="User"><Exec><Command>${xml(executable)}</Command><Arguments>${xml(args.map(quoteWindowsArgument).join(' '))}</Arguments><WorkingDirectory>${xml(workingDirectory)}</WorkingDirectory></Exec></Actions>
</Task>`;
}
export class WindowsQueueScheduler {
  private tool = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'schtasks.exe');
  constructor(private profile: string, private executable: string, private args: string[], private workingDirectory: string, private run = execute) {}
  async register(schedule: QueueSchedule): Promise<QueueSchedule> {
    if (process.platform !== 'win32') throw new Error('A abertura automática com o aplicativo fechado está disponível no Windows.');
    const whoami = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe');
    const identity = await this.run(whoami, ['/user', '/fo', 'csv', '/nh'], { windowsHide: true, timeout: 10000 });
    const sid = identity.stdout.match(/S-\d-(?:\d+-)+\d+/)?.[0];
    if (!sid) throw new Error('Não consegui identificar a sessão do usuário no Windows.');
    const name = taskName(this.profile, schedule.id);
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-schedule-'));
    const file = path.join(temporary, 'queue.xml');
    try {
      const content = taskXml(schedule, this.executable, [...this.args, `--run-scheduled-queue=${schedule.id}`], this.workingDirectory, sid);
      fs.writeFileSync(file, '\ufeff' + content, 'utf16le');
      await this.run(this.tool, ['/Create', '/TN', name, '/XML', file, '/F'], { windowsHide: true, timeout: 20000 });
      return { ...schedule, taskName: name };
    } catch {
      throw new Error('O Windows não permitiu criar o agendamento. Tente novamente ou desmarque a abertura automática e mantenha o Lauda aberto.');
    } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
  }
  async remove(name: string) {
    const prefix = taskName(this.profile, '');
    if (!name.startsWith(prefix) || !/^LaudaLocal-Queue-[a-f0-9]{12}-[a-f0-9-]{36}$/.test(name)) throw new Error('Agendamento externo ao perfil do Lauda.');
    try { await this.run(this.tool, ['/Delete', '/TN', name, '/F'], { windowsHide: true, timeout: 20000 }); }
    catch {
      // Não depende do idioma da mensagem do schtasks para aceitar uma tarefa já removida.
      const list = await this.run(this.tool, ['/Query', '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 20000 });
      if (list.stdout.toLowerCase().includes(name.toLowerCase())) throw new Error(`Não consegui remover a tarefa ${name} do Agendador do Windows.`);
    }
  }
}
