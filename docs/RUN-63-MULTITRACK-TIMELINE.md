# RUN-63 / GI-67 — Timeline de vídeo, áudio e legendas

Entrega em 21/12/2026, base 0.22.0-beta. Dependência RUN-62 satisfeita.

## Comportamento

O Editor de vídeo apresenta três faixas alinhadas sob a mesma régua e agulha:
vídeo com miniaturas reais, áudio com envelope de amplitude real em canvas e
legendas com alças de timing. Os cabeçalhos numerados permanecem à esquerda
durante a rolagem horizontal, com cores e ícones próprios. Permitem ocultar o
vídeo e as legendas da prévia, silenciar o áudio e bloquear a edição de legendas
(incluindo inspetor, arraste, corte, atalhos e desfazer/refazer).

Esses controles pertencem à sessão de edição. Não alteram a mídia original nem
as opções da exportação. A exportação continua usando as legendas salvas.
Vídeo e áudio são referências somente de leitura, sem ferramentas de edição
dessas mídias. As legendas já distinguem os falantes por cor.

Scrubbing funciona na régua e nas faixas de referência. As faixas aceitam setas
(40 ms), Shift+setas (1 s) e Home/End. A reprodução atualiza a agulha por
requestAnimationFrame. Snap em vizinhos/agulha, seleção de intervalo, clipes,
histórico de edição e guardas de navegação foram preservados. Ctrl+roda mantém
o instante sob o cursor; botões/slider de zoom usam a agulha como referência,
até 64×. O canvas desenha apenas a janela visível, com agregação de picos por
pixel; não aloca uma imagem da largura total da timeline. Legendas distantes
da janela visível são omitidas do DOM, com margem para rolagem/arraste.

Em janelas de pouca altura, as faixas têm rolagem interna para preservar espaço
para o monitor. Os cabeçalhos rolam verticalmente junto das respectivas faixas.

## Extração e cache

`videoAction` ganhou `timeline-data` (`data_path`, `request_id`, `kind`) e
`cancel-timeline` (`request_id`). O processo principal valida o contrato e a
raiz do trabalho, resolve a mídia do JSON conhecido e inicia workers separados
das tarefas de edição/fila. O renderer não escolhe um caminho arbitrário de
origem ou destino para essa operação. Há no máximo duas solicitações ativas;
cancelar libera a vaga imediatamente, inclusive durante a resolução da mídia.

O backend usa ffmpeg sem shell, com janela de console oculta. O áudio é
decodificado em PCM mono a 8 kHz, lido incrementalmente em blocos de 32 KiB e
reduzido a picos absolutos. São até 100 picos/s, limitados a 120 mil por mídia.
O filtro preserva o deslocamento inicial e preenche com silêncio até a duração
do vídeo, evitando esticar uma faixa de áudio mais curta. A extração não
mantém o PCM inteiro em RAM nem cria um WAV integral temporário.

Miniaturas: até 12 quadros JPEG de 160×90, com seeks periódicos. A barra da
mídia permanece disponível durante o preparo ou quando as imagens não puderem
ser produzidas. Vídeos sem áudio exibem uma indicação explícita. Falhas de
extração não impedem editar, reproduzir ou exportar; reabrir permite tentar
novamente.

Os resultados ficam em `.lauda/timeline/`, ao lado do `.data.json`, com chave
derivada do caminho, tamanho e mtime da mídia, versão do algoritmo e tipo de
referência. A gravação é atômica. Falhas/cancelamentos não publicam cache
parcial; arquivos corrompidos são recalculados. Alterações somente no texto ou
estilo não invalidam as referências da mídia.

Trocar de trabalho/desmontar cancela ambas as requisições e descarta respostas
antigas. O worker observa o cancelamento e encerra o ffmpeg; o Electron também
aplica o encerramento da árvore após prazo de graça. Processos permanecem no
controle global de encerramento do aplicativo. O prazo global da operação é
de aproximadamente dez minutos; cada subprocesso também tem watchdog.

## Arquivos

- `src/components/VideoTimeline.tsx`, `TimelineWaveform.tsx`: faixas, controles,
  navegação e desenho limitado à janela visível.
- `src/pages/VideoEditorPage.tsx`, `src/index.css`: ciclo de vida, estados da
  prévia, bloqueio e geometria responsiva.
