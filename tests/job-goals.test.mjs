import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { readMediaInfo } from '../dist/electron/media-info.js';
import { normalizeOutputPlan, legacyFlags } from '../dist/electron/output-plan.js';

await fs.mkdir(path.resolve('build'), { recursive: true });
const folder = await fs.mkdtemp(path.resolve('build', 'job-goals-'));
await esbuild.build({ entryPoints: ['src/jobGoals.ts'], outfile: path.join(folder, 'goals.mjs'), bundle: true, platform: 'node', format: 'esm', external: ['react', 'react/jsx-runtime', 'lucide-react'], logLevel: 'silent' });
const { applyJobGoal, formatMediaSize } = await import(pathToFileURL(path.join(folder, 'goals.mjs')).href);
test.after(() => fs.rm(folder, { recursive: true, force: true }));

test('GI-38: presets produzem planos válidos, isolados e preservam destino/hardware/estilo', () => {
  const original = { input_path: path.resolve('a.mp4'), output_dir: path.resolve('out'), model: 'small', device: 'cpu', processing_profile: 'cpu_only', subtitle_density: 'curta', summarize: true, auto_title: true, video_style: { font_family: 'Arial' }, output_plan: [{ content: 'data', format: 'json', options: {} }] };
  const snapshot = structuredClone(original);
  for (const goal of ['meeting', 'subtitles', 'quick', 'technical']) {
    const result = applyJobGoal(original, goal);
    assert.equal(result.output_dir, original.output_dir);
    assert.equal(result.processing_profile, 'cpu_only');
    assert.equal(result.video_style, original.video_style);
    assert.equal(result.summarize, false); assert.equal(result.auto_title, false);
    assert.deepEqual(normalizeOutputPlan(result.output_plan, 'curta'), result.output_plan);
    for (const [key, value] of Object.entries(legacyFlags(result.output_plan))) assert.equal(result[key], value);
    assert.equal(result.diarize, goal === 'meeting');
  }
  assert.deepEqual(original, snapshot);
  assert.equal(applyJobGoal(original, 'custom'), original);
  const quick = applyJobGoal({ ...original, asr_second_pass: true, word_timestamps: true }, 'quick');
  assert.equal(quick.model, 'tiny'); assert.equal(quick.asr_second_pass, false); assert.equal(quick.word_timestamps, false);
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
