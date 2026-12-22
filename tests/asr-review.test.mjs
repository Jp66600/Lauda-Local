import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseOptions } from '../dist/electron/validation.js';
import { readOutputSummaryAsync } from '../dist/electron/storage.js';

test('GI-32: valida e captura opções da revisão seletiva na fila', () => {
  const raw = { asr_second_pass: true, asr_review_model: 'large-v3', asr_review_logprob: -0.8,
    asr_review_no_speech: 0.5, asr_review_compression: 2.4 };
  const captured = parseOptions(raw, true);
  raw.asr_review_model = 'tiny';
  assert.equal(captured.asr_review_model, 'large-v3');
  for (const invalid of [
    { asr_second_pass: 1 }, { asr_review_model: 'modelo inventado' },
    { asr_review_logprob: Number.NaN }, { asr_review_logprob: 1 },
    { asr_review_no_speech: 1.1 }, { asr_review_compression: 0.4 },
  ]) assert.throws(() => parseOptions(invalid, true));
});

test('GI-32: leitura para a UI preserva duas hipóteses e recusa revisão malformada', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lauda-review-'));
  try {
    const file = path.join(dir, 'test.data.json');
    const review = { segment_index: 1, start: 2, end: 4, reasons: ['avg_logprob'],
      pass1: { text: 'Antes.' }, pass2: { text: 'Alternativa.' },
      delta_avg_logprob: 0.2, status: 'review' };
    await fs.writeFile(file, JSON.stringify({ segments: [], asr_reviews: [review,
      { ...review, start: 'x' }, { ...review, pass2: { text: 9 } }] }));
    const summary = await readOutputSummaryAsync(file);
    assert.deepEqual(summary.asrReviews, [review]);
    assert.deepEqual(summary.segments, []);
    await fs.writeFile(file, JSON.stringify({ segments: [] }));
    assert.equal((await readOutputSummaryAsync(file)).asrReviews, undefined);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
