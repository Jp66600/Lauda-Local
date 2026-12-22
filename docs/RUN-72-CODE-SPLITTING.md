# RUN-72 / GI-76 — Code-splitting do renderer e limpeza de código legado sem uso

Entrega em 22/12/2026, base 0.22.0-beta.

## O que mudou

- **Code-splitting por tela e modal pesado (`src/App.tsx`):**
  - Mantida a importação estática de `JobPage` para abertura inicial imediata sem suspensão na rota padrão (`job`).
  - Convertidas para `React.lazy` com `<Suspense>` as telas secundárias (`ResultsPage`, `VideoEditorPage`, `SettingsPage`, `LimitsPage`, `FilesPage`, `LogPage`, `HelpPage`) e o modal pesado `GlobalSearchModal`.
  - Adicionado `PageLoadingFallback` leve e acessível (`role="status"`, `aria-live="polite"`, `data-testid="page-loading-fallback"`) para transições de telas sob demanda.
  - `GlobalSearchModal` só é montado após a primeira abertura (`globalSearchOpen || globalSearchMounted`), evitando baixar seu chunk durante a inicialização e preservando o estado após aberto pela primeira vez.
- **Chunking de vendor no Vite (`vite.config.ts`):**
  - Configurado `build.rollupOptions.output.manualChunks` separando `vendor-react` (`react`, `react-dom`, `scheduler`), `vendor-icons` (`lucide-react`) e `vendor` (`node_modules` restante), eliminando integralmente o aviso de chunk >500 kB (todos os chunks ficaram abaixo de 190 kB; chunk inicial `index` caiu de `699.91 kB` para `189.19 kB`).
- **Limpeza de código legado sem uso e redirecionamento compatível (`src/App.tsx`):**
  - Removidos os arquivos mortos não referenciados na navegação atual: `src/pages/ReportPage.tsx`, `src/pages/TranscriptPage.tsx`, `src/pages/SubtitlesPage.tsx` e `src/components/DropZone.tsx`.
  - Rotas legadas `report`, `transcript` e `subtitles` permanecem compatíveis em `PageKey` / `OpenJobResultTarget`, redirecionando em `navigate()` e `content()` para `ResultsPage` (com seleção de aba correspondente quando aplicável).
  - Atualizado `tests/transcript-editor.test.mjs` para exercitar `FileTabsViewer` com `allowEdit: true` no lugar da página legada removida, adicionado teste de regressão `GI-76` em `tests/performance.test.mjs` e ajustadas esperas de carregamento de telas lazy nos cenários smoke Electron (`scripts/desktop-smoke-*.mjs`).

## Arquivos

- Interface e bundler: `src/App.tsx`, `vite.config.ts`
- Removidos (código morto): `src/pages/ReportPage.tsx`, `src/pages/TranscriptPage.tsx`, `src/pages/SubtitlesPage.tsx`, `src/components/DropZone.tsx`
- Testes e smokes: `tests/performance.test.mjs`, `tests/transcript-editor.test.mjs`, `scripts/desktop-smoke-scenarios.mjs`, `scripts/desktop-smoke-run35.mjs`, `scripts/desktop-smoke-run41.mjs`, `scripts/desktop-smoke-run47.mjs`, `scripts/desktop-smoke-run51.mjs`, `scripts/desktop-smoke-run53.mjs`, `scripts/desktop-smoke-run60.mjs`, `scripts/desktop-smoke-run61.mjs`, `scripts/desktop-smoke-run65.mjs`
- Documentação: `docs/RUN-72-CODE-SPLITTING.md`

## Validação

- `npm run build` (`tsc && vite build && tsc -p tsconfig.electron.json`): aprovado sem nenhum aviso de chunk >500 kB (`index` `189.19 kB`, `vendor-react` `142.93 kB`, `ResultsPage` `94.78 kB`, `SettingsPage` `66.27 kB`, `VideoEditorPage` `50.28 kB`, `vendor-icons` `34.72 kB`, `FilesPage` `28.18 kB`, `vendor` `27.51 kB`, `HelpPage` `17.12 kB`, `GlobalSearchModal` `14.51 kB`, `LimitsPage` `14.02 kB`, `MediaSyncPlayer` `13.00 kB`, `LogPage` `8.02 kB`, `SubtitlePreferenceFields` `1.53 kB`).
- `npm test`: **211/211** testes Node aprovados (incluindo o novo teste `GI-76` em `tests/performance.test.mjs` validando remoção dos arquivos legados, `React.lazy`/`Suspense`, `manualChunks` e limite <500 kB em todos os chunks JS de `dist/renderer/assets/`).
- Smokes Electron reais:
  - `node scripts/desktop-smoke.mjs`: aprovado (smoke base e 9 trocas de página).
  - `node scripts/desktop-smoke.mjs --run24 --run41 --run61`: aprovado (acessibilidade em 13 páginas/abas, navegação por teclado, stickiness/abas de `Configurações` e shell/scroll em 3 resoluções).
  - `node scripts/desktop-smoke.mjs --run44 --run60 --run71`: aprovado (`GlobalSearchModal` sob demanda via `Ctrl+K`, alternância Simples/Avançado em `Configurações`/`Desempenho` e Hub de `Resultados`).
  - `node scripts/desktop-smoke.mjs --run35 --run37 --run52 --run62`: aprovado (`Configurações`, `Resultados`, `Logs` e `Editor de vídeo`).
  - `node scripts/desktop-smoke.mjs --run47 --run51 --run65`: aprovado (abas `Pastas monitoradas`, `Resumo e IA` e `Modelos e Downloads` em `Configurações`).
- `git diff --check`: limpo.

## Limites

- Os cenários `--run53` (que exige mídia/pesos Vulkan locais via `LAUDA_VULKAN_MEDIA`/`LAUDA_VULKAN_MODELS`) não foram executados com inferência real nesta run; apenas a espera pela navegação lazy no script `scripts/desktop-smoke-run53.mjs` foi alinhada por inspeção.
