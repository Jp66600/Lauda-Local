# RUN-68 / GI-72 — Atualização da tela de Ajuda e quadro de atalhos de teclado

Entrega em 21/12/2026, base 0.22.0-beta. Dependências `RUN-55`, `RUN-58`, `RUN-60` e `RUN-64` concluídas.

## O que mudou

- **Guias revisados em `src/pages/HelpPage.tsx`:**
  - Removidas referências a fluxos e rótulos obsoletos (*"Reunião com falantes"*, *"Legendar vídeo"*, *"objetivo"* em Pastas monitoradas e instrução manual de *"clique em Verificar"* no Ollama).
  - Tópicos alinhados aos fluxos atuais: seleção independente de saídas em **O que você quer fazer?** (`GI-59`), diferenciação entre **1. Modelo de Transcrição (Whisper)** e **2. Modelo de Resumo, Títulos e Busca Inteligente (Ollama)** (`GI-63`), ciclo automático do Ollama local (`GI-62`), **Visualização Simples e Avançada** (`GI-64`), aceleração automática **CUDA / GPU Vulkan** e alternativa **DirectML** (`GI-68`), Pastas monitoradas sem *"objetivo"*, **Perguntar sobre este trabalho** + **Busca global (`Ctrl+K`)**, agendamento/retomada e solução de problemas com a barra direta de `Logs` (`GI-70`).
  - Preservado o título `Como transcrever uma reunião` e a ação `Abrir Novo trabalho` para compatibilidade contínua com os smokes existentes (`--run41`).
- **Quadro de atalhos de teclado por contexto (`SHORTCUT_GROUPS`):**
  - Seção dedicada **Atalhos de teclado** com chips `<kbd>` e tabelas responsivas em contêiner `overflow-x-auto`, organizada em **Global e navegação**, **Fila de processamento**, **Transcrição e player sincronizado** e **Editor de vídeo**, cobrindo apenas atalhos implementados no app (`Ctrl+K`, `Tab`/`Shift+Tab`, setas/`Home`/`End`, `Esc`, `Alt+↑/↓`, `Espaço`, `Ctrl+F`/`Ctrl+H`, `Enter`/`Shift+Enter`, `J`/`K`/`L`, `S`, `Delete`, `Ctrl+Z`, `Ctrl+Shift+Z`/`Ctrl+Y`, `Ctrl+Roda do mouse`, `Ctrl`/`Shift`+clique e ajuste fino com `Shift` + setas).
- **Filtro de busca na Ajuda:**
  - Campo **Filtrar tópicos e atalhos** com normalização de acentos (`normalizeHelpQuery`), abertura automática dos tópicos correspondentes durante a busca, contador de resultados (`role="status"`), botão **Limpar filtro** e estado vazio com botão **Mostrar todos os tópicos**.

## Arquivos

- Interface: `src/pages/HelpPage.tsx`
- Testes unitários e de acessibilidade: `tests/accessibility.test.mjs`
- Smoke Electron: `scripts/desktop-smoke-run41.mjs`
- Documentação da run: `docs/RUN-68-HELP-SHORTCUTS.md`

## Validação

- `npm run build` (`tsc && vite build && tsc -p tsconfig.electron.json`): aprovado (permanece o aviso de chunk >500 kB, tratado na `RUN-72`).
- `npm test`: **203/203** testes Node aprovados (incluindo os novos testes de renderização acessível de `HelpPage`, ausência de textos obsoletos, quadro de atalhos e filtragem em `tests/accessibility.test.mjs`).
- `node scripts/desktop-smoke.mjs --run41 --run24`: aprovado:
  - Smoke base: 9 páginas, 2 itens concluídos na fila, reabertura e pausa/retomada no mesmo worker (vídeo sintético sem áudio; sem inferência/homologação AMD).
  - `--run41`: confirmou o quadro **Atalhos de teclado**, ausência de termos obsoletos, exibição de `Ctrl+K` e `Alt+↑`, funcionamento do filtro (`Vulkan`), botão **Limpar filtro** e abertura de **Novo trabalho** pelo tópico `Como transcrever uma reunião`.
  - `--run24`: acessibilidade nas 13 páginas/abas (nomes acessíveis, alvos >=24×24 px, inputs associados a labels) e zoom 200% em 640×453 sem overflow horizontal.
- `git diff --check`: sem apontamentos.

## Limites

- Os geradores estáticos de manuais PDF (`scripts/make_manual.py` e `scripts/make_quickstart.py`) não fazem parte da UI e não foram alterados nesta run.
