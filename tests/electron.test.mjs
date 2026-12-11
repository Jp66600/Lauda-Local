import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { mergePrefs, outputFiles, historyItems } from '../dist/electron/storage.js';

test('trocar o tema preserva opções, modelo e limites', () => {
  const prefs = { theme: 'escuro', options: { output_dir: 'saida', model: 'small' }, limits: { cpu_percent: 25 }, ollama_model: 'qwen3:8b' };
  const next = mergePrefs(prefs, { theme: 'claro', options: { model: 'tiny' } });
  assert.equal(next.options.output_dir, 'saida');
  assert.equal(next.options.model, 'tiny');
  assert.equal(next.limits.cpu_percent, 25);
  assert.equal(next.ollama_model, 'qwen3:8b');
});
test('resultados são encontrados nos formatos antigo e por trabalho', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lauda-test-'));
  try {
    fs.mkdirSync(path.join(root, 'Reunião', '.arquivos'), { recursive: true });
    fs.writeFileSync(path.join(root, 'antigo.report.txt'), 'laudo');
    fs.writeFileSync(path.join(root, 'Reunião', '.arquivos', 'novo.srt'), 'legenda');
    fs.writeFileSync(path.join(root, 'Reunião', 'original.mp4'), 'midia');
    const files = outputFiles(root);
    assert.deepEqual(files.map(f => f.name).sort(), ['antigo.report.txt', 'novo.srt']);
    assert.ok(files.every(f => path.isAbsolute(f.path)));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('histórico Python fornece nomes e datas para o React', () => {
  const [item] = historyItems([{ file_name: 'a.mp4', input_path: 'a.mp4', finished_at: '2026-12-11', duration: 60 }]);
  assert.equal(item.name, 'a.mp4');
  assert.equal(item.processed_at, '2026-12-11');
  assert.equal(item.duration_seconds, 60);
  assert.deepEqual(historyItems({}), []);
});
