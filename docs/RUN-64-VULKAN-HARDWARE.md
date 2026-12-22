# RUN-64 / GI-68 — Resumo de hardware com Vulkan e seleção automática do motor GPU

Entrega em 21/12/2026, base 0.22.0-beta. Dependência RUN-59 satisfeita.

## Comportamento entregue

- **Resumo do hardware honesto (`src/pages/LimitsPage.tsx`, `src/hardwareCompatibility.ts`):**
  - `describeHardwareAcceleration(compat)` exibe em linguagem simples o acelerador efetivo da placa identificada: `Vulkan disponível · pesos instalados`, `Vulkan disponível · faltam pesos` ou `Vulkan compatível · preparar motor` em GPUs AMD/Intel, `CUDA disponível` em NVIDIA e `Transcrição na CPU` na ausência de GPU compatível.
  - Remoção das pílulas `CUDA indisponível` / `DirectML indisponível` e da mensagem técnica `onnxruntime` vs `onnxruntime-directml` da visualização normal (`Simples`). Detalhes técnicos de DirectML ficam restritos ao painel recolhido `Detalhes técnicos de DirectML (alternativa)` no modo `Avançado`.
  - Atualização da explicação de medição DirectML (`LimitsPage.tsx`) e do guia `AsrGpuHelp.tsx` para refletir que o modo `Automático` dá preferência ao Vulkan quando motor e pesos GGML estão prontos.
- **Seleção automática do melhor motor GPU (`src/lauda/hardware.py`, `src/lauda/transcribe.py`, `src/lauda/environment_check.py`):**
  - Quando `requested_device == "auto"` (sem `Somente CPU` nem `gpu_percent=0`) e a placa é AMD/Intel (`has_cuda == False`, `gpu.vendor in ("amd", "intel")`), `select_runtime()` verifica `vulkan_asr.binary(models_dir)`, `vulkan_asr.installed(models_dir, requested_model)` e o orçamento de VRAM. Quando tudo está pronto e dentro do limite, retorna `RuntimeChoice("vulkan", "ggml", ...)` automaticamente; caso falte binário, pesos ou VRAM, registra nota clara e segue para CPU/ONNX sem quebrar o trabalho.
  - `asr_compatibility_matrix()` reflete o mesmo critério para `requested_device in ("auto", "vulkan")`, expondo `vulkan_available` e selecionando `expected_device="vulkan"` quando o motor e os pesos GGML estão prontos (além de atualizar `recommended_model` e `gpu_explanation()`).
  - `transcribe_audio()` em `src/lauda/transcribe.py` realiza fallback para CPU com nota explícita caso o Vulkan selecionado automaticamente falhe em tempo de execução, preservando a propagação do erro quando `device="vulkan"` for pedido explicitamente.
  - `check_environment()` marca `faster-whisper`/`ctranslate2` como obrigatórios apenas quando `selected.engine == "ctranslate2"`.
- **Empacotamento opcional do runtime Vulkan no Windows (`electron/backend-command.ts`, `scripts/build-vulkan-asr.ps1`, `scripts/package-electron.mjs`):**
  - `scripts/package-electron.mjs` aceita `--vulkan-dir <pasta>`, valida a presença de `whisper-cli.exe`, DLLs Vulkan/GGML e `LICENSE` via `validateVulkanRuntime()`, e empacota apenas o runtime em `resources/whisper.cpp/` (sem distribuir pesos GGML implicitamente).
  - `electron/backend-command.ts` (`resolveBackendEnv`) define `LAUDA_WHISPER_CPP` apontando para `resources/whisper.cpp/whisper-cli.exe` quando empacotado e não sobrescrito pelo ambiente.
  - `scripts/build-vulkan-asr.ps1` passa a copiar `LICENSE` junto ao binário e DLLs compilados.

## Arquivos alterados/criados

- `src/lauda/hardware.py`, `src/lauda/transcribe.py`, `src/lauda/environment_check.py`: seleção automática Vulkan, matriz/explicação e fallback seguro.
- `src/hardwareCompatibility.ts`, `src/pages/LimitsPage.tsx`, `src/pages/JobPage.tsx`, `src/components/AsrGpuHelp.tsx`: resumo de hardware sem jargão de `onnxruntime` na visão normal e integração com Vulkan automático.
- `electron/backend-command.ts`, `scripts/build-vulkan-asr.ps1`, `scripts/package-electron.mjs`: suporte opcional a `--vulkan-dir` no empacotamento Windows.
- `tests/test_vulkan_asr.py`, `tests/test_gpu_engine.py`, `tests/test_gpus.py`, `tests/hardware-compatibility.test.mjs`, `tests/packaging.test.mjs`: regressões unitárias e isolamento hermético de `models_dir` nos testes CPU/DirectML.
- `scripts/desktop-smoke-run64.mjs`, `scripts/desktop-smoke-run53.mjs`, `scripts/desktop-smoke-scenarios.mjs`, `scripts/desktop-smoke.mjs`: smoke Electron `--run64` e atualização de `--run53`.

## Validação executada

- `npm run build`: aprovado (`tsc && vite build && tsc -p tsconfig.electron.json`, 0 erros; permanece o aviso de bundle >500 kB tratado na `RUN-72`).
- `npm test`: **188/188** testes Node aprovados (incluindo `tests/hardware-compatibility.test.mjs` e `tests/packaging.test.mjs`).
- `.venv\Scripts\python.exe -m pytest tests/test_gpu_engine.py tests/test_gpus.py tests/test_vulkan_asr.py tests/test_hardware_compatibility.py tests/test_environment_check.py tests/test_machine_check.py tests/test_packaging.py`: **117 aprovados, 1 pulado** (ensaio opt-in `LAUDA_VULKAN_REAL`).
- `.venv\Scripts\python.exe -m pytest --ignore=tests/test_long_cpu_real.py -q`: suíte Python completa finalizada com código 0 (13 testes opt-in pulados; `test_long_cpu_real.py` excluído).
- `.venv\Scripts\python.exe -m ruff check src tests`: `All checks passed!`.
- `.venv\Scripts\python.exe -m mypy src`: `Success: no issues found in 71 source files`.
- `.venv\Scripts\python.exe scripts/check_release_integrity.py` e `git diff --check`: aprovados.
- Smokes Electron aprovados:
  - `node scripts/desktop-smoke.mjs --run64` (consulta real expondo `vulkan_available`, 5 perfis simulados na fronteira IPC em `Desempenho` e `Novo trabalho` nos modos Simples/Avançado, temas claro/escuro e larguras `1280×720`, `1920×1080`, `640×453` sem overflow horizontal).
  - `node scripts/desktop-smoke.mjs --run35`, `--run59`, `--run60` e `--run24` aprovados.

## Limites

- Os cenários de múltiplas placas em `Desempenho` e `Novo trabalho` no `--run64` e nos testes unitários usam perfis/fixtures na fronteira IPC ou `HardwareInfo` simulado, sem downloads implícitos nem nova execução de benchmark real `--run53` (já homologado anteriormente na RX 580 em `docs/ASR-AMD-INTEL.md`).
- A compilação/empacotamento completo de instalador Windows (`RUN-21`) com `--vulkan-dir` continua pendente da validação final de distribuição.
