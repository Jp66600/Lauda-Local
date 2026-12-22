import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { parseOptions, parsePreferences, parseTaskPayload, parseInfoResult, parseTaskEvent, parseVoiceSampleRequest } from '../dist/electron/validation.js';
import { parseMeetingPreset, parseVoiceLibrary, meetingSnapshot } from '../dist/electron/voices.js';
import { readOutputSummaryAsync } from '../dist/electron/storage.js';
import { JobQueue } from '../dist/electron/jobs.js';
import { extractVoiceSample } from '../dist/electron/audio-clip.js';
import fs from 'node:fs/promises';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(path.join(root, 'build'), { recursive: true });
const compiledDir = mkdtempSync(path.join(root, 'build', 'voices-ui-test-'));
await esbuild.build({
  entryPoints: ['src/components/VoiceLearningPanel.tsx', 'src/components/VoiceProfilesPanel.tsx', 'src/components/RecordList.tsx', 'src/components/VoiceSamplePreview.tsx', 'src/desktop.tsx'].map(file => path.join(root, file)),
  outdir: compiledDir, bundle: true, splitting: true, format: 'esm', platform: 'node', jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'], outExtension: { '.js': '.mjs' }, logLevel: 'silent',
});
const load = file => import(pathToFileURL(path.join(compiledDir, file)).href);
const { VoiceLearningPanel } = await load('components/VoiceLearningPanel.mjs');
const { VoiceProfilesPanel } = await load('components/VoiceProfilesPanel.mjs');
const { RecordList, filterRecords, countLabel } = await load('components/RecordList.mjs');
const { VoiceSamplePreview } = await load('components/VoiceSamplePreview.mjs');
const { Desktop, defaults } = await load('desktop.mjs');
test.after(() => rmSync(compiledDir, { recursive: true, force: true }));
const desktopValue = (queue = {}) => ({ prefs: defaults, queue: { items: [], running: false, paused: false, activeId: null, ...queue }, reconciliation: null, task: null, outputDir: '', save: async () => {}, error: () => {}, runTask: async () => ({ ok: true }), reconcileSchedule: async () => ({}) });
const render = (element, queue) => renderToStaticMarkup(React.createElement(Desktop.Provider, { value: desktopValue(queue) }, element));

const person = { id: 'ana', name: 'Ana', embedding: [1, ...Array(191).fill(0)], samples: 1, model: 'speechbrain/spkrec-ecapa-voxceleb' };
const bank = () => ({ version: 1, people: [structuredClone(person)], presets: [{ id: 'team', name: 'Equipe', person_ids: ['ana'] }] });
const preset = () => meetingSnapshot(bank(), 'team');
const opts = () => ({ input_path: path.resolve('audio.wav'), output_dir: path.resolve('out'), meeting_preset: preset() });

test('IPC valida snapshots, vetores, versões e referências e copia os dados', () => {
  const source = bank(), snapshot = meetingSnapshot(source, 'team');
  source.people[0].name = 'Mudou'; source.people[0].embedding[0] = 0;
  assert.equal(snapshot.participants[0].name, 'Ana');
  assert.equal(parseOptions(opts(), true).meeting_preset.participants[0].embedding[0], 1);
  assert.equal(parseOptions({ meeting_preset: null }, true).meeting_preset, null);
  for (const invalid of [null, true, { ...preset(), extra: 1 }, { ...preset(), participants: [] }, { ...preset(), participants: [person, person] }]) assert.throws(() => parseMeetingPreset(invalid));
  for (const patch of [{ embedding: [1, 0] }, { embedding: Array(192).fill(0) }, { embedding: Array(192).fill(NaN) }, { samples: 0 }, { model: 'other' }]) assert.throws(() => parseMeetingPreset({ ...preset(), participants: [{ ...person, ...patch }] }));
  assert.throws(() => parseVoiceLibrary({ ...bank(), version: 2 }));
  assert.throws(() => parseVoiceLibrary({ ...bank(), presets: [{ id: 'team', name: 'Equipe', person_ids: ['other'] }] }));
  assert.throws(() => parseInfoResult('voices', { library: { version: 99 } }));
  assert.throws(() => parseTaskEvent({ t: 'task-done', result: { ok: true, library: { version: 99 } } }));
});

test('fila não compartilha objetos de participantes, amostras ou vetores', () => {
  const options = opts(), queue = new JobQueue(() => { throw new Error('não iniciar'); }, () => {});
  queue.enqueue([options]);
  options.meeting_preset.participants[0].name = 'Alterado';
  const first = queue.snapshot();
  first.items[0].options.meeting_preset.participants[0].embedding[0] = 0;
  first.items[0].options.meeting_preset.participants[0].samples = 500;
  const captured = queue.snapshot().items[0].options.meeting_preset;
  assert.equal(captured.participants[0].name, 'Ana');
  assert.equal(captured.participants[0].embedding[0], 1);
  assert.equal(captured.participants[0].samples, 1);
  const reopened = new JobQueue(() => { throw new Error('não iniciar'); }, () => {}, queue.snapshot().items);
  assert.deepEqual(reopened.snapshot().items[0].options.meeting_preset, captured);
});

