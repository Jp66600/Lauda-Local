import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readJson, writeJson, updateJson } from '../dist/electron/json-store.js';
import {
  migrateStore,
  parseAbsolutePath,
  parseBoolean,
  parseCopyText,
  parseDialogFilters,
  parseEvent,
  parseInfoResult,
  parseJobId,
  parseMediaPaths,
  parseOptions,
  parsePreferences,
  parseReorderIds,
  parseScheduleReconcileAction,
  parseScheduleRequest,
  parseStore,
  parseTaskEvent,
  parseTaskPayload,
} from '../dist/electron/validation.js';
import { JobQueue } from '../dist/electron/jobs.js';
import { WindowsQueueScheduler } from '../dist/electron/windows-scheduler.js';
import { backendConsumer } from '../dist/electron/backend-events.js';
import { logMainError } from '../dist/electron/error-log.js';
import { terminateTree, terminateTreeSync } from '../dist/electron/process-tree.js';
import { extractFlagValue, profileHash, resolveProfileDir, resolveProfileUserDataDir, shouldTriggerScheduleOnSecondInstance } from '../dist/electron/profile-instance.js';

test('JSON recupera backup e preserva corrupção; falha de rename mantém arquivo confirmado', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-storage-test-'));
  const file = path.join(root, 'ui.json');
  const rename = fs.renameSync;
  try {
    writeJson(file, { n: 1 }); writeJson(file, { n: 2 });
    fs.writeFileSync(file, '{');
    assert.deepEqual(readJson(file, {}), { n: 1 });
    assert(fs.readdirSync(root).some(name => name.includes('.corrupt-')));
    updateJson(file, {}, value => ({ ...value, recovered: true }));
    const previous = fs.readFileSync(file, 'utf8');
    fs.renameSync = () => { throw new Error('ACL negada'); };
    assert.throws(() => writeJson(file, { n: 3 }), /ACL/);
    assert.equal(fs.readFileSync(file, 'utf8'), previous);
    assert(!fs.existsSync(`${file}.lock`));
  } finally { fs.renameSync = rename; fs.rmSync(root, { recursive: true, force: true }); }
});

test('payloads inválidos e versões desconhecidas são recusados antes da mutação', () => {
  const options = { input_path:path.resolve('a.wav'), output_dir:path.resolve('out'), processing_profile:'cpu_only', ollama_num_ctx:2048 };
  assert.equal(parseOptions(options).processing_profile, 'cpu_only');
  for (const patch of [{ollama_retries:100},{ollama_timeout:NaN},{summarize:'false'},{ollama_host:'file:///tmp/model'},{hf_token:'secret'},{device:'amd'},{output_dir:null}]) assert.throws(() => parseOptions({...options,...patch}));
  assert.throws(() => parseStore({version:3, items:[], paused:false, schedule:null}));
  assert.throws(() => parsePreferences({options:{cpu_threads:-5}}));
  assert.throws(() => parseEvent({t:'progress',fraction:2}));
  const future = new Date(Date.now() + 60000).toISOString();
  assert.deepEqual(parseScheduleRequest({ startsAt: future, launchWhenClosed: false, wakeComputer: false }), { startsAt: future, launchWhenClosed: false, wakeComputer: false });
  const futureLocal = new Date(2030, 0, 1, 22, 0, 0, 0).toISOString();
  const parsedRecurring = parseScheduleRequest({
    startsAt: futureLocal,
    launchWhenClosed: true,
    wakeComputer: false,
    recurrence: 'weekly',
    daysOfWeek: [5, 1, 5],
    windowEndTime: '06:00',
    pauseAtWindowEnd: true,
    requireAcPower: true,
    requireIdle: true,
    idleMinutes: 10,
    pauseWhenConditionsLost: true,
  });
  assert.equal(parsedRecurring.recurrence, 'weekly');
  assert.deepEqual(parsedRecurring.daysOfWeek, [1, 5]);
  assert.equal(parsedRecurring.windowEndTime, '06:00');
  assert.equal(parsedRecurring.idleMinutes, 10);
  for (const invalid of [
    null, [],
    { startsAt: 'invalid', launchWhenClosed: false, wakeComputer: false },
    { startsAt: future, launchWhenClosed: 'false', wakeComputer: false },
    { startsAt: future, launchWhenClosed: false, wakeComputer: 1 },
    { startsAt: futureLocal, launchWhenClosed: false, wakeComputer: false, recurrence: 'monthly' },
    { startsAt: futureLocal, launchWhenClosed: false, wakeComputer: false, recurrence: 'weekly', daysOfWeek: [] },
    { startsAt: futureLocal, launchWhenClosed: false, wakeComputer: false, recurrence: 'weekly', daysOfWeek: [7] },
    { startsAt: futureLocal, launchWhenClosed: false, wakeComputer: false, windowEndTime: '22:00' },
    { startsAt: futureLocal, launchWhenClosed: false, wakeComputer: false, windowEndTime: '25:99' },
    { startsAt: futureLocal, launchWhenClosed: false, wakeComputer: false, requireIdle: true, idleMinutes: 0 },
    { startsAt: futureLocal, launchWhenClosed: false, wakeComputer: false, requireIdle: true, idleMinutes: 241 },
  ]) {
    assert.throws(() => parseScheduleRequest(invalid));
  }
  assert.equal(parseScheduleReconcileAction(undefined), 'check');
  for (const valid of ['check', 'repair', 'keep-in-app', 'remove-orphans']) assert.equal(parseScheduleReconcileAction(valid), valid);
  for (const invalid of ['', 'delete-all', 123, null]) assert.throws(() => parseScheduleReconcileAction(invalid));
});

