import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { terminateTree } from '../dist/electron/process-tree.js';

// The watchdog runs outside the scenarios, so a blocked synchronous call or
// an unresolved CDP connection cannot prevent process and fixture cleanup.
export async function runDesktopHarness(command, args, { cwd, env = process.env, timeoutMs = 120000, signal } = {}) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-smoke-'));
  let child, timer, abort;
  let stdout = '', stderr = '';
  const groups = new Set();
  const winProfiles = new Map();
  try {
    if (signal?.aborted) throw new Error('Harness interrompido.');
    child = spawn(command, args, {
      cwd,
      env: { ...env, LAUDA_SMOKE_ROOT: temporary, LAUDA_SMOKE_DEADLINE_MS: String(Math.max(5000, timeoutMs - 15000)) },
      windowsHide: true,
      detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    child.on('message', message => {
      if (message?.type === 'win-profile' && typeof message.hash === 'string' && /^[a-f0-9]{12,24}$/i.test(message.hash) && typeof message.profile === 'string') {
        winProfiles.set(message.hash.toLowerCase(), message.profile);
        return;
      }
      if (!Number.isSafeInteger(message?.pid) || message.pid <= 0) return;
      if (message.type === 'group-start') groups.add(message.pid);
      if (message.type === 'group-exit') groups.delete(message.pid);
    });
    child.stdout.on('data', chunk => { stdout = (stdout + chunk).slice(-64000); });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-64000); });
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, exitSignal) => code === 0 ? resolve() : reject(new Error(`Cenários encerrados com ${exitSignal || code}.`)));
      timer = setTimeout(() => reject(new Error(`Timeout de ${timeoutMs}ms do harness Electron/Python.`)), timeoutMs);
      abort = () => reject(new Error('Harness interrompido.'));
      signal?.addEventListener('abort', abort, { once: true });
    });
  } catch (error) {
    throw new Error([error.message, stderr.trim(), stdout.trim()].filter(Boolean).join('\n'), { cause: error });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    const cleanupErrors = [];
    // Electron starts a separate process group on POSIX. It must be reclaimed
    // explicitly if the scenario was stuck before reaching its own finally.
    for (const pid of groups) {
      if (process.platform === 'win32') {
        try { await promisify(execFile)('taskkill', ['/F', '/T', '/PID', String(pid)], { windowsHide: true, timeout: 15000 }); }
        catch (error) {
          // taskkill returns nonzero when the process already exited.
          try { process.kill(pid, 0); }
          catch (probe) { if (probe.code === 'ESRCH') continue; }
          cleanupErrors.push(`Falha ao encerrar a árvore ${pid}: ${error.message}`);
        }
      } else {
        try { process.kill(-pid, 'SIGKILL'); }
        catch (error) { if (error.code !== 'ESRCH') cleanupErrors.push(error.message); }
      }
    }
    if (child) {
      await terminateTree(child);
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        cleanupErrors.push(`Falha ao encerrar o processo ${child.pid}.`);
      }
    }
    if (process.platform === 'win32' && winProfiles.size > 0) {
      const schtasks = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'schtasks.exe');
      let csvOut = '';
      try { csvOut = execFileSync(schtasks, ['/Query', '/FO', 'CSV', '/NH'], { windowsHide: true, encoding: 'utf8' }); } catch { /* noop */ }
      for (const [hash, profilePath] of winProfiles) {
        const ps = [
          "$ErrorActionPreference='SilentlyContinue'",
          "Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Contains($env:LAUDA_PROBE_PROFILE) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }",
        ].join('; ');
        try {
          execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
            env: { ...process.env, LAUDA_PROBE_PROFILE: path.resolve(profilePath) },
            windowsHide: true, stdio: 'ignore',
          });
        } catch { /* noop */ }
        const matcher = new RegExp(`LaudaLocal-Queue-${hash.slice(0, 12)}-[a-f0-9-]{36}`, 'gi');
        for (const task of [...new Set(csvOut.match(matcher) || [])]) {
          try { execFileSync(schtasks, ['/Delete', '/TN', task, '/F'], { windowsHide: true, stdio: 'ignore' }); }
          catch (err) { cleanupErrors.push(`Falha ao remover tarefa ${task}: ${err.message}`); }
        }
        if (process.env.APPDATA) {
          const realAppDataProfile = path.join(process.env.APPDATA, 'lauda-profiles', hash);
          for (let attempt = 0; attempt < 10; attempt++) {
            try { fs.rmSync(realAppDataProfile, { recursive: true, force: true }); break; } catch { await new Promise(resolve => setTimeout(resolve, 100)); }
          }
        }
      }
    }
    if (cleanupErrors.length) throw new Error(`${cleanupErrors.join('\n')} Fixtures preservadas em ${temporary}.`);
    const resolved = path.resolve(temporary);
    if (path.dirname(resolved) !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith('lauda-smoke-')) {
      throw new Error('Diretório de limpeza inesperado.');
    }
    for (let attempt = 0; ; attempt++) {
      try { fs.rmSync(resolved, { recursive: true, force: true }); break; }
      catch (error) {
        if (attempt === 19) throw new Error(`Falha na limpeza de ${resolved}: ${error.message}`, { cause: error });
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
  }
  return stdout.trim();
}
