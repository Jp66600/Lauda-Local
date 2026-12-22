// RUN-31 / GI-35: plano de 1 a N saídas — contrato, migração, captura na fila,
// estado por entrega e UI.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { captureOutputPlan, normalizeOutputPlan, OUTPUT_CATALOG, planFromLegacy, settleDeliveries, missingDeliveries } from '../dist/electron/output-plan.js';
import { migrateStore, parseEvent, parseOptions, parsePreferences } from '../dist/electron/validation.js';
import { JobQueue } from '../dist/electron/jobs.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
const compiledDir = fs.mkdtempSync(path.join(root, 'build', 'output-plan-test-'));
await esbuild.build({
  entryPoints: ['src/components/OutputPlanPicker.tsx', 'src/components/QueuePanel.tsx', 'src/components/WatchFoldersPanel.tsx', 'src/pages/JobPage.tsx', 'src/desktop.tsx'].map(file => path.join(root, file)),
  outdir: compiledDir, bundle: true, splitting: true, format: 'esm', platform: 'node', jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'], outExtension: { '.js': '.mjs' }, logLevel: 'silent',
});
const load = file => import(pathToFileURL(path.join(compiledDir, file)).href);
const { OutputPlanPicker, DeliveryList, formPlan, withPlan } = await load('components/OutputPlanPicker.mjs');
const { QueuePanel } = await load('components/QueuePanel.mjs');
const { WatchFoldersPanel } = await load('components/WatchFoldersPanel.mjs');
const { JobPage } = await load('pages/JobPage.mjs');
const { Desktop, defaults } = await load('desktop.mjs');
test.after(() => fs.rmSync(compiledDir, { recursive: true, force: true }));

const opts = (extra = {}) => ({ input_path: path.resolve('a.wav'), output_dir: path.resolve('saida'), model: 'small', ...extra });
const ids = plan => plan.map(entry => `${entry.content}.${entry.format}`);
const python = process.env.LAUDA_PYTHON || path.join(root, '.venv', 'Scripts', 'python.exe');

function harness() {
  const workers = [];
  const queue = new JobQueue((options, event) => {
    let finish; const done = new Promise(resolve => { finish = resolve; });
    workers.push({ options, event, finish });
    return { done, control: () => {} };
  }, () => {});
  return { queue, workers };
}

test('uma saída, várias saídas e recusa de vazio, duplicado, planejado e incompatível', () => {
  assert.deepEqual(normalizeOutputPlan([{ content: 'transcript', format: 'txt' }]), [{ content: 'transcript', format: 'txt', options: {} }]);
  const many = normalizeOutputPlan([{ content: 'data', format: 'json' }, { content: 'subtitles', format: 'vtt', options: { density: 'curta' } }, { content: 'report', format: 'txt' }, { content: 'subtitles', format: 'srt' }]);
  assert.deepEqual(ids(many), ['report.txt', 'subtitles.srt', 'subtitles.vtt', 'data.json']);
  assert.equal(many[1].options.density, 'equilibrada');
  assert.equal(many[2].options.density, 'curta');
  for (const [raw, message] of [
    [[], /ao menos uma/], [{}, /lista/],
    [[{ content: 'report', format: 'txt' }, { content: 'report', format: 'txt' }], /repetida/],
    [[{ content: 'speech', format: 'rtf' }], /formato/], [[{ content: 'video', format: 'avi' }], /formato/],
    [[{ content: 'video', format: 'mp4', options: { profile: 'mkv_h264' } }], /incompatível/],
    [[{ content: 'subtitles', format: 'txt' }], /formato/], [[{ content: 'x', format: 'txt' }], /desconhecido/],
    [[{ content: 'report', format: 'txt', options: { density: 'curta' } }], /Opções/],
    [[{ content: 'subtitles', format: 'srt', options: { density: 'enorme' } }], /Densidade/],
  ]) assert.throws(() => normalizeOutputPlan(raw), message);
});

test('catálogo e migração dos write_* batem com o backend Python', { skip: !fs.existsSync(python) && 'sem .venv' }, () => {
  const cases = [{}, { write_txt: false, write_json: false, write_vtt: true, subtitle_density: 'longa' }, { write_txt: false, write_transcript: false, write_json: false, write_srt: false }];
  const script = 'import json,sys; from lauda import outputs as o; cases=json.loads(sys.argv[1]); print(json.dumps({"catalog": o.catalog(), "plans": [o.plan_from_flags(c, default_density=c.get("subtitle_density","equilibrada")) for c in cases]}))';
  const out = JSON.parse(execFileSync(python, ['-c', script, JSON.stringify(cases)], { cwd: root, env: { ...process.env, PYTHONPATH: path.join(root, 'src') }, encoding: 'utf8' }));
  const pick = item => ({ content: item.content, formats: item.formats, options: item.options, available: item.available });
  assert.deepEqual(OUTPUT_CATALOG.map(pick), out.catalog.map(pick));
  assert.deepEqual(cases.map(planFromLegacy), out.plans);
});

