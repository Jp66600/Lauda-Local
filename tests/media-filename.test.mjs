import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
const compiledDir = fs.mkdtempSync(path.join(root, 'build', 'media-fn-test-'));

await esbuild.build({
  entryPoints: [
    path.join(root, 'src/desktop.tsx'),
    path.join(root, 'src/App.tsx'),
    path.join(root, 'src/components/MediaFileName.tsx'),
    path.join(root, 'src/components/Header.tsx'),
    path.join(root, 'src/components/ProgressBar.tsx'),
    path.join(root, 'src/components/QueuePanel.tsx'),
    path.join(root, 'src/components/MediaSyncPlayer.tsx'),
    path.join(root, 'src/components/FileTabsViewer.tsx'),
    path.join(root, 'src/components/GlobalSearchModal.tsx'),
    path.join(root, 'src/components/CheckpointsPanel.tsx'),
    path.join(root, 'src/components/WatchFoldersPanel.tsx'),
    path.join(root, 'src/pages/JobPage.tsx'),
    path.join(root, 'src/pages/ResultsPage.tsx'),
    path.join(root, 'src/pages/FilesPage.tsx'),
    path.join(root, 'src/pages/VideoEditorPage.tsx'),
  ],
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

const load = rel => import(pathToFileURL(path.join(compiledDir, rel)).href);

const { Desktop, Field, defaults } = await load('desktop.mjs');
const { MediaFileName, renderTextWithMediaFileNames } = await load('components/MediaFileName.mjs');
const { Header } = await load('components/Header.mjs');
const { ProgressBar } = await load('components/ProgressBar.mjs');
const { QueuePanel } = await load('components/QueuePanel.mjs');
const { MediaSyncPlayer } = await load('components/MediaSyncPlayer.mjs');
const { FileTabsViewer } = await load('components/FileTabsViewer.mjs');
const { GlobalSearchModal } = await load('components/GlobalSearchModal.mjs');
const { CheckpointsPanel } = await load('components/CheckpointsPanel.mjs');
const { WatchFoldersPanel } = await load('components/WatchFoldersPanel.mjs');
const { JobPage } = await load('pages/JobPage.mjs');
const { ResultsPage } = await load('pages/ResultsPage.mjs');
const { FilesPage } = await load('pages/FilesPage.mjs');
const { VideoEditorPage } = await load('pages/VideoEditorPage.mjs');
const { App } = await load('App.mjs');

test.after(() => {
  fs.rmSync(compiledDir, { recursive: true, force: true });
});

function renderWithDesktop(element, overrides = {}) {
  const ctx = {
    prefs: { ...defaults, options: { ...defaults.options, output_dir: path.resolve('saida') } },
    queue: { items: [], running: false, paused: false, activeId: null, schedule: null, controlState: 'idle', controlMessage: null, stopped: false },
    reconciliation: null,
    task: null,
    outputDir: path.resolve('saida'),
    save: async () => {},
    error: () => {},
    notify: () => {},
    runTask: async () => ({ ok: true }),
    reconcileSchedule: async () => ({
      status: 'ok',
      message: '',
      orphanTasks: [],
      checkedAt: new Date().toISOString(),
      canRepair: false,
      canKeepInApp: false,
      canRemoveTasks: false,
    }),
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(Desktop.Provider, { value: ctx }, element));
}

function parseHexColor(hex) {
  const clean = hex.replace('#', '');
  return [0, 2, 4].map(i => parseInt(clean.slice(i, i + 2), 16));
}

function relativeLuminance(hex) {
  const [r, g, b] = parseHexColor(hex).map(channel => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgHex, bgHex) {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractCssBlock(css, selectorPattern) {
  const match = css.match(selectorPattern);
  assert.ok(match, `Bloco CSS não encontrado para ${selectorPattern}`);
  return match[1];
}

function extractVar(block, name) {
  const match = block.match(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})\\s*;`));
  assert.ok(match, `Variável ${name} não encontrada`);
  return match[1].toUpperCase();
}

test('GI-52: token --lauda-media-name atende WCAG AA (>= 4.5:1), forced-colors e é distinto nos temas claro e escuro', () => {
  const css = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8');
  const tw = fs.readFileSync(path.join(root, 'tailwind.config.js'), 'utf8');
  assert.match(tw, /media:\s*themeColor\('--lauda-media-name'\)/);
  assert.match(css, /@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*--lauda-media-name:\s*LinkText\s*;/);

  const lightBlock = extractCssBlock(css, /:root\s*\{([\s\S]*?)\n\}/);
  const darkBlock = extractCssBlock(css, /\.dark\s*\{([\s\S]*?)\n\}/);

  for (const [themeName, block] of [['claro', lightBlock], ['escuro', darkBlock]]) {
    const media = extractVar(block, '--lauda-media-name');
    const ink = extractVar(block, '--lauda-ink');
    const accent = extractVar(block, '--lauda-accent');
    const accentWarm = extractVar(block, '--lauda-accent-warm');
    const danger = extractVar(block, '--lauda-danger');

    assert.notEqual(media, ink, `${themeName}: cor de mídia deve diferir de ink`);
    assert.notEqual(media, accent, `${themeName}: cor de mídia deve diferir de accent`);
    assert.notEqual(media, accentWarm, `${themeName}: cor de mídia deve diferir de accent-warm`);
    assert.notEqual(media, danger, `${themeName}: cor de mídia deve diferir de danger`);

    for (const bgName of ['--lauda-canvas', '--lauda-paper', '--lauda-surface', '--lauda-button']) {
      const bg = extractVar(block, bgName);
      const ratio = contrastRatio(media, bg);
      assert.ok(ratio >= 4.5, `${themeName}: contraste ${media} sobre ${bgName} (${bg}) = ${ratio.toFixed(2)} < 4.5`);
    }
  }
});

test('GI-52: MediaFileName, Field com rótulo rico e renderTextWithMediaFileNames preservam acessibilidade e segurança', () => {
  const fnHtml = renderToStaticMarkup(
    React.createElement(MediaFileName, {
      name: 'reuniao_diretoria.mp4',
      title: 'C:\\Videos\\reuniao_diretoria.mp4',
      truncate: true,
      breakAll: true,
      'data-testid': 'media-chip',
    }),
  );
  assert.match(fnHtml, /data-media-file="true"/);
  assert.match(fnHtml, /data-testid="media-chip"/);
  assert.match(fnHtml, /text-lauda-media/);
  assert.match(fnHtml, /font-semibold/);
  assert.match(fnHtml, /truncate/);
  assert.match(fnHtml, /break-all/);
  assert.match(fnHtml, /title="C:\\Videos\\reuniao_diretoria\.mp4"/);
  assert.match(fnHtml, />reuniao_diretoria\.mp4</);

  assert.equal(renderToStaticMarkup(React.createElement(MediaFileName, { name: '' })), '');

  const fieldHtml = renderToStaticMarkup(
    React.createElement(
      Field,
      {
        label: React.createElement(
          React.Fragment,
          null,
          'Falantes esperados (',
          React.createElement(MediaFileName, { name: 'entrevista.mkv' }),
          ')',
        ),
        hint: 'Dica de teste',
      },
      React.createElement('input', { type: 'text', 'aria-label': 'Nomes esperados em entrevista.mkv' }),
    ),
  );
  const forId = fieldHtml.match(/<label for="([^"]+)"/)?.[1];
  const inputId = fieldHtml.match(/<input[^>]*id="([^"]+)"/)?.[1];
  assert.ok(forId && forId === inputId, 'Field com label JSX deve manter associação label->input');
  assert.match(fieldHtml, /<label[^>]*>Falantes esperados \(<span data-media-file="true" class="text-lauda-media font-semibold">entrevista\.mkv<\/span>\)<\/label>/);

  const safeMsgHtml = renderToStaticMarkup(
    React.createElement('span', null, renderTextWithMediaFileNames('Detectado: C:\\Gravacoes\\aula_<script>.mp4; aguardando.')),
  );
  assert.match(safeMsgHtml, /data-media-file="true"[^>]*>aula_&lt;script&gt;\.mp4</);
  assert.ok(!safeMsgHtml.includes('<script>'));
});

test('GI-52: Header, ProgressBar e QueuePanel aplicam MediaFileName sem quebrar aria-label ou contadores', () => {
  const activeItem = {
    id: 'job-1',
    name: 'reuniao_semanal.mp4',
    options: { ...defaults.options, input_path: 'C:\\Media\\reuniao_semanal.mp4', output_dir: 'C:\\Saida' },
    status: 'running',
    stage: 'asr',
    fraction: 0.45,
    message: 'Transcrevendo',
  };
  const pendingItem = {
    id: 'job-2',
    name: 'entrevista_final.wav',
    options: { ...defaults.options, input_path: 'C:\\Media\\entrevista_final.wav', output_dir: 'C:\\Saida' },
    status: 'pending',
    stage: 'probe',
    fraction: 0,
    message: 'Na fila',
  };
  const doneItem = {
    id: 'job-3',
    name: 'workshop_produto.mkv',
    options: { ...defaults.options, input_path: 'C:\\Media\\workshop_produto.mkv', output_dir: 'C:\\Saida' },
    status: 'done',
    stage: 'render',
    fraction: 1,
    message: 'Concluído',
  };

  const activeHeader = renderToStaticMarkup(
    React.createElement(Header, {
      title: 'Novo trabalho',
      darkMode: false,
      onToggleTheme: () => {},
      queue: { items: [activeItem], running: true, paused: false, activeId: 'job-1', schedule: null },
      onOpenQueue: () => {},
    }),
  );
  assert.match(activeHeader, /data-media-file="true"[^>]*>reuniao_semanal\.mp4</);
  assert.match(activeHeader, /aria-label="Atividade em andamento: reuniao_semanal\.mp4,/);

  const pausedHeader = renderToStaticMarkup(
    React.createElement(Header, {
      title: 'Novo trabalho',
      darkMode: true,
      onToggleTheme: () => {},
      queue: { items: [pendingItem], running: false, paused: true, activeId: null, schedule: null },
      lastFinishedItem: doneItem,
      onOpenQueue: () => {},
      onOpenResult: () => {},
    }),
  );
  assert.ok(!pausedHeader.includes('data-media-file="true"'), 'Contador "1 na fila" não deve receber destaque de nome de arquivo');

  const finishedHeader = renderToStaticMarkup(
    React.createElement(Header, {
      title: 'Novo trabalho',
      darkMode: false,
      onToggleTheme: () => {},
      queue: { items: [doneItem], running: false, paused: false, activeId: null, schedule: null },
      lastFinishedItem: doneItem,
      onOpenQueue: () => {},
      onOpenResult: () => {},
    }),
  );
  assert.match(finishedHeader, /Concluído: <span data-media-file="true"[^>]*>workshop_produto\.mkv</);

  const pbHtml = renderToStaticMarkup(
    React.createElement(ProgressBar, { stage: 'asr', fraction: 0.45, message: 'Transcrevendo', item: activeItem }),
  );
  assert.match(pbHtml, /data-media-file="true"[^>]*>reuniao_semanal\.mp4</);

  const queueHtml = renderWithDesktop(React.createElement(QueuePanel), {
    queue: { items: [activeItem, pendingItem], running: true, paused: false, activeId: 'job-1', schedule: null, controlState: 'running', controlMessage: null, stopped: false },
  });
  assert.match(queueHtml, /data-media-file="true"[^>]*>reuniao_semanal\.mp4</);
  assert.match(queueHtml, /data-media-file="true"[^>]*>entrevista_final\.wav</);
  assert.match(queueHtml, /aria-label="entrevista_final\.wav, na fila, posição 1 de 1\./);
});

test('GI-52: FileTabsViewer, MediaSyncPlayer, JobPage, ResultsPage, FilesPage, VideoEditorPage, GlobalSearchModal, CheckpointsPanel, WatchFoldersPanel e App compilam e integram MediaFileName', () => {
  const mappedFiles = [
    'src/App.tsx',
    'src/pages/JobPage.tsx',
    'src/components/QueuePanel.tsx',
    'src/components/ProgressBar.tsx',
    'src/components/Header.tsx',
    'src/components/MediaSyncPlayer.tsx',
    'src/pages/ResultsPage.tsx',
    'src/components/FileTabsViewer.tsx',
    'src/pages/FilesPage.tsx',
    'src/pages/VideoEditorPage.tsx',
    'src/components/GlobalSearchModal.tsx',
    'src/components/CheckpointsPanel.tsx',
    'src/components/WatchFoldersPanel.tsx',
  ];
  for (const rel of mappedFiles) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.match(src, /MediaFileName|renderTextWithMediaFileNames/, `${rel} deve utilizar MediaFileName`);
  }

  const viewerHtml = renderWithDesktop(
    React.createElement(FileTabsViewer, {
      outputDir: path.resolve('saida'),
      fileExtensions: ['.transcript.txt'],
      emptyMessage: 'Vazio',
      suppliedFiles: [
        { name: 'sessao_01.transcript.txt', path: path.resolve('saida/sessao_01.transcript.txt'), relativePath: 'sessao_01.transcript.txt', size: 120, mtimeMs: 1 },
      ],
      suppliedPath: path.resolve('saida/sessao_01.transcript.txt'),
    }),
  );
  assert.match(viewerHtml, /role="group" aria-label="Arquivos de resultado disponíveis"/);

  const playerHtml = renderWithDesktop(
    React.createElement(MediaSyncPlayer, {
      dataPath: path.resolve('saida/sessao_01.data.json'),
      mediaAvailable: true,
      segments: [{ id: 0, start: 0, end: 2, text: 'Olá', speaker: 'Ana' }],
      activeSegmentIndex: -1,
      autoFollow: true,
      onAutoFollowChange: () => {},
      onTimeUpdate: () => {},
      onPlayStateChange: () => {},
    }),
  );
  assert.match(playerHtml, /aria-label="Player contínuo sincronizado"/);

  // Confirma que todas as telas/componentes importaram e renderizaram sem erro de SSR.
  for (const element of [
    React.createElement(JobPage),
    React.createElement(ResultsPage),
    React.createElement(FilesPage),
    React.createElement(VideoEditorPage, { onDirtyChange: () => {} }),
    React.createElement(GlobalSearchModal, { open: false, onClose: () => {}, onSelectResult: () => {} }),
    React.createElement(CheckpointsPanel),
    React.createElement(WatchFoldersPanel),
    React.createElement(App),
  ]) {
    const html = renderWithDesktop(element);
    assert.ok(html.length > 0);
  }
});

test('Tema: cores lauda geram variações translúcidas e continuam opacas sem modificador', async () => {
  const { default: postcss } = await import('postcss');
  const { default: tailwind } = await import('tailwindcss');
  const { default: config } = await import('../tailwind.config.js');
  const raw = 'bg-lauda-accent/15 border-lauda-line/60 bg-lauda-danger/10 bg-lauda-paper';
  const { css } = await postcss([tailwind({ ...config, content: [{ raw }] })]).process('@tailwind utilities;', { from: undefined });
  assert.match(css, /\.bg-lauda-accent\\\/15\s*\{[^}]*var\(--lauda-accent\) calc\(0\.15 \* 100%\)/);
  assert.match(css, /\.border-lauda-line\\\/60\s*\{[^}]*calc\(0\.6 \* 100%\)/);
  assert.match(css, /\.bg-lauda-danger\\\/10\s*\{/);
  assert.match(css, /\.bg-lauda-paper\s*\{[^}]*--tw-bg-opacity: 1;/);
});
