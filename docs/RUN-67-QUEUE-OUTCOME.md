# RUN-67 / GI-71 — Status honesto quando a transcrição principal falha

Entrega em 21/12/2026, base 0.22.0-beta. Sem dependências.

## Causa

O pipeline registra a falha do ASR em `partial_failures` e continua, para preservar laudo e JSON. A ponte (`electron_bridge.py`) emitia `done` com código 0 e o histórico gravava `status: "ok"`. Reproduzido com o motor real (modo offline, pasta de modelos vazia). Dois defeitos vizinhos apareceram no caminho:

- o código de saída diferente de zero do motor sobrescrevia, na fila, a causa já recebida no evento `error`;
- o aviso global de término não aparecia, porque o status final chega com o item ainda ativo e o `App.tsx` só comparava mudanças de status depois do encerramento do worker.

## Comportamento entregue

| Desfecho | Quando | Visual |
| --- | --- | --- |
| `ok` | Transcrição e entregas concluídas; observações do motor, retomada e vídeo pulado em entrada só de áudio não contam como aviso | **Concluído**, verde |
| `warnings` | Há transcrição, mas falhou etapa secundária ou entrega; ou o arquivo não tem trilha de áudio | **Concluído com avisos**, âmbar |
| `transcription_failed` | ASR falhou, ou a extração falhou em arquivo com áudio, e não há texto | **Falha na transcrição**, vermelho, com `status: error` |

- A mensagem traz a causa curta e o que fazer (baixar ou reinstalar o modelo, escolher um menor, consultar Logs).
- **Tentar novamente** em destaque nos itens com erro; **Retomar** continua nos cancelados. Ações que reaproveitam a transcrição ficam ocultas quando ela não existe.
- Entregas que dependem da fala passam de "pulada" para "falhou" quando a causa é o ASR.
- Cabeçalho, resumo da fila, barra de tarefas, notificação, histórico e filtro `Com erro` de `Resultados` seguem o mesmo desfecho.
- Compatibilidade: filas antigas são corrigidas ao abrir; em `Resultados`, trabalhos antigos são reclassificados pelo `.data.json`, sem regravar arquivos.

## Arquivos

- Novos: `src/lauda/outcome.py`, `electron/job-outcome.ts`, `src/jobOutcome.ts`, `scripts/desktop-smoke-run67.mjs`.
- Motor: `src/lauda/electron_bridge.py`, `history.py`, `outputs.py`.
- Electron: `electron/contracts.ts`, `validation.ts`, `jobs.ts`, `storage.ts`.
- Interface: `src/App.tsx`, `QueuePanel.tsx`, `queueState.ts`, `Header.tsx`, `ResultsPage.tsx`, `FilesPage.tsx`.
- Testes: `tests/test_pipeline_smoke.py`, `test_electron_bridge.py`, `queue.test.mjs`, `queue-ui.test.mjs`, `output-plan.test.mjs`, `results-hub.test.mjs`; `scripts/desktop-smoke.mjs` e `desktop-smoke-scenarios.mjs`.

## Validação

- `npm run build`: aprovado (permanece o aviso de chunk >500 kB, `RUN-72`).
- Testes Node (lista de `npm test`): **201/201**.
- `pytest` completo, em 4 partes paralelas: **873 aprovados, 50 ignorados** (exigem modelos ou hardware reais).
- `ruff check src/lauda` e `mypy src/lauda`: sem erros.
- Smokes Electron: base, `--run02`, `--run24`, `--run34`, `--run35`, `--run36`, `--run60` e `--run67`.
- `--run67` usa falha real de carga do modelo, fila antiga, repetição, filtros, temas claro/escuro e larguras 1280 e 640. Capturas em `build/run67/`.

## Limites

- Sucesso com ASR e falha isolada do resumo foram testados com o motor de ASR substituído nos testes; nenhuma inferência Whisper real foi executada nesta run.
- Modelo corrompido e falta de memória foram cobertos apenas pela mensagem, não por falha física.
- `Tentar novamente` cria um novo item e mantém o que falhou na lista, como `Retomar` já fazia.
- O comando `lauda` no terminal ainda imprime "Concluído" quando o ASR falha; ficou fora do escopo da GI-71 (fila e histórico).
