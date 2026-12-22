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
const compiledDir = fs.mkdtempSync(path.join(root, 'build', 'a11y-test-'));

await esbuild.build({
  entryPoints: [
    path.join(root, 'src/accessibility.ts'),
    path.join(root, 'src/App.tsx'),
    path.join(root, 'src/components/Sidebar.tsx'),
    path.join(root, 'src/components/Header.tsx'),
    path.join(root, 'src/components/ProgressBar.tsx'),
    path.join(root, 'src/components/QueuePanel.tsx'),
    path.join(root, 'src/components/FileTabsViewer.tsx'),
    path.join(root, 'src/components/CheckpointsPanel.tsx'),
    path.join(root, 'src/components/MigrationPanel.tsx'),
    path.join(root, 'src/pages/JobPage.tsx'),
    path.join(root, 'src/pages/FilesPage.tsx'),
    path.join(root, 'src/pages/LogPage.tsx'),
    path.join(root, 'src/pages/LimitsPage.tsx'),
    path.join(root, 'src/pages/SettingsPage.tsx'),
    path.join(root, 'src/pages/HelpPage.tsx'),
    path.join(root, 'src/desktop.tsx'),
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

const a11y = await import(pathToFileURL(path.join(compiledDir, 'accessibility.mjs')).href);
const { App } = await import(pathToFileURL(path.join(compiledDir, 'App.mjs')).href);
const { Sidebar } = await import(pathToFileURL(path.join(compiledDir, 'components/Sidebar.mjs')).href);
const { Header } = await import(pathToFileURL(path.join(compiledDir, 'components/Header.mjs')).href);
const { ProgressBar } = await import(pathToFileURL(path.join(compiledDir, 'components/ProgressBar.mjs')).href);
const { QueuePanel } = await import(pathToFileURL(path.join(compiledDir, 'components/QueuePanel.mjs')).href);
const { FileTabsViewer } = await import(pathToFileURL(path.join(compiledDir, 'components/FileTabsViewer.mjs')).href);
const { MigrationPanel } = await import(pathToFileURL(path.join(compiledDir, 'components/MigrationPanel.mjs')).href);
const { JobPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/JobPage.mjs')).href);
const { FilesPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/FilesPage.mjs')).href);
const { LogPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/LogPage.mjs')).href);
const { LimitsPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/LimitsPage.mjs')).href);
const { SettingsPage } = await import(pathToFileURL(path.join(compiledDir, 'pages/SettingsPage.mjs')).href);
const { HelpPage, HELP_TOPICS, SHORTCUT_GROUPS, filterHelpTopics, filterShortcutGroups } = await import(pathToFileURL(path.join(compiledDir, 'pages/HelpPage.mjs')).href);
const { Desktop, defaults } = await import(pathToFileURL(path.join(compiledDir, 'desktop.mjs')).href);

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

function assertButtonsHaveAccessibleNames(html, label) {
  const buttons = [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)];
  assert.ok(buttons.length > 0, `${label}: nenhum botão encontrado`);
  for (const [, attrs, inner] of buttons) {
    const visibleText = inner.replace(/<[^>]+>/g, '').trim();
    const ariaLabel = attrs.match(/\baria-label="([^"]+)"/)?.[1]?.trim() || '';
    const ariaLabelledBy = attrs.match(/\baria-labelledby="([^"]+)"/)?.[1]?.trim() || '';
    assert.ok(
      Boolean(visibleText || ariaLabel || ariaLabelledBy),
      `${label}: botão sem nome acessível (<button${attrs}>${inner}</button>)`,
    );
  }
}

test('GI-65: revelar um alvo rola somente o contêiner indicado e preserva alvos já visíveis', () => {
  const container = {
    scrollTop: 100, scrollLeft: 25, clientTop: 2, clientHeight: 200,
    contains: target => target.inside,
    getBoundingClientRect: () => ({ top: 50 }),
  };
  const target = (top, height = 20, inside = true) => ({ inside, getBoundingClientRect: () => ({ top, bottom: top + height, height }) });
  a11y.scrollWithin(target(80), container);
  assert.equal(container.scrollTop, 100, 'alvo visível não deve causar salto');
  a11y.scrollWithin(target(300), container);
  assert.equal(container.scrollTop, 168, 'alvo abaixo fica na borda inferior, descontando a borda');
  a11y.scrollWithin(target(30), container);
  assert.equal(container.scrollTop, 146, 'alvo acima fica na borda superior');
  a11y.scrollWithin(target(20, 300), container);
  assert.equal(container.scrollTop, 146, 'alvo maior cobrindo a área não deve causar salto');
  a11y.scrollWithin(target(300, 300), container);
  assert.equal(container.scrollTop, 394, 'alvo maior abaixo alinha o início');
  a11y.scrollWithin(target(0, 230), container);
  assert.equal(container.scrollTop, 372, 'alvo maior acima alinha o fim');
  a11y.scrollWithin(target(80), container, 'start');
  assert.equal(container.scrollTop, 400, 'start alinha até um alvo visível');
  a11y.scrollWithin(target(500, 20, false), container);
  a11y.scrollWithin(null, container);
  a11y.scrollWithin(target(500), null);
  assert.equal(container.scrollTop, 400, 'alvos fora do contêiner e refs vazias são ignorados');
  assert.equal(container.scrollLeft, 25, 'não altera a rolagem horizontal');
});

test('GI-21: formatadores de leitura de horários e durações para leitor de tela', () => {
  assert.equal(a11y.parseClockTimestamp('00:01:23,450'), 83.45);
  assert.equal(a11y.parseClockTimestamp('01:02:03.000'), 3723);
  assert.equal(a11y.parseClockTimestamp('04:05'), 245);
  assert.equal(a11y.parseClockTimestamp('invalido'), null);

  assert.equal(a11y.formatSpokenDuration(0), '0 segundos');
  assert.equal(a11y.formatSpokenDuration(65), '1 minuto e 5 segundos');
  assert.equal(a11y.formatSpokenDuration(3661), '1 hora, 1 minuto e 1 segundo');

  assert.equal(
    a11y.formatSpokenSubtitleRange('00:01:23,450 --> 00:01:27,800'),
    'De 1 minuto e 23 segundos até 1 minuto e 28 segundos',
  );
  assert.equal(
    a11y.formatSpokenClockRange(60, 125),
    'De 1 minuto até 2 minutos e 5 segundos',
  );

  const iso = '2026-12-17T15:30:00.000Z';
  assert.match(a11y.formatDisplayDateTime(iso), /\d{2}\/\d{2}\/\d{4}/);
  assert.match(a11y.formatSpokenDateTime(iso), /dezembro/i);
  assert.equal(a11y.formatSpokenDateTime('invalido'), 'data não informada');
});

test('GI-21: shell, navegação, progresso, fila e agendamento têm semântica e nomes acessíveis', () => {
  const appHtml = renderToStaticMarkup(React.createElement(App));
  assert.match(appHtml, /href="#main-content"[^>]*class="skip-link visually-hidden"/);
  assert.match(appHtml, /<main id="main-content" tabindex="-1"/);
  assert.match(appHtml, /<nav aria-label="Navegação principal"/);
  assert.match(appHtml, /aria-current="page"/);
  assertButtonsHaveAccessibleNames(appHtml, 'App');

  const headerHtml = renderToStaticMarkup(React.createElement(Header, { darkMode: false, onToggleTheme: () => {}, title: 'Novo Trabalho' }));
  assert.match(headerHtml, /<h2[^>]*>Novo Trabalho<\/h2>/);
  assertButtonsHaveAccessibleNames(headerHtml, 'Header');

  const progressHtml = renderToStaticMarkup(React.createElement(ProgressBar, { stage: 'asr', fraction: 0.42, message: 'Transcrevendo trecho 3' }));
  assert.match(progressHtml, /role="progressbar"/);
  assert.match(progressHtml, /aria-valuemin="0"/);
  assert.match(progressHtml, /aria-valuemax="100"/);
  assert.match(progressHtml, /aria-valuenow="42"/);
  assert.match(progressHtml, /aria-valuetext="42% — Transcrevendo áudio \(STT\)"/);
  assert.match(progressHtml, /<p role="status" class="sr-only">/);

  const queueHtml = renderWithDesktop(React.createElement(QueuePanel), {
    queue: {
      items: [
        {
          id: 'job-1',
          name: 'reuniao.wav',
          options: { ...defaults.options, input_path: path.resolve('reuniao.wav'), output_dir: path.resolve('saida') },
          status: 'running',
          stage: 'asr',
          fraction: 0.5,
          message: 'Em andamento',
        },
        {
          id: 'job-2',
          name: 'entrevista.mp4',
          options: { ...defaults.options, input_path: path.resolve('entrevista.mp4'), output_dir: path.resolve('saida') },
          status: 'pending',
          stage: 'probe',
          fraction: 0,
          message: 'Na fila',
        },
      ],
      running: true,
      paused: false,
      activeId: 'job-1',
      schedule: { id: 's1', startsAt: '2026-12-17T18:30:00.000Z', launchWhenClosed: false, wakeComputer: false },
      controlState: 'idle',
      controlMessage: null,
      stopped: false,
    },
  });
  assert.match(queueHtml, /aria-label="Subir entrevista\.mp4 na fila"/);
  assert.match(queueHtml, /aria-label="Descer entrevista\.mp4 na fila"/);
  assert.match(queueHtml, /aria-label="Remover entrevista\.mp4 da fila"/);
  assert.match(queueHtml, /<time dateTime="2026-12-17T18:30:00\.000Z">/);
  assertButtonsHaveAccessibleNames(queueHtml, 'QueuePanel');
});

test('GI-21: todas as páginas principais mantêm botões nomeados, labels associados e diálogos seguros', () => {
  const sidebarHtml = renderToStaticMarkup(React.createElement(Sidebar, { currentPage: 'files', onPageChange: () => {} }));
  assert.match(sidebarHtml, /aria-label="Navegação principal"/);
  assertButtonsHaveAccessibleNames(sidebarHtml, 'Sidebar');

  const viewerHtml = renderWithDesktop(
    React.createElement(FileTabsViewer, { outputDir: path.resolve('saida'), fileExtensions: ['.srt'], emptyMessage: 'Vazio', allowBackfill: true }),
  );
  assertButtonsHaveAccessibleNames(viewerHtml, 'FileTabsViewer');

  const filesHtml = renderWithDesktop(React.createElement(FilesPage));
  assert.match(filesHtml, /<caption id="history-table-caption" class="sr-only">/);
  assert.match(filesHtml, /<caption id="checkpoints-table-caption" class="sr-only">/);
  assert.match(filesHtml, /data-dialog-initial-focus/);
  assertButtonsHaveAccessibleNames(filesHtml, 'FilesPage');

  const jobHtml = renderWithDesktop(React.createElement(JobPage));
  assert.doesNotMatch(jobHtml, /<label\b[^>]*>(?:(?!<\/label>)[\s\S])*?<button/);
  assertButtonsHaveAccessibleNames(jobHtml, 'JobPage');

  const logHtml = renderWithDesktop(React.createElement(LogPage));
  assert.match(logHtml, /aria-label="Procurar no registro"/);
  assert.match(logHtml, /<div tabindex="0" role="region" aria-label="Conteúdo do registro"/);
  assertButtonsHaveAccessibleNames(logHtml, 'LogPage');

  const limitsHtml = renderWithDesktop(React.createElement(LimitsPage));
  assert.match(limitsHtml, /aria-valuetext="60 por cento"/);
  assertButtonsHaveAccessibleNames(limitsHtml, 'LimitsPage');

  const settingsHtml = renderWithDesktop(React.createElement(SettingsPage));
  assert.doesNotMatch(settingsHtml, /<label\b[^>]*>(?:(?!<\/label>)[\s\S])*?<button/);
  assert.match(settingsHtml, /data-testid="settings-sticky-header"[^>]*class="[^"]*sticky[^"]*-top-6[^"]*-mx-6[^"]*bg-lauda-canvas/);
  assertButtonsHaveAccessibleNames(settingsHtml, 'SettingsPage');

  const migrationHtml = renderWithDesktop(React.createElement(MigrationPanel));
  assert.doesNotMatch(migrationHtml, /<label\b[^>]*>(?:(?!<\/label>)[\s\S])*?<button/);
  assert.match(migrationHtml, /aria-labelledby="migration-confirm-title"/);
  assertButtonsHaveAccessibleNames(migrationHtml, 'MigrationPanel');

  const helpHtml = renderWithDesktop(React.createElement(HelpPage));
  assert.match(helpHtml, /Filtrar tópicos e atalhos/);
  assert.match(helpHtml, /Atalhos de teclado/);
  assertButtonsHaveAccessibleNames(helpHtml, 'HelpPage');
});

test('GI-72: tela de Ajuda reflete os fluxos atuais, lista atalhos por contexto e filtra tópicos/atalhos', () => {
  const helpHtml = renderWithDesktop(React.createElement(HelpPage));
  // Não referencia combos antigos, campo "objetivo" em pastas monitoradas ou "clique em Verificar"
  assert.doesNotMatch(helpHtml, /Reunião com falantes|Legendar vídeo|pasta local, objetivo|clique em Verificar/i);
  // Fluxos atuais: seleção independente (GI-59), dois modelos (GI-63), ciclo automático (GI-62), Simples/Avançada (GI-64), Vulkan/CUDA (GI-68)
  assert.match(helpHtml, /O que você quer fazer\?/);
  assert.match(helpHtml, /Modelo de Transcrição \(Whisper\)/);
  assert.match(helpHtml, /Modelo de Resumo, Títulos e Busca Inteligente \(Ollama\)/);
  assert.match(helpHtml, /Simples/);
  assert.match(helpHtml, /Avançada/);
  // Teclas alternativas não podem parecer combinação; o histórico de perguntas é salvo no trabalho (GI-74).
  const shortcutText = helpHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const label of ['Home ou End', '↑ ou ↓', 'J ou ←', 'Shift + ← ou →', 'Ctrl + Shift + Z', 'Alt + ↑']) assert.ok(shortcutText.includes(label), label);
  assert.doesNotMatch(shortcutText, /Home \+ End|em memória durante a sessão/);
  assert.match(helpHtml, /iniciado automaticamente sob demanda/);
  assert.match(helpHtml, /GPU Vulkan/);

  // Quadro de atalhos por contexto
  assert.deepEqual(
    SHORTCUT_GROUPS.map(group => group.id),
    ['global', 'queue', 'transcript', 'video'],
  );
  for (const snippet of ['Ctrl', 'K', 'H', 'Z', 'Espaço', 'Alt', '↑', '↓', 'Delete', 'S']) {
    assert.ok(helpHtml.includes(snippet), `Ajuda deve documentar tecla/atalho ${snippet}`);
  }

  // Filtro normaliza acentos e encontra tanto tópicos quanto atalhos
  assert.equal(filterHelpTopics(HELP_TOPICS, '').length, HELP_TOPICS.length);
  assert.ok(filterHelpTopics(HELP_TOPICS, 'video').some(topic => topic.page === 'video'));
  assert.ok(filterHelpTopics(HELP_TOPICS, 'vulkan').some(topic => topic.page === 'limits'));
  assert.equal(filterHelpTopics(HELP_TOPICS, 'termo-inexistente-xyz').length, 0);

  const ctrlKGroups = filterShortcutGroups(SHORTCUT_GROUPS, 'Ctrl');
  assert.ok(ctrlKGroups.some(group => group.id === 'global'));
  assert.ok(filterShortcutGroups(SHORTCUT_GROUPS, 'Espaço').some(group => group.id === 'transcript'));
  assert.ok(filterShortcutGroups(SHORTCUT_GROUPS, 'Espaço').some(group => group.id === 'video'));
  assert.equal(filterShortcutGroups(SHORTCUT_GROUPS, 'termo-inexistente-xyz').length, 0);
});

test('botão destrutivo tem contraste WCAG AA com texto branco nos temas claro e escuro', () => {
  const css = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8');
  const tones = [...css.matchAll(/--lauda-danger-solid:\s*#([0-9a-f]{6})/gi)].map(match => match[1]);
  assert.ok(tones.length >= 1);
  for (const hex of tones) {
    const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    assert.ok(1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) >= 4.5, hex);
  }
});
