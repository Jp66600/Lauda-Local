# RUN-78 / GI-82 — Vulkan com tempo por palavra não multiplica mais os falantes

Entrega em 21/12/2026, base 0.22.0-beta. Defeito encontrado em teste com vídeo real.

## Causa

Com `word_timestamps`, o motor Vulkan chamava o whisper.cpp com `-ml 1 -sow`, que
devolve um segmento por palavra. A diarização extrai uma voz por segmento, então
passava a comparar palavras soltas; o texto também saía quebrado por palavra.
Os parâmetros eram desnecessários: o JSON completo (`-ojf`) já traz o tempo de cada
token, e `parse_segments` os agrupa em palavras.

## Correção

- `src/lauda/vulkan_asr.py`: mantém os segmentos naturais, com as palavras dentro.
- `src/lauda/checkpoint.py`: descarta pontos de retomada Vulkan já transcritos no
  formato antigo; pontos de outros motores e os anteriores ao ASR continuam valendo.

## Validação com inferência real (large-v3, Vulkan, Radeon RX 580)

| Áudio | Segmentos | Falantes |
| --- | --- | --- |
| Diálogo sintético, 2 vozes | 130 → 10 | 19 → 2 |
| Vídeo com cortes e distorção (2 min) | 237 → 46 | 69 → 45 |

Nos dois, as palavras e seus tempos ficaram idênticos aos de antes.

- Regressões em `tests/test_vulkan_asr.py` e `tests/test_checkpoint.py`.
- Ensaio opt-in `LAUDA_VULKAN_REAL`, suíte `pytest` (sem `test_long_cpu_real.py`),
  testes Node (201/201), `ruff` e `mypy` aprovados.

## Limites

- Falantes conferidos só em diálogo sintético; falta uma reunião real no Vulkan.
- Em fala picotada e distorcida, a contagem de falantes não é confiável.
- Resultados já gerados não são refeitos: é preciso reprocessar o arquivo.