test('JobQueue.updateScheduleMetadata atualiza metadados com rollback e sem interromper worker', () => {
  let fail = false;
  const controls = [];
  const queue = new JobQueue(() => ({ control: cmd => controls.push(cmd), done: new Promise(() => {}) }), () => { if (fail) throw new Error('disco cheio'); });
  queue.enqueue([{ input_path: path.resolve('a.wav'), output_dir: path.resolve('out') }]);
  const sched = queue.planSchedule(new Date(Date.now() + 60000).toISOString(), true, true);
  queue.setSchedule(sched);
  const updated = queue.updateScheduleMetadata(sched.id, current => ({ ...current, launchWhenClosed: false, wakeComputer: false }));
  assert.equal(updated.schedule.launchWhenClosed, false);
  assert.equal(updated.schedule.id, sched.id);
  fail = true;
  assert.throws(() => queue.updateScheduleMetadata(sched.id, current => ({ ...current, taskName: 'nova' })), /disco cheio/);
  assert.equal(queue.snapshot().schedule.taskName, undefined);
  assert.throws(() => queue.updateScheduleMetadata('outro-id', current => current), /mudou/);
  assert.deepEqual(controls, []);
  queue.dispose();
});

test('persistência recusada não deixa agendamento fantasma nem pausa o worker', () => {
  let fail = false;
  const controls = [];
  const queue = new JobQueue(() => ({control:command => controls.push(command), done:new Promise(() => {})}), () => { if (fail) throw new Error('disco cheio'); });
  queue.enqueue([{input_path:path.resolve('a.wav'),output_dir:path.resolve('out')}]); queue.start();
  const before = queue.snapshot(); fail = true;
  assert.throws(() => queue.setSchedule(queue.planSchedule(new Date(Date.now()+60000).toISOString(),false)), /disco cheio/);
  assert.deepEqual(queue.snapshot(),before);
  assert.deepEqual(controls,[]);
  queue.dispose();
});

