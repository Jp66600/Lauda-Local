# RUN-76 / GI-80 — Drag & Drop global em qualquer tela do app

Entrega em 22/12/2026, base 0.22.0-beta.

## O que mudou

- **Overlay e ouvintes globais no shell (`src/App.tsx`, `src/globalDragDrop.ts`):**
  - Detecção global de arraste externo de arquivos (`isExternalFileDrag` verificando `Files` e ignorando drags internos como `application/x-lauda-queue`), sem interferir em reordenação da fila, timeline do Editor de vídeo ou seleção de texto.
  - Exibição de overlay discreto e de alto contraste (`[data-testid="global-drop-overlay"]`, *"Solte arquivos ou pastas para adicionar em Novo trabalho"*), com `pointer-events-none`, contador de profundidade `dragenter`/`dragleave` e fechamento imediato quando `relatedTarget === null`, `drop`, `dragend` ou `blur`.
  - Bloqueio de navegação indesejada no Electron (`preventDefault()` em `dragover`/`drop` globais) e proteção quando há `<dialog open>` modal aberto (`hasOpenModalDialog`).
  - Navegação segura para `Novo trabalho` via `guardNavigation`, preservando arquivos pendentes e respeitando os diálogos de confirmação de alterações não salvas em `Configurações` e `Editor de vídeo` (corrigida também a limpeza síncrona de `exitSource` ao fechar/cancelar o diálogo com token por abertura, evitando corrida ao reabrir o guarda em seguida).
  - Unificação do drop de `Novo trabalho` (`src/pages/JobPage.tsx`) com o shell global, preservando seleção existente e deduplicando via `mergeIncomingMediaPaths`.
- **Filtragem estrita de mídia no Drag & Drop (`electron/contracts.ts`, `electron/validation.ts`, `electron/preload.cts`, `electron/main.ts`):**
  - `mediaFromPaths(paths, { requireMediaExtension: true })` validado via `parseMediaFromPathsOptions` para ignorar graciosamente arquivos não suportados em drops globais (exibindo alerta quando nenhum arquivo suportado é encontrado e toast informativo quando itens não suportados são descartados ao lado de mídias válidas).

- **Ajuste de uso (revisão de 22/12/2026):** o aviso de arquivo não suportado some quando o arraste seguinte dá certo.

## Arquivos

- Renderer: `src/globalDragDrop.ts` (novo), `src/App.tsx`, `src/pages/JobPage.tsx`.
- Electron: `electron/contracts.ts`, `electron/validation.ts`, `electron/preload.cts`, `electron/main.ts`.
- Testes: `tests/global-drag-drop.test.mjs` (novo), `package.json`, `scripts/desktop-smoke-run76.mjs` (novo), `scripts/desktop-smoke-scenarios.mjs`, `scripts/desktop-smoke.mjs`.

## Validação

- `npm run build` (`tsc && vite build && tsc -p tsconfig.electron.json`): aprovado sem avisos (`index` 197,11 kB, todos os chunks < 200 kB).
- `npm test`: **230/230** testes aprovados (incluindo `tests/global-drag-drop.test.mjs`).
- `node scripts/desktop-smoke.mjs --run76`: aprovado (base + overlay em `Resultados`, `dragOver` fora da janela ocultando overlay, drop fora do card de drop em `Novo trabalho` com deduplicação, drag interno `application/x-lauda-queue` ignorado, arquivo `.txt` não suportado rejeitado em `Logs` sem sair da tela nem navegar o Electron, pasta filtrada em `Ajuda` e guardas de alterações não salvas em `Configurações` e `Editor de vídeo`).
- `node scripts/desktop-smoke.mjs --run34 --run24 --run69`: aprovados sem regressões.
- `git diff --check`: limpo.

## Limites

- Os eventos de arraste no smoke Electron usam `Input.dispatchDragEvent` via CDP e `DataTransfer` sintético no navegador de teste; o gesto físico a partir do Windows Explorer fora do harness permanece como verificação visual manual complementar.
