import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

async function freePort() {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

async function isPortOpen(port) {
  return await new Promise(resolve => {
    const sock = net.createConnection({ host: '127.0.0.1', port });
    sock.setTimeout(250);
    sock.once('connect', () => { sock.destroy(); resolve(true); });
    sock.once('error', () => { sock.destroy(); resolve(false); });
    sock.once('timeout', () => { sock.destroy(); resolve(false); });
  });
}

async function waitPortClosed(port, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await isPortOpen(port))) return true;
    await new Promise(r => setTimeout(r, 100));
  }
  return !(await isPortOpen(port));
}

function writeFakeOllamaShim(binDir, python, stateFile) {
  fs.mkdirSync(binDir, { recursive: true });
  const script = path.join(binDir, 'fake_ollama_serve.py');
  fs.writeFileSync(script, `
import json
import os
import signal
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

state_path = Path(os.environ["LAUDA_TEST_OLLAMA_STATE"])
installed = [{"name": "qwen3:0.6b", "size": 500_000_000, "details": {}}]
calls = []

def flush_state():
    state_path.write_text(json.dumps({"pid": os.getpid(), "calls": calls}), encoding="utf-8")

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass
    def send_json(self, payload, code=200):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)
    def do_GET(self):
        calls.append(["GET", self.path])
        flush_state()
        if self.path == "/api/version":
            self.send_json({"version": "0.9.0-test"})
        elif self.path == "/api/tags":
            self.send_json({"models": installed})
        elif self.path == "/api/ps":
            self.send_json({"models": []})
        else:
            self.send_json({}, 404)
    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
        calls.append(["POST", self.path, body.get("model"), body.get("keep_alive")])
        flush_state()
        if self.path == "/api/chat":
            q = body.get("messages", [{}])[-1].get("content", "")
            if "prazo" in q.lower():
                self.send_json({"message": {"content": "O prazo combinado é sexta-feira [00:12]."}})
            else:
                self.send_json({"message": {"content": "Ana assume o orçamento na sexta [00:12]."}})
        else:
            self.send_json({}, 404)

if __name__ == "__main__":
    parsed = urlparse(os.environ["OLLAMA_HOST"])
    server = ThreadingHTTPServer((parsed.hostname, parsed.port), Handler)
    flush_state()
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_a: stop.set())
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        while not stop.is_set():
            stop.wait(0.2)
    finally:
        server.shutdown()
        server.server_close()
`.trimStart(), 'utf8');

  if (process.platform === 'win32') {
    const csPath = path.join(binDir, 'OllamaShim.cs');
    const exePath = path.join(binDir, 'ollama.exe');
    fs.writeFileSync(csPath, `
using System;
using System.Diagnostics;
class Shim {
  static int Main(string[] args) {
    var p = new ProcessStartInfo(${JSON.stringify(python)}, ${JSON.stringify(script)});
    p.UseShellExecute = false;
    p.CreateNoWindow = true;
    using (var child = Process.Start(p)) {
      child.WaitForExit();
      return child.ExitCode;
    }
  }
}
`.trimStart(), 'utf8');
    const csc = path.join(process.env.SYSTEMROOT || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
    execFileSync(csc, ['/nologo', '/target:exe', `/out:${exePath}`, csPath], { windowsHide: true });
    return exePath;
  }
  const shPath = path.join(binDir, 'ollama');
  fs.writeFileSync(shPath, `#!/usr/bin/env sh\nexec ${JSON.stringify(python)} ${JSON.stringify(script)} "$@"\n`, 'utf8');
  fs.chmodSync(shPath, 0o755);
  return shPath;
}

function seedOllamaManifest(modelsRoot, model = 'qwen3:0.6b') {
  const [name, tag = 'latest'] = model.split(':');
  const manifestPath = path.join(modelsRoot, 'manifests', 'registry.ollama.ai', 'library', name, tag);
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify({
    config: { size: 1024 },
    layers: [{ size: 500_000_000 }],
  }), 'utf8');
}

