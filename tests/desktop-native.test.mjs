import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  resolveWindowBounds,
  sanitizeWindowState,
} from '../dist/electron/window-state.js';
import {
  buildTrayMenuState,
  hasTrayBackgroundActivity,
  shouldMinimizeToTrayOnClose,
} from '../dist/electron/tray-state.js';
import { extractLaunchMediaArgs } from '../dist/electron/profile-instance.js';
import { parsePreferences } from '../dist/electron/validation.js';
import { MEDIA_SUFFIXES } from '../dist/electron/watch-folder.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('RUN-69: sanitizeWindowState e resolveWindowBounds validam geometria e recuperam monitor desconectado', () => {
  assert.deepEqual(sanitizeWindowState(null), {
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    maximized: false,
  });
  assert.deepEqual(sanitizeWindowState({ x: 100.4, y: 'bad', width: 300, height: 200, maximized: true }), {
    width: MIN_WINDOW_WIDTH,
    height: MIN_WINDOW_HEIGHT,
    maximized: true,
  });

  const primary = { x: 0, y: 0, width: 1920, height: 1040 };
  const secondary = { x: 1920, y: 0, width: 1920, height: 1040 };

  // Restaura geometria válida no segundo monitor quando presente.
  const onSecond = resolveWindowBounds(
    { x: 2100, y: 80, width: 1100, height: 760, maximized: true },
    [primary, secondary],
    primary,
    secondary,
  );
  assert.deepEqual(onSecond, { x: 2100, y: 80, width: 1100, height: 760, maximized: true });

  // Monitor secundário desconectado: recusa coordenada fora da tela e centraliza no monitor principal.
  const recovered = resolveWindowBounds(
    { x: 2100, y: 80, width: 1100, height: 760, maximized: false },
    [primary],
    primary,
    primary,
  );
  assert.equal(recovered.width, 1100);
  assert.equal(recovered.height, 760);
  assert.equal(recovered.x, Math.round((1920 - 1100) / 2));
  assert.equal(recovered.y, Math.round((1040 - 760) / 2));
  assert.equal(recovered.maximized, false);

  // Barra de título fora do topo ou janela maior que a área útil é ajustada dentro do workArea.
  const smallDisplay = { x: 0, y: 0, width: 1024, height: 728 };
  const clamped = resolveWindowBounds(
    { x: 10, y: -120, width: 1600, height: 900, maximized: false },
    [smallDisplay],
    smallDisplay,
    smallDisplay,
  );
  assert.equal(clamped.width, 1024);
  assert.equal(clamped.height, 728);
  assert.equal(clamped.x, 0);
  assert.equal(clamped.y, 0);
});

test('RUN-69: política de System Tray e menu contextual refletem fila, pastas monitoradas e saída real', () => {
  const emptyQueue = {
    items: [],
    running: false,
    paused: false,
    activeId: null,
    schedule: null,
    controlState: 'idle',
    controlMessage: null,
    stopped: false,
  };
  const noWatch = { rules: [], active: 0, scanning: false, events: [] };
  const oneWatch = { rules: [], active: 1, scanning: false, events: [] };

  assert.equal(hasTrayBackgroundActivity(emptyQueue, noWatch), false);
  assert.equal(hasTrayBackgroundActivity(emptyQueue, oneWatch), true);

  assert.equal(shouldMinimizeToTrayOnClose({
    minimizeToTray: false,
    forceQuit: false,
    quitAfterWork: false,
    queue: emptyQueue,
    watchFolders: oneWatch,
  }), false);

  assert.equal(shouldMinimizeToTrayOnClose({
    minimizeToTray: true,
    forceQuit: false,
    quitAfterWork: false,
    queue: emptyQueue,
    watchFolders: noWatch,
  }), false);

  assert.equal(shouldMinimizeToTrayOnClose({
    minimizeToTray: true,
    forceQuit: false,
    quitAfterWork: false,
    queue: emptyQueue,
    watchFolders: oneWatch,
  }), true);

  // Pedir Sair de fato (forceQuit) nunca minimiza para a bandeja.
  assert.equal(shouldMinimizeToTrayOnClose({
    minimizeToTray: true,
    forceQuit: true,
    quitAfterWork: false,
    queue: emptyQueue,
    watchFolders: oneWatch,
  }), false);

  const runningQueue = {
    ...emptyQueue,
    running: true,
    activeId: '1',
    items: [
      { id: '1', name: 'a.mp4', status: 'running', fraction: 0.42, stage: 'asr', message: '', options: { input_path: 'a.mp4', output_dir: 'out' } },
      { id: '2', name: 'b.mp4', status: 'pending', fraction: 0, stage: '', message: '', options: { input_path: 'b.mp4', output_dir: 'out' } },
    ],
  };
  const runningMenu = buildTrayMenuState(runningQueue, noWatch);
  assert.equal(runningMenu.statusLabel, 'Fila: processando 1 de 2 (42%)');
  assert.equal(runningMenu.toggleAction, 'pause');
  assert.equal(runningMenu.toggleLabel, 'Pausar fila');

  const pausedMenu = buildTrayMenuState({
    ...runningQueue,
    paused: true,
    items: [{ ...runningQueue.items[0], status: 'paused' }, runningQueue.items[1]],
  }, noWatch);
  assert.equal(pausedMenu.statusLabel, 'Fila: pausada (2 arquivos)');
  assert.equal(pausedMenu.toggleAction, 'resume');
  assert.equal(pausedMenu.toggleLabel, 'Retomar fila');

  const idleWatchMenu = buildTrayMenuState(emptyQueue, oneWatch);
  assert.equal(idleWatchMenu.statusLabel, 'Fila: vazia · 1 pasta monitorada');
  assert.equal(idleWatchMenu.toggleAction, null);
});

