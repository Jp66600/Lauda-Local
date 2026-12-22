import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { resolveBackendCommand, resolveBackendEnv } from '../dist/electron/backend-command.js';
import { packageElectronApp, parsePackageArgs, resolveFfmpegSource, validateVulkanRuntime } from '../scripts/package-electron.mjs';

test('resolveBackendCommand usa --bridge em modo empacotado e recusa backend ausente', () => {
  const resources = path.join('C:', 'App', 'resources');
  const expectedExe = path.join(resources, 'backend', process.platform === 'win32' ? 'lauda-worker.exe' : 'lauda-worker');
  const [cmd, args] = resolveBackendCommand({
    isPackaged: true,
    resourcesPath: resources,
    rootDir: path.join('C:', 'App'),
    action: 'run',
    file: 'request.json',
    existsSync: target => target === expectedExe,
  });
  assert.equal(cmd, expectedExe);
  assert.deepEqual(args, ['--bridge', 'run', 'request.json']);

  assert.throws(
    () =>
      resolveBackendCommand({
        isPackaged: true,
        resourcesPath: resources,
        rootDir: path.join('C:', 'App'),
        action: 'hardware',
        existsSync: () => false,
      }),
    /O motor Python não está no pacote/,
  );

  const [devCmd, devArgs] = resolveBackendCommand({
    isPackaged: false,
    resourcesPath: resources,
    rootDir: path.join('C:', 'Repo'),
    action: 'models',
    env: { LAUDA_PYTHON: '/custom/python' },
    existsSync: () => false,
  });
  assert.equal(devCmd, '/custom/python');
  assert.deepEqual(devArgs, ['-m', 'lauda.electron_bridge', 'models']);
});

test('resolveBackendEnv define LAUDA_APP_ROOT, modelos no perfil e ffmpeg empacotado', () => {
  const resources = path.join('C:', 'App', 'resources');
  const appRoot = path.join(resources, 'app');
  const userDir = path.join('C:', 'Users', 'tester', '.lauda');
  const ffmpeg = path.join(resources, 'ffmpeg', 'ffmpeg.exe');
  const ffprobe = path.join(resources, 'ffmpeg', 'ffprobe.exe');
  const vulkan = path.join(resources, 'whisper.cpp', 'whisper-cli.exe');

  const env = resolveBackendEnv({
    isPackaged: true,
    resourcesPath: resources,
    appRoot,
    userDir,
    rootDir: path.join('C:', 'App'),
    parentPid: 4321,
    platform: 'win32',
    env: {},
    existsSync: target => target === ffmpeg || target === ffprobe || target === vulkan,
  });

  assert.equal(env.LAUDA_PARENT_PID, '4321');
  assert.equal(env.LAUDA_PROFILE_DIR, userDir);
  assert.equal(env.LAUDA_APP_ROOT, appRoot);
  assert.equal(env.LAUDA_MODELS_DIR, path.join(userDir, 'models'));
  assert.equal(env.LAUDA_FFMPEG, ffmpeg);
  assert.equal(env.LAUDA_FFPROBE, ffprobe);
  assert.equal(env.LAUDA_WHISPER_CPP, vulkan);
  const custom = resolveBackendEnv({ isPackaged: true, resourcesPath: resources, appRoot, userDir,
    rootDir: 'fixture', parentPid: 1, platform: 'win32', existsSync: () => true,
    env: { LAUDA_WHISPER_CPP: 'custom-whisper.exe' } });
  assert.equal(custom.LAUDA_WHISPER_CPP, 'custom-whisper.exe');
});