test('erro de escrita não adiciona itens e não inicia worker; falha no resultado pausa a fila', async () => {
  let fail = false, event, finish;
  const controls = [], workers = [];
  const queue = new JobQueue((options, callback) => { event = callback; workers.push(options); return { control:command => controls.push(command), done:new Promise(resolve => { finish = resolve; }) }; }, () => { if (fail) throw new Error('rename recusado'); });
  const options = name => ({input_path:path.resolve(name),output_dir:path.resolve('out')});
  fail = true;
  assert.throws(() => queue.enqueue([options('a.wav')]), /rename/);
  assert.equal(queue.snapshot().items.length,0);
  fail = false; queue.enqueue([options('a.wav'),options('b.wav')]);
  fail = true; assert.throws(() => queue.start(), /rename/); assert.equal(workers.length,0);
  fail = false; queue.start(); fail = true;
  assert.throws(() => event({t:'done',result:{'data.json':path.resolve('a.data.json')}}), /rename/);
  assert.equal(queue.snapshot().items[0].status,'running');
  assert.equal(queue.snapshot().running,false); assert.equal(queue.snapshot().paused,true);
  assert.deepEqual(controls,['cancel']);
  fail = false; finish(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(workers.length,1); queue.dispose();
});

const project = fileURLToPath(new URL('..', import.meta.url));
const storeUrl = pathToFileURL(path.join(project, 'dist/electron/json-store.js')).href;
const python = process.env.LAUDA_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
function child(command, args) {
  const proc = spawn(command, args, { cwd: project, windowsHide: true, detached: process.platform !== 'win32', env: { ...process.env, PYTHONPATH: path.join(project, 'src'), PYTHONUTF8: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let errors = '';
  proc.stderr.on('data', data => { errors = (errors + data).slice(-8000); });
  const done = once(proc, 'close').then(([code]) => { assert.equal(code, 0, errors); });
  return { proc, done };
}

test('Python e Node preservam preferências e histórico com escritores concorrentes reais', { timeout: 30000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-concurrent-'));
  const prefs = path.join(root, 'ui.json'), history = path.join(root, 'history.json');
  const children = [];
  try {
    writeJson(prefs, { theme: 'escuro', count: 0 }); writeJson(history, []);
    const pyCode = `import sys,time\nfrom pathlib import Path\nfrom lauda import json_store,history\nprefs=Path(sys.argv[1]); history.HISTORY_PATH=Path(sys.argv[2]); name=sys.argv[3]\nfor i in range(12):\n json_store.update(prefs, {}, lambda p: {**p, 'count': p['count']+1, name:i})\n history.record(history.HistoryEntry(file_name=f'{name}-{i}'))\n time.sleep(.002)\n`;
    const jsCode = `import {updateJson} from ${JSON.stringify(storeUrl)}; const [prefs,history,name]=process.argv.slice(1); for(let i=0;i<12;i++){updateJson(prefs,{},p=>({...p,count:p.count+1,[name]:i}));updateJson(history,[],p=>[...p,{file_name:name+'-'+i}]);Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,2);}`;
    for (let i = 0; i < 2; i++) {
      children.push(child(python, ['-c', pyCode, prefs, history, `python${i}`]));
      children.push(child(process.execPath, ['--input-type=module', '-e', jsCode, prefs, history, `node${i}`]));
    }
    await Promise.all(children.map(value => value.done));
    assert.deepEqual(readJson(prefs, {}), { theme: 'escuro', count: 48, python0: 11, python1: 11, node0: 11, node1: 11 });
    assert.equal(new Set(readJson(history, []).map(item => item.file_name)).size, 48);
  } finally {
    await Promise.all(children.map(({ proc }) => terminateTree(proc)));
    await Promise.allSettled(children.map(value => value.done));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

for (const runtime of ['node', 'python']) {
  for (const phase of ['backup', 'primary']) {
    test(`morte real do escritor ${runtime} antes do rename de ${phase} preserva perfil`, { timeout: 15000 }, async () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-crash-'));
      const file = path.join(root, 'ui.json'), ready = path.join(root, 'ready');
      let writer;
      try {
        writeJson(file, { theme: 'escuro', history: ['confirmed'] });
        const jsCode = `import fs from 'node:fs';import {writeJson} from ${JSON.stringify(storeUrl)};const [file,ready,phase]=process.argv.slice(1);const rename=fs.renameSync;fs.renameSync=(a,b)=>{if(b===(phase==='backup'?file+'.bak':file)){fs.writeFileSync(ready,'ready');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,60000);}return rename(a,b)};writeJson(file,{theme:'claro'});`;
        const pyCode = `import sys,time\nfrom pathlib import Path\nfrom lauda import json_store\nfile,ready,phase=sys.argv[1:]; replace=json_store.os.replace\ndef pause(a,b):\n if str(b)==(file+'.bak' if phase=='backup' else file):\n  Path(ready).write_text('ready'); time.sleep(60)\n return replace(a,b)\njson_store.os.replace=pause\njson_store.write(Path(file), {'theme':'claro'})\n`;
        writer = runtime === 'node' ? child(process.execPath, ['--input-type=module', '-e', jsCode, file, ready, phase]) : child(python, ['-c', pyCode, file, ready, phase]);
        // A killed process has a nonzero exit by design; consume that assertion here.
        const closed = writer.done.catch(() => {});
        const deadline = Date.now() + 5000;
        while (!fs.existsSync(ready)) {
          assert.equal(writer.proc.exitCode, null, 'escritor encerrou antes da injeção');
          assert(Date.now() < deadline, 'escritor não alcançou rename');
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        await terminateTree(writer.proc); await closed;
        assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { theme: 'escuro', history: ['confirmed'] });
        assert(fs.existsSync(`${file}.lock`));
        if (runtime === 'node' && phase === 'primary') assert.throws(() => writeJson(file, {}), /Perfil ocupado/);
        // Operational recovery: only this disposable profile, after its writer exited.
        fs.rmdirSync(`${file}.lock`);
        assert.equal(readJson(file, {}).theme, 'escuro');
        updateJson(file, {}, value => ({ ...value, recovered: true }));
        assert.deepEqual(readJson(file, {}).history, ['confirmed']);
      } finally {
        if (writer) await terminateTree(writer.proc);
        if (writer) await writer.done.catch(() => {});
        fs.rmSync(root, { recursive: true, force: true });
      }
    });
  }
}

test('parsing inválido é ignorado; falha interna encerra consumo, pausa fila e registra diagnóstico', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-consumer-'));
  const file = path.join(root, 'queue.json'), log = path.join(root, 'logs', 'main.log');
  let fail = false, callback, finish, consumer;
  const visible = [], controls = [];
  const queue = new JobQueue((options, event) => {
    callback = event;
    return { control: value => controls.push(value), done: new Promise((resolve, reject) => { finish = () => reject(consumer.failure); }) };
  }, () => {
    if (fail) throw new Error('ACL no resultado confirmado');
    writeJson(file, queue.persisted());
  }, [], { onError: error => visible.push(String(error)) });
  try {
    queue.enqueue([{ input_path: path.join(root, 'a.wav'), output_dir: root }, { input_path: path.join(root, 'b.wav'), output_dir: root }]);
    queue.start();
    consumer = backendConsumer(callback, error => { queue.halt(); visible.push(error.message); logMainError(log, 'Falha interna do consumidor', error); });
    consumer.line('native output'); consumer.line('{');
    assert.equal(consumer.failure, null);
    fail = true;
    consumer.line(JSON.stringify({ t: 'done', result: { 'data.json': path.join(root, 'a.data.json') } }));
    consumer.line(JSON.stringify({ t: 'done', result: {} }));
    assert.match(consumer.failure.message, /ACL/);
    assert.equal(visible.length, 1);
    assert.match(fs.readFileSync(log, 'utf8'), /Falha interna do consumidor.*ACL/);
    assert.equal(queue.snapshot().items[0].status, 'running');
    assert.equal(readJson(file, []).items[0].status, 'running');
    finish(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(queue.snapshot().running, false);
    assert.equal(queue.snapshot().paused, true);
    assert.equal(queue.snapshot().items[1].status, 'pending');
    assert(controls.includes('cancel'));
    assert.equal(visible.length, 2); // Finalization failure is handled too, never an unhandled rejection.
  } finally { queue.dispose(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('corrupção UTF-8 é preservada e recuperação repara o principal uma única vez', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-encoding-'));
  const file = path.join(root, 'ui.json');
  try {
    writeJson(file, { theme: 'escuro' }); writeJson(file, { theme: 'claro' });
    fs.writeFileSync(file, Buffer.from([0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]));
    assert.equal(readJson(file, {}).theme, 'escuro');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).theme, 'escuro');
    readJson(file, {});
    assert.equal(fs.readdirSync(root).filter(name => name.includes('.corrupt-')).length, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('ACL nativa negada preserva preferências e histórico em Python e Node', { skip: process.platform !== 'win32', timeout: 15000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-acl-'));
  const files = ['ui.json', 'history.json'].map(name => path.join(root, name));
  const env = { ...process.env, LAUDA_ACL_FIXTURE: root };
  const powershell = code => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; ${code}`], { env, windowsHide: true, encoding: 'utf8' }).trim();
  let descriptor;
  try {
    writeJson(files[0], { theme: 'escuro' }); writeJson(files[1], [{ file_name: 'confirmed.wav' }]);
    const originals = files.map(file => fs.readFileSync(file));
    descriptor = powershell('$acl=[System.IO.Directory]::GetAccessControl($env:LAUDA_ACL_FIXTURE); $acl.Sddl');
    powershell("$acl=[System.IO.Directory]::GetAccessControl($env:LAUDA_ACL_FIXTURE); $sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User; $rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,[System.Security.AccessControl.FileSystemRights]::CreateFiles,[System.Security.AccessControl.AccessControlType]::Deny); $acl.AddAccessRule($rule); [System.IO.Directory]::SetAccessControl($env:LAUDA_ACL_FIXTURE,$acl)");
    for (const file of files) {
      assert.throws(() => writeJson(file, {}), error => ['EACCES', 'EPERM'].includes(error.code));
      const code = `import sys\nfrom pathlib import Path\nfrom lauda import json_store\ntry: json_store.write(Path(sys.argv[1]), {})\nexcept PermissionError: pass\nelse: raise AssertionError('ACL foi ignorada')\n`;
      const writer = child(python, ['-c', code, file]);
      const timeout = setTimeout(() => void terminateTree(writer.proc), 5000);
      try { await writer.done; } finally { clearTimeout(timeout); await terminateTree(writer.proc); }
    }
    files.forEach((file, i) => assert.deepEqual(fs.readFileSync(file), originals[i]));
  } finally {
    if (descriptor) {
      env.LAUDA_ACL_DESCRIPTOR = descriptor;
      powershell('$acl=[System.IO.Directory]::GetAccessControl($env:LAUDA_ACL_FIXTURE); $acl.SetSecurityDescriptorSddlForm($env:LAUDA_ACL_DESCRIPTOR,[System.Security.AccessControl.AccessControlSections]::Access); [System.IO.Directory]::SetAccessControl($env:LAUDA_ACL_FIXTURE,$acl)');
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('GI-02: falha de disco cheio, rename, ACL e remoção compensatória preserva agendamento confirmado ao reabrir', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-gi02-'));
  const queueFile = path.join(root, 'electron-queue.json');
  const writeFileSync = fs.writeFileSync;
  const renameSync = fs.renameSync;
  const controls = [];
  const workers = [];
  try {
    const queue = new JobQueue(
      (options, event) => {
        const handle = { control: command => controls.push(command), done: new Promise(() => {}) };
        workers.push({ options, event, handle });
        return handle;
      },
      () => writeJson(queueFile, queue.persisted()),
    );
    queue.enqueue([{ input_path: path.join(root, 'a.wav'), output_dir: root }]);
    const first = queue.planSchedule(new Date(Date.now() + 120000).toISOString(), false, false);
    queue.setSchedule(first);
    assert.equal(readJson(queueFile, null).schedule.id, first.id);

    // 1) Disco cheio (ENOSPC) ao tentar atualizar ou cancelar agendamento preserva S1.
    fs.writeFileSync = (target, ...rest) => {
      if (typeof target === 'number' || String(target).startsWith(queueFile)) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      return writeFileSync(target, ...rest);
    };
    const second = queue.planSchedule(new Date(Date.now() + 240000).toISOString(), false, false);
    assert.throws(() => queue.setSchedule(second), /ENOSPC/);
    assert.throws(() => queue.cancelSchedule(), /ENOSPC/);
    fs.writeFileSync = writeFileSync;
    assert.equal(queue.snapshot().schedule.id, first.id);
    assert.equal(readJson(queueFile, null).schedule.id, first.id);

    // 2) Erro de rename preserva S1 e estado ao reabrir.
    fs.renameSync = (src, dst) => {
      if (dst === queueFile) throw Object.assign(new Error('EPERM: rename recusado'), { code: 'EPERM' });
      return renameSync(src, dst);
    };
    assert.throws(() => queue.setSchedule(second), /EPERM/);
    fs.renameSync = renameSync;
    const reopened = new JobQueue(() => ({ control() {}, done: new Promise(() => {}) }), () => {}, readJson(queueFile, []));
    assert.equal(reopened.snapshot().schedule.id, first.id);
    assert.equal(reopened.snapshot().schedule.startsAt, first.startsAt);
    assert.equal(reopened.snapshot().paused, true);
    assert.equal(reopened.snapshot().running, false);
    reopened.dispose();

    // 3) Compensação com WindowsQueueScheduler: remoção apaga tarefa recém-criada; falha dupla preserva diagnósticos e S1.
    const removed = [];
    let failRemove = false;
    const scheduler = new WindowsQueueScheduler(root, process.execPath, [], root, async (_cmd, args) => {
      if (args.includes('/user')) return { stdout: '"S-1-5-21-1-2-3-1001"\r\n', stderr: '' };
      if (args.includes('/Create')) return { stdout: '', stderr: '' };
      if (args.includes('/Delete')) {
        if (failRemove) throw new Error('Delete negado');
        removed.push(args[args.indexOf('/TN') + 1]);
        return { stdout: '', stderr: '' };
      }
      if (args.includes('/Query')) return { stdout: failRemove ? `"${args[0]}",${removed.at(-1) || 'LaudaLocal-Queue-'}` : '', stderr: '' };
      return { stdout: '', stderr: '' };
    }, 'win32');

    async function runScheduleFlow(startsAt, launchWhenClosed) {
      let scheduled = queue.planSchedule(startsAt, launchWhenClosed, false);
      if (scheduled.launchWhenClosed) scheduled = await scheduler.register(scheduled);
      try { return queue.setSchedule(scheduled); }
      catch (error) {
        if (scheduled.taskName) {
          try { await scheduler.remove(scheduled.taskName); }
          catch (cleanup) { throw new Error(`Agendamento não confirmado: ${String(error)}. Também falhou a remoção da tarefa recém-criada: ${String(cleanup)}`); }
        }
        throw error;
      }
    }

    fs.renameSync = (src, dst) => {
      if (dst === queueFile) throw Object.assign(new Error('EACCES: acesso negado'), { code: 'EACCES' });
      return renameSync(src, dst);
    };
    await assert.rejects(() => runScheduleFlow(new Date(Date.now() + 300000).toISOString(), true), /EACCES/);
    assert.equal(removed.length, 1);
    assert.equal(queue.snapshot().schedule.id, first.id);

    failRemove = true;
    let createdTask = '';
    const failingScheduler = new WindowsQueueScheduler(root, process.execPath, [], root, async (_cmd, args) => {
      if (args.includes('/user')) return { stdout: '"S-1-5-21-1-2-3-1001"\r\n', stderr: '' };
      if (args.includes('/Create')) { createdTask = args[args.indexOf('/TN') + 1]; return { stdout: '', stderr: '' }; }
      if (args.includes('/Delete')) throw new Error('Delete negado');
      if (args.includes('/Query')) return { stdout: `"\\\\${createdTask}"\r\n`, stderr: '' };
      return { stdout: '', stderr: '' };
    }, 'win32');
    const dual = await failingScheduler.register(queue.planSchedule(new Date(Date.now() + 360000).toISOString(), true, false));
    try {
      queue.setSchedule(dual);
      assert.fail('Era esperada falha de rename');
    } catch (error) {
      let combined;
      try { await failingScheduler.remove(dual.taskName); }
      catch (cleanup) { combined = new Error(`Agendamento não confirmado: ${String(error)}. Também falhou a remoção da tarefa recém-criada: ${String(cleanup)}`); }
      assert.match(combined.message, /Agendamento não confirmado.*EACCES.*Também falhou a remoção da tarefa recém-criada/s);
    }
    fs.renameSync = renameSync;
    assert.equal(queue.snapshot().schedule.id, first.id);
    assert.equal(readJson(queueFile, null).schedule.id, first.id);

    // 4) Com worker em execução, falha ao agendar não pausa nem altera running/paused.
    queue.start();
    assert.equal(queue.snapshot().running, true);
    assert.equal(queue.snapshot().paused, false);
    assert.equal(workers.length, 1);
    fs.writeFileSync = (target, ...rest) => {
      if (typeof target === 'number' || String(target).startsWith(queueFile)) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
      return writeFileSync(target, ...rest);
    };
    await assert.rejects(() => runScheduleFlow(new Date(Date.now() + 420000).toISOString(), false), /ENOSPC/);
    fs.writeFileSync = writeFileSync;
    assert.equal(queue.snapshot().running, true);
    assert.equal(queue.snapshot().paused, false);
    assert.equal(queue.snapshot().schedule, null);
    assert.deepEqual(controls, []);
    queue.dispose();
  } finally {
    fs.writeFileSync = writeFileSync;
    fs.renameSync = renameSync;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

test('GI-05: terminateTree com prazo e escalonamento encerra filho e neto e libera arquivo', { timeout: 20000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-gi05-tree-'));
  const script = [
    'import json, os, pathlib, subprocess, sys, time',
    'held, pids = sys.argv[1], sys.argv[2]',
    'grand = ("import os, pathlib, sys, time\\n"',
    '  "f = open(sys.argv[1], \'w\', encoding=\'utf-8\')\\n"',
    '  "f.write(\'lock\'); f.flush()\\n"',
    '  "pathlib.Path(sys.argv[2]).write_text(json.dumps({\'child\': int(sys.argv[3]), \'grandchild\': os.getpid()}))\\n"',
    '  "time.sleep(60)\\n")',
    'subprocess.Popen([sys.executable, "-c", "import json;" + grand, held, pids, str(os.getpid())])',
    'time.sleep(60)',
  ].join('\n');

  const launchTree = tag => {
    const held = path.join(root, `${tag}.lock`);
    const pidsFile = path.join(root, `${tag}.pids.json`);
    const proc = spawn(python, ['-c', script, held, pidsFile], {
      cwd: project,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    return { proc, held, pidsFile };
  };

  const cases = [];
  try {
    // 1) Escalonamento após prazo quando o pedido gracioso não encerra o processo.
    const graceCase = launchTree('grace');
    cases.push(graceCase);
    const deadline1 = Date.now() + 8000;
    while (!fs.existsSync(graceCase.pidsFile)) {
      assert(Date.now() < deadline1, 'neto não iniciou no caso grace');
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    const gracePids = JSON.parse(fs.readFileSync(graceCase.pidsFile, 'utf8'));
    let gracefulRequested = false;
    await terminateTree(graceCase.proc, {
      graceMs: 150,
      requestGraceful: () => { gracefulRequested = true; return true; },
    });
    assert.equal(gracefulRequested, true);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(isPidAlive(graceCase.proc.pid), false);
    assert.equal(isPidAlive(gracePids.child), false);
    assert.equal(isPidAlive(gracePids.grandchild), false);
    fs.unlinkSync(graceCase.held);

    // 2) Canal fechado (requestGraceful retorna false) escala imediatamente sem esperar graceMs longo.
    const closedCase = launchTree('closed');
    cases.push(closedCase);
    const deadline2 = Date.now() + 8000;
    while (!fs.existsSync(closedCase.pidsFile)) {
      assert(Date.now() < deadline2, 'neto não iniciou no caso closed');
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    const closedPids = JSON.parse(fs.readFileSync(closedCase.pidsFile, 'utf8'));
    const startedAt = Date.now();
    await terminateTree(closedCase.proc, {
      graceMs: 10000,
      requestGraceful: () => false,
    });
    assert(Date.now() - startedAt < 5000, 'canal fechado não devia esperar graceMs inteiro');
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(isPidAlive(closedPids.child), false);
    assert.equal(isPidAlive(closedPids.grandchild), false);
    fs.unlinkSync(closedCase.held);

    // 3) Encerramento síncrono de emergência.
    const syncCase = launchTree('sync');
    cases.push(syncCase);
    const deadline3 = Date.now() + 8000;
    while (!fs.existsSync(syncCase.pidsFile)) {
      assert(Date.now() < deadline3, 'neto não iniciou no caso sync');
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    const syncPids = JSON.parse(fs.readFileSync(syncCase.pidsFile, 'utf8'));
    terminateTreeSync(syncCase.proc);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(isPidAlive(syncPids.child), false);
    assert.equal(isPidAlive(syncPids.grandchild), false);
    fs.unlinkSync(syncCase.held);
  } finally {
    await Promise.all(cases.map(entry => terminateTree(entry.proc)));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('GI-05: fila em cancelamento não aceita resume/pause e não inicia próximo item antes de done', async () => {
  const workers = [];
  const queue = new JobQueue((options, event) => {
    let finish;
    const controls = [];
    const done = new Promise(resolve => { finish = resolve; });
    workers.push({ options, event, finish, controls });
    return { done, control: command => controls.push(command) };
  }, () => {});
  try {
    queue.enqueue([
      { input_path: path.resolve('a.wav'), output_dir: path.resolve('out') },
      { input_path: path.resolve('b.wav'), output_dir: path.resolve('out') },
    ]);
    queue.start();
    assert.equal(workers.length, 1);

    queue.stop();
    assert.deepEqual(workers[0].controls, ['cancel']);
    queue.start();
    queue.pauseQueue();
    queue.start();
    assert.deepEqual(workers[0].controls, ['cancel']);
    assert.equal(workers.length, 1, 'segundo worker não pode iniciar enquanto o anterior ainda encerra');

    workers[0].event({ t: 'cancelled' });
    workers[0].finish();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(workers.length, 2, 'próximo item inicia apenas depois que done resolve');
    assert.equal(workers[1].options.input_path, path.resolve('b.wav'));
  } finally {
    queue.dispose();
  }
});

test('GI-06: resolução de perfil, userData e disparo second-instance isolam perfis e ignoram tokens inválidos/alheios', () => {
  const home = path.resolve(os.tmpdir(), 'lauda-home');
  const appData = path.resolve(os.tmpdir(), 'lauda-appdata');
  const profileA = path.join(home, 'perfil-a');
  const profileB = path.join(home, 'perfil-b');

  // Precedência: --lauda-profile-dir= > LAUDA_PROFILE_DIR > ~/.lauda
  assert.equal(resolveProfileDir(['electron.exe', `--lauda-profile-dir=${profileB}`], { LAUDA_PROFILE_DIR: profileA }, home), path.resolve(profileB));
  assert.equal(resolveProfileDir(['electron.exe', '--lauda-profile-dir='], { LAUDA_PROFILE_DIR: profileA }, home), path.resolve(profileA));
  assert.equal(resolveProfileDir(['electron.exe'], {}, home), path.join(home, '.lauda'));
  assert.equal(extractFlagValue(['--run-scheduled-queue=abc=123'], '--run-scheduled-queue='), 'abc=123');

  // userData por perfil é distinto entre perfis e estável para variações equivalentes no Windows.
  assert.notEqual(resolveProfileUserDataDir(appData, profileA), resolveProfileUserDataDir(appData, profileB));
  assert.equal(
    profileHash('C:\\Temp\\Lauda-Perfil\\', 'win32'),
    profileHash('c:\\temp\\lauda-perfil', 'win32'),
  );
  assert.notEqual(
    profileHash('/tmp/Lauda-Perfil', 'linux'),
    profileHash('/tmp/lauda-perfil', 'linux'),
  );
  const override = path.join(appData, 'override-user-data');
  assert.equal(resolveProfileUserDataDir(appData, profileA, override), override);

  // second-instance só dispara agendamento quando perfil, token e ausência de falha conferem.
  assert.equal(shouldTriggerScheduleOnSecondInstance({
    argv: ['electron.exe', `--lauda-profile-dir=${profileA}`, '--run-scheduled-queue=sched-1'],
    currentProfileDir: profileA,
    activeScheduleId: 'sched-1',
    startupFailure: null,
    additionalData: { profileDir: profileA },
  }), true);
  assert.equal(shouldTriggerScheduleOnSecondInstance({
    argv: ['electron.exe', '--run-scheduled-queue=sched-1'],
    currentProfileDir: profileA,
    activeScheduleId: 'sched-1',
    startupFailure: 'falha de leitura',
  }), false);
  assert.equal(shouldTriggerScheduleOnSecondInstance({
    argv: ['electron.exe', '--run-scheduled-queue=outro'],
    currentProfileDir: profileA,
    activeScheduleId: 'sched-1',
    startupFailure: null,
  }), false);
  assert.equal(shouldTriggerScheduleOnSecondInstance({
    argv: ['electron.exe', `--lauda-profile-dir=${profileB}`, '--run-scheduled-queue=sched-1'],
    currentProfileDir: profileA,
    activeScheduleId: 'sched-1',
    startupFailure: null,
  }), false);
  assert.equal(shouldTriggerScheduleOnSecondInstance({
    argv: ['electron.exe', '--run-scheduled-queue=sched-1'],
    currentProfileDir: profileA,
    activeScheduleId: 'sched-1',
    startupFailure: null,
    additionalData: { profileDir: profileB },
  }), false);
});

test('GI-10: schemas completos, limites de tamanho, migração v1->v2 e fuzzing de contratos IPC', () => {
  const base = { input_path: path.resolve('a.wav'), output_dir: path.resolve('out') };

  // Fuzzing determinístico em JobOptions: chaves desconhecidas, tipos errados, controle, limites e tamanhos.
  const invalidOptionPatches = [
    { campo_desconhecido: 1 },
    { model: '' },
    { model: 'modelo-inexistente' },
    { diarize_backend: 'whisperx' },
    { ollama_model: 'qwen3 8b' },
    { ollama_model: '' },
    { ollama_fallback_model: 'bad model' },
    { ollama_host: 'not-a-url' },
    { ollama_host: 'http://user:pass@127.0.0.1:11434' },
    { ollama_host: 'http://127.0.0.1:11434/?q=1' },
    { ollama_num_ctx: 256 },
    { asr_chunk_seconds: 15 },
    { min_speakers: 4, max_speakers: 2 },
    { force_num_speakers: 'sim' },
    { limits: { cpu_percent: 5, ram_percent: 50, gpu_percent: 0, vram_percent: 50 } },
    { limits: { cpu_percent: 50.5, ram_percent: 50, gpu_percent: 0, vram_percent: 50 } },
    { limits: { cpu_percent: 50 } },
    { limits: { cpu_percent: 50, ram_percent: 50, gpu_percent: 0, vram_percent: 50, extra: 1 } },
    { input_path: `${path.resolve('a.wav')}\n` },
    { input_path: `${path.resolve('a.wav')}\0` },
    { initial_prompt: 'x'.repeat(8193) },
    { initial_prompt: 'a'.repeat(500_001) },
  ];
  for (const patch of invalidOptionPatches) {
    assert.throws(() => parseOptions({ ...base, ...patch }), `Esperada recusa para ${JSON.stringify(Object.keys(patch))}`);
  }
  for (const weird of [null, undefined, [], 42, 'string', true]) {
    assert.throws(() => parseOptions(weird));
    assert.throws(() => parsePreferences(weird));
    if (!Array.isArray(weird)) assert.throws(() => parseStore(weird));
    assert.throws(() => parseEvent(weird));
    assert.throws(() => parseTaskEvent(weird));
  }
  assert.deepEqual(parseStore([]), []);

  // Preferências: IPC recusa chave desconhecida e open_folder não booleano; leitura de disco aceita job/gpu_bench legados.
  assert.throws(() => parsePreferences({ extra: true }));
  assert.throws(() => parsePreferences({ open_folder: 'false' }));
  assert.throws(() => parsePreferences({ theme: 'auto', ollama_model: 'x'.repeat(500_001) }));
  assert.throws(() => parsePreferences({ job: 'not-an-object' }, { allowLegacyDiskKeys: true }));
  assert.throws(() => parsePreferences({ job: {} }, { allowLegacyDiskKeys: false }));
  const diskPrefs = parsePreferences({ theme: 'escuro', open_folder: true, job: { srt: true }, gpu_bench: { 'gpu|small': {} } }, { allowLegacyDiskKeys: true });
  assert.equal(diskPrefs.open_folder, true);
  assert.deepEqual(diskPrefs.job, { srt: true });

  // Migração explícita de array v1 -> QueueStore v2, e recusa de versões/chaves/agendamentos inválidos.
  const v1Item = {
    id: 'item-1',
    name: 'a.wav',
    options: base,
    status: 'pending',
    stage: 'probe',
    fraction: 0,
    message: 'Na fila',
  };
  const migrated = migrateStore([v1Item]);
  assert.equal(migrated.migrated, true);
  assert.deepEqual(migrated.store, { version: 2, items: [v1Item], paused: false, schedule: null });
  assert.equal(Array.isArray(parseStore([v1Item])), true);

  for (const badStore of [
    { version: 1, items: [], paused: false, schedule: null },
    { version: 3, items: [], paused: false, schedule: null },
    { version: '2', items: [], paused: false, schedule: null },
    { version: 2, items: [], paused: false, schedule: null, extra: 1 },
    { version: 2, items: [{ ...v1Item, id: '' }], paused: false, schedule: null },
    { version: 2, items: [v1Item, v1Item], paused: false, schedule: null },
    { version: 2, items: [{ ...v1Item, name: 'a\nb' }], paused: false, schedule: null },
    { version: 2, items: [{ ...v1Item, outputs: Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`k${i}`, 'v'])) }], paused: false, schedule: null },
    { version: 2, items: [], paused: false, schedule: { id: '', startsAt: new Date(Date.now() + 60000).toISOString(), launchWhenClosed: false, wakeComputer: false } },
    { version: 2, items: [], paused: false, schedule: { id: 's1', startsAt: new Date(Date.now() + 60000).toISOString(), launchWhenClosed: true, wakeComputer: false, taskName: 'bad\ntask' } },
  ]) {
    assert.throws(() => migrateStore(badStore));
  }
  assert.throws(() => new JobQueue(() => ({ control() {}, done: new Promise(() => {}) }), () => {}, { version: 3, items: [] }));

  // Eventos do worker, eventos de manutenção e respostas de info.
  assert.deepEqual(parseEvent({ t: 'state', kind: 'pausado', message: 'ok' }), { t: 'state', kind: 'pausado', message: 'ok' });
  for (const kind of ['cancelado_local','retoma_falhou','travou','reiniciando','desistiu']) assert.doesNotThrow(() => parseEvent({ t: 'state', kind, message: 'ok' }));
  assert.doesNotThrow(() => parseEvent({ t: 'outputs', result: { 'data.json': path.resolve('a.data.json') } }));
  for (const badEvent of [
    { t: 'state', kind: 'desconhecido' },
    { t: 'progress', stage: '' },
    { t: 'done' },
    { t: 'done', result: { a: 123 } },
    { t: 'outputs', result: { a: 123 } },
    { t: 'outputs' },
    { t: 'progress', extra: 1 },
  ]) {
    assert.throws(() => parseEvent(badEvent));
  }
  assert.deepEqual(parseTaskEvent({ t: 'task-progress', fraction: null, message: 'Lendo' }), { t: 'task-progress', fraction: null, message: 'Lendo' });
  assert.deepEqual(parseTaskEvent({ t: 'task-done', result: { ok: true, made: 1 } }), { t: 'task-done', result: { ok: true, made: 1 } });
  assert.throws(() => parseTaskEvent({ t: 'task-done', result: { ok: 'yes' } }));
  assert.throws(() => parseTaskEvent({ t: 'task-progress', fraction: 1.2 }));
  assert.throws(() => parseInfoResult('models', { models: 'bad', available: true }));
  assert.throws(() => parseInfoResult('hardware', { cpu_count: '4' }));
  const check = { item: 'Python', required: true, ok: true, path: '/python', version: '3.12' };
  assert.doesNotThrow(() => parseInfoResult('hardware', { cpu_count: 4, environment: { ready: true, checks: [check] } }));
  for (const environment of [{ ready: 'yes', checks: [] }, { ready: true, checks: null }, { ready: true, checks: [{ ...check, ok: 'yes' }] }, { ready: true, checks: [{ ...check, reason: {} }] }, { ready: true, checks: [{ ...check, free_bytes: -1 }] }]) {
    assert.throws(() => parseInfoResult('hardware', { cpu_count: 4, environment }));
  }
  assert.throws(() => parseInfoResult('models', { models: [], available: true, diagnosis: { endpoint: { host: 'http://localhost', local: true, scope: 'loopback' }, available: true, models: [], loaded: ['bad'] } }));

  // Contratos completos das 5 ações de manutenção (run-task) + limites/tipos.
  const dirA = path.resolve('dir-a');
  const dirB = path.resolve('dir-b');
  assert.deepEqual(parseTaskPayload('backfill', { output_dir: dirA, formats: ['srt', 'vtt'], density: 'curta' }), { action: 'backfill', payload: { output_dir: dirA, formats: ['srt', 'vtt'], density: 'curta' } });
  assert.equal(parseTaskPayload('benchmark', { options: base }).action, 'benchmark');
  assert.deepEqual(parseTaskPayload('pull-model', { model: ' qwen3:8b ', options: { ollama_think: 'off' } }), { action: 'pull-model', payload: { model: 'qwen3:8b', options: { ollama_think: 'off' } } });
  assert.equal(parseTaskPayload('plan-migration', { old_root: dirA, new_root: dirB, media_dirs: [dirA], auto_title: false, move_original: false }).action, 'plan-migration');
  assert.deepEqual(parseTaskPayload('apply-migration', { planToken: 'tok-123' }), { action: 'apply-migration', payload: { planToken: 'tok-123' } });

  for (const [action, badPayload] of [
    ['unknown-action', {}],
    ['backfill', null],
    ['backfill', { output_dir: 'relativo' }],
    ['backfill', { output_dir: dirA, formats: [] }],
    ['backfill', { output_dir: dirA, formats: ['mp3'] }],
    ['backfill', { output_dir: dirA, density: 'gigante' }],
    ['backfill', { output_dir: dirA, extra: 1 }],
    ['benchmark', { options: { output_dir: dirA } }],
    ['pull-model', { model: '' }],
    ['pull-model', { model: 'qwen 3' }],
    ['pull-model', { model: 'qwen3:8b', options: { ollama_timeout: -1 } }],
    ['plan-migration', { old_root: dirA, new_root: dirA }],
    ['plan-migration', { old_root: dirA, new_root: dirB, media_dirs: ['rel'] }],
    ['plan-migration', { old_root: dirA, new_root: dirB, auto_title: 'true' }],
    ['apply-migration', {}],
    ['apply-migration', { planToken: '' }],
    ['apply-migration', { planToken: 'tok', extra: 1 }],
    ['backfill', JSON.parse(`{"output_dir":${JSON.stringify(dirA)},"__proto__":{}}`)],
  ]) {
    assert.throws(() => parseTaskPayload(action, badPayload), `Esperada recusa para task ${String(action)}`);
  }

  // Demais validadores IPC (caminhos, filtros, booleano, ID, reorder, copy-text, schedule request).
  assert.throws(() => parseAbsolutePath('relativo.wav', 'input_path'));
  assert.throws(() => parseAbsolutePath(`${dirA}\r`, 'input_path'));
  assert.throws(() => parseMediaPaths('not-array'));
  assert.throws(() => parseMediaPaths(['relativo.mp4']));
  assert.throws(() => parseDialogFilters([{ name: 'Video', extensions: ['mp4;rm'] }]));
  assert.deepEqual(parseDialogFilters([{ name: 'Áudio', extensions: ['wav', '*'] }]), [{ name: 'Áudio', extensions: ['wav', '*'] }]);
  assert.throws(() => parseBoolean('false', 'paused'));
  assert.throws(() => parseJobId(''));
  assert.throws(() => parseJobId('id\nid'));
  assert.throws(() => parseReorderIds([123]));
  assert.throws(() => parseCopyText(123));
  assert.throws(() => parseCopyText('a'.repeat(10_000_001)));
  assert.throws(() => parseScheduleRequest({ startsAt: new Date(Date.now() + 60000).toISOString(), launchWhenClosed: false, wakeComputer: false, extra: 1 }));
});