test('RUN-69: parsePreferences aceita minimize_to_tray booleano e recusa valores inválidos', () => {
  assert.equal(parsePreferences({ minimize_to_tray: true }).minimize_to_tray, true);
  assert.equal(parsePreferences({ minimize_to_tray: false }).minimize_to_tray, false);
  assert.throws(() => parsePreferences({ minimize_to_tray: 'sim' }), /Booleano inválido: minimize_to_tray/);
});

test('RUN-69: extractLaunchMediaArgs extrai mídia na partida/second-instance sem interferir em agendamento nem em flags', () => {
  const profileA = path.resolve('perfil-a');
  const profileB = path.resolve('perfil-b');
  const repoRoot = path.resolve(root);
  const sampleMp4 = path.resolve('fixtures', 'reuniao.mp4');
  const sampleWav = path.resolve('fixtures', 'audio.wav');

  // Modo empacotado: aceita múltiplos arquivos/pastas e resolve relativos com workingDirectory.
  assert.deepEqual(
    extractLaunchMediaArgs({
      argv: ['Lauda Local.exe', sampleMp4, 'sub/audio.wav', sampleMp4, '--lauda-profile-dir=' + profileA],
      workingDirectory: path.resolve('base'),
      isPackaged: true,
      currentProfileDir: profileA,
    }),
    [sampleMp4, path.resolve('base', 'sub/audio.wav')],
  );

  // Modo desenvolvimento: ignora entrada do Electron ('.' ou repoRoot) e flags.
  assert.deepEqual(
    extractLaunchMediaArgs({
      argv: ['electron.exe', '.', '--remote-debugging-port=0', sampleWav],
      workingDirectory: repoRoot,
      isPackaged: false,
      appRoot: repoRoot,
      sourceRoot: repoRoot,
      currentProfileDir: profileA,
    }),
    [sampleWav],
  );

  // Disparo agendado nunca carrega argumentos como mídia e perfil estranho é ignorado.
  assert.deepEqual(
    extractLaunchMediaArgs({
      argv: ['Lauda Local.exe', `--lauda-profile-dir=${profileA}`, '--run-scheduled-queue=sched-1', sampleMp4],
      isPackaged: true,
      currentProfileDir: profileA,
    }),
    [],
  );
  assert.deepEqual(
    extractLaunchMediaArgs({
      argv: ['Lauda Local.exe', sampleMp4],
      isPackaged: true,
      currentProfileDir: profileA,
      additionalData: { profileDir: profileB },
    }),
    [],
  );
});

test('RUN-69: installer-electron.iss oferece tarefa opcional Abrir com para todas as extensões suportadas', () => {
  const iss = fs.readFileSync(path.join(root, 'packaging', 'installer-electron.iss'), 'utf8');
  assert.match(iss, /Name:\s*"openwith";/);
  assert.match(iss, /Root:\s*HKCU;\s*Subkey:\s*"Software\\Classes\\LaudaLocal\.Media"/);
  assert.match(iss, /Applications\\\{#AppExe\}/);
  for (const ext of MEDIA_SUFFIXES) {
    assert.ok(iss.includes(`ValueName: "${ext}"`), `SupportedTypes deve incluir ${ext}`);
    assert.ok(iss.includes(`Software\\Classes\\${ext}\\OpenWithProgids`), `OpenWithProgids deve incluir ${ext}`);
  }
});
