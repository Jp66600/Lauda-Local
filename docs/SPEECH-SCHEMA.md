# Schema `lauda.speech` v1 — Transcrição fala a fala

Documento de referência do conteúdo **Falas com horários e falantes** (`content: "speech"`, GI-36 / RUN-32).

## Estrutura canônica (`lauda.speech` v1)

Todos os formatos de fala a fala (`txt`, `md`, `json`, `csv`, `docx`, `pdf`) são gerados a partir do mesmo objeto canônico produzido por `lauda.speech_export.build_turns(result)` sobre o `JobResult` revisado. Nenhum segmento é fundido, truncado ou reordenado.

```json
{
  "schema": "lauda.speech",
  "version": 1,
  "source": {
    "name": "reuniao.mp4",
    "sha256": "...",
    "duration": 125.4
  },
  "language": "pt",
  "speakers": [
    {
      "id": "SPEAKER_00",
      "display": "Ana",
      "status": "confirmed",
      "name": "Ana",
      "similarity": 0.93
    }
  ],
  "turns": [
    {
      "index": 0,
      "start": 0.0,
      "end": 2.0,
      "speaker_id": "SPEAKER_00",
      "speaker": "Ana",
      "speaker_status": "confirmed",
      "text": "Olá, pessoal.",
      "overlaps_previous": false
    }
  ],
  "notes": {
    "unattributed": "Sem falante atribuído",
    "overlap": "Falas sobrepostas mantêm a ordem do resultado e são marcadas em overlaps_previous.",
    "identity": "Nomes só aparecem quando confirmados ou revisados; 'possível' indica sugestão não confirmada."
  }
}
```

## Regras de representação

### Falantes e identidades (`speaker_status`)
- **`confirmed`**: perfil de voz confirmado automaticamente (`similarity >= 0.80` com margem `>= 0.08`) → `speaker` exibe o nome da pessoa.
- **`reviewed`**: sugestão aceita ou corrigida no Editor (`reviewed_name`) → `speaker` exibe o nome revisado.
- **`named`**: falante renomeado manualmente no Editor (`SPEAKER_nn` substituído por nome) → `speaker` exibe o nome editado.
- **`suggestion`**: sugestão não confirmada (`similarity >= 0.60`) → `speaker` exibe `SPEAKER_nn (possível: Nome)`.
- **`guest`**: voz fora do preset ou abaixo do limiar → `speaker` mantém `Convidado / SPEAKER_nn`.
- **`anonymous`**: diarização sem preset de voz → `speaker` mantém `SPEAKER_nn`.
- **`unattributed`**: trecho sem falante atribuído (`speaker_id: null`) → `speaker` exibe `"Sem falante atribuído"`. Nunca é inventado falante com base na dica de número esperado.

### Sobreposição (`overlaps_previous`)
- Quando `turn.start` é menor que o maior `end` visto até então, `overlaps_previous` é `true`.
- A ordem original dos segmentos é preservada; em TXT/PDF aparece a marca `(sobreposta)` e no CSV a coluna `sobreposta` recebe `sim`/`não`.

## Formatos disponíveis e opções

Arquivos gerados na pasta de trabalho com o sufixo `<stem>.falas.<fmt>`:

| Formato | Conteúdo | Opções da UI |
|---|---|---|
| `txt` | Texto linear com horários/falantes conforme opções | `times`, `speakers` |
| `md` | Markdown com título, lista de falantes e falas escapadas | `times`, `speakers` |
| `json` | Estrutura completa `lauda.speech` v1 (`ensure_ascii=False`) | Estrutural (sempre completo) |
| `csv` | UTF-8 com BOM (`indice, inicio, fim, inicio_s, fim_s, falante_id, falante, situacao_falante, sobreposta, texto`) | Estrutural (sempre completo) |
| `docx` | Pacote OOXML A4 gerado com stdlib (`zipfile`), estilos Calibri/Consolas | `times`, `speakers` |
| `pdf` | PDF A4 paginado gerado com stdlib (`pdf_writer.py`), fonte TrueType Unicode embutida, `ToUnicode` CMap e rodapé `Página X de Y` | `times`, `speakers` |

As opções `Incluir horários` (`times`) e `Incluir falantes` (`speakers`) valem em conjunto para todas as entregas `speech.*` do mesmo item na fila e são capturadas no `output_plan` ao enfileirar. Ao salvar edições no `TranscriptEditor`, todos os formatos `speech.*` do plano são re-exportados a partir do `.data.json` revisado sem reexecutar Whisper ou diarização.
