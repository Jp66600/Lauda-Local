# Limite de palavras por pessoa e ritmo secundário

Extensão solicitada após a RUN-62, em 21/12/2026. A próxima run do backlog
continua sendo a RUN-63 / GI-67.

## Uso

No Editor de vídeo, selecione uma fala e clique em **Tamanho de legenda por
pessoa**, no inspetor. Defina **Palavras máximas na tela** (1–60), aplique às
falas daquela pessoa e use **Salvar e regerar saídas**. Por exemplo, Ana pode
ter limite de 4 palavras e Bia de 7. O limite conta as palavras da fala;
o nome exibido do falante não entra na conta. Em branco restaura o padrão.

O texto completo e os limites externos de cada trecho permanecem. A prévia
mostra o trecho em partes; a transcrição não é truncada nem precisa ser
reescrita em vários segmentos. SRT, VTT, vídeo legendado, clipes e prévia exata
usam o limite. Tempos por palavra são utilizados quando correspondem ao texto
e são válidos; em caso contrário, a divisão interna é proporcional e estimada.
Um limite menor não garante tempo suficiente para ler uma fala muito rápida.

O ajuste vale para todas as falas com o mesmo nome neste trabalho, participa
do histórico de desfazer/refazer e da guarda de alterações pendentes. Pode ser
guardado separadamente no cadastro da pessoa ou carregado dele. Limpar o
ajuste local não altera o cadastro. Configurações → Pessoas e Vozes também
permite salvar o limite ao criar/editar uma pessoa.

Novos trabalhos capturam a preferência junto com o participante no preset.
Ela é aplicada automaticamente aos falantes cuja voz foi identificada pelo
preset; convidados/sugestões não recebem a preferência de uma pessoa presumida.
Itens já capturados na fila e resultados antigos não são alterados ao editar
o cadastro.

## Ritmo como critério secundário

Há duas informações distintas:

- **CPS de referência de leitura**, opcional e recolhido na interface, serve
  para alertar sobre legendas rápidas. Não é treinamento de identidade.
- **Ritmo de fala aprendido** é derivado de texto/duração de amostras de
  transcrição explicitamente revisadas no fluxo existente de associar voz.
  Acumula média, variância e contagem; amostras de áudio sem texto não inventam
  essa medida. O áudio não é retido no cadastro.

A voz continua sendo o critério principal. Com pelo menos três observações de
ritmo, a atribuição entre candidatos elegíveis recebe um apoio de no máximo
0,01 no peso do desempate. A tolerância considera a variação observada e um
piso de variação. Limiares de similaridade acústica, margens de ambiguidade,
escore exibido e exigência de revisão permanecem independentes desse apoio.
Ritmo compatível não promove uma voz incompatível nem converte uma sugestão
em confirmação sem cumprir os critérios acústicos.

Transcrever repetidamente não treina o perfil automaticamente. O usuário
precisa confirmar amostras de uma voz limpa, evitando reforçar erros de
identificação. A heurística é conservadora e ainda não foi calibrada em uma
coleção real de várias pessoas/humores; não há promessa de ganho de acurácia
nem interpretação probabilística do ritmo ou do escore de voz.

## Implementação e compatibilidade

- `SubtitlePreferences` e os validadores TypeScript/Python aceitam somente
  `max_words` e `target_cps`, com limites e rejeição de valores inválidos.
- Metadados opcionais por segmento sobrevivem a JSON, edição, re-render e
  exportação de clipes. Bibliotecas de voz e snapshots antigos continuam válidos.
  A divisão ocorre depois do agrupamento e não é desfeita pela união de lascas.
- `SpeakerSubtitlePreferences` e `SubtitlePreferenceFields` oferecem os controles;
  `videoEditorModel.ts` e `cues.py` mantêm as mesmas fronteiras de prévia/exportação.
- `voice_rhythm.py`, `voice_profiles.py`, `voice_tasks.py` e `diarize.py` cuidam
  do aprendizado confirmado e desempate. Dados de ritmo calculados não podem
  ser injetados pelos comandos de cadastro do renderer.
- README, geradores dos manuais e os quatro PDFs foram atualizados/regenerados.

## Validação

- `npm run build`: aprovado; permanece o aviso de bundle >500 kB da RUN-72.
- `npm test`: **186 aprovados**, sem falhas ou pulos.
- `python -m pytest tests/test_subtitle_preferences.py tests/test_cues.py
  tests/test_voice_profiles.py tests/test_voice_tasks.py
  tests/test_transcript_edit.py tests/test_video_subtitle.py -q -o addopts=`:
  **142 aprovados**. Cobrem preservação do texto, teto de palavras, pessoas
  independentes, tempos de palavras/fallback, composição, salvamento, snapshots,
  amostras revisadas, variação e critérios acústicos obrigatórios.
- `node scripts/desktop-smoke.mjs --run62`: aprovado em Electron real. Além da
  workstation, cobre cadastro, limite de uma palavra na prévia, outra pessoa
  preservada, undo/redo, salvamento no cadastro/trabalho, SRT, clipe MP4 real,
  reabertura e limpeza local sem apagar o cadastro ou mudar a mídia original.
- `node scripts/desktop-smoke.mjs --run40 --run46 --run24`: aprovado; regressões
  de render pela fila, edição/estilo em grupo, área segura, clipes legendados e
  limpos com áudio, cancelamento e acessibilidade.
- Ruff nos módulos/testes Python e geradores alterados, mypy em `src/lauda` e
  `git diff --check`: aprovados.

Os smokes usam perfis/saídas temporários e ffmpeg real, sem baixar modelos ou
alterar o perfil pessoal. Os testes de ritmo/identidade verificam contratos,
estatísticas e regras determinísticas; não homologam acurácia de reconhecimento
com novos dados reais.