test('IPC valida o plano nas opções, preferências, fila e eventos', () => {
  assert.deepEqual(ids(parseOptions(opts({ output_plan: [{ content: 'subtitles', format: 'srt' }] })).output_plan), ['subtitles.srt']);
  assert.throws(() => parseOptions(opts({ output_plan: [] })), /ao menos uma/);
  assert.throws(() => parseOptions(opts({ output_plan: [{ content: 'video', format: 'avi' }] })), /formato/);
  assert.throws(() => parseOptions(opts({ output_plan: [{ content: 'video', format: 'mp4', options: { profile: 'mkv_h264' } }] })), /incompatível/);
  assert.equal(parseOptions(opts({ output_plan: [{ content: 'video', format: 'mp4', options: { density: 'curta', profile: 'mp4_h264' } }] })).output_plan[0].options.profile, 'mp4_h264');
  assert.throws(() => parseOptions(opts({ retry_outputs: 'sim' })), /Booleano/);
  assert.equal(parsePreferences({ options: { output_plan: [{ content: 'report', format: 'txt' }] } }).options.output_plan.length, 1);
  const delivery = { id: 'report.txt', content: 'report', format: 'txt', label: 'Laudo técnico (TXT)', status: 'done', path: 'C:\\x.txt' };
  assert.deepEqual(parseEvent({ t: 'done', result: {}, deliveries: [delivery] }).deliveries, [delivery]);
  assert.throws(() => parseEvent({ t: 'done', result: {}, deliveries: [{ ...delivery, status: 'talvez' }] }));
  assert.throws(() => parseEvent({ t: 'done', result: {}, deliveries: [{ ...delivery, extra: 'x' }] }));
  assert.throws(() => parseEvent({ t: 'progress', deliveries: [delivery] }));
  // Fila antiga (sem plano/entregas) continua legível; a nova guarda entregas.
  const legacyItem = { id: '1', name: 'a.wav', options: opts({ write_vtt: true }), status: 'done', stage: 'render', fraction: 1, message: 'ok' };
  assert.equal(migrateStore({ version: 2, items: [legacyItem], paused: false, schedule: null }).store.items.length, 1);
  assert.equal(migrateStore({ version: 2, items: [{ ...legacyItem, deliveries: [delivery] }], paused: false, schedule: null }).store.items[0].deliveries[0].status, 'done');
  assert.throws(() => migrateStore({ version: 2, items: [{ ...legacyItem, deliveries: [{ id: 'x', status: '?' }] }], paused: false, schedule: null }));
});

test('enfileirar captura o plano completo, imutável, e recusa zero saídas sem mutar a fila', () => {
  const { queue } = harness();
  const input = opts({ output_plan: [{ content: 'subtitles', format: 'srt', options: { density: 'curta' } }, { content: 'transcript', format: 'txt' }] });
  queue.enqueue([input]);
  input.output_plan[0].options.density = 'longa';
  input.output_plan.push({ content: 'data', format: 'json' });
  const item = queue.snapshot().items[0];
  assert.deepEqual(ids(item.options.output_plan), ['transcript.txt', 'subtitles.srt']);
  assert.equal(item.options.output_plan[1].options.density, 'curta');
  assert.deepEqual([item.options.write_txt, item.options.write_transcript, item.options.write_json, item.options.write_srt, item.options.write_vtt], [false, true, false, true, false]);
  assert.deepEqual(item.deliveries.map(d => [d.id, d.status]), [['transcript.txt', 'pending'], ['subtitles.srt', 'pending']]);
  item.options.output_plan[0].format = 'json';
  assert.equal(queue.snapshot().items[0].options.output_plan[0].format, 'txt');

  // Migração: item sem plano nasce dos write_* antigos.
  queue.enqueue([opts({ input_path: path.resolve('b.wav'), write_txt: false, write_vtt: true })]);
  assert.deepEqual(ids(queue.snapshot().items[1].options.output_plan), ['transcript.txt', 'subtitles.srt', 'subtitles.vtt', 'data.json']);

  const before = JSON.stringify(queue.snapshot().items);
  assert.throws(() => queue.enqueue([opts({ input_path: path.resolve('c.wav') }), opts({ input_path: path.resolve('d.wav'), write_txt: false, write_transcript: false, write_json: false, write_srt: false })]), /ao menos uma/);
  assert.throws(() => queue.enqueue([opts({ input_path: path.resolve('e.wav'), output_plan: [] })]), /ao menos uma/);
  assert.equal(JSON.stringify(queue.snapshot().items), before);
});

