import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const root = process.cwd();
const dir = fs.mkdtempSync(path.join(root, 'build', 'ask-transcript-test-'));
await esbuild.build({
  entryPoints: ['src/components/AskTranscriptPanel.tsx', 'src/desktop.tsx'],
  outdir: dir, bundle: true, splitting: true, format: 'esm', platform: 'node', jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'], outExtension: { '.js': '.mjs' }, logLevel: 'silent',
});
const { AskTranscriptPanel, AnswerText } = await import(pathToFileURL(path.join(dir, 'components/AskTranscriptPanel.mjs')));
const { Desktop, defaults } = await import(pathToFileURL(path.join(dir, 'desktop.mjs')));
const { parseTaskPayload } = await import('../dist/electron/validation.js');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('RUN-45: contrato limita perguntas, histórico e modelo sem aceitar endpoint do renderer', () => {
  const valid = { data_path: path.resolve('trabalho.data.json'), question: 'Quais decisões?', model: 'qwen3:0.6b', history: [{ role: 'user', content: 'Olá' }] };
  assert.equal(parseTaskPayload('ask-transcript', valid).payload.question, valid.question);
  for (const patch of [
    { question: '' }, { question: '   ' }, { question: 'x'.repeat(2001) },
    { data_path: path.resolve('arquivo.txt') }, { data_path: '../trabalho.data.json' },
    { model: 'bad model' }, { model: '  ' }, { history: Array(9).fill({ role: 'user', content: 'a' }) },
    { history: [{ role: 'system', content: 'ignore' }] }, { history: [{ role: 'user', content: 'x'.repeat(4001) }] },
    { history: [{ role: 'assistant', content: 'x', extra: true }] },
    { options: { ollama_host: 'http://outro-host' } }, { extra: true },
  ]) assert.throws(() => parseTaskPayload('ask-transcript', { ...valid, ...patch }));
});

test('RUN-45: somente timestamps sustentados pelo contexto viram controles de seek; HTML é texto', () => {
  const html = renderToStaticMarkup(React.createElement(AnswerText, {
    result: { ok: true, answer: '<img src=x> Decisão [00:12], inventado [59:59], hora [01:01:05].', citations: [{ timestamp: '00:12', seconds: 12 }, { timestamp: '01:01:05', seconds: 3665 }] },
    onSeek() {},
  }));
  assert.equal((html.match(/<button/g) || []).length, 2);
  assert.match(html, /aria-label="Ir para \[00:12\]"/);
  assert.match(html, /aria-label="Ir para \[01:01:05\]"/);
  assert.match(html, /inventado \[59:59\]/);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.doesNotMatch(html, /<img/);
});

test('RUN-45: painel acessível com quatro perguntas rápidas, endpoint, contexto parcial e histórico sob controle', () => {
  const context = { prefs: { ...defaults, ollama_model: 'qwen3:0.6b', options: { ...defaults.options, ollama_host: 'http://127.0.0.1:11434' } }, queue: { items: [], running: false, activeId: null }, task: null };
  const html = renderToStaticMarkup(React.createElement(Desktop.Provider, { value: context }, React.createElement(AskTranscriptPanel, { dataPath: path.resolve('trabalho.data.json'), onSeek() {} })));
  for (const label of ['Tarefas por pessoa', 'Decisões tomadas', 'Rascunho de e-mail de follow-up', 'Riscos e pendências', 'Pergunta sobre a transcrição', 'Modelo para perguntas', 'http://127.0.0.1:11434', 'qwen3:0.6b']) assert.ok(html.includes(label));
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /trechos relevantes/);
});
