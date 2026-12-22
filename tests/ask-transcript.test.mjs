import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const root = process.cwd();
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
const dir = fs.mkdtempSync(path.join(root, 'build', 'ask-transcript-test-'));
await esbuild.build({
  entryPoints: ['src/components/AskTranscriptPanel.tsx', 'src/desktop.tsx'],
  outdir: dir, bundle: true, splitting: true, format: 'esm', platform: 'node', jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'], outExtension: { '.js': '.mjs' }, logLevel: 'silent',
});
const { AskTranscriptPanel, AnswerText } = await import(pathToFileURL(path.join(dir, 'components/AskTranscriptPanel.mjs')));
const { Desktop, defaults } = await import(pathToFileURL(path.join(dir, 'desktop.mjs')));
const { parseTaskPayload } = await import('../dist/electron/validation.js');
const { askHistoryPathFor, readAskHistory, clearAskHistory } = await import('../dist/electron/ask-history.js');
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

test('RUN-70: Modo Simples oculta endpoint/servidor e usa select; Modo Avançado mantém input e destino', () => {
  const simpleContext = {
    prefs: { ...defaults, ui_mode: 'simple', ollama_model: 'qwen3:0.6b', options: { ...defaults.options, ollama_host: 'http://127.0.0.1:11434' } },
    queue: { items: [], running: false, activeId: null },
    task: null,
  };
  const simpleHtml = renderToStaticMarkup(React.createElement(Desktop.Provider, { value: simpleContext }, React.createElement(AskTranscriptPanel, { dataPath: path.resolve('trabalho.data.json'), onSeek() {} })));
  for (const label of ['Tarefas por pessoa', 'Decisões tomadas', 'Rascunho de e-mail de follow-up', 'Riscos e pendências', 'Pergunta sobre a transcrição', 'Modelo para perguntas', 'qwen3:0.6b']) {
    assert.ok(simpleHtml.includes(label), `Esperado no Modo Simples: ${label}`);
  }
  assert.match(simpleHtml, /<select[^>]+aria-label="Modelo para perguntas"/);
  assert.doesNotMatch(simpleHtml, /Endpoint:|http:\/\/127\.0\.0\.1:11434|\bservidor\b/i);
  assert.match(simpleHtml, /aria-expanded="false"/);
  assert.match(simpleHtml, /trechos relevantes/);

  const advancedContext = {
    prefs: { ...defaults, ui_mode: 'advanced', ollama_model: 'qwen3:0.6b', options: { ...defaults.options, ollama_host: 'http://127.0.0.1:11434' } },
    queue: { items: [], running: false, activeId: null },
    task: null,
  };
  const advHtml = renderToStaticMarkup(React.createElement(Desktop.Provider, { value: advancedContext }, React.createElement(AskTranscriptPanel, { dataPath: path.resolve('trabalho.data.json'), onSeek() {} })));
  assert.match(advHtml, /<input[^>]+aria-label="Modelo para perguntas"/);
  assert.ok(advHtml.includes('Endpoint: http://127.0.0.1:11434'));
  assert.ok(advHtml.includes('qwen3:0.6b'));
});

test('RUN-70: ask-history resolve .lauda/<stem>.ask.json, lê turnos persistidos, recupera corrupção e limpa sob lock', () => {
  const tmp = fs.mkdtempSync(path.join(root, 'build', 'ask-history-'));
  try {
    const laudaDir = path.join(tmp, 'Reuniao_21-12-2026', '.lauda');
    fs.mkdirSync(laudaDir, { recursive: true });
    const dataPath = path.join(laudaDir, 'Reuniao.data.json');
    fs.writeFileSync(dataPath, '{}');
    const expectedAsk = path.join(laudaDir, 'Reuniao.ask.json');
    assert.equal(askHistoryPathFor(dataPath), expectedAsk);
    assert.deepEqual(readAskHistory(dataPath), []);

    // Layout legado gera dentro de .lauda/ ao lado do .data.json.
    const legacyData = path.join(tmp, 'legado.data.json');
    assert.equal(askHistoryPathFor(legacyData), path.join(tmp, '.lauda', 'legado.ask.json'));

    fs.writeFileSync(expectedAsk, JSON.stringify({
      version: 1,
      turns: [
        {
          id: 't1',
          question: 'Quais decisões?',
          created_at: '2026-12-21T21:30:00Z',
          result: {
            ok: true,
            answer: 'Aprovado [00:12].',
            model: 'qwen3:0.6b',
            endpoint: 'http://127.0.0.1:11434',
            citations: [{ timestamp: '00:12', seconds: 12 }, { timestamp: 'bad', seconds: -1 }],
            selected_segments: 1,
            total_segments: 2,
            partial_context: false,
          },
        },
        { question: '', result: { answer: 'ignorar' } },
      ],
    }));
    const loaded = readAskHistory(dataPath);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].id, 't1');
    assert.deepEqual(loaded[0].result.citations, [{ timestamp: '00:12', seconds: 12 }]);

    // Corrupção sem backup preserva cópia .corrupt-* e retorna lista vazia sem quebrar.
    fs.writeFileSync(expectedAsk, '{invalid');
    assert.deepEqual(readAskHistory(dataPath), []);
    assert.ok(fs.readdirSync(laudaDir).some(name => name.startsWith('Reuniao.ask.json.corrupt-')));

    // Limpeza remove arquivo e backup.
    fs.writeFileSync(expectedAsk, JSON.stringify({ version: 1, turns: [] }));
    fs.writeFileSync(`${expectedAsk}.bak`, JSON.stringify({ version: 1, turns: [] }));
    assert.equal(clearAskHistory(dataPath), true);
    assert.equal(fs.existsSync(expectedAsk), false);
    assert.equal(fs.existsSync(`${expectedAsk}.bak`), false);
    assert.equal(clearAskHistory(dataPath), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
