# RUN-74 / GI-78 — Tradução de legendas e transcrições preservando os tempos

Entrega em 21/12/2026, base 0.22.0-beta.

## O que mudou

- **Alinhamento 1:1:** a tradução é feita legenda a legenda, sobre as mesmas legendas do `.srt` do trabalho. O modelo recebe só `id` e texto; índice, início, fim e falante vêm sempre do original.
- **Lotes:** até 20 legendas por pedido, com as duas anteriores como contexto e um limite de caracteres por legenda calculado pelo tempo de tela (CPS). Uma resposta só vale com um texto válido para cada id pedido. Se não valer, o lote é repetido e depois dividido; três legendas isoladas sem resposta encerram a operação.
- **Falha parcial ou cancelamento:** nenhum arquivo traduzido é gravado. As legendas prontas ficam guardadas no `.data.json` e a próxima tentativa pede só as que faltam.
- **Arquivos:** `<nome>.en.srt`, `.en.vtt`, `.en.transcript.txt`, `.en.legendado.mp4` e, no modo bilíngue, `<nome>.pt-en.srt`, `.vtt` e `.legendado.mp4`. Os originais não são alterados e um arquivo do usuário com o mesmo nome nunca é sobrescrito. ZIP, renomear e excluir trabalho acompanham os traduzidos.
- **Vídeo:** usa o render existente e o estilo salvo no Editor de vídeo. No bilíngue há mais linhas por legenda e, se preciso, letra menor; quando as duas línguas não cabem juntas, o app explica em vez de separar o par.
- **Tradução desatualizada:** se a transcrição mudar, `Resultados` avisa que é preciso traduzir de novo.
- **`Resultados`:** painel **Traduzir legendas** na aba Legendas, com atalho na aba Transcrição, progresso por lote e cancelamento. A transcrição original continua sendo a primeira da lista e a única editável.
- **`Novo trabalho`:** **Traduzir legendas depois de transcrever** (idioma e modo), na mesma sessão do Ollama do resumo. Uma falha vira aviso no trabalho e não afeta as demais saídas.
- **Whisper `translate` (opt-in, opções avançadas):** **Transcrever direto em inglês**, em faster-whisper, ONNX/DirectML e whisper.cpp. Modelos turbo e distil são recusados, porque só transcrevem.
- **Correção em `Resultados`:** reler o mesmo trabalho não apaga mais, por um instante, o conteúdo da tela.

Idiomas de destino: inglês, português do Brasil, espanhol, francês, alemão, italiano, holandês e polonês.

## Arquivos

- Python: `translate.py` (novo); `config.py`, `types.py`, `serialize.py`, `summarize.py`, `summary_regen.py`, `outputs.py`, `pipeline.py`, `progress.py`, `checkpoint.py`, `transcribe.py`, `onnx_engine.py`, `vulkan_asr.py`, `report.py`, `projects.py`, `desktop_services.py`, `electron_bridge.py`.
- Electron: `subtitle-translation.ts` (novo); `contracts.ts`, `validation.ts`, `main.ts`, `jobs.ts`, `storage.ts`, `media-stream.ts`.
- Interface: `TranslateSubtitlesPanel.tsx` (novo); `ResultsPage.tsx`, `JobPage.tsx`, `FileTabsViewer.tsx`, `HelpPage.tsx`, `ProgressBar.tsx`, `queueState.ts`, `uiMode.ts`, `App.tsx`.
- Testes: `tests/test_translate.py`, `tests/subtitle-translation.test.mjs`, `tests/test_vulkan_asr.py`, `scripts/desktop-smoke-run74.mjs`.

## Validação

Validação conjunta das RUN-73 e RUN-74, sobre o código final:

- `npm run build`: aprovado, sem aviso de chunk acima de 500 kB (maior chunk: `index`, 193,70 kB).
- `npm test`: **223/223**.
- `ruff check src tests` e `mypy src` (75 arquivos): limpos.
- `pytest`, exceto `test_long_cpu_real.py`: **934 aprovados, 44 pulados, nenhuma falha**.
- `node scripts/desktop-smoke.mjs --run74`: aprovado, com Electron, IPC, Python e **ffmpeg reais** e Ollama simulado. Cobre 24 legendas 1:1, cancelamento no segundo lote, falha de uma legenda, retomada pedindo só a que faltava, bilíngue, vídeo gravado e originais idênticos byte a byte.
- Regressões Electron repetidas sobre o código final: `--run24 --run41`, `--run37 --run60`, `--run39 --run52`, `--run71`, `--run73`. Aprovadas antes dos últimos ajustes de texto da interface: `--run33`, `--run35`, `--run38`, `--run45`, `--run47`, `--run51`, `--run65`, `--run70`.
- **Ollama real**, modelo já instalado `qwen3:0.6b`, trabalho sintético em pasta temporária: 8 legendas PT → EN bilíngues em 13,4 s, todas alinhadas.
- **Whisper real** (`tiny`, CPU) com `translate` ligado: executou sobre uma fala sintética em inglês.
- `git diff --check`: limpo.

Durante a implementação, o Python da Microsoft Store, base do `.venv`, travava ao iniciar neste computador, mesmo fora do Lauda, e a validação usou um CPython 3.12 substituto. Ele voltou a responder no fim: `pytest`, `--run73` e `--run74` foram repetidos no `.venv` oficial, com os mesmos resultados.

## Limites

- **A qualidade depende do modelo de texto.** No teste real, o `qwen3:0.6b` traduziu "sexta-feira" como "Saturday". O alinhamento é garantido; o sentido não. O painel pede para conferir nomes, datas e números.
- O Whisper `translate` não foi testado com fala em outro idioma (não há amostra local em português). ONNX/DirectML e whisper.cpp não foram executados com a opção ligada; no whisper.cpp foi conferida a flag `-tr` do binário instalado.
- A tradução depois da transcrição foi validada no pipeline com ASR e Ollama simulados.
- O texto traduzido não é editável no Editor de vídeo, e estilos aplicados a legendas individuais não passam para o vídeo traduzido.
- Idiomas sem espaço entre palavras, como japonês e chinês, ficaram fora porque a quebra de linha depende de espaços.
- Em trabalhos do formato antigo sem lista de entregas, os arquivos traduzidos não entram no ZIP.