test('estado por entrega: parcial, conclusão, falha e cancelamento', async () => {
  const plan = [{ content: 'report', format: 'txt' }, { content: 'subtitles', format: 'srt' }, { content: 'subtitles', format: 'vtt' }];
  const { queue, workers } = harness();
  queue.enqueue([opts({ output_plan: plan }), opts({ input_path: path.resolve('b.wav'), output_plan: plan }), opts({ input_path: path.resolve('c.wav'), output_plan: plan })]);
  queue.start();
  workers[0].event({ t: 'outputs', result: { 'report.txt': 'r', 'data.json': 'd' }, deliveries: [{ id: 'report.txt', status: 'done', path: 'r' }, { id: 'subtitles.srt', status: 'done', path: 's' }, { id: 'subtitles.vtt', status: 'failed', error: 'sem codec' }] });
  workers[0].event({ t: 'done', result: { 'report.txt': 'r', srt: 's', 'data.json': 'd', zip: 'z' }, deliveries: [{ id: 'report.txt', status: 'done', path: 'r' }, { id: 'subtitles.srt', status: 'done', path: 's' }, { id: 'subtitles.vtt', status: 'failed', error: 'sem codec' }], message: 'Concluído com avisos' });
  workers[0].finish(); await new Promise(resolve => setImmediate(resolve));
  let items = queue.snapshot().items;
  assert.equal(items[0].status, 'done');
  assert.deepEqual(items[0].deliveries.map(d => d.status), ['done', 'done', 'failed']);
  assert.deepEqual(missingDeliveries(items[0].deliveries).map(d => d.id), ['subtitles.vtt']);

  workers[1].event({ t: 'outputs', result: { 'data.json': 'd' }, deliveries: [{ id: 'report.txt', status: 'done', path: 'r' }] });
  workers[1].event({ t: 'error', message: 'Ollama caiu' });
  workers[1].finish(); await new Promise(resolve => setImmediate(resolve));
  items = queue.snapshot().items;
  assert.deepEqual(items[1].deliveries.map(d => d.status), ['done', 'failed', 'failed']);

  workers[2].event({ t: 'cancelled' });
  workers[2].finish(); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(queue.snapshot().items[2].deliveries.map(d => d.status), ['cancelled', 'cancelled', 'cancelled']);
  assert.equal(settleDeliveries(undefined, 'failed'), undefined);
});

const desktopValue = (queue = {}, prefs = defaults) => ({ prefs, queue: { items: [], running: false, paused: false, activeId: null, ...queue }, reconciliation: null, task: null, outputDir: 'C:\\saida', save: async () => {}, error: () => {}, runTask: async () => ({ ok: true }), reconcileSchedule: async () => ({}) });
const render = (element, queue, prefs) => renderToStaticMarkup(React.createElement(Desktop.Provider, { value: desktopValue(queue, prefs) }, element));

test('UI: catálogo com planejados indisponíveis, resumo "O que será gerado" e alerta de zero saídas', () => {
  const legacy = { write_txt: true, write_transcript: false, write_json: false, write_srt: true, write_vtt: true, subtitle_density: 'curta' };
  assert.deepEqual(ids(formPlan(legacy)), ['report.txt', 'subtitles.srt', 'subtitles.vtt']);
  const html = render(React.createElement(OutputPlanPicker, { form: withPlan(legacy, formPlan(legacy)), onChange: () => {} }));
  assert.match(html, /Saídas esperadas/);
  assert.match(html, /O que será gerado \(3 entregas\)/);
  assert.match(html, /Laudo técnico \(TXT\)/);
  assert.match(html, /Legendas \(SRT\) — dinâmico/);
  assert.match(html, /aria-label="Tamanho das legendas VTT"/);
  assert.match(html, /aria-label="Falas com horários e falantes em PDF"/);
  assert.match(html, /aria-label="Vídeo com legenda gravada em MP4"/);
  assert.match(html, /aria-label="Falas com horários e falantes em DOCX"/);
  assert.doesNotMatch(html, /role="alert"/);
  const speech = render(React.createElement(OutputPlanPicker, { form: { output_plan: [{ content: 'speech', format: 'docx', options: { times: false, speakers: true } }, { content: 'speech', format: 'csv', options: { times: false, speakers: true } }] }, onChange: () => {} }));
  assert.match(speech, /Falas com horários e falantes \(DOCX\) — falantes/);
  assert.match(speech, /Incluir horários/);
  assert.deepEqual(ids(normalizeOutputPlan([{ content: 'speech', format: 'csv' }, { content: 'speech', format: 'md' }])), ['speech.md', 'speech.csv']);
  const empty = render(React.createElement(OutputPlanPicker, { form: { output_plan: [] }, onChange: () => {} }));
  assert.match(empty, /role="alert"[^>]*>Escolha ao menos uma saída/);
  // Preferência gravada sem `options` não pode derrubar a renderização.
  const bare = render(React.createElement(OutputPlanPicker, { form: { output_plan: [{ content: 'report', format: 'txt' }, { content: 'subtitles', format: 'srt' }] }, onChange: () => {} }));
  assert.match(bare, /O que será gerado \(2 entregas\)/);
  assert.deepEqual(formPlan({ output_plan: [{ content: 'subtitles', format: 'srt' }] })[0].options, { density: 'equilibrada' });
  const synced = withPlan({ subtitle_density: 'equilibrada' }, [{ content: 'subtitles', format: 'vtt', options: { density: 'longa' } }]);
  assert.equal(synced.subtitle_density, 'longa');
  assert.equal(synced.write_vtt, true); assert.equal(synced.write_txt, false);
});

