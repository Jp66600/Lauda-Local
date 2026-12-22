# RUN-75 / GI-79 — Exportação consolidada por Projeto ("Dossiê do Projeto")

Entrega em 22/12/2026, base 0.22.0-beta.

## O que mudou

- **Gerador consolidado no backend (`src/lauda/project_dossier.py`):**
  - Lê os arquivos `.data.json` vinculados ao Projeto nas pastas conhecidas e no histórico, ordena cronologicamente e aplica filtro opcional por período (`date_from` / `date_to`).
  - Consolida capa/cabeçalho do Projeto (nome, descrição, período coberto, total de gravações, duração acumulada, lista de keywords), **Síntese de itens de ação e decisões**, **Mapa de menções de keywords** (aproveitando `project_mentions` indexadas ou detecção automática sobre os segmentos) e seção cronológica por trabalho com participantes, resumo, tópicos, ações, citações e menções.
  - Trata trabalhos sem resumo ou sem falantes graciosamente, sem falhar nem inventar texto, e preserva suporte a snapshots de projetos removidos de `projects.json`.
  - Reaproveita `pack_docx` / helpers OOXML em `src/lauda/speech_export.py` e `render_dossier_pdf` / `_finalize_pdf_pages` em `src/lauda/pdf_writer.py`, sem novas dependências externas, gravando `.md`, `.docx` e `.pdf` atomicamente.
- **Ponte Electron e UI:**
  - Canal IPC `export-project-dossier` (`electron/contracts.ts`, `electron/validation.ts`, `electron/preload.cts`, `electron/main.ts`) com validação estrita de datas/formatos/caminhos e diálogo nativo `dialog.showSaveDialog`.
  - Componente `src/components/ProjectDossierExporter.tsx` integrado a `Resultados` (`src/pages/ResultsPage.tsx`, visível ao filtrar por Projeto) e `Configurações → Projetos e Glossário` (`src/components/ProjectsPanel.tsx`), com filtro de período (`De` / `Até`), exportação em 1 clique para Markdown, DOCX e PDF, feedback de conclusão e botão **Revelar na pasta**.

- **Ajustes de uso (revisão de 22/12/2026):**
  - Projeto ou período sem trabalhos não gera arquivo: a ponte confere antes de abrir o diálogo de salvar (`check_only`) e o painel explica o motivo.
  - Em `Resultados` o dossiê começa recolhido no botão **Exportar dossiê do projeto**, para não empurrar a lista.
  - Os campos dizem **Processado de / até**, a data usada no filtro. Data invertida é avisada junto dos campos, e o retorno some quando o projeto ou o período muda.

## Arquivos

- Python: `src/lauda/project_dossier.py` (novo); `src/lauda/speech_export.py`, `src/lauda/pdf_writer.py`, `src/lauda/electron_bridge.py`.
- Electron: `electron/contracts.ts`, `electron/validation.ts`, `electron/preload.cts`, `electron/main.ts`.
- Interface: `src/components/ProjectDossierExporter.tsx` (novo); `src/types.ts`, `src/pages/ResultsPage.tsx`, `src/components/ProjectsPanel.tsx`.
- Testes: `tests/test_project_dossier.py` (novo), `tests/projects.test.mjs`, `scripts/desktop-smoke-run75.mjs` (novo), `scripts/desktop-smoke-scenarios.mjs`, `scripts/desktop-smoke.mjs`.

## Validação

- `npm run build` (`tsc && vite build && tsc -p tsconfig.electron.json`): aprovado sem avisos.
- `npm test`: **225/225** testes aprovados (incluindo validação IPC e renderização acessível de `ProjectDossierExporter` em `tests/projects.test.mjs`).
- `ruff` e `mypy`: sem erros nos arquivos alterados e novos.
- `pytest tests/test_project_dossier.py tests/test_projects.py tests/test_speech_export.py tests/test_electron_bridge.py`: **23/23** aprovados (incluindo validação de Markdown, extração XML OOXML do `.docx`, extração real de texto Unicode via `ToUnicode` CMap do `.pdf` e chamada via `lauda.electron_bridge project-dossier`).
- `node scripts/desktop-smoke.mjs --run75` e `--run71 --run24`: aprovados no app Electron real (diálogo de salvar e `showItemInFolder` interceptados no processo principal via inspetor).

## Limites

- Os testes automatizados usam fixtures isoladas e interceptam `dialog.showSaveDialog` / `shell.showItemInFolder` no smoke Electron (a interação gráfica com o diálogo nativo do Windows Explorer e abertura visual dos `.docx`/`.pdf` gerados em Word/leitor externo permanecem manuais).