test('operações IPC recusam aprendizado implícito, vetores da UI e seleção inválida', () => {
  const entry = { index: 0, start: 0, end: 2, text: 'fala', speaker: 'Ana' };
  const payload = { operation: 'learn-result', id: 'ana', data_path: path.resolve('fala.data.json'), expected_segments: [entry], confirmed: true };
  assert.equal(parseTaskPayload('voice-profiles', payload).payload.id, 'ana');
  for (const patch of [{ confirmed: false }, { expected_segments: [] }, { expected_segments: [entry, entry] }, { expected_segments: [{ ...entry, start: NaN }] }, { embedding: person.embedding }, { operation: 'learn' }, { data_path: 'relative.data.json' }]) assert.throws(() => parseTaskPayload('voice-profiles', { ...payload, ...patch }));
  assert.throws(() => parseTaskPayload('voice-profiles', { operation: 'save-preset', name: 'Equipe', person_ids: ['ana','ana'] }));
  assert.throws(() => parseTaskPayload('voice-profiles', { operation: 'delete-person' }));
});

test('resultado carrega sugestões e revisão sem transformar escore em probabilidade', async () => {
  const dir = await fs.mkdtemp(path.resolve('build/voices-node-'));
  try {
    const file = path.join(dir, 'fala.data.json');
    const match = { speaker: 'SPEAKER_00', label: 'Convidado / SPEAKER_00', person_id: 'ana', name: 'Ana', similarity: .7, status: 'suggestion', reviewed_name: 'Ana', review_status: 'accepted' };
    await fs.writeFile(file, JSON.stringify({ segments: [], diarization: { voice_matches: [match, { ...match, similarity: 'bad' }] } }));
    const result = await readOutputSummaryAsync(file);
    assert.deepEqual(result.voiceMatches, [match]);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('preferências guardam só o id do preset e recusam valores inválidos', () => {
  assert.equal(parsePreferences({ meeting_preset_id: 'team', options: { meeting_preset: null } }).meeting_preset_id, 'team');
  assert.equal(parsePreferences({ meeting_preset_id: '' }).meeting_preset_id, '');
  for (const invalid of [1, null, 'a\nb', 'x'.repeat(129)]) assert.throws(() => parsePreferences({ meeting_preset_id: invalid }));
  const page = readFileSync(path.join(root, 'src/pages/JobPage.tsx'), 'utf8');
  assert.match(page, /desktop\.save\(\{ options: \{ \.\.\.form, meeting_preset: null, input_path: undefined \}, meeting_preset_id: presetId \}\)/);
});

test('resultado sem identificação não expõe lista vazia e o Editor só fecha após recarregar o resumo', async () => {
  const dir = await fs.mkdtemp(path.resolve('build/voices-empty-'));
  try {
    const file = path.join(dir, 'fala.data.json');
    await fs.writeFile(file, JSON.stringify({ segments: [], diarization: { voice_matches: [] } }));
    assert.equal('voiceMatches' in await readOutputSummaryAsync(file), false);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
  const viewer = readFileSync(path.join(root, 'src/components/FileTabsViewer.tsx'), 'utf8');
  assert.match(viewer, /mode === 'edit' && summaryReady && !canEdit/);
});

test('painel do Editor oferece aceitar/corrigir com escore explícito e bloqueia aprendizado indevido', () => {
  const matches = [
    { speaker: 'SPEAKER_00', label: 'Convidado / SPEAKER_00', person_id: 'ana', name: 'Ana', similarity: 0.71, status: 'suggestion' },
    { speaker: 'SPEAKER_01', label: 'Bia', person_id: 'bia', name: 'Bia', similarity: 0.93, status: 'confirmed' },
    { speaker: 'SPEAKER_02', label: 'Ana', person_id: 'ana', name: 'Ana', similarity: 0.66, status: 'suggestion', reviewed_name: 'Ana', review_status: 'accepted' },
  ];
  const segments = [{ start: 0, end: 2, text: 'oi', speaker: 'Convidado / SPEAKER_00' }];
  const props = { dataPath: path.resolve('fala.data.json'), segments, indices: [0], dirty: false, busy: false, matches, onRename() {}, onCorrect() {} };
  const html = render(React.createElement(VoiceLearningPanel, props));
  assert.equal((html.match(/Aceitar sugestão: Ana/g) || []).length, 1, 'só sugestões ainda não revisadas oferecem aceitar');
  for (const speaker of ['SPEAKER_00', 'SPEAKER_01', 'SPEAKER_02']) assert.ok(html.includes(`Corrigir identificação de ${speaker}`));
  assert.ok(html.includes('0.710') && html.includes('não é probabilidade') && html.includes('Revisão: accepted'));
  assert.match(html, /<button type="button"[^>]*disabled=""[^>]*>Associar voz ao perfil de uma pessoa<\/button>/);
  assert.match(html, /<label for="[^"]+"[^>]*>Pessoa para associar voz<\/label><select aria-label="Pessoa para associar voz"/);
  assert.ok(render(React.createElement(VoiceLearningPanel, { ...props, dirty: true })).includes('Salve as edições antes de associar voz.'));
  assert.ok(render(React.createElement(VoiceLearningPanel, props), { running: true, activeId: 'job' }).includes('Aguarde a fila terminar ou pause-a'));
});

test('gestão de pessoas e presets tem nomes acessíveis, diálogo nativo e respeita a fila ocupada', () => {
  const html = render(React.createElement(VoiceProfilesPanel));
  for (const name of ['Nome da pessoa', 'Nome do preset']) assert.match(html, new RegExp(`<label for="[^"]+"[^>]*>${name}</label>`));
  assert.ok(html.includes('<legend class="text-xs font-semibold">Participantes esperados</legend>'));
  assert.match(html, /<dialog aria-labelledby="voice-confirm-title"/);
  assert.match(html, /data-dialog-initial-focus="[^"]*"[^>]*>Cancelar<\/button>/);
  assert.ok(html.includes('Cadastre pessoas antes de montar um preset.'));
  assert.ok(!html.includes('<select'), 'cadastros não podem ficar escondidos em dropdown');
  for (const action of ['Nova pessoa', 'Novo preset']) assert.match(html, new RegExp(`<button type="button"[^>]*>.*?${action}</button>`));
  assert.ok(!html.includes('Aguarde a fila ou a operação'));
  assert.ok(render(React.createElement(VoiceProfilesPanel), { running: true, activeId: 'job' }).includes('Aguarde a fila ou a operação em andamento terminar'));
  assert.ok(!render(React.createElement(VoiceProfilesPanel), { running: true, paused: true }).includes('Aguarde a fila ou a operação'));
});


test('preferências de legenda por pessoa atravessam IPC e snapshots sem alterar vetores nem itens da fila', () => {
  const source = bank();
  source.people[0].subtitle_preferences = { max_words: 4, target_cps: 17 };
  const snapshot = meetingSnapshot(source, 'team');
  const queue = new JobQueue(() => { throw new Error('não iniciar'); }, () => {});
  queue.enqueue([{ ...opts(), meeting_preset: snapshot }]);
  source.people[0].subtitle_preferences.max_words = 9;
  assert.equal(queue.snapshot().items[0].options.meeting_preset.participants[0].subtitle_preferences.max_words, 4);
  const payload = { operation: 'save-person', id: 'ana', name: 'Ana', subtitle_preferences: { max_words: 4 } };
  assert.deepEqual(parseTaskPayload('voice-profiles', payload).payload.subtitle_preferences, { max_words: 4 });
  for (const invalid of [null, [], { max_words: 0 }, { max_words: 61 }, { max_words: 1.5 }, { target_cps: Infinity }, { extra: 1 }]) {
    assert.throws(() => parseTaskPayload('voice-profiles', { ...payload, subtitle_preferences: invalid }));
    assert.throws(() => parseVoiceLibrary({ ...bank(), people: [{ ...person, subtitle_preferences: invalid }] }));
  }
  const cue = { id: 1, start: 0, end: 3, text: 'Fala de teste', speaker: 'Ana', style_override: {}, subtitle_preferences: { max_words: 2 } };
  const edited = parseTaskPayload('edit-transcript', { data_path: path.resolve('sessao.data.json'), expected_revision: 'a'.repeat(64), subtitle_cues: [cue] });
  assert.deepEqual(edited.payload.subtitle_cues[0].subtitle_preferences, { max_words: 2 });
});


test('histórico de ritmo é validado no snapshot e não pode ser injetado pelo renderer', () => {
  const speech_rhythm = { mean_cps: 15, m2: 50, samples: 3 };
  assert.deepEqual(parseMeetingPreset({ ...preset(), participants: [{ ...person, speech_rhythm }] }).participants[0].speech_rhythm, speech_rhythm);
  for (const invalid of [{ ...speech_rhythm, samples: 0 }, { ...speech_rhythm, m2: -1 }, { ...speech_rhythm, mean_cps: NaN }, { ...speech_rhythm, unexpected: 1 }]) assert.throws(() => parseMeetingPreset({ ...preset(), participants: [{ ...person, speech_rhythm: invalid }] }));
  assert.throws(() => parseTaskPayload('voice-profiles', { operation: 'save-person', id: 'ana', name: 'Ana', speech_rhythm }));
});

test('GI-81: lista de cadastros mostra contadores e ações, marca a edição e filtra sem acentos', () => {
  const item = (id, name, details, description) => ({ id, name, details, description, actions: React.createElement('button', { type: 'button', 'aria-label': `Editar pessoa ${name}` }, 'Editar') });
  const items = [item('z', 'Zé', ['Sem amostra de voz']), item('a', 'Ána', ['2 amostras de voz'], 'Equipe Produção')];
  const props = { title: 'Pessoas', items, editingId: 'a', loading: false, empty: 'Nenhuma pessoa cadastrada.', searchLabel: 'Buscar pessoa', newLabel: 'Nova pessoa', onNew() {} };
  const html = render(React.createElement(RecordList, props));
  assert.ok(html.includes('Pessoas (2)') && html.includes('2 amostras de voz') && html.includes('Equipe Produção'));
  assert.ok(html.indexOf('Ána') < html.indexOf('Zé'), 'ordem alfabética');
  assert.match(html, /<li data-record-id="a" aria-current="true"/);
  assert.equal((html.match(/aria-current/g) || []).length, 1);
  assert.match(html, /<input type="search" aria-label="Buscar pessoa"/);
  assert.ok(html.includes('aria-label="Editar pessoa Ána"'));

  assert.deepEqual(filterRecords(items, ' ANA ').map(i => i.id), ['a']);
  assert.deepEqual(filterRecords(items, 'producao').map(i => i.id), ['a']);
  assert.deepEqual(filterRecords(items, 'sem amostra').map(i => i.id), ['z']);
  assert.equal(filterRecords(items, '  ').length, 2);
  assert.equal(filterRecords(items, 'nada').length, 0);
  assert.deepEqual([0, 1, 2].map(n => countLabel(n, 'amostra', 'amostras')), ['0 amostras', '1 amostra', '2 amostras']);

  const none = render(React.createElement(RecordList, { ...props, items: [] }));
  assert.ok(none.includes('Nenhuma pessoa cadastrada.') && !none.includes('type="search"'));
  assert.ok(render(React.createElement(RecordList, { ...props, items: [], loading: true })).includes('Carregando…'));
});

test('GI-81: prévia da amostra aceita só mídia por caminho completo e sem campos extras', () => {
  const sample = path.resolve('voz.WAV');
  assert.equal(parseVoiceSampleRequest({ sourcePath: sample }), sample);
  for (const invalid of [null, sample, {}, { sourcePath: 'voz.wav' }, { sourcePath: path.resolve('voice_profiles.json') }, { sourcePath: path.resolve('sem-extensao') }, { sourcePath: `${sample}\n` }, { sourcePath: sample, end: 9000 }]) {
    assert.throws(() => parseVoiceSampleRequest(invalid));
  }
  const html = render(React.createElement(VoiceSamplePreview, { sourcePath: sample }));
  assert.ok(html.includes('voz.WAV') && html.includes('Preparando a amostra…'));
});

test('GI-81: prévia da amostra lê até 30 segundos em memória e não toca no original', async () => {
  const dir = await fs.mkdtemp(path.resolve('build/voices-sample-'));
  const wav = seconds => {
    const rate = 8000, data = Buffer.alloc(seconds * rate * 2), head = Buffer.alloc(44);
    head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
    head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28);
    head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
    return Buffer.concat([head, data]);
  };
  const noFfmpeg = { env: { PATH: '' }, existsSync: () => false };
  try {
    const long = path.join(dir, 'longa.wav'), short = path.join(dir, 'curta.wav'), bytes = wav(40);
    await fs.writeFile(long, bytes); await fs.writeFile(short, wav(2));
    const clip = await extractVoiceSample(long, noFfmpeg);
    assert.equal(clip.mimeType, 'audio/wav');
    assert.equal(clip.bytes.length, 44 + 30 * 8000 * 2, 'nunca passa dos 30 segundos usados no aprendizado');
    assert.equal((await extractVoiceSample(short, noFfmpeg)).bytes.length, 44 + 2 * 8000 * 2);
    assert.deepEqual(await fs.readFile(long), bytes);
    assert.deepEqual((await fs.readdir(dir)).sort(), ['curta.wav', 'longa.wav'], 'nenhum áudio temporário');
    await assert.rejects(() => extractVoiceSample(path.join(dir, 'ausente.wav'), noFfmpeg), /não encontrado/);
    await assert.rejects(() => extractVoiceSample(dir, noFfmpeg), /não encontrado/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
