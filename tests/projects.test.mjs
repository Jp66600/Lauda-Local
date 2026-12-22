import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  parseInfoResult,
  parseOptions,
  parsePreferences,
  parseProjectDossierExportRequest,
  parseTaskEvent,
  parseTaskPayload,
} from '../dist/electron/validation.js';
import { parseProjectLibrary, parseProjectSnapshot, projectSnapshot } from '../dist/electron/projects.js';
import { groupOutputWorks, hydrateWorkProjectsAsync, readOutputSummaryAsync } from '../dist/electron/storage.js';
import { JobQueue } from '../dist/electron/jobs.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(path.join(root, 'build'), { recursive: true });
const compiledDir = mkdtempSync(path.join(root, 'build', 'projects-ui-test-'));

await esbuild.build({
  entryPoints: [
    'src/components/ProjectsPanel.tsx',
    'src/components/ProjectDossierExporter.tsx',
    'src/components/TranscriptEditor.tsx',
    'src/components/transcriptEditorModel.ts',
    'src/desktop.tsx',
  ].map(file => path.join(root, file)),
  outdir: compiledDir,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
  outExtension: { '.js': '.mjs' },
  logLevel: 'silent',
});

const load = file => import(pathToFileURL(path.join(compiledDir, file)).href);
const { ProjectsPanel } = await load('components/ProjectsPanel.mjs');
const { ProjectDossierExporter } = await load('components/ProjectDossierExporter.mjs');
const { TranscriptEditor } = await load('components/TranscriptEditor.mjs');
const editorModel = await load('components/transcriptEditorModel.mjs');
const { Desktop, defaults } = await load('desktop.mjs');

test.after(() => rmSync(compiledDir, { recursive: true, force: true }));

const desktopValue = (queue = {}) => ({
  prefs: defaults,
  queue: { items: [], running: false, paused: false, activeId: null, ...queue },
  reconciliation: null,
  task: null,
  outputDir: '',
  save: async () => {},
  error: () => {},
  notify: () => {},
  runTask: async () => ({ ok: true }),
  reconcileSchedule: async () => ({}),
});

const render = (element, queue) =>
  renderToStaticMarkup(React.createElement(Desktop.Provider, { value: desktopValue(queue) }, element));

const sampleProject = () => ({
  id: 'proj-lybber',
  name: 'Lybber',
  description: 'Reuniões de produto',
  keywords: ['Lybber', 'Dashfull'],
  replacements: [
    { wrong: 'Líber', right: 'Lybber' },
    { wrong: 'dash ful', right: 'Dashfull' },
  ],
  meeting_preset_id: 'team-1',
});

const sampleLibrary = () => ({
  version: 1,
  projects: [structuredClone(sampleProject())],
});

test('GI-47: validação IPC de projetos, snapshots, preferências e fila imutável', () => {
  const lib = sampleLibrary();
  const snap = projectSnapshot(lib, 'proj-lybber');
  lib.projects[0].name = 'Alterado';
  lib.projects[0].keywords.push('Extra');
  assert.equal(snap.name, 'Lybber');
  assert.deepEqual(snap.keywords, ['Lybber', 'Dashfull']);

  const parsedOpts = parseOptions(
    {
      input_path: path.resolve('audio.wav'),
      output_dir: path.resolve('out'),
      project_snapshot: snap,
    },
    true,
  );
  assert.equal(parsedOpts.project_snapshot.id, 'proj-lybber');
  assert.equal(parseOptions({ project_snapshot: null }, true).project_snapshot, null);

  for (const bad of [
    null,
    true,
    { ...snap, extra: 1 },
    { ...snap, name: '   ' },
    { ...snap, replacements: [{ wrong: 'a', right: 'b' }, { wrong: 'A', right: 'c' }] },
  ]) {
    assert.throws(() => parseProjectSnapshot(bad));
  }

  assert.throws(() => parseProjectLibrary({ version: 2, projects: [] }));
  assert.throws(() => parseProjectLibrary({ version: 1, projects: [sampleProject(), { ...sampleProject(), id: 'other' }] }));
  assert.throws(() => parseInfoResult('projects', { library: { version: 99 } }));
  assert.throws(() => parseTaskEvent({ t: 'task-done', result: { ok: true, project_library: { version: 99 } } }));

  assert.equal(parsePreferences({ project_id: 'proj-lybber' }).project_id, 'proj-lybber');
  assert.throws(() => parsePreferences({ project_id: 'bad\nline' }));

  const validSave = parseTaskPayload('projects', {
    operation: 'save-project',
    name: 'Lybber',
    description: 'Desc',
    keywords: ['Lybber', 'lybber', 'KPI'],
    replacements: [{ wrong: 'Líber', right: 'Lybber' }],
    meeting_preset_id: null,
  });
  assert.deepEqual(validSave.payload.keywords, ['Lybber', 'KPI']);

  const validAssign = parseTaskPayload('projects', {
    operation: 'assign-job-project',
    data_path: path.resolve('trabalho.data.json'),
    project_id: null,
  });
  assert.equal(validAssign.payload.project_id, null);
  assert.throws(() => parseTaskPayload('projects', { operation: 'assign-job-project', data_path: 'rel.data.json', project_id: 'p1' }));

  // Imutabilidade do project_snapshot dentro da JobQueue.
  const queue = new JobQueue(() => { throw new Error('não iniciar'); }, () => {});
  const opts = {
    input_path: path.resolve('audio.wav'),
    output_dir: path.resolve('out'),
    project_snapshot: projectSnapshot(sampleLibrary(), 'proj-lybber'),
  };
  queue.enqueue([opts]);
  opts.project_snapshot.name = 'Mutado fora';
  opts.project_snapshot.keywords.push('Mutado');
  const first = queue.snapshot();
  first.items[0].options.project_snapshot.replacements[0].right = 'Errado';
  const stored = queue.snapshot().items[0].options.project_snapshot;
  assert.equal(stored.name, 'Lybber');
  assert.deepEqual(stored.keywords, ['Lybber', 'Dashfull']);
  assert.equal(stored.replacements[0].right, 'Lybber');
});

