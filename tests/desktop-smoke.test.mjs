import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runDesktopHarness } from '../scripts/desktop-smoke-runtime.mjs';

const alive = pid => {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
};

for (const mode of ['success', 'error', 'timeout', 'abort']) {
  test(`harness limpa perfil e árvore real após ${mode}`, { timeout: 20000 }, async () => {
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-harness-test-'));
    const infoPath = path.join(fixture, 'info.json');
    const controller = new AbortController();
    let info, abortTimer;
    try {
      // A detached descendant deliberately outlives the scenario on failure.
      const code = `
        const fs = require('node:fs'), path = require('node:path');
        const {spawn} = require('node:child_process');
        const root = process.env.LAUDA_SMOKE_ROOT;
        const pulse = path.join(root, 'pulse');
        fs.writeFileSync(pulse, '.');
        const leaf = spawn(process.execPath, ['-e', 'setInterval(() => require("node:fs").appendFileSync(process.argv[1], "."), 50)', pulse], {detached: process.platform !== 'win32', stdio: 'ignore', windowsHide: true});
        process.send({type: 'group-start', pid: leaf.pid});
        fs.writeFileSync(process.env.SMOKE_INFO, JSON.stringify({root, pid: leaf.pid, scenario: process.pid}));
        if (process.env.SMOKE_MODE === 'error') setTimeout(() => { throw new Error('falha intencional'); }, 100);
        else if (process.env.SMOKE_MODE === 'success') {
          leaf.kill();
          leaf.once('exit', () => { process.send({type: 'group-exit', pid: leaf.pid}); console.log('aprovado'); process.disconnect(); });
        } else if (process.env.SMOKE_MODE === 'timeout') { while (true) {} }
        else setInterval(() => {}, 1000);
      `;
      if (mode === 'abort') {
        abortTimer = setInterval(() => { if (fs.existsSync(infoPath)) controller.abort(); }, 20);
      }
      const result = runDesktopHarness(process.execPath, ['-e', code], {
        env: { ...process.env, SMOKE_INFO: infoPath, SMOKE_MODE: mode },
        timeoutMs: mode === 'timeout' ? 2000 : 10000, signal: controller.signal,
      });
      if (mode === 'success') assert.equal(await result, 'aprovado');
      else await assert.rejects(result, mode === 'timeout' ? /Timeout de 2000ms/ : mode === 'abort' ? /interrompido/ : /falha intencional/);
      info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
      assert.equal(fs.existsSync(info.root), false, 'fixtures devem ser removidas');
      // Allow the OS to reap the descendant after the tree termination returns.
      const deadline = Date.now() + 3000;
      while ((alive(info.pid) || alive(info.scenario)) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
      assert.equal(alive(info.pid), false, 'descendente não pode sobreviver');
      assert.equal(alive(info.scenario), false, 'cenário não pode sobreviver');
    } finally {
      clearInterval(abortTimer);
      if (!info && fs.existsSync(infoPath)) info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
      if (info && alive(info.pid)) { try { process.kill(info.pid, 'SIGKILL'); } catch { /* already exited */ } }
      // Only delete the exact test-owned directory returned by mkdtempSync.
      assert.equal(path.dirname(fixture), path.resolve(os.tmpdir()));
      assert.ok(path.basename(fixture).startsWith('lauda-harness-test-'));
      fs.rmSync(fixture, { recursive: true, force: true });
    }
  });
}