test('packageElectronApp separa app, backend e ffmpeg sem apagar dist/', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-pkg-test-'));
  try {
    const repo = path.join(tmp, 'repo');
    const electronDist = path.join(repo, 'node_modules', 'electron', 'dist');
    const backendDir = path.join(repo, 'release', 'backend', 'lauda-worker');
    const ffmpegDir = path.join(repo, 'build-tools', 'ffmpeg-n9.0-latest-win64-lgpl-shared-9.0', 'bin');
    const outDir = path.join(repo, 'release', 'electron', 'Lauda Local');
    const exportDir = path.join(tmp, 'Programas');

    fs.mkdirSync(path.join(repo, 'dist', 'renderer'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'dist', 'electron'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'dist', 'renderer', 'index.html'), '<html></html>');
    fs.writeFileSync(path.join(repo, 'dist', 'electron', 'main.js'), '// main');
    fs.writeFileSync(path.join(repo, 'dist', 'electron', 'preload.cjs'), '// preload');
    fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'lauda-local-ui', version: '0.22.0-beta', type: 'module', main: 'dist/electron/main.js' }));
    fs.mkdirSync(path.join(repo, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'assets', 'lauda.ico'), 'ico');
    fs.mkdirSync(path.join(repo, 'packaging'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'packaging', 'LICENCAS.txt'), 'mit');
    fs.writeFileSync(path.join(repo, 'LICENSE'), 'MIT');

    fs.mkdirSync(path.join(electronDist, 'resources'), { recursive: true });
    fs.writeFileSync(path.join(electronDist, process.platform === 'win32' ? 'electron.exe' : 'electron'), 'electron-bin');
    fs.writeFileSync(path.join(electronDist, 'resources', 'default_app.asar'), 'stale');

    fs.mkdirSync(path.join(backendDir, '_internal'), { recursive: true });
    fs.writeFileSync(path.join(backendDir, process.platform === 'win32' ? 'lauda-worker.exe' : 'lauda-worker'), 'worker-bin');
    fs.writeFileSync(path.join(backendDir, '_internal', 'LICENCAS.txt'), 'mit');

    const exe = name => (process.platform === 'win32' ? `${name}.exe` : name);
    fs.mkdirSync(ffmpegDir, { recursive: true });
    fs.writeFileSync(path.join(ffmpegDir, exe('ffmpeg')), 'ffmpeg-bin');
    fs.writeFileSync(path.join(ffmpegDir, exe('ffprobe')), 'ffprobe-bin');
    fs.writeFileSync(path.join(ffmpegDir, 'avcodec-62.dll'), 'dll');

    const vulkanDir = path.join(repo, 'build-tools', 'whisper-vulkan');
    fs.mkdirSync(vulkanDir, { recursive: true });
    for (const file of ['whisper-cli.exe', 'whisper.dll', 'ggml.dll', 'ggml-base.dll', 'ggml-cpu.dll', 'ggml-vulkan.dll', 'LICENSE']) {
      fs.writeFileSync(path.join(vulkanDir, file), 'fixture');
    }
    fs.writeFileSync(path.join(vulkanDir, 'weights.bin'), 'não distribuir pesos implicitamente');
    assert.throws(() => validateVulkanRuntime(path.join(tmp, 'missing'), 'win32'), /Runtime Vulkan incompleto/);
    assert.throws(() => validateVulkanRuntime(vulkanDir, 'linux'), /apenas o pacote Windows/);

    const result = packageElectronApp({
      root: repo,
      electronDistDir: electronDist,
      outDir,
      backendDir,
      exportDir,
      stack: 'amd',
      ...(process.platform === 'win32' ? { vulkanDir } : {}),
    });

    assert.ok(fs.existsSync(result.executable));
    assert.ok(fs.existsSync(path.join(result.appDir, 'dist', 'renderer', 'index.html')));
    assert.ok(fs.existsSync(path.join(result.appDir, 'assets', 'lauda.ico')));
    assert.ok(fs.existsSync(path.join(result.backendDir, process.platform === 'win32' ? 'lauda-worker.exe' : 'lauda-worker')));
    assert.ok(fs.existsSync(path.join(result.ffmpegDir, exe('ffmpeg'))));
    assert.ok(fs.existsSync(path.join(result.ffmpegDir, exe('ffprobe'))));
    assert.ok(fs.existsSync(path.join(result.ffmpegDir, 'avcodec-62.dll')));
    if (process.platform === 'win32') {
      assert.ok(fs.existsSync(path.join(result.vulkanDir, 'ggml-vulkan.dll')));
      assert.ok(fs.existsSync(path.join(result.vulkanDir, 'LICENSE')));
      assert.ok(!fs.existsSync(path.join(result.vulkanDir, 'weights.bin')));
      assert.ok(fs.existsSync(path.join(result.exportedDir, 'resources', 'whisper.cpp', 'whisper-cli.exe')));
      fs.unlinkSync(path.join(vulkanDir, 'ggml-vulkan.dll'));
      assert.throws(() => validateVulkanRuntime(vulkanDir, 'win32'), /ggml-vulkan.dll/);
    }
    assert.ok(!fs.existsSync(path.join(outDir, 'resources', 'default_app.asar')));
    assert.ok(fs.existsSync(path.join(repo, 'dist', 'renderer', 'index.html')));
    assert.equal(result.exportedDir, path.join(exportDir, 'Electron', 'amd', 'Lauda Local'));
    assert.ok(fs.existsSync(path.join(result.exportedDir, 'resources', 'ffmpeg', exe('ffmpeg'))));

    assert.throws(
      () =>
        packageElectronApp({
          root: repo,
          electronDistDir: electronDist,
          outDir,
          backendDir: path.join(tmp, 'missing-backend'),
        }),
      /Backend empacotado não encontrado/,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('parsePackageArgs e resolveFfmpegSource validam opções e exigem ffmpeg', () => {
  assert.equal(parsePackageArgs(['--vulkan-dir', 'runtime']).vulkanDir, path.resolve('runtime'));
  const parsed = parsePackageArgs(['--skip-build', '--allow-missing-backend', '--stack', 'cpu', '--export-dir', 'out']);
  assert.equal(parsed.skipBuild, true);
  assert.equal(parsed.allowMissingBackend, true);
  assert.equal(parsed.stack, 'cpu');
  assert.throws(() => parsePackageArgs(['--stack', '../bad']), /Nome de stack inválido/);
  assert.throws(() => resolveFfmpegSource({ root: path.join(os.tmpdir(), 'nao-existe-lauda-ffmpeg'), env: {} }), /ffmpeg LGPL não encontrado/);
});