test('UI: JobPage mostra o seletor e a fila mostra cada entrega e a repetição do que faltou', () => {
  const page = render(React.createElement(JobPage));
  // Hidratação de preferências antigas (só write_*) acontece no efeito; a regra é a de formPlan.
  assert.deepEqual(ids(formPlan({ ...withPlan({}, planFromLegacy({})), write_vtt: true, write_txt: false, output_plan: undefined })), ['transcript.txt', 'subtitles.srt', 'subtitles.vtt', 'data.json']);
  assert.match(page, /Saídas esperadas/);
  assert.equal((page.match(/O que você quer fazer\?/g) || []).length, 1);
  assert.doesNotMatch(page, /aria-pressed=|Objetivo da pasta|Reunião com falantes|Transcrição rápida|Laudo técnico completo/);
  assert.ok(page.indexOf('O que você quer fazer?') < page.indexOf('Como processar os arquivos'));
  assert.doesNotMatch(page, /Formatos de saída/);
  const deliveries = [
    { id: 'report.txt', label: 'Laudo técnico (TXT)', status: 'done', path: 'C:\\saida\\a.report.txt' },
    { id: 'subtitles.vtt', label: 'Legendas (VTT)', status: 'failed', error: 'sem codec' },
    { id: 'subtitles.srt', label: 'Legendas (SRT)', status: 'cancelled' },
  ];
  const list = renderToStaticMarkup(React.createElement(DeliveryList, { deliveries, name: 'a.wav', onReveal: () => {} }));
  assert.match(list, /aria-label="Mostrar Laudo técnico \(TXT\) de a.wav"/);
  assert.match(list, /Legendas \(VTT\): falhou — sem codec/);
  assert.match(list, /Legendas \(SRT\): cancelada/);
  const item = { id: '1', name: 'a.wav', options: captureOutputPlan(opts()), status: 'done', stage: 'render', fraction: 1, message: 'Concluído com avisos', outputs: { 'data.json': 'C:\\d.json', zip: 'C:\\z.zip' }, deliveries };
  const panel = render(React.createElement(QueuePanel), { items: [item] });
  assert.match(panel, /Saídas de a.wav/);
  assert.match(panel, /Repetir saídas que faltaram/);
  const complete = render(React.createElement(QueuePanel), { items: [{ ...item, deliveries: [deliveries[0]] }] });
  assert.doesNotMatch(complete, /Repetir saídas que faltaram/);
});

