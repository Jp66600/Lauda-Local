import { execFileSync, spawn, type ChildProcess } from 'node:child_process';

export interface TerminateTreeOptions {
  graceMs?: number;
  forceTimeoutMs?: number;
  settleTimeoutMs?: number;
  requestGraceful?: () => boolean | void;
}

const forcedTerminations = new WeakMap<ChildProcess, Promise<void>>();

function isAlive(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null;
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (!isAlive(child)) return Promise.resolve(true);
  if (timeoutMs <= 0) return Promise.resolve(!isAlive(child));
  return new Promise<boolean>(resolve => {
    let settled = false;
    const finish = (exited: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off('exit', onExit);
      child.off('close', onExit);
      resolve(exited);
    };
    const onExit = () => finish(true);
    const timer = setTimeout(() => finish(!isAlive(child)), timeoutMs);
    timer.unref();
    child.once('exit', onExit);
    child.once('close', onExit);
  });
}

async function forceKillTree(child: ChildProcess, forceTimeoutMs: number, settleTimeoutMs: number): Promise<void> {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    if (!isAlive(child)) return;
    await new Promise<void>(resolve => {
      const killer = spawn('taskkill', ['/F', '/T', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' });
      const deadline = setTimeout(() => {
        try { killer.kill(); } catch { /* noop */ }
        try { child.kill(); } catch { /* noop */ }
        resolve();
      }, forceTimeoutMs);
      deadline.unref();
      killer.once('error', () => {
        clearTimeout(deadline);
        try { child.kill(); } catch { /* noop */ }
        resolve();
      });
      killer.once('close', () => {
        clearTimeout(deadline);
        resolve();
      });
    });
    await waitForExit(child, settleTimeoutMs);
    return;
  }

  try { process.kill(-child.pid, 'SIGKILL'); }
  catch {
    if (isAlive(child)) {
      try { child.kill('SIGKILL'); } catch { /* noop */ }
    }
  }
  await waitForExit(child, settleTimeoutMs);
}

export async function terminateTree(child: ChildProcess, options: TerminateTreeOptions = {}): Promise<void> {
  if (!child.pid) return;
  const { graceMs = 0, forceTimeoutMs = 15000, settleTimeoutMs = 2000, requestGraceful } = options;

  if (graceMs > 0 && isAlive(child)) {
    let waitGrace = true;
    try {
      if (requestGraceful) {
        if (requestGraceful() === false) waitGrace = false;
      } else if (process.platform !== 'win32') {
        try { process.kill(-child.pid, 'SIGTERM'); }
        catch { try { child.kill('SIGTERM'); } catch { waitGrace = false; } }
      }
    } catch {
      waitGrace = false;
    }
    if (waitGrace && await waitForExit(child, graceMs)) {
      if (process.platform === 'win32') return;
    }
  }

  const existing = forcedTerminations.get(child);
  if (existing) return existing;
  const promise = forceKillTree(child, forceTimeoutMs, settleTimeoutMs);
  forcedTerminations.set(child, promise);
  await promise;
}

export function terminateTreeSync(child: ChildProcess, timeoutMs = 5000): void {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    if (!isAlive(child)) return;
    try {
      execFileSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], {
        windowsHide: true,
        stdio: 'ignore',
        timeout: timeoutMs,
      });
    } catch {
      try { child.kill(); } catch { /* noop */ }
    }
    return;
  }

  try { process.kill(-child.pid, 'SIGKILL'); }
  catch {
    if (isAlive(child)) {
      try { child.kill('SIGKILL'); } catch { /* noop */ }
    }
  }
}
