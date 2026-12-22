# RUN-70 / GI-74 — Persistência do "Pergunte à Transcrição" e alinhamento ao Modo Simples/Avançado

Entrega em 21/12/2026, base 0.22.0-beta.

## O que mudou

- **Persistência atômica por trabalho em `.lauda/` (`src/lauda/ask_transcript.py`, `electron/ask-history.ts`, `electron/json-store.ts`, `electron/storage.ts`):**
  - Cada trabalho grava e lê o histórico de perguntas e respostas em `<lauda_dir>/<stem>.ask.json` (dentro de `.lauda/` do trabalho ou em `.lauda/` ao lado do `.data.json` nos layouts legados), com escrita atômica sob lock compartilhado Python/Electron (`json_store.py` / `json-store.ts`) e backup `.bak`.
  - Mantém citações de timestamp (`[MM:SS]` / `[HH:MM:SS]`), modelo, data/hora (`created_at`), contagens de trechos e flag de contexto parcial, com limites de 20 turnos e 256 KiB (removendo os turnos mais antigos ao exceder) e recuperação segura em caso de JSON corrompido sem travar a UI.
  - Excluídos arquivos `*.ask.json` dentro de `.lauda/` na varredura de artefatos (`electron/storage.ts`), evitando que apareçam em `Arquivos e Vídeo` ou criem trabalhos falsos.
- **IPC e limpeza explícita (`electron/contracts.ts`, `electron/preload.cts`, `electron/main.ts`, `src/types.ts`):**
  - Canais `get-ask-history` e `clear-ask-history` validados por `parseMediaStreamRequest` e `isKnownWorkDataPath` (restritos a `.data.json` de trabalhos conhecidos).
  - Botão **Limpar conversa** pede confirmação em `<dialog>` e então remove o arquivo `<stem>.ask.json` e seu `.bak` sob lock.
- **Modo Simples, Modo Avançado e ciclo automático do Ollama (`src/components/AskTranscriptPanel.tsx`, `src/lauda/desktop_services.py`):**
  - No **Modo Simples**, oculta `Endpoint`, endereço do servidor e jargão técnico, substitui o `<input>` livre por `<select>` amigável com os modelos de texto instalados (filtrando modelos só de embeddings e auto-selecionando o modelo instalado/configurado), avisa em linguagem simples quando não há Ollama ou modelo instalado (com atalhos para `Modelos` / download oficial) e orienta sobre abertura/fechamento automático do Ollama local.
  - No **Modo Avançado**, preserva o campo livre com sugestões (`<datalist>`) e a exibição do endpoint/destino efetivo.
  - Integração completa ao ciclo automático da `GI-62` (`ensure_ollama` sob demanda e `stop_ollama` / `keep_alive: 0` ao concluir) com reporte de progresso na UI.

## Arquivos

- Backend Python: `src/lauda/ask_transcript.py`, `src/lauda/desktop_services.py`
- Electron: `electron/ask-history.ts`, `electron/json-store.ts`, `electron/storage.ts`, `electron/contracts.ts`, `electron/preload.cts`, `electron/main.ts`
- Interface: `src/components/AskTranscriptPanel.tsx`, `src/types.ts`
- Testes e smokes: `tests/test_ask_transcript.py`, `tests/ask-transcript.test.mjs`, `tests/results-hub.test.mjs`, `scripts/desktop-smoke-run45.mjs`, `scripts/desktop-smoke-run70.mjs`, `scripts/desktop-smoke-scenarios.mjs`, `scripts/desktop-smoke.mjs`
- Documentação: `docs/RUN-70-ASK-TRANSCRIPT-PERSISTENCE.md`

## Validação

- `npm run build` (`tsc && vite build && tsc -p tsconfig.electron.json`): aprovado (permanece apenas o aviso pré-existente de bundle >500 kB tratado na `RUN-72`).
- `npm test`: **209/209** testes Node aprovados (incluindo `tests/ask-transcript.test.mjs` para Modo Simples/Avançado e `ask-history.ts`, e `tests/results-hub.test.mjs` garantindo exclusão de `.lauda/*.ask.json`).
- `.venv\Scripts\python.exe -m ruff check src/lauda/ask_transcript.py src/lauda/desktop_services.py tests/test_ask_transcript.py`: `All checks passed!`.
- `.venv\Scripts\python.exe -m mypy src`: `Success: no issues found in 72 source files`.
- `.venv\Scripts\python.exe -m pytest tests/test_ask_transcript.py tests/test_ollama_lifecycle.py tests/test_desktop_services.py tests/test_electron_bridge.py`: **31 aprovados** (inclui persistência em `.lauda/`, limites de turnos/bytes, recuperação de corrupção, limpeza explícita e ciclo automático do Ollama com shim real).
- `node scripts/desktop-smoke.mjs --run70 --run45 --run24`: aprovado:
  - `--run70`: validou Modo Simples sem jargão de endpoint/servidor e `<select>` amigável, abertura e encerramento automático do shim local do Ollama (`service_stopped` -> ativo -> porta fechada), persistência entre troca de página (`Resultados` <-> `Novo trabalho`) e reinício completo do Electron, citação `[00:12]` sincronizando o player, exclusão de `.ask.json` dos artefatos, exibição do endpoint no Modo Avançado, remoção do arquivo em **Limpar conversa** e aviso em linguagem simples quando não há modelos instalados.
  - `--run45`: validou fluxo completo em Modo Avançado, cancelamento imediato e diagnóstico offline.
  - `--run24`: validou acessibilidade, navegação por teclado e zoom 200% em `640×453`.

## Limites

- Os smokes `--run70` e `--run45` validaram o fluxo com shim/servidor HTTP local simulando a API do Ollama (`qwen3:0.6b` sintético) sem download nem inferência de modelo real de produção nesta rodada.
