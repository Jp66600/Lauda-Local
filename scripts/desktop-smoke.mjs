import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDesktopHarness } from './desktop-smoke-runtime.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const controller = new AbortController();
const stop = () => controller.abort();
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  const report = await runDesktopHarness(process.execPath, [path.join(root, 'scripts/desktop-smoke-scenarios.mjs'), ...process.argv.slice(2)], {
    cwd: root, signal: controller.signal,
    ...(process.argv.includes('--run60') || process.argv.includes('--run69') ? { timeoutMs: 180000 } : {}),
    // RUN-30 carrega torch/ECAPA reais; RUN-31 roda ASR tiny real em CPU; RUN-10 com Ollama real.
    ...(['--run10', '--run30', '--run31', '--run32', '--run33', '--run34', '--run35', '--run36', '--run38', '--run39', '--run40', '--run42', '--run43', '--run44', '--run45', '--run46', '--run47', '--run51', '--run53', '--run62', '--run63', '--run64', '--run65', '--run67', '--run70', '--run71', '--run73', '--run74', '--run75', '--run76', '--run77'].some(flag => process.argv.includes(flag)) ? { timeoutMs: 480000 } : {}),
    env: { ...process.env, PYTHONPATH: path.join(root, 'src') },
  });
  console.log(report);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
}
