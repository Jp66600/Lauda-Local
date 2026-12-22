import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_ELECTRON_DIST = path.join(ROOT, 'node_modules', 'electron', 'dist');
const DEFAULT_OUT_DIR = path.join(ROOT, 'release', 'electron', 'Lauda Local');
const DEFAULT_BACKEND_DIR = path.join(ROOT, 'release', 'backend', 'lauda-worker');
const DEFAULT_LGPL_FFMPEG_DIR = path.join(ROOT, 'build-tools', 'ffmpeg-n9.0-latest-win64-lgpl-shared-9.0', 'bin');
const DEFAULT_INSTALLER_ISS = path.join(ROOT, 'packaging', 'installer-electron.iss');
const DEFAULT_INSTALLERS_DIR = path.join(ROOT, 'release', 'installers');

const ISCC_CANDIDATES = [
  path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Inno Setup 6', 'ISCC.exe'),
  path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Inno Setup 6', 'ISCC.exe'),
  path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Inno Setup 6', 'ISCC.exe'),
];

export function parsePackageArgs(argv) {
  const opts = {
    skipBuild: false,
    buildBackend: false,
    allowMissingBackend: false,
    allowSystemFfmpeg: false,
    skipInstaller: false,
    outDir: DEFAULT_OUT_DIR,
    backendDir: DEFAULT_BACKEND_DIR,
    ffmpegDir: '',
    vulkanDir: '',
    exportDir: '',
    stack: 'cpu',
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Falta valor para ${arg}.`);
      return argv[++i];
    };
    if (arg === '--skip-build') opts.skipBuild = true;
    else if (arg === '--build-backend') opts.buildBackend = true;
    else if (arg === '--allow-missing-backend') opts.allowMissingBackend = true;
    else if (arg === '--allow-system-ffmpeg') opts.allowSystemFfmpeg = true;
    else if (arg === '--skip-installer') opts.skipInstaller = true;
    else if (arg === '--out-dir') opts.outDir = path.resolve(next());
    else if (arg === '--backend-dir') opts.backendDir = path.resolve(next());
    else if (arg === '--ffmpeg-dir') opts.ffmpegDir = path.resolve(next());
    else if (arg === '--vulkan-dir') opts.vulkanDir = path.resolve(next());
    else if (arg === '--export-dir') opts.exportDir = path.resolve(next());
    else if (arg === '--stack') opts.stack = next();
    else throw new Error(`Argumento desconhecido: ${arg}`);
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(opts.stack)) {
    throw new Error(`Nome de stack inválido: ${opts.stack}`);
  }
  return opts;
}

export function resolvePythonBinary(root = ROOT, env = process.env) {
  const candidates = [
    env.LAUDA_PYTHON,
    path.join(root, '.venv-build', 'Scripts', 'python.exe'),
    path.join(root, '.venv-build', 'bin', 'python'),
    path.join(root, '.venv', 'Scripts', 'python.exe'),
    path.join(root, '.venv', 'bin', 'python'),
  ].filter(Boolean);
  return candidates.find(candidate => fs.existsSync(candidate)) || (process.platform === 'win32' ? 'python' : 'python3');
}

export function resolveFfmpegSource({ root = ROOT, ffmpegDir = '', allowSystemFfmpeg = false, env = process.env, platform = process.platform } = {}) {
  const exe = name => (platform === 'win32' ? `${name}.exe` : name);
  const hasPair = dir => dir && fs.existsSync(path.join(dir, exe('ffmpeg'))) && fs.existsSync(path.join(dir, exe('ffprobe')));

  if (ffmpegDir) {
    if (!hasPair(ffmpegDir)) throw new Error(`ffmpeg/ffprobe ausentes em --ffmpeg-dir: ${ffmpegDir}`);
    return { dir: ffmpegDir, lgplRecommended: /lgpl/i.test(ffmpegDir) };
  }
  if (env.LAUDA_FFMPEG_DIR) {
    const dir = path.resolve(env.LAUDA_FFMPEG_DIR);
    if (!hasPair(dir)) throw new Error(`ffmpeg/ffprobe ausentes em LAUDA_FFMPEG_DIR: ${dir}`);
    return { dir, lgplRecommended: /lgpl/i.test(dir) };
  }
  const bundledLgpl = path.join(root, 'build-tools', 'ffmpeg-n9.0-latest-win64-lgpl-shared-9.0', 'bin');
  if (hasPair(bundledLgpl)) {
    return { dir: bundledLgpl, lgplRecommended: true };
  }
  if (allowSystemFfmpeg) {
    const envFfmpeg = env.LAUDA_FFMPEG ? path.resolve(env.LAUDA_FFMPEG) : '';
    if (envFfmpeg && fs.existsSync(envFfmpeg)) {
      const dir = path.dirname(envFfmpeg);
      if (hasPair(dir)) return { dir, lgplRecommended: /lgpl/i.test(dir) };
    }
    const pathEntries = (env.PATH || '').split(path.delimiter).filter(Boolean);
    for (const entry of pathEntries) {
      if (hasPair(entry)) {
        const realDir = path.dirname(fs.realpathSync(path.join(entry, exe('ffmpeg'))));
        return { dir: hasPair(realDir) ? realDir : entry, lgplRecommended: /lgpl/i.test(realDir) };
      }
    }
  }
  throw new Error(
    `ffmpeg LGPL não encontrado em ${DEFAULT_LGPL_FFMPEG_DIR}. ` +
      'Informe --ffmpeg-dir <pasta> ou use --allow-system-ffmpeg para montagem local de teste.',
  );
}

function copyTree(src, dest) {
  fs.cpSync(src, dest, { recursive: true, force: true });
}

export function validateVulkanRuntime(sourceDir, platform = process.platform) {
  if (!sourceDir) return;
  if (platform !== 'win32') throw new Error('--vulkan-dir suporta apenas o pacote Windows nesta versão.');
  for (const name of ['whisper-cli.exe', 'whisper.dll', 'ggml.dll', 'ggml-base.dll', 'ggml-cpu.dll', 'ggml-vulkan.dll', 'LICENSE']) {
    const file = path.join(sourceDir, name);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile() || !fs.statSync(file).size) {
      throw new Error(`Runtime Vulkan incompleto: falta ${name} em ${sourceDir}.`);
    }
  }
}

function stageFfmpeg(sourceDir, destDir, platform = process.platform) {
  const exe = name => (platform === 'win32' ? `${name}.exe` : name);
  fs.mkdirSync(destDir, { recursive: true });
  for (const name of [exe('ffmpeg'), exe('ffprobe')]) {
    const src = path.join(sourceDir, name);
    if (!fs.existsSync(src)) throw new Error(`Binário obrigatório ausente em ${sourceDir}: ${name}`);
    fs.copyFileSync(src, path.join(destDir, name));
  }
  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (/\.(dll|so(\.\d+)*|dylib)$/i.test(entry.name)) {
      fs.copyFileSync(path.join(sourceDir, entry.name), path.join(destDir, entry.name));
    }
  }
}

function readPackageMetadata(root) {
  const raw = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  return {
    name: raw.name,
    version: raw.version,
    description: raw.description,
    type: raw.type,
    main: raw.main,
  };
}

export function packageElectronApp({
  root = ROOT,
  electronDistDir = DEFAULT_ELECTRON_DIST,
  outDir = DEFAULT_OUT_DIR,
  backendDir = DEFAULT_BACKEND_DIR,
  ffmpegDir = '',
  vulkanDir = '',
  allowMissingBackend = false,
  allowSystemFfmpeg = false,
  exportDir = '',
  stack = 'cpu',
  platform = process.platform,
  env = process.env,
} = {}) {
  const requiredBuilt = [
    path.join(root, 'dist', 'renderer', 'index.html'),
    path.join(root, 'dist', 'electron', 'main.js'),
    path.join(root, 'dist', 'electron', 'preload.cjs'),
  ];
  for (const file of requiredBuilt) {
    if (!fs.existsSync(file)) {
      throw new Error(`Build do frontend/Electron incompleto (falta ${path.relative(root, file)}). Execute npm run build.`);
    }
  }

  const electronBin = path.join(electronDistDir, platform === 'win32' ? 'electron.exe' : 'electron');
  if (!fs.existsSync(electronBin)) {
    throw new Error(`Binário Electron ausente em ${electronDistDir}. Execute install-electron ou npm run pretest:desktop.`);
  }

  const workerExeName = platform === 'win32' ? 'lauda-worker.exe' : 'lauda-worker';
  const workerExe = path.join(backendDir, workerExeName);
  const hasBackend = fs.existsSync(workerExe);
  if (!hasBackend && !allowMissingBackend) {
    throw new Error(
      `Backend empacotado não encontrado em ${workerExe}. ` +
        'Construa com `.venv-build\\Scripts\\python.exe scripts\\build_release.py --target backend` ' +
        'ou passe --allow-missing-backend para validar apenas a estrutura Electron/ffmpeg.',
    );
  }

  const ffmpeg = resolveFfmpegSource({ root, ffmpegDir, allowSystemFfmpeg, env, platform });
  validateVulkanRuntime(vulkanDir, platform);

  // Nunca toca em `dist/`; limpa apenas o destino separado em `release/electron/...`.
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  copyTree(electronDistDir, outDir);

  const appExeName = platform === 'win32' ? 'Lauda Local.exe' : 'lauda-local';
  const copiedElectronBin = path.join(outDir, path.basename(electronBin));
  const finalExe = path.join(outDir, appExeName);
  if (copiedElectronBin !== finalExe) {
    fs.renameSync(copiedElectronBin, finalExe);
  }

  const resourcesDir = path.join(outDir, 'resources');
  fs.rmSync(path.join(resourcesDir, 'default_app.asar'), { force: true });

  // 1. Destino separado do app Electron/React compilado.
  const appDir = path.join(resourcesDir, 'app');
  fs.mkdirSync(appDir, { recursive: true });
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify(readPackageMetadata(root), null, 2) + '\n', 'utf8');
  copyTree(path.join(root, 'dist'), path.join(appDir, 'dist'));
  const iconFile = path.join(root, 'assets', 'lauda.ico');
  if (fs.existsSync(iconFile)) {
    fs.mkdirSync(path.join(appDir, 'assets'), { recursive: true });
    fs.copyFileSync(iconFile, path.join(appDir, 'assets', 'lauda.ico'));
  }
  for (const licenseFile of [path.join(root, 'LICENSE'), path.join(root, 'packaging', 'LICENCAS.txt')]) {
    if (fs.existsSync(licenseFile)) {
      fs.copyFileSync(licenseFile, path.join(appDir, path.basename(licenseFile)));
    }
  }

  // 2. Destino separado do backend Python (`resources/backend/`).
  const targetBackendDir = path.join(resourcesDir, 'backend');
  if (hasBackend) {
    copyTree(backendDir, targetBackendDir);
  }

  // 3. Destino separado do ffmpeg/ffprobe (`resources/ffmpeg/`).
  const targetFfmpegDir = path.join(resourcesDir, 'ffmpeg');
  stageFfmpeg(ffmpeg.dir, targetFfmpegDir, platform);

  const targetVulkanDir = vulkanDir ? path.join(resourcesDir, 'whisper.cpp') : null;
  if (targetVulkanDir) {
    fs.mkdirSync(targetVulkanDir, { recursive: true });
    for (const entry of fs.readdirSync(vulkanDir, { withFileTypes: true })) {
      if (entry.isFile() && (/\.dll$/i.test(entry.name) || entry.name === 'whisper-cli.exe' || /^(LICENSE|NOTICE|COPYING)/i.test(entry.name))) {
        fs.copyFileSync(path.join(vulkanDir, entry.name), path.join(targetVulkanDir, entry.name));
      }
    }
  }

  let exportedDir = null;
  if (exportDir) {
    exportedDir = path.join(exportDir, 'Electron', stack, 'Lauda Local');
    fs.rmSync(exportedDir, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(exportedDir), { recursive: true });
    copyTree(outDir, exportedDir);
  }

  return {
    outDir,
    executable: finalExe,
    appDir,
    backendDir: hasBackend ? targetBackendDir : null,
    ffmpegDir: targetFfmpegDir,
    ffmpegLgpl: ffmpeg.lgplRecommended,
    vulkanDir: targetVulkanDir,
    exportedDir,
  };
}

function runInstaller(root = ROOT) {
  const iscc = ISCC_CANDIDATES.find(candidate => fs.existsSync(candidate));
  if (!iscc) {
    console.log('-- Inno Setup não encontrado; instalador Electron não foi gerado.');
    return null;
  }
  fs.mkdirSync(DEFAULT_INSTALLERS_DIR, { recursive: true });
  execFileSync(iscc, [DEFAULT_INSTALLER_ISS], { cwd: root, stdio: 'inherit' });
  const installers = fs
    .readdirSync(DEFAULT_INSTALLERS_DIR)
    .filter(name => /^LaudaLocal-Electron-.*-setup\.exe$/i.test(name))
    .sort();
  return installers.length ? path.join(DEFAULT_INSTALLERS_DIR, installers[installers.length - 1]) : null;
}

function main() {
  const opts = parsePackageArgs(process.argv.slice(2));
  const python = resolvePythonBinary(ROOT, process.env);

  execFileSync(python, [path.join(ROOT, 'scripts', 'check_release_integrity.py')], { cwd: ROOT, stdio: 'inherit' });

  if (!opts.skipBuild) {
    if (process.env.npm_execpath) {
      execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'build'], { cwd: ROOT, stdio: 'inherit' });
    } else if (process.platform === 'win32') {
      execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'npm', 'run', 'build'], { cwd: ROOT, stdio: 'inherit' });
    } else {
      execFileSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' });
    }
  }

  if (opts.buildBackend) {
    execFileSync(python, [path.join(ROOT, 'scripts', 'build_release.py'), '--target', 'backend', '--skip-installer'], {
      cwd: ROOT,
      stdio: 'inherit',
    });
  }

  const summary = packageElectronApp({
    root: ROOT,
    outDir: opts.outDir,
    backendDir: opts.backendDir,
    ffmpegDir: opts.ffmpegDir,
    vulkanDir: opts.vulkanDir,
    allowMissingBackend: opts.allowMissingBackend,
    allowSystemFfmpeg: opts.allowSystemFfmpeg,
    exportDir: opts.exportDir,
    stack: opts.stack,
  });

  if (!summary.ffmpegLgpl) {
    console.warn('AVISO: ffmpeg copiado fora de build-tools LGPL; confira a licença antes de distribuir.');
  }
  if (!summary.backendDir) {
    console.warn('AVISO: pacote montado sem resources/backend/lauda-worker.exe (--allow-missing-backend).');
  }

  let installer = null;
  if (!opts.skipInstaller && summary.backendDir && opts.outDir === DEFAULT_OUT_DIR) {
    installer = runInstaller(ROOT);
    if (installer && opts.exportDir) {
      const exportedInstaller = path.join(opts.exportDir, 'Electron', opts.stack, path.basename(installer));
      fs.copyFileSync(installer, exportedInstaller);
    }
  }

  console.log('\nPacote Electron montado:');
  console.log(`  executável : ${summary.executable}`);
  console.log(`  frontend   : ${summary.appDir}`);
  console.log(`  backend    : ${summary.backendDir ?? '(não incluído)'}`);
  console.log(`  ffmpeg     : ${summary.ffmpegDir}`);
  console.log(`  Vulkan     : ${summary.vulkanDir ?? '(opcional, não incluído)'}`);
  if (summary.exportedDir) console.log(`  exportado  : ${summary.exportedDir}`);
  if (installer) console.log(`  instalador : ${installer}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