export async function checkRun70({ temporary, launch, connect, terminateTree, until, python, userData }) {
  const ffmpeg = execFileSync(python, ['-c', 'from lauda.ffmpeg_tools import resolve_tools; print(resolve_tools().ffmpeg)'], { encoding: 'utf8', windowsHide: true }).trim();
  const profile = path.join(temporary, 'profile-run70');
  const output = path.join(temporary, 'out-run70');
  const binDir = path.join(temporary, 'bin-run70');
  const ollamaModelsDir = path.join(temporary, 'ollama-models-run70');
  const emptyOllamaModelsDir = path.join(temporary, 'ollama-models-empty-run70');
  const stateFile = path.join(temporary, 'ollama-state-run70.json');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(output, { recursive: true });
  fs.mkdirSync(emptyOllamaModelsDir, { recursive: true });

  const media = path.join(temporary, 'run70.wav');
  execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=22', media], { windowsHide: true });

  writeFakeOllamaShim(binDir, python, stateFile);
  seedOllamaManifest(ollamaModelsDir, 'qwen3:0.6b');

  const port = await freePort();
  const endpoint = `http://127.0.0.1:${port}`;
  assert.equal(await isPortOpen(port), false);

  fs.writeFileSync(path.join(profile, 'ui.json'), JSON.stringify({
    ui_mode: 'simple',
    options: { output_dir: output, ollama_device: 'cpu', ollama_timeout: 10 },
  }));

  const jobFolder = path.join(output, 'Reuniao_70');
  const laudaDir = path.join(jobFolder, '.lauda');
  fs.mkdirSync(laudaDir, { recursive: true });
  const dataPath = path.join(laudaDir, 'Reuniao_70.data.json');
  const txtPath = path.join(jobFolder, 'Reuniao_70.transcript.txt');
  const reportPath = path.join(jobFolder, 'Reuniao_70.report.txt');
  fs.writeFileSync(txtPath, 'Ana: Abertura.\nAna: Ana entrega o orçamento na sexta.');
  fs.writeFileSync(reportPath, 'Laudo');
  const originalData = JSON.stringify({
    schema_version: 1,
    subject: 'Reunião 70',
    source: { name: 'run70.wav', path: media, size_bytes: fs.statSync(media).size, sha256: 'd'.repeat(64), modified_at: '2026-12-21T10:00:00-03:00', duration_seconds: 22 },
    processing: { model: 'tiny', device: 'cpu', effective_options: { output_dir: output } },
    language: { code: 'pt', probability: 1 },
    text: 'Abertura. Ana entrega o orçamento na sexta.',
    segments: [
      { id: 0, start: 1, end: 5, speaker: 'Ana', text: 'Abertura.' },
      { id: 1, start: 12, end: 18, speaker: 'Ana', text: 'Ana entrega o orçamento na sexta.' },
    ],
    outputs: { 'data.json': dataPath, 'transcript.txt': txtPath, 'report.txt': reportPath },
  });
  fs.writeFileSync(dataPath, originalData);
  const originalBytes = fs.readFileSync(dataPath);

  const envWithShim = {
    PATH: `${binDir}${path.delimiter}${process.env.PATH || ''}`,
    OLLAMA_HOST: endpoint,
    OLLAMA_MODELS: ollamaModelsDir,
    LAUDA_TEST_OLLAMA_STATE: stateFile,
  };

  const panel = `document.querySelector('aside[aria-label="Pergunte à Transcrição"]')`;
  const clickPanelBtn = (ui, label) => ui(`(() => { const button = [...${panel}.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)}); if (!button || button.disabled) throw new Error('Botão ausente/desabilitado: ' + ${JSON.stringify(label)}); button.click(); })()`);

  // 1) Sessão 1: Modo Simples com Ollama inicialmente fechado; ciclo automático abre e fecha Ollama.
  let child = launch(profile, [], envWithShim);
  try {
    let ui = await connect(profile, child);
    const wait = (expr, label) => until(() => ui(expr), `RUN-70 ${label}`);

    await ui(`[...document.querySelectorAll('aside nav button')].find(b => b.textContent.trim() === 'Resultados').click()`);
    await wait(`Boolean(${panel})`, 'painel em Resultados');
    await clickPanelBtn(ui, 'Perguntar sobre este trabalho');

    // Modo Simples: seletor amigável (<select>), sem Endpoint/servidor e com modelo auto-selecionado.
    await wait(`Boolean(${panel}.querySelector('select[aria-label="Modelo para perguntas"]'))`, 'select no Modo Simples');
    await wait(`${panel}.querySelector('select[aria-label="Modelo para perguntas"]').value === 'qwen3:0.6b'`, 'modelo instalado selecionado');
    const simpleText = await ui(`${panel}.innerText`);
    assert.doesNotMatch(simpleText, /Endpoint:|http:\/\/127\.0\.0\.1|\bservidor\b/i);
    assert.match(simpleText, /O Ollama será aberto automaticamente/);

    // Primeira pergunta aciona ciclo automático do Ollama e persiste em .lauda/Reuniao_70.ask.json.
    await clickPanelBtn(ui, 'Tarefas por pessoa');
    await wait(`${panel}.querySelectorAll('ol > li').length === 1`, 'primeira resposta salva');
    assert.equal(await waitPortClosed(port), true, 'Ollama deve fechar após concluir ask-transcript');
    assert.ok(fs.existsSync(stateFile), 'shim Ollama deve ter sido iniciado automaticamente');
    const askFile = path.join(laudaDir, 'Reuniao_70.ask.json');
    assert.ok(fs.existsSync(askFile), 'arquivo .ask.json deve existir em .lauda/');

    // Segunda pergunta livre e citação clicável no player.
    await ui(`(() => { const input = ${panel}.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Qual é o prazo?'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await clickPanelBtn(ui, 'Perguntar');
    await wait(`${panel}.querySelectorAll('ol > li').length === 2`, 'segunda resposta salva');
    assert.equal(await waitPortClosed(port), true, 'Ollama deve fechar após segunda pergunta');

    const turnText = await ui(`${panel}.querySelector('ol').innerText`);
    assert.doesNotMatch(turnText, /127\.0\.0\.1/);
    await ui(`${panel}.querySelector('button[aria-label="Ir para [00:12]"]').click()`);
    await wait(`Boolean(document.querySelector('[data-segment-index="1"][aria-current="true"]'))`, 'seek pelo timestamp [00:12]');

    // Arquivo .ask.json não aparece como artefato em Arquivos e Vídeo.
    await ui(`[...document.querySelectorAll('[role="tab"]')].find(b => b.textContent === 'Arquivos e Vídeo').click()`);
    await wait(`Boolean(document.querySelector('[role="tabpanel"]:not([hidden]) ul'))`, 'aba Arquivos e Vídeo');
    const filesText = await ui(`document.querySelector('[role="tabpanel"]:not([hidden])').innerText`);
    assert.doesNotMatch(filesText, /\.ask\.json/);

    // Troca de página (Novo trabalho -> Resultados) preserva conversa.
    await ui(`[...document.querySelectorAll('aside nav button')].find(b => b.textContent.trim() === 'Novo trabalho').click()`);
    await wait(`document.title.includes('Novo trabalho')`, 'ir para Novo trabalho');
    await ui(`[...document.querySelectorAll('aside nav button')].find(b => b.textContent.trim() === 'Resultados').click()`);
    await wait(`Boolean(${panel})`, 'voltar para Resultados');
    await clickPanelBtn(ui, 'Perguntar sobre este trabalho');
    await wait(`${panel}.querySelectorAll('ol > li').length === 2`, 'conversa preservada após troca de página');

    await terminateTree(child);
    await until(() => child.exitCode !== null, 'RUN-70 encerrar sessão 1');
    child = null;

    // 2) Sessão 2 (reinício do aplicativo): conversa continua persistida, Modo Avançado exibe destino e Limpar conversa apaga o arquivo.
    fs.rmSync(path.join(userData(profile), 'DevToolsActivePort'), { force: true });
    child = launch(profile, [], envWithShim);
    ui = await connect(profile, child);
    const wait2 = (expr, label) => until(() => ui(expr), `RUN-70-s2 ${label}`);
    await ui(`[...document.querySelectorAll('aside nav button')].find(b => b.textContent.trim() === 'Resultados').click()`);
    await wait2(`Boolean(${panel})`, 'painel na sessão 2');
    await wait2(`${panel}.innerText.includes('2 perguntas salvas')`, 'badge de perguntas salvas');
    await clickPanelBtn(ui, 'Perguntar sobre este trabalho');
    await wait2(`${panel}.querySelectorAll('ol > li').length === 2`, 'conversa restaurada após reinício');
    await ui(`${panel}.querySelector('button[aria-label="Ir para [00:12]"]').click()`);
    await wait2(`Boolean(document.querySelector('[data-segment-index="1"][aria-current="true"]'))`, 'seek após reinício');

    // Troca para Modo Avançado pela UI mantém input livre e exibição do endpoint efetivo.
    const setUiMode = async value => {
      await ui(`(() => { const el = document.querySelector('header select[aria-label="Modo de visualização"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await wait2(`document.querySelector('header select[aria-label="Modo de visualização"]')?.value === ${JSON.stringify(value)} && !document.querySelector('header select[aria-label="Modo de visualização"]').disabled`, `modo ${value}`);
    };
    await setUiMode('advanced');
    await wait2(`Boolean(${panel}.querySelector('input[aria-label="Modelo para perguntas"]'))`, 'input no Modo Avançado');
    await wait2(`${panel}.innerText.includes(${JSON.stringify(endpoint)})`, 'endpoint no Modo Avançado');

    // Volta ao Modo Simples e limpa explicitamente a conversa.
    await setUiMode('simple');
    await wait2(`Boolean(${panel}.querySelector('select[aria-label="Modelo para perguntas"]'))`, 'retorno ao Modo Simples');
    await clickPanelBtn(ui, 'Limpar conversa');
    await wait2(`document.activeElement?.textContent === 'Cancelar' && Boolean(${panel}.querySelector('dialog[open]'))`, 'confirmação com foco em Cancelar');
    assert.ok(fs.existsSync(askFile), 'a conversa só é apagada depois da confirmação');
    await clickPanelBtn(ui, 'Apagar conversa');
    await wait2(`${panel}.querySelectorAll('ol > li').length === 0`, 'conversa limpa na UI');
    assert.equal(fs.existsSync(askFile), false, 'arquivo .ask.json deve ser removido após Limpar conversa');

    await terminateTree(child);
    await until(() => child.exitCode !== null, 'RUN-70 encerrar sessão 2');
    child = null;

    // 3) Sessão 3: sem modelos instalados no Modo Simples exibe aviso simples e conversa segue vazia.
    fs.rmSync(path.join(userData(profile), 'DevToolsActivePort'), { force: true });
    child = launch(profile, [], { ...envWithShim, OLLAMA_MODELS: emptyOllamaModelsDir });
    ui = await connect(profile, child);
    const wait3 = (expr, label) => until(() => ui(expr), `RUN-70-s3 ${label}`);
    await ui(`[...document.querySelectorAll('aside nav button')].find(b => b.textContent.trim() === 'Resultados').click()`);
    await wait3(`Boolean(${panel})`, 'painel na sessão 3');
    await clickPanelBtn(ui, 'Perguntar sobre este trabalho');
    await wait3(`${panel}.innerText.includes('Nenhum modelo de texto está instalado no Ollama')`, 'aviso sem modelo instalado');
    assert.equal(await ui(`${panel}.querySelectorAll('ol > li').length`), 0);
    assert.doesNotMatch(await ui(`${panel}.innerText`), /Endpoint:|http:\/\/127\.0\.0\.1|\bservidor\b/i);

    assert.deepEqual(fs.readFileSync(dataPath), originalBytes, '.data.json canônico deve permanecer intacto');
    return {
      status: 'aprovado',
      simpleModeNoJargon: true,
      autoStartAndStopOllama: true,
      persistedAcrossPageSwitchAndRestart: true,
      clearRemovesFile: true,
      missingModelFriendlyNotice: true,
      artifactsExcluded: true,
    };
  } finally {
    if (child) await terminateTree(child);
  }
}
