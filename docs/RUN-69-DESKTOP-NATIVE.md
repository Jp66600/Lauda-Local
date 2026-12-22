# RUN-69 / GI-73 — Melhorias nativas desktop no Windows

Entrega em 21/12/2026, base 0.22.0-beta.

## O que mudou

- **Persistência de geometria da janela (`electron/window-state.ts`, `electron/main.ts`):**
  - Salva `x`, `y`, `width`, `height` e `maximized` em `window-state.json` no diretório do perfil (`USER_DIR`), mantendo as dimensões normais separadas do estado maximizado (`getNormalBounds()`).
  - Na reabertura (`createWindow`), valida a geometria com `screen.getDisplayMatching`, `screen.getAllDisplays()` e `workArea` via `resolveWindowBounds`, clampando tamanhos grandes e centralizando com segurança no monitor principal caso o monitor anterior não exista ou a barra de título fique fora da tela.
- **Ícone opcional na bandeja do Windows / System Tray (`electron/tray-state.ts`, `electron/main.ts`, `src/pages/SettingsPage.tsx`):**
  - Adicionada preferência opt-in `minimize_to_tray` (padrão `false`) validada em `electron/contracts.ts`, `electron/validation.ts` e exposta em `Configurações` -> **Geral** (*"Minimizar para a bandeja ao fechar quando houver fila ou pastas monitoradas"*).
  - Ao fechar a janela com `minimize_to_tray` ativo e fila pendente/ativa/agendada ou pastas monitoradas ativas, o aplicativo minimiza para a bandeja (`mainWindow.hide()`) em vez de encerrar.
  - Menu de contexto dinâmico no `Tray` com **Abrir Lauda**, estado atual da fila, **Pausar fila** / **Retomar fila** / **Iniciar fila** e **Sair** (que respeita a confirmação de encerramento quando há trabalho ativo, manutenção ou alterações não salvas no editor de vídeo) e destruição limpa do `Tray` em `will-quit` / sinais.
- **Abertura de mídia via linha de comando e *"Abrir com Lauda Local"* (`electron/profile-instance.ts`, `electron/main.ts`, `electron/preload.cts`, `src/App.tsx`, `src/pages/JobPage.tsx`, `packaging/installer-electron.iss`):**
  - `extractLaunchMediaArgs` extrai arquivos/pastas passados na partida ou via `second-instance` (ignorando flags, entrada do app em desenvolvimento, perfis estranhos e disparos `--run-scheduled-queue=`), validando extensões suportadas (`MEDIA_SUFFIXES`) sem seguir links simbólicos.
  - Canal race-free (`consume-launch-media` na partida + `open-media-paths` em `second-instance`) navega para `Novo trabalho` (respeitando guardas de alterações não salvas) e pré-carrega os arquivos no seletor sem duplicar seleções existentes.
  - Adicionada tarefa opcional `openwith` no `packaging/installer-electron.iss` com registro por usuário (`HKCU`) em `LaudaLocal.Media`, `Applications\Lauda Local.exe` e `OpenWithProgids` para as extensões suportadas.

## Arquivos

- Backend / Electron: `electron/window-state.ts`, `electron/tray-state.ts`, `electron/profile-instance.ts`, `electron/contracts.ts`, `electron/validation.ts`, `electron/preload.cts`, `electron/main.ts`
- Interface: `src/desktop.tsx`, `src/pages/SettingsPage.tsx`, `src/App.tsx`, `src/pages/JobPage.tsx`
- Empacotamento Windows: `packaging/installer-electron.iss`
- Testes e smoke: `tests/desktop-native.test.mjs`, `scripts/desktop-smoke-run69.mjs`, `scripts/desktop-smoke-scenarios.mjs`, `scripts/desktop-smoke.mjs`, `package.json`
- Documentação da run: `docs/RUN-69-DESKTOP-NATIVE.md`

## Validação

- `npm run build` (`tsc && vite build && tsc -p tsconfig.electron.json`): aprovado.
- `npm test`: **208/208** testes Node aprovados (incluindo os novos testes em `tests/desktop-native.test.mjs` para geometria de janela/fallback, política e menu do Tray, validação de `minimize_to_tray`, extração de argumentos CLI/second-instance e cobertura das extensões no `.iss`).
- `node scripts/desktop-smoke.mjs --run69 --run05 --run24`: aprovado:
  - `--run69`: validou partida via CLI filtrando não-mídia, `second-instance` navegando de `Resultados` para `Novo trabalho` e mesclando seleção, persistência e restauração de tamanho/posição em `window-state.json`, fallback seguro para coordenada fora de tela, ativação de `minimize_to_tray` na UI, minimização para a bandeja com fila pendente e saída limpa após diálogo de confirmação (`Descartar e fechar`).
  - `--run05`: validou isolamento entre perfis e disparo de agendamento (`--run-scheduled-queue=`) sem regressões.
  - `--run24`: validou acessibilidade nas 13 páginas/abas (incluindo o novo toggle em `Configurações`) e zoom 200% em 640×453 sem overflow horizontal.
- `git diff --check`: sem apontamentos.

## Limites

- Compilação do instalador Inno Setup (`ISCC.exe`) e clique manual pelo mouse no ícone nativo da bandeja na barra de tarefas do Windows não foram executados nesta rodada de teste automatizado (validados por testes unitários da política/menu, verificação do `.iss` e smoke Electron com `BrowserWindow` + `Tray` + `minimize_to_tray`).
