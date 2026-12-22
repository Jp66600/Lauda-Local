# RUN-71 / GI-75 — Polimento do Hub de Resultados, exclusão segura e preview via `MediaStreamServer`

Entrega em 21/12/2026, base 0.22.0-beta.

## O que mudou

- **Cabeçalho consolidado no Hub de `Resultados` (`src/pages/ResultsPage.tsx`):**
  - Unificados título, edição inline de título (**Renomear** -> `<input>` com foco automático, `Enter`/`Esc`, **Aplicar título** e **Cancelar**), **Título por IA**, **Copiar Ata**, **Abrir pasta do trabalho**, **Excluir trabalho** e seletor compacto de **Projeto** em um único `<header>` coeso, removendo o bloco `<details>` separado de renomeação e a faixa isolada de projeto.
- **Exclusão segura de trabalhos (`electron/work-delete.ts`, `electron/main.ts`, `electron/preload.cts`, `electron/contracts.ts`, `electron/validation.ts`, `src/lauda/search_index.py`, `src/lauda/topic_mapper.py`, `src/lauda/electron_bridge.py`, `src/pages/ResultsPage.tsx`):**
  - Canais IPC `preview-delete-work` e `delete-work` validados por `parseWorkDeleteRequest`, `isKnownWorkDataPath` e limites de raiz conhecida, bloqueando exclusão se o trabalho estiver ativo ou pendente na fila.
  - Em layout direto (`<job_dir>/.lauda/<stem>.data.json`), move a pasta do trabalho para a Lixeira do sistema (`shell.trashItem`); em pastas compartilhadas (`.arquivos/` ou arquivos soltos), move apenas os arquivos daquele trabalho, preservando irmãos e pasta raiz; em entradas só de histórico, remove apenas o registro.
  - Detecta se a mídia original está dentro da pasta do trabalho (`outputs.original` ou `source.path`), exibe alerta explícito no `<dialog>` de confirmação (foco inicial seguro em **Cancelar**) e oferece a opção marcada por padrão para preservar a mídia original fora da pasta antes de mover o trabalho para a Lixeira.
  - Remove imediatamente o trabalho de `history.json`, do índice SQLite FTS5 (`search_index.remove_works_from_index` via `search-remove`) e do cache `topic_map.json` (`topic_mapper.remove_works_from_topic_map`), além de desregistrar caminhos no `MediaStreamServer`.
- **Preview de vídeo legendado via `MediaStreamServer` (`electron/media-stream.ts`, `electron/validation.ts`, `electron/main.ts`, `src/pages/ResultsPage.tsx`):**
  - Removido `fileUrl` (`file:///`) de `ResultsPage.tsx`.
  - `openMediaStream` aceita `{ dataPath?, artifactPath }` para arquivos `.legendado.mp4`/`.mkv`, validados por `isKnownWorkArtifactPath` e `parseOpenMediaStreamRequest`.
  - Componente `SubtitledVideoPreview` reproduz via URL autenticada (`http://127.0.0.1:<port>/media/<id>?token=...`) com fallback limpo e botão **Abrir no player externo**.

## Arquivos

- Backend Python: `src/lauda/search_index.py`, `src/lauda/topic_mapper.py`, `src/lauda/electron_bridge.py`
- Electron: `electron/work-delete.ts`, `electron/media-stream.ts`, `electron/validation.ts`, `electron/contracts.ts`, `electron/preload.cts`, `electron/main.ts`
- Interface: `src/pages/ResultsPage.tsx`, `src/types.ts`
- Testes e smokes: `tests/test_search_index.py`, `tests/results-hub.test.mjs`, `tests/media-sync.test.mjs`, `scripts/desktop-smoke-run37.mjs`, `scripts/desktop-smoke-run38.mjs`, `scripts/desktop-smoke-run71.mjs`, `scripts/desktop-smoke-scenarios.mjs`, `scripts/desktop-smoke.mjs`
- Documentação: `docs/RUN-71-RESULTS-HUB-POLISH.md`

## Validação

- `npm run build` (`tsc && vite build && tsc -p tsconfig.electron.json`): aprovado (mantido aviso pré-existente de bundle >500 kB tratado na `RUN-72`).
- `npm test`: **210/210** testes Node aprovados (inclui novos testes em `tests/results-hub.test.mjs` para exclusão segura com original movido/externo, pasta compartilhada e bloqueio de fila, e em `tests/media-sync.test.mjs` para streaming de `.legendado.mp4`/`.mkv`).
- `.venv\Scripts\python.exe -m ruff check src/lauda/search_index.py src/lauda/topic_mapper.py src/lauda/electron_bridge.py tests/test_search_index.py`: `All checks passed!`.
- `.venv\Scripts\python.exe -m mypy src`: `Success: no issues found in 72 source files`.
- `.venv\Scripts\python.exe -m pytest tests/test_search_index.py tests/test_topic_mapper.py tests/test_electron_bridge.py`: **12/12** aprovados.
- Smokes Electron reais:
  - `node scripts/desktop-smoke.mjs --run71`: aprovado (cabeçalho consolidado, edição inline, preview `.legendado.mp4` via `MediaStreamServer` sem `file:///` e fallback em `.mkv`, foco seguro em `Cancelar`, exclusão com preservação de original movido e preservação de original externo, limpeza imediata de `history.json` e FTS5 com `refresh: false`, temas claro/escuro sem overflow horizontal).
  - `node scripts/desktop-smoke.mjs --run37 --run38 --run39 --run42`: aprovado.
  - `node scripts/desktop-smoke.mjs --run43 --run45 --run24`: aprovado.
- `git diff --check`: limpo.

## Limites

- Em `scripts/desktop-smoke-run71.mjs`, o fallback visual de reprodução foi exercitado com um `.legendado.mkv` inválido sintético e não foi executado um download/inferência completa do zero nessa run (coberta pelos fluxos de `--run38`, `--run39`, `--run43` e `--run45`).
