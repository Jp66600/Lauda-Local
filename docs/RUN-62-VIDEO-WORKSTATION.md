# RUN-62 / GI-66 — Editor de vídeo com painéis acoplados

Entrega em 21/12/2026, base 0.22.0-beta. Dependência RUN-61 satisfeita.

## Comportamento entregue

O editor ocupa a altura útil de `main`, com Explorador à esquerda, monitor e
transporte ao centro, Inspetor à direita e Timeline em toda a largura da base.
A página e as raízes do shell não rolam; listas, inspetor e timeline têm
rolagem própria. A barra da sessão reúne trabalho atual, troca de trabalho,
alterações pendentes, desfazer/refazer, clipe, salvar/regerar e exportar vídeo.
Em janelas menores, barras de ações têm rolagem interna para manter os comandos
alcançáveis.

- Três divisores ajustam as larguras laterais e a altura da timeline. Aceitam
  ponteiro, setas, Shift+setas, Home e End, com limites e semântica ARIA de
  separador ajustável. As proporções duram durante a sessão do trabalho.
- Explorador com abas navegáveis por teclado: Legendas (busca, filtro por
  falante/alertas, seleção Ctrl/Shift e acompanhamento da fala ativa), Trabalhos
  (vídeos, duração e miniaturas reais via streaming local) e Presets (aplicar à
  seleção). O carregamento de resumos é sequencial e descarta respostas após
  trocar de aba/desmontar; miniaturas só abrem streams ao entrar na área visível.
- Monitor com overlay instantâneo, área segura, fonte, cores, contorno e sombra,
  além da prévia exata existente via ffmpeg/libass. Transporte com início,
  anterior/próxima legenda, ±1 s, play/pause, stop, velocidade, loop da seleção,
  posição e timecode `HH:MM:SS.mmm`.
- Inspetor com texto, falante, início/fim/duração em milissegundos, CPS, comandos
  de inserir/dividir/unir/excluir e estilo individual ou em grupo. Propriedades
  numéricas de estilo têm slider e campo numérico. Inclui sombra e margens,
  flags, posição/alinhamento e limpeza dos overrides.
- Timeline com régua, agulha contínua na área da faixa de legendas, modos de
  seleção/corte/intervalo, snap opcional, acompanhamento opcional da agulha,
  zoom de 1× a 64× por botões/slider/Ctrl+roda, ajuste ao vídeo e timecode.
  Ctrl+roda preserva o instante sob o cursor.
- Atalhos de edição preservados/ampliados: setas nas alças/legendas, S, Delete,
  Ctrl+Z, Ctrl+Shift+Z e transporte global fora de campos e diálogos. Campos
  mantêm a edição nativa do texto. Guardas de navegação e troca de trabalho,
  histórico, revisão esperada e salvamento atômico foram preservados.

## Arquivos

- `src/pages/VideoEditorPage.tsx`: composição dos painéis e comandos da sessão.
- `src/components/VideoExplorer.tsx`, `VideoDockDivider.tsx` e
  `videoEditorModel.ts`: explorador, divisores, timecode, alertas e projeção de
  preset para atributos individuais permitidos.
- `src/components/VideoTimeline.tsx`: barra inferior e controles da timeline.
- `src/App.tsx`, `src/index.css`: contenção de altura do editor, progresso de
  tarefas contido e superfícies dos painéis nos dois temas.
- `electron/video-style.ts`, `src/lauda/video_subtitle.py`: validação estrita
  dos novos overrides de margem/sombra nos dois lados. Presets mantêm as regras
  globais de composição do vídeo; somente atributos individuais permitidos são
  aplicados à seleção.
- `tests/video-subtitle.test.mjs`, `tests/test_video_subtitle.py` e
  `scripts/desktop-smoke-run62.mjs`: regressões de contratos, composição,
  geometria e fluxos. Cenário registrado no harness; RUN-40/RUN-46 passaram a
  aguardar a aba correta do Hub, e o helper da RUN-40 ignora botões invisíveis.
- Geradores do Manual, Guia rápido e Front-end atualizados. Os quatro PDFs de
  documentação foram regenerados com os scripts do projeto.

## Evidências

`npm run build`: aprovado, incluindo tipos do renderer e Electron. O aviso de
bundle maior que 500 kB permanece no escopo da RUN-72. Não existe comando de
lint JS/TS separado no projeto.

`npm test`: **183 testes aprovados**, sem falhas ou pulos. Após os ajustes
finais de UI, `node --test tests/video-subtitle.test.mjs`: **9 aprovados**.
Inclui arredondamento de timecode, Unicode/CPS/duração, snap e limites sem
mutação, semântica de divisores/toolbar e conversão de presets em overrides
válidos.

`node scripts/desktop-smoke.mjs --run62`: aprovado em Electron real, com
**17 verificações de geometria** em **1280×720, 1920×1080 e 800×600**, inclusive extremos dos divisores,
foco no inspetor e ambos os temas. Verifica redimensionamento por ponteiro e
teclado, busca/filtro, overlay instantâneo de texto/margem, divisão e exclusão
por teclado, undo/redo, loop/stop, seleção de intervalo e corte com ponteiro,
zoom até 64×, Ctrl+roda ancorado, auto-scroll ligado/desligado, presets,
miniatura real, as duas guardas, prévia libass e salvamento com backup,
regeneração e hash da mídia original preservado. Capturas locais para revisão:
`build/run62-dark.png` e `build/run62-light.png` (artefatos de desenvolvimento).

`node scripts/desktop-smoke.mjs --run40 --run46 --run24 --run61`: aprovado.
Abrange arraste de timing, edição em grupo, salvamento, re-render somente do
vídeo pela fila, pixels dentro da área segura, clipes legendados/limpos com
áudio, cancelamento, proteção dos originais, acessibilidade e 38 verificações
de contenção de scroll do shell.

Os **23 testes Python** de `tests/test_video_subtitle.py` e
`tests/test_transcript_edit.py` passaram, incluindo composição com os novos
overrides e rejeição de valores/campos inválidos. Ruff nos módulos Python
alterados e nos geradores: aprovado. `mypy src/lauda/video_subtitle.py`:
aprovado. `git diff --check`: aprovado.

Os smokes usam perfis, saídas e vídeos sintéticos temporários; render e clipes
executam ffmpeg real. Não há inferência, downloads de modelos ou alteração do
perfil pessoal. As resoluções via CDP não substituem o ensaio auditivo no
Narrador nem a homologação de DPI físico pendentes na RUN-24.

## Continuidade

Próxima run: **RUN-63 / GI-67** — timeline multi-faixas com waveform real em
cache, referências visuais de vídeo, cabeçalhos de faixas e controles por faixa.
Esses recursos não fazem parte da RUN-62.

`BACKLOG.md` permanece excluído localmente em `.git/info/exclude`. Sem commit,
push ou publicação.