test('GI-54: opções e dicas são contextuais, com ativação explícita de recursos e ZIP independente', () => {
  const props = { onChange: () => {}, onEnableFeature: () => {}, onToggleZip: () => {}, videoSettings: React.createElement('p', null, 'Personalizar estilo e prévia') };
  const empty = render(React.createElement(OutputPlanPicker, { ...props, form: { output_plan: [], create_zip: true } }));
  assert.match(empty, /O que será gerado \(0 entregas\)/);
  assert.match(empty, /role="alert"[^>]*>Escolha ao menos uma saída/);
  assert.doesNotMatch(empty, /Incluir horários|Incluir falantes|Incluir resumo no topo|Agrupamento das falas|Personalizar estilo e prévia|Ativar resumo/);
  const speech = render(React.createElement(OutputPlanPicker, { ...props, form: { output_plan: [{ content: 'speech', format: 'md', options: {} }], diarize: false, summarize: false } }));
  assert.match(speech, /O que será gerado \(1 entrega\)/);
  assert.match(speech, /Ativar identificação de falantes/);
  assert.match(speech, /Ativar resumo com Ollama/);
  assert.match(speech, /Agrupamento das falas/);
  const enabled = render(React.createElement(OutputPlanPicker, { ...props, form: { output_plan: [{ content: 'speech', format: 'pdf', options: {} }], diarize: true, summarize: true } }));
  assert.doesNotMatch(enabled, /Ativar identificação|Ativar resumo/);
  const video = render(React.createElement(OutputPlanPicker, { ...props, form: { output_plan: [{ content: 'video', format: 'mkv', options: {} }] }, selectedFiles: ['voz.wav'] }));
  assert.match(video, /Personalizar estilo e prévia/);
  assert.match(video, /apenas de áudio e não gerarão vídeo legendado/);
  assert.match(video, /Perfil de vídeo MKV/);
  assert.match(video, /Tamanho das legendas no vídeo MKV/);
});

test('GI-59 (RUN-55): 1 formato por linha, ícones SVG, dicas humanas visíveis mesmo com compact e toggletip acessível', () => {
  const html = render(React.createElement(OutputPlanPicker, {
    compact: true,
    title: 'O que você quer fazer?',
    form: { output_plan: [{ content: 'subtitles', format: 'srt', options: { density: 'equilibrada' } }] },
    onChange: () => {},
  }));
  // Não esconde descrições com visually-hidden nem espreme grupos em grid multi-coluna.
  assert.doesNotMatch(html, /visually-hidden/);
  assert.doesNotMatch(html, /sm:grid-cols-2|xl:grid-cols-3/);
  // Todos os 13 formatos em linhas próprias com ícone SVG, aria-describedby e toggletip popover.
  const rows = [...html.matchAll(/data-output-row="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(rows, [
    'report.txt',
    'transcript.txt',
    'subtitles.srt',
    'subtitles.vtt',
    'data.json',
    'speech.txt',
    'speech.md',
    'speech.json',
    'speech.csv',
    'speech.docx',
    'speech.pdf',
    'video.mp4',
    'video.mkv',
  ]);
  assert.equal((html.match(/aria-describedby="[^"]+-hint"/g) || []).length, 13);
  assert.equal((html.match(/popover="auto"/g) || []).length, 13);
  assert.equal((html.match(/popovertarget="output-tip-[^"]+"/g) || []).length, 13);
  assert.equal((html.match(/aria-label="Quando usar [^"]+"/g) || []).length, 13);
  assert.match(html, /VLC|YouTube/);
  assert.match(html, /HTML5/);
  assert.match(html, /Excel|Google Sheets/);
  assert.match(html, /Microsoft Word|Google Docs/);
  assert.match(html, /Notion|Obsidian/);
  assert.match(html, /WhatsApp/);

  const watchHtml = render(React.createElement(WatchFoldersPanel, { compact: true }));
  assert.doesNotMatch(watchHtml, /visually-hidden/);
  assert.equal((watchHtml.match(/data-output-row="/g) || []).length, 13);
});

test('Simples mostra os formatos mais usados e mantém visível qualquer formato marcado', () => {
  const visible = html => [...html.matchAll(/<div data-output-row="([^"]+)"( hidden="")?/g)].filter(match => !match[2]).map(match => match[1]);
  const picker = props => render(React.createElement(OutputPlanPicker, { onChange: () => {}, form: { output_plan: [{ content: 'speech', format: 'csv', options: {} }] }, ...props }));
  const limited = picker({ limitFormats: true });
  assert.deepEqual(visible(limited), ['transcript.txt', 'subtitles.srt', 'speech.csv', 'speech.docx', 'speech.pdf', 'video.mp4']);
  assert.match(limited, /aria-expanded="false"[^>]*>Mostrar mais 7 formatos/);
  assert.equal(visible(picker({})).length, 13);
  assert.doesNotMatch(picker({}), /Mostrar mais/);
});

test('GI-71: contrato aceita o desfecho só em eventos terminais e na fila gravada', () => {
  const result = { 'data.json': path.resolve('a.data.json') };
  const failed = { t: 'error', outcome: 'transcription_failed', message: 'x', result, deliveries: [] };
  assert.deepEqual(parseEvent(failed), failed);
  assert.throws(() => parseEvent({ ...failed, outcome: 'talvez' }));
  assert.throws(() => parseEvent({ ...failed, result: { 'data.json': 7 } }));
  assert.throws(() => parseEvent({ t: 'progress', outcome: 'ok' }));
});
