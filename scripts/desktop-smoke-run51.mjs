import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:net';
import { execFileSync } from 'node:child_process';

export async function checkRun51({ temporary, launch, connect, terminateTree, python }) {
  const folder = path.join(temporary, 'run51');
  const profile = path.join(folder, 'profile');
  const localAppData = path.join(folder, 'local-app-data');
  const binaryFolder = path.join(localAppData, 'Programs', 'Ollama');
  const statePath = path.join(folder, 'daemon.json');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(binaryFolder, { recursive: true });
  const probe = createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const host = `http://127.0.0.1:${probe.address().port}`;
  await new Promise(resolve => probe.close(resolve));
  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({ options: { ollama_host: host }, ollama_model: 'qwen3:0.6b' }));
  const safePath = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32') : folder;
  const tools = JSON.parse(execFileSync(python, ['-c', 'import json; from lauda.ffmpeg_tools import resolve_tools; t=resolve_tools(); print(json.dumps({"ffmpeg":str(t.ffmpeg),"ffprobe":str(t.ffprobe)}))'], { windowsHide: true, encoding: 'utf8' }));
  const child = launch(profile, [], {
    LOCALAPPDATA: localAppData, ProgramFiles: path.join(folder, 'program-files'),
    PATH: safePath, Path: safePath, OLLAMA_HOST: host,
    HTTP_PROXY: '', HTTPS_PROXY: '', ALL_PROXY: '', NO_PROXY: '*',
    LAUDA_RUN51_STATE: statePath,
    LAUDA_FFMPEG: tools.ffmpeg, LAUDA_FFPROBE: tools.ffprobe,
  });
  let daemonPid;
  function stopDaemon() {
    if (!daemonPid) return;
    if (process.platform === 'win32') {
      execFileSync(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/F', '/T', '/PID', String(daemonPid)], { windowsHide: true });
    } else { try { process.kill(-daemonPid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; } }
    process.send?.({ type: 'group-exit', pid: daemonPid });
    daemonPid = null;
  }
  const deadline = Date.now() + 180000;
  async function until(fn, label) {
    while (Date.now() < deadline) { const result = await fn(); if (result) return result; await new Promise(resolve => setTimeout(resolve, 100)); }
    throw new Error(`RUN-51 timeout: ${label}`);
  }
  try {
    const ui = await connect(profile, child);
    const visiblePanel = `document.querySelector('[role="tabpanel"]:not([hidden])')`;
    const click = (label, selector = 'button') => ui(`(() => { const b = [...${visiblePanel}.querySelectorAll(${JSON.stringify(selector)})].find(e => e.textContent.trim() === ${JSON.stringify(label)}); if (!b || b.disabled) throw new Error('Controle ausente/desabilitado: ' + ${JSON.stringify(label)}); b.click(); })()`);
    const tab = label => ui(`[...document.querySelectorAll('[role="tablist"][aria-label="Configurações"] button')].find(b => b.textContent === ${JSON.stringify(label)}).click()`);
    const state = () => ui('window.laudaAPI.listOllamaModels()');
    const noRawMainError = async () => assert.equal(await ui(`${visiblePanel}.innerText.includes('WinError 10061')`), false);
    await ui(`[...document.querySelectorAll('aside nav button')].find(b => b.textContent.trim() === 'Configurações').click()`);
    await tab('Modelos e Downloads');
    await until(() => ui(`${visiblePanel}.innerText.includes('não foi encontrado neste computador')`), 'not_installed no catálogo');
    assert.equal((await state()).diagnosis.status_code, 'not_installed');
    await noRawMainError();
    assert.equal(await ui(`${visiblePanel}.querySelector('button[aria-label="Baixar Ollama qwen3:0.6b"]').disabled`), true);
    await tab('Resumo e IA (Ollama)');
    await until(() => ui(`${visiblePanel}.innerText.includes('não foi encontrado neste computador')`), 'not_installed na aba Resumo');
    assert.equal(await ui(`[...${visiblePanel}.querySelectorAll('button')].find(b => b.textContent === 'Baixar modelo').disabled`), true);
    assert.equal(await ui(`[...${visiblePanel}.querySelectorAll('button')].some(b => b.textContent === 'Iniciar Ollama agora')`), false);

    // Install only an isolated fixture binary; production discovery and spawn remain real.
    const fixture = path.join(process.cwd(), 'tests', 'fixtures', 'ollama_service.py');
    if (process.platform === 'win32') {
      const source = path.join(folder, 'OllamaFixture.cs');
      fs.writeFileSync(source, `using System; using System.Diagnostics;
class Fixture { static int Main() {
var p = new ProcessStartInfo(${JSON.stringify(python)}, ${JSON.stringify('"' + fixture + '"')});
p.UseShellExecute = false; p.CreateNoWindow = true;
p.EnvironmentVariables["LAUDA_RUN51_ROOT_PID"] = Process.GetCurrentProcess().Id.ToString();
using (var child = Process.Start(p)) { child.WaitForExit(); return child.ExitCode; }
} }`);
      const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
      execFileSync(compiler, ['/nologo', '/target:exe', `/out:${path.join(binaryFolder, 'ollama.exe')}`, source], { windowsHide: true, timeout: 30000 });
    } else {
      // PATH fixture discovery avoids any globally installed Ollama on POSIX.
      const executable = path.join(folder, 'ollama');
      fs.writeFileSync(executable, `#!${python}\n${fs.readFileSync(fixture, 'utf8')}`);
      fs.chmodSync(executable, 0o755);
    }
    await click('Verificar novamente');
    await until(() => ui(`${visiblePanel}.innerText.includes('serviço local não está rodando')`), 'service_stopped');
    assert.equal((await state()).diagnosis.status_code, 'service_stopped');
    await noRawMainError();
    await click('Iniciar Ollama agora');
    await until(() => fs.existsSync(statePath), 'daemon iniciado por tarefa IPC');
    const daemon = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    daemonPid = daemon.root_pid;
    process.send?.({ type: 'group-start', pid: daemonPid });
    assert.equal(daemon.host, host);
    await until(() => ui(`${visiblePanel}.innerText.includes('Ollama disponível.') && ![...${visiblePanel}.querySelectorAll('button')].find(b => b.textContent === 'Baixar modelo').disabled`), 'ready após start e botão manual habilitado');
    assert.equal((await state()).diagnosis.status_code, 'ready');
    await tab('Modelos e Downloads');
    await until(() => ui(`${visiblePanel}.querySelector('button[aria-label="Baixar Ollama qwen3:0.6b"]')?.disabled === false`), 'catálogo habilitado automaticamente');
    stopDaemon();
    fs.unlinkSync(statePath);
    await click('Verificar novamente');
    await until(() => ui(`${visiblePanel}.innerText.includes('serviço local não está rodando')`), 'service_stopped no catálogo');
    await click('Iniciar Ollama agora');
    await until(() => fs.existsSync(statePath), 'start também pelo catálogo');
    daemonPid = JSON.parse(fs.readFileSync(statePath, 'utf8')).root_pid;
    process.send?.({ type: 'group-start', pid: daemonPid });
    await until(() => ui(`${visiblePanel}.querySelector('button[aria-label="Baixar Ollama qwen3:0.6b"]')?.disabled === false`), 'start no catálogo atualiza botões sem verificação manual');
    await ui(`${visiblePanel}.querySelector('button[aria-label="Baixar Ollama qwen3:0.6b"]').click()`);
    await until(() => ui(`document.body.innerText.includes('pulling fixture') && Boolean(document.querySelector('progress[aria-label="Progresso da operação"]'))`), 'progresso visível');
    await until(() => ui(`Boolean(${visiblePanel}.querySelector('button[aria-label="Desinstalar Ollama qwen3:0.6b"]'))`), 'modelo baixado via API simulada');
    const beforePid = daemonPid;
    assert.equal((await ui(`window.laudaAPI.runTask('start-ollama', {})`)).ok, true);
    assert.equal(JSON.parse(fs.readFileSync(statePath, 'utf8')).root_pid, beforePid, 'não reinicia serviço ativo');
    await ui(`window.laudaAPI.savePrefs({ options: { ollama_host: 'http://lauda-run51.invalid:11434' } })`);
    await tab('Resumo e IA (Ollama)');
    await until(() => ui(`${visiblePanel}.innerText.includes('servidor Ollama externo')`), 'unreachable_external');
    assert.equal((await state()).diagnosis.status_code, 'unreachable_external');
    assert.equal(await ui(`[...${visiblePanel}.querySelectorAll('button')].some(b => b.textContent === 'Iniciar Ollama agora')`), false);
    assert.equal((await ui(`window.laudaAPI.runTask('start-ollama', {})`)).ok, false);
    await click('Editar Destino do Ollama');
    await until(() => ui(`document.activeElement?.getAttribute('placeholder') === 'http://127.0.0.1:11434'`), 'atalho foca destino');
    await ui(`window.laudaAPI.savePrefs({ options: { ollama_host: ${JSON.stringify(host)} } })`);
    await terminateTree(child);
    assert.equal((await (await fetch(host + '/api/version')).json()).version, 'run51-fixture', 'serviço confirmado sobrevive ao worker e ao app');
    return { status: 'aprovado', states: ['not_installed', 'service_stopped', 'ready', 'unreachable_external'], bothTabs: true, explicitStart: true, customPort: true, progressVisible: true, simulatedDownload: true, existingServicePreserved: true, daemonSurvivesApp: true };
  } finally {
    await terminateTree(child);
    if (!daemonPid && fs.existsSync(statePath)) daemonPid = JSON.parse(fs.readFileSync(statePath, 'utf8')).root_pid;
    stopDaemon();
  }
}
