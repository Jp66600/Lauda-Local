# RUN-65 / GI-69 — Redesenho visual da tela Modelos e Downloads e Limitação de downloads

Entrega em 21/12/2026, base 0.22.0-beta. Dependências `RUN-59`, `RUN-60` e `RUN-64` satisfeitas.

## Comportamento entregue

- **Cabeçalho de armazenamento polido (`src/components/ModelsManagerPanel.tsx`, `src/index.css`):**
  - Faixa superior estruturada com 3 métricas alinhadas (`Ocupado pelos modelos`, `Livre no disco` e contagem de `Modelos instalados` detalhada por Transcrição, Texto e Vozes), barra visual nativa `<progress className="lauda-disk-progress">` (respeitando `prefers-reduced-motion` e `forced-colors`), caminho formatado selecionável e botões alinhados **Abrir pasta** (`OpenFolderButton` via `api().openPath`) e **Atualizar lista**.
- **Catálogo organizado por papel (1 → 2 → 3):**
  - Ordem coesa e separada em cards distintos: **1. Modelo de Transcrição (obrigatório · Whisper)**, **2. Modelo de Resumo, Títulos e Busca Inteligente (opcional · Ollama)** e **3. Identificação de Vozes e Diarização (opcional)**.
  - Motivo de hardware compartilhado entre os modelos Whisper (ex.: mesma frase de Vulkan na GPU) exibido uma única vez no cabeçalho da seção no Modo Avançado, preservando apenas avisos específicos no card individual do modelo afetado.
- **Cards/linhas de modelo simétricos e estados padronizados:**
  - Padrão único de pills de estado (`StatusPill`: *Em uso*, *Recomendado*/*Compatível*, *Instalado* em verde esmeralda com tamanho em disco, *Não instalado* em tom neutro com estimativa, e avisos em âmbar) e botões com ícones consistentes (`Download`, `Trash2`, `Check`).
  - **Modo Simples (`ui_mode === 'simple'`):** exibe nome + rótulo humano (`MODEL_LABELS`), status claro e ações diretas **Usar / Baixar / Desinstalar** usando a variante esperada do hardware, sem expor `CTranslate2`, `GGML`, `ONNX`, `HTTP Range` ou `HF_TOKEN`.
  - **Modo Avançado (`ui_mode === 'advanced'`):** exibe as variantes (`CTranslate2`, `GGML Vulkan`, `ONNX`) em sub-grade alinhada de 3 colunas (`Motor | Estado e tamanho | Ação`), corrigindo `GGML Vulkan` para usar badge verde ao estar instalado, exibir tamanho real em disco e ícone de lixeira padronizado no botão de desinstalar; mantém ações **Usar** / **Usar GPU Vulkan** e confirmação segura via `<dialog>` nativo (`overscroll-behavior: contain`).
- **Preferências e limitação de downloads como seção secundária recolhível:**
  - Reposicionada abaixo do catálogo dentro de `<details>` fechado por padrão (com `<summary>` acessível exibindo o resumo em linha, ex.: `Banda: Ilimitada · Reserva mínima: 1 GB`), presets rápidos de velocidade e campos organizados (ocultando `Tentativas automáticas em falha` e `HTTP Range` no Modo Simples).

## Arquivos alterados/criados

- `src/components/ModelsManagerPanel.tsx`: redesenho completo do cabeçalho de armazenamento, catálogo 1/2/3, sub-grade alinhada de variantes, ações `Usar` e seção secundária recolhível de download.
- `src/index.css`: estilos acessíveis de `progress.lauda-disk-progress` e contenção de rolagem em `.lauda-modal-dialog`.
- `tests/model-manager.test.mjs`: asserções de ordem das seções, resumo inline em Modo Simples/Avançado, ausência de jargão no Modo Simples, botão `Abrir pasta` e acessibilidade de `<summary>`.
- `scripts/desktop-smoke-run65.mjs`, `scripts/desktop-smoke-scenarios.mjs`, `scripts/desktop-smoke.mjs`: smoke Electron `--run65` cobrindo ordem de seções, barra de disco, `Abrir pasta`, desduplicação da frase de hardware, consistência visual de `GGML Vulkan`, expansão/salvamento de limites, download/seleção/desinstalação via `<dialog>`, temas claro/escuro e larguras `1280×720`, `1366×768`, `1920×1080` e `640×453`.

## Validação executada

- `npm run build`: aprovado (`tsc && vite build && tsc -p tsconfig.electron.json`, 0 erros; permanece o aviso de chunk >500 kB tratado na `RUN-72`).
- `npm test`: **188/188** testes Node aprovados (incluindo `tests/model-manager.test.mjs` e `tests/accessibility.test.mjs`).
- `.venv\Scripts\python.exe -m pytest tests/test_model_manager.py -q`: **9 aprovados**.
- `.venv\Scripts\python.exe scripts/check_release_integrity.py`: aprovado (`0.22.0-beta` / `0.22.0b1`).
- Smokes Electron aprovados:
  - `node scripts/desktop-smoke.mjs --run65`
  - `node scripts/desktop-smoke.mjs --run60`
  - `node scripts/desktop-smoke.mjs --run51`
  - `node scripts/desktop-smoke.mjs --run24`

## Limites e pendências observadas

- O smoke `--run65` usa catálogo e tarefas de download/desinstalação simulados na fronteira IPC, sem downloads reais de rede nem inferência Whisper/Ollama.
- `--run53` (benchmark/catálogo real com pesos GGML locais na RX 580) não foi executado nesta rodada por exigir `LAUDA_VULKAN_MEDIA` e `LAUDA_VULKAN_MODELS` explícitos.
- Ao executar `--run41` isoladamente, observou-se timeout pré-existente na etapa `memória de Ollama em GiB` porque o fixture de `--run41` cria `ui.json` sem `ui_mode: 'advanced'` e `Diagnóstico Ollama` passou a exigir Modo Avançado desde a `RUN-60` (sem relação com a `RUN-65`).
