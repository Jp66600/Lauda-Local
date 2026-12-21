import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { readMediaInfo } from '../dist/electron/media-info.js';
import { normalizeOutputPlan, legacyFlags, OUTPUT_CATALOG, captureOutputPlan } from '../dist/electron/output-plan.js';

await fs.mkdir(path.resolve('build'), { recursive: true });
const folder = await fs.mkdtemp(path.resolve('build', 'job-goals-'));
await esbuild.build({ entryPoints: ['src/jobGoals.ts', 'src/components/OutputPlanPicker.tsx'], outdir: folder, outExtension: { '.js': '.mjs' }, bundle: true, platform: 'node', format: 'esm', external: ['react', 'react/jsx-runtime', 'lucide-react'], logLevel: 'silent' });
const { LEGACY_JOB_GOALS, formatMediaSize } = await import(pathToFileURL(path.join(folder, 'jobGoals.mjs')).href);
const { withPlan, formPlan } = await import(pathToFileURL(path.join(folder, 'components/OutputPlanPicker.mjs')).href);
test.after(() => fs.rm(folder, { recursive: true, force: true }));

test('GI-54: todas as combinações do catálogo preservam opções independentes e captura isolada', () => {
  const original = { input_path: path.resolve('a.mp4'), output_dir: path.resolve('out'), model: 'small', device: 'cpu', processing_profile: 'cpu_only', subtitle_density: 'curta', summarize: true, auto_title: true, ai_file_naming: true, create_zip: true, diarize: false, word_timestamps: true, asr_second_pass: true, summary_style: 'aula', visual: true, video_style: { font_family: 'Arial' }, output_plan: [{ content: 'data', format: 'json', options: {} }] };
  const snapshot = structuredClone(original);
  const catalog = OUTPUT_CATALOG.flatMap(item => item.formats.map(format => ({ content: item.content, format, options: {} })));
  for (let mask = 1; mask < 2 ** catalog.length; mask++) {
    const selection = catalog.filter((_, i) => mask & (1 << i));
    const plan = normalizeOutputPlan(selection, 'curta');
    const result = withPlan(original, plan);
    assert.deepEqual(formPlan(result), plan);
    for (const [key, value] of Object.entries(original)) {
      if (!['output_plan', 'subtitle_density'].includes(key)) assert.deepEqual(result[key], value, key);
    }
    for (const [key, value] of Object.entries(legacyFlags(plan))) assert.equal(result[key], value);
    const captured = captureOutputPlan(result);
    assert.deepEqual(captured.output_plan, plan);
    captured.output_plan[0].options.test_mutation = true;
    assert.equal(result.output_plan[0].options.test_mutation, undefined);
  }
  assert.deepEqual(original, snapshot);
  const empty = withPlan(original, []);
  assert.deepEqual(formPlan(empty), []);
  assert.throws(() => captureOutputPlan(empty), /Escolha ao menos uma saída/);
  assert.deepEqual(LEGACY_JOB_GOALS.map(g => g.id), ['meeting', 'subtitles', 'quick', 'technical', 'custom']);
});

test('GI-38: metadados assíncronos validam caminhos, aceitam Unicode e toleram arquivo removido', async () => {
  const audio = path.join(folder, 'reunião.WAV');
  const video = path.join(folder, 'vídeo.mp4');
  await fs.writeFile(audio, Buffer.alloc(4096)); await fs.writeFile(video, Buffer.alloc(100));
  const result = await readMediaInfo([audio, video, path.join(folder, 'apagado.wav')]);
  assert.deepEqual(result.map(x => [x.kind, x.sizeBytes]), [['Áudio', 4096], ['Vídeo', 100], ['Áudio', null]]);
  await assert.rejects(readMediaInfo(['relative.wav']));
  await assert.rejects(readMediaInfo('not-an-array'));
  assert.equal(formatMediaSize(0), '0 B');
  assert.equal(formatMediaSize(4096), '4 KB');
  assert.equal(formatMediaSize(null), 'Tamanho indisponível');
});