- `electron/main.ts`, `validation.ts`, `contracts.ts`: contrato, autorização de
  trabalho conhecido, limites, cancelamento e trabalhadores independentes.
- `src/lauda/timeline_media.py`, `electron_bridge.py`: extração, cache e ponte.
- `tests/test_timeline_media.py`, `tests/video-subtitle.test.mjs`: regressões.
- `scripts/desktop-smoke-run63.mjs`, `desktop-smoke-run62.mjs`,
  `desktop-smoke-scenarios.mjs`, `desktop-smoke.mjs`: cenário e integração.
- `README.md`: instruções de uso da timeline.

## Validação

- `npm run build`: aprovado, incluindo tipos do renderer e Electron. Permanece
  o aviso de bundle acima de 500 kB, tratado pela RUN-72. Não há comando de
  lint JS/TS separado no projeto.
- `npm test`: 187 testes aprovados, sem falhas ou pulos. Depois dos ajustes
  finais, `node --test tests/video-subtitle.test.mjs tests/accessibility.test.mjs`:
  15 aprovados. Incluem contrato IPC, agregação de picos, controles acessíveis,
  timing, snap, seleção e contratos existentes de exportação.
- `.venv/Scripts/python.exe -m pytest tests/test_timeline_media.py`: 6 aprovados.
  ffmpeg real: silêncio/fala, cache/reuso/invalidação/corrupção, vídeo sem áudio,
  miniaturas JPEG, cancelamento de processo, uma hora de áudio com 120 mil
  picos e alinhamento de áudio atrasado/mais curto que o vídeo. Também verifica
  preservação do original e ausência de cache publicado em cancelamento.
- `tests/test_video_subtitle.py` e `tests/test_transcript_edit.py`: 23 aprovados
  na execução conjunta inicial com os quatro primeiros testes de timeline
  (27 aprovados naquele comando).
- Ruff em `timeline_media.py`, `electron_bridge.py`, `test_timeline_media.py`:
  aprovado. Mypy em ambos os módulos Python: aprovado.
- `node scripts/desktop-smoke.mjs --run63 --run40 --run46 --run24 --run61`:
  aprovado em Electron real. A RUN-63 executa também todo o cenário da RUN-62:
  17 verificações de geometria em 1280×720, 1920×1080 e 800×600, temas, timing,
  undo/redo, cortes, seleção, estilos, clipes, prévia libass e salvamento.
  Verificações novas: waveform desenhada, 12 miniaturas decodificadas, cache
  reutilizado via IPC, caminho desconhecido recusado, alinhamento das quatro
  linhas temporais, agulha contínua, canvas limitado em 64×, mudo/visibilidade/
  bloqueio e cancelamento sem cache. A execução final isolada de `--run63`
  cobre também o seek por teclado das faixas.
- `git diff --check`: aprovado.

Capturas de desenvolvimento: `build/run63-tracks.png`, `build/run62-dark.png`
e `build/run62-light.png`. Perfis e mídias dos testes são temporários; não houve
download de modelos, inferência ou alteração do perfil pessoal.

## Limites e continuidade

O envelope é uma referência de edição, não uma análise de áudio multicanal:
usa o primeiro stream de áudio, reduzido a mono, e a resolução diminui para
conservar o limite de picos em mídias longas. Miniaturas são amostras temporais,
sem detecção automática de cortes. Cache requer permissão de gravação na pasta
do trabalho; se faltar, o editor continua disponível com indicação de falha.
Caches antigos de mídias substituídas podem ser removidos manualmente da pasta
de referências; não há política automática de expurgo nesta entrega.

A duração longa foi exercitada no backend; geometria, scroll e zoom foram
exercitados no Electron com vídeo curto sintético. Não foi feita homologação
de todo codec/duração nem medição de FPS para acervos arbitrários. Validação
no pacote Windows instalado e Narrador/DPI físico continuam nas runs próprias.

Próxima run: **RUN-64 / GI-68** — resumo de hardware com Vulkan em linguagem
clara e seleção automática do melhor motor GPU pronto, preservando CPU-only
e fallback seguro.

`BACKLOG.md` permanece excluído localmente. Sem commit, push ou publicação.