test('GI-47: readOutputSummaryAsync e hydrateWorkProjectsAsync carregam projeto e menções sem quebrar legado', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lauda-gi47-storage-'));
  try {
    const jobMeta = path.join(dir, 'Reuniao_18-12-2026', '.lauda');
    await fs.mkdir(jobMeta, { recursive: true });
    const dataPath = path.join(jobMeta, 'reuniao.data.json');
    const proj = sampleProject();
    await fs.writeFile(
      dataPath,
      JSON.stringify({
        segments: [{ id: 0, start: 1.0, end: 3.0, text: 'Lybber e Dashfull.', speaker: 'Ana' }],
        outputs: { zip: '' },
        project: proj,
        project_mentions: [
          {
            keyword: 'Lybber',
            count: 1,
            timestamps: [1.0],
            occurrences: [{ segment_index: 0, segment_id: 0, start: 1.0, end: 3.0, speaker: 'Ana', count: 1, excerpt: 'Lybber e Dashfull.' }],
          },
        ],
      }),
    );

    const summary = await readOutputSummaryAsync(dataPath);
    assert.deepEqual(summary.project, proj);
    assert.equal(summary.projectMentions.length, 1);
    assert.equal(summary.projectMentions[0].keyword, 'Lybber');

    const works = groupOutputWorks([{ path: dataPath, name: 'reuniao.data.json', type: 'json' }], []);
    await hydrateWorkProjectsAsync(works);
    assert.equal(works[0].projectId, 'proj-lybber');
    assert.equal(works[0].projectName, 'Lybber');

    // Resultado legado sem project continua intacto.
    const legacyPath = path.join(jobMeta, 'legacy.data.json');
    await fs.writeFile(legacyPath, JSON.stringify({ segments: [], outputs: { zip: '' } }));
    const legacySummary = await readOutputSummaryAsync(legacyPath);
    assert.equal('project' in legacySummary, false);
    assert.equal('projectMentions' in legacySummary, false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('GI-47: transcriptEditorModel executa busca, substituição e prévia/aplicação do glossário', () => {
  const base = [
    { id: 0, start: 0, end: 2, text: 'A Líber lançou o dash ful hoje, além de líberação.', speaker: 'Ana' },
    { id: 1, start: 2, end: 4, text: 'Lybber já está certa aqui, mas Líber aparece de novo.', speaker: 'Bruno' },
  ];
  const drafts = editorModel.createDraftSegments(base);

  // Palavra inteira ignora "líberação" ao buscar "Líber".
  const whole = editorModel.findTranscriptMatches(drafts, 'Líber', { matchCase: false, wholeWord: true });
  assert.equal(whole.matches.length, 2);
  assert.equal(whole.segmentCount, 2);

  // Diferenciar maiúsculas.
  const exactCase = editorModel.findTranscriptMatches(drafts, 'Lybber', { matchCase: true, wholeWord: true });
  assert.equal(exactCase.matches.length, 1);

  // Substituir único trecho.
  const single = editorModel.replaceSingleMatch(drafts, whole.matches[0], 'Lybber');
  assert.equal(single.changed, true);
  assert.match(single.next[0].text, /A Lybber lançou/);
  assert.match(single.next[0].text, /líberação/);

  // Substituir todas.
  const all = editorModel.replaceAllMatches(drafts, 'Líber', 'Lybber', { matchCase: false, wholeWord: true });
  assert.equal(all.replacements, 2);
  assert.equal(all.segmentsChanged, 2);

  // Prévia e aplicação do Glossário do Projeto (não altera o que já está igual a right).
  const preview = editorModel.previewGlossaryCorrections(drafts, sampleProject().replacements);
  assert.equal(preview.totalReplacements, 3);
  assert.equal(preview.segmentsChanged, 2);
  assert.equal(preview.next[0].text, 'A Lybber lançou o Dashfull hoje, além de líberação.');
  assert.equal(preview.next[1].text, 'Lybber já está certa aqui, mas Lybber aparece de novo.');

  // Destaques de busca.
  const parts = editorModel.splitTextWithHighlights('Olá Lybber hoje', 'lybber', { matchCase: false, wholeWord: true });
  assert.deepEqual(parts, [
    { text: 'Olá ', match: false },
    { text: 'Lybber', match: true },
    { text: ' hoje', match: false },
  ]);
});

test('GI-47: ProjectsPanel e TranscriptEditor renderizam controles acessíveis e botão de glossário', () => {
  const panelHtml = render(React.createElement(ProjectsPanel));
  for (const label of [
    'Novo projeto',
    'Carregando…',
    'Nome do projeto',
    'Descrição do projeto',
    'Preset de reunião vinculado (opcional)',
    'Keywords e nomes próprios (glossário)',
  ]) {
    assert.ok(panelHtml.includes(label), `Esperado rótulo ${label}`);
  }
  assert.ok(panelHtml.includes('Confirmar exclusão'));
  assert.ok(!panelHtml.includes('Projeto para editar'), 'projetos não podem ficar escondidos em dropdown');

  const segments = [{ id: 0, start: 0, end: 2, text: 'A Líber confirmou.', speaker: 'Ana' }];
  const drafts = editorModel.createDraftSegments(segments);
  const editorHtml = render(
    React.createElement(TranscriptEditor, {
      fileName: 'reuniao.transcript.txt',
      dataPath: path.resolve('reuniao.data.json'),
      segments,
      drafts,
      page: 0,
      pageSize: 100,
      initialIncludeVtt: false,
      density: 'equilibrada',
      busy: false,
      project: sampleProject(),
      onDraftsChange() {},
      onDiscardAll() {},
      onSaveSuccess: async () => {},
    }),
  );
  assert.ok(editorHtml.includes('Localizar / Substituir (Ctrl+H)'));
  assert.ok(editorHtml.includes('Aplicar correções do Glossário do Projeto'));
  assert.ok(editorHtml.includes('Prévia: 1 alteração(ões) em 1 trecho(s)'));
});

test('GI-79: validação IPC e renderização acessível do Dossiê do Projeto', () => {
  const valid = parseProjectDossierExportRequest({
    projectId: 'proj-lybber',
    format: 'pdf',
    dateFrom: '2026-12-01',
    dateTo: '2026-12-31',
    outputDir: path.resolve('saida'),
  });
  assert.equal(valid.projectId, 'proj-lybber');
  assert.equal(valid.format, 'pdf');
  assert.equal(valid.dateFrom, '2026-12-01');
  assert.equal(valid.dateTo, '2026-12-31');

  assert.throws(() => parseProjectDossierExportRequest({ projectId: ' ', format: 'pdf' }), /obrigatório|inválid/i);
  assert.throws(() => parseProjectDossierExportRequest({ projectId: 'p1', format: 'txt' }), /Formato/);
  assert.throws(() => parseProjectDossierExportRequest({ projectId: 'p1', format: 'md', dateFrom: '2026-02-30' }), /Data inválida/);
  assert.throws(() => parseProjectDossierExportRequest({ projectId: 'p1', format: 'docx', dateFrom: '2026-12-20', dateTo: '2026-12-01' }), /posterior/);
  assert.throws(() => parseProjectDossierExportRequest({ projectId: 'p1', format: 'md', filePath: 'relativo.md' }), /Caminho completo/);
  assert.throws(() => parseProjectDossierExportRequest({ projectId: 'p1', format: 'md', extra: 1 }), /Campo desconhecido/);

  const exporterHtml = render(
    React.createElement(ProjectDossierExporter, {
      projectId: 'proj-lybber',
      projectName: 'Lybber',
      projects: [{ id: 'proj-lybber', name: 'Lybber' }],
      onSelectProject() {},
    }),
  );
  for (const label of [
    'Dossiê do Projeto',
    'Projeto para exportar dossiê',
    'Data inicial do dossiê',
    'Data final do dossiê',
    'Exportar Markdown (.md)',
    'Exportar DOCX (.docx)',
    'Exportar PDF (.pdf)',
  ]) {
    assert.ok(exporterHtml.includes(label), `Esperado rótulo ${label}`);
  }
  assert.ok(exporterHtml.includes('Processado de') && exporterHtml.includes('Processado até'), 'o período diz qual data usa');
  assert.ok(!exporterHtml.includes('aria-expanded'));

  const collapsed = render(React.createElement(ProjectDossierExporter, { projectId: 'proj-lybber', projectName: 'Lybber', collapsible: true }));
  assert.match(collapsed, /aria-expanded="false" aria-controls="([^"]+)"[\s\S]*Exportar dossiê do projeto<\/button><div id="\1" hidden=""/);
});
