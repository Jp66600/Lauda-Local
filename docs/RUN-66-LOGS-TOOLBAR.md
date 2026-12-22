# RUN-66 / GI-70 — Toolbar direta de exportação na tela Logs

Entrega em 21/12/2026, base 0.22.0-beta. Sem dependências.

## O que mudou

- Removido o bloco `<details>` recolhível (*"Exportar…"*) e o parágrafo fixo abaixo dos filtros em `src/pages/LogPage.tsx`.
- Ações consolidadas diretamente na barra superior de `Logs`, junto a **Atualizar ao vivo** e **Atualizar**:
  - **Copiar** (`CopyButton` com ícone `Copy`)
  - **Exportar filtrado** (`Download`, exibindo `Exportar filtrado (N)` quando há filtro de nível ou busca ativa e ficando desabilitado quando não há correspondências)
  - **Exportar completo** (`Download`, sempre habilitado fora de exportação em curso)
  - **Abrir pasta** (`OpenFolderButton` com `context="dos logs"` mantendo `aria-label="Abrir pasta dos logs"`)
- A diferença entre os dois escopos de exportação (*visão filtrada sem números de linha* vs. *arquivo completo da fonte selecionada, sem filtros nem limite de cauda*) passou para `title` e `aria-description` nos respectivos botões.
- O estado `Exportando…` (com ícone `Loader2`) agora aparece diretamente no botão acionado (`filtered` ou `complete`), mantendo a barra discreta `Log salvo em …` com `Revelar na pasta`.

## Arquivos

- Interface: `src/pages/LogPage.tsx`
- Testes unitários: `tests/logs.test.mjs`
- Smokes Electron: `scripts/desktop-smoke-run52.mjs`, `scripts/desktop-smoke-run41.mjs`

## Validação

- `npm run build` (`tsc && vite build && tsc -p tsconfig.electron.json`): aprovado (permanece o aviso de chunk >500 kB, `RUN-72`).
- `npm test`: **202/202** testes Node aprovados (incluindo o novo teste de renderização de `LogPage` em `tests/logs.test.mjs` e `tests/accessibility.test.mjs`).
- `node scripts/desktop-smoke.mjs --run52`: aprovado (sem `<details>`, `title` e `aria-description` presentes, estado `Exportando…` exclusivo no botão acionado, `Exportar filtrado (0)` desabilitado sem correspondências e `Exportar completo` ativo, retorno a `Exportar filtrado` ao limpar filtros, exportação filtrada, completa e `app`, revelação na pasta e inspeção visual das capturas `build/run52-claro.png` e `build/run52-escuro.png`).
- `node scripts/desktop-smoke.mjs --run24`: aprovado (acessibilidade, nomes e alvos >=24 px nas 13 páginas/abas e zoom 200% em 640×453 sem overflow horizontal).
- `node scripts/desktop-smoke.mjs --run41`: aprovado (`Abrir pasta dos logs`, `Copiar` e retorno do feedback).
- `node scripts/desktop-smoke.mjs --run22`: aprovado (paginação de cauda e leitura incremental de logs).
- `git diff --check`: sem apontamentos.

## Limites

- Os geradores dos manuais PDF (`scripts/make_manual.py` e `scripts/make_quickstart.py`) ainda citam `Exportar…` no texto estático; não foram alterados nesta run por estarem fora do escopo da UI de `Logs`.
