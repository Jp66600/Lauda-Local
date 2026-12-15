# Histórico de versões

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).

## [0.22.0-beta] — fork IaKee, 2026-12-15

- Pausa da fila inteira: mantém o worker atual e impede o início dos próximos,
  inclusive quando o arquivo termina ou falha enquanto a pausa é solicitada.
- Reordenação dos arquivos aguardando por arraste, setas ou Alt + ↑ / ↓,
  preservando o processo, o progresso e as opções do arquivo em andamento.
- Agendamento por data e hora local, persistido com a fila. Pode iniciar com
  o Lauda aberto ou usar o Agendador de Tarefas do Windows para abri-lo na sessão
  do usuário, sem senha ou elevação; acordar o PC é opcional.
- Retomada após suspensão ou horário perdido, cancelamento e alteração de
  agendamento. Cancelar o horário mantém a fila pausada; Iniciar agora o substitui.
- Migração da fila antiga com cópia de segurança antes da primeira gravação.
- Uma falha de suspensão não impede mais a coleta do resultado de um worker
  já encerrado, mesmo enquanto a pausa da fila permanece solicitada.
- Revisão de `dev_iakee` até `8b5c84a`: todos os commits presentes no port,
  com paridade de texto entre legenda, transcrição e laudo preservada.

## [0.21.0-beta] — fork IaKee, 2026-12-11

- React/TypeScript/Electron passa a ser o desktop principal do clone; os
  inicializadores Windows e `lauda app` abrem Electron. Tkinter é explícito.
- Fila serial persistente, seleção múltipla e de pastas, pausa e retomada com
  confirmação do supervisor, cancelamento e continuidade após erro de arquivo.
- Formatos de saída e opções avançadas do motor, incluindo diarização,
  miniaturas, tempos por palavra, lotes e organização do original.
- Presets e limites de CPU/RAM/GPU/VRAM, diagnóstico e medição DirectML.
- Modelos e raciocínio Ollama configuráveis, com download e progresso.
- Relatórios, transcrições por bloco/falante, legendas com tempos, histórico,
  filtro de logs, clipboard nativo e geração das legendas que faltam.
- Reorganização com prévia guardada no processo principal, conferência de
  alterações no disco e preservação de cópias antigas.
- O worker não herda o pipe de comandos do Electron. Pausa Windows inclui
  descendentes do lançador venv; datas de prévia atravessam IPC sem arredondar.

## Fork IaKee — integração de 2026-12-11

- Integra o original até `6a8deed` (0.20.0-beta) preservando React/Electron e
  a paridade de texto entre os formatos de saída.
- Corrige o contrato de opções do Electron com o Python, diagnóstico real de
  hardware, leitura de modelos Ollama, persistência de preferências e histórico.
- Usa o supervisor Python também no Electron, com retomada e cancelamento.
- Lê resultados nas pastas por trabalho e corrige carregamento do preload,
  arrastar arquivos e abertura do build sem servidor de desenvolvimento.
- Atualiza dependências npm com auditoria sem vulnerabilidades e PyAV para
  18.1.1 (18.1.0 foi retirada por falha de memória; 19 quebra faster-whisper 1.2).
- Corrige tipagem das telas nativas e inclui validação React/Electron na CI.

## [0.20.0-beta] — 2026-12-04

### Mudado

- **As 7 telas iguais ao protótipo** (`telas-0.20.html`), claro e escuro:
  Avisos (largura fixa, "Copiar detalhes" no erro, fundo escurecido onde o
  sistema deixa), Relatório em cartões que abrem e fecham, Transcrição com
  falante e horário em pílula, Legendas com seletor .srt/.vtt e uma fala por
  linha, Arquivos em tabela, Configurações, Desempenho e a janela "seu
  computador", Ajuda e Registro (pílulas de nível com contorno). Na tela, o
  relatório começa direto nas seções; o arquivo .txt não muda.
- **Abertura 4x mais rápida** (cerca de 10,8 s para 2,7 s): as superfícies
  arredondadas só fazem supersampling nos cantos e guardam a imagem pronta; as
  páginas de resultado não redesenham o que não mudou; o caminho do zip de cada
  trabalho fica em cache.
- **Menos travadinhas** ao abrir, ao trocar de tema e ao passar o mouse na área
  de soltar: a área guarda o desenho pronto e só desenha quando está na tela;
  as superfícies não refazem um desenho igual; trocar o tema repinta os chips
  em vez de recriá-los; os ícones só trocam de cor. A avaliação da máquina não
  lê mais variável do Tk fora da thread da interface.
- **Linux: fonte suavizada.** O Python do `uv` vem com Tk sem Xft (só a fonte
  bitmap `fixed`); o ambiente `.venv-xft` usa um Tk 8.6 compilado com Xft, que
  enxerga Noto Sans e a fonte mono do sistema.

- **Ícones novos.** Os 14 ícones da interface agora vêm de SVGs
  (`src/lauda/resources/icons/svg/`, traço 1,75 em grade 24 × 24). O Tk não lê
  SVG nem suaviza linhas, então `scripts/make_icons.py` gera PNGs 256 × 256 com
  transparência, e o app os pinta na cor do tema (um arquivo serve para o claro
  e o escuro). Saem suavizados no Linux e no Windows, ao contrário do desenho de
  linha anterior, que fica como reserva se faltar o Pillow ou o PNG.
- Formas: folha com linhas na Transcrição, claquete nas Legendas, gráfico com
  eixos e barras crescentes, engrenagem, globo com meridianos, controles com
  botões vazados, pasta, "?" desenhado na Ajuda, nuvem com seta na zona de
  soltar (substitui `upload-cloud.png`), play, check e fechar.
- **Etapas** do processamento com os ícones `step-done` (anel com "v"),
  `step-active` (anel com ponto) e `step-pending` (anel apagado), também
  suavizados.
- Botões de ação **"Processar" e "Pausar" em pílula** (pontas totalmente
  redondas, como em `btn-primary-pill.svg` / `btn-secondary-pill.svg`),
  alinhados pelo meio com os círculos das etapas. Os demais botões mantêm os
  cantos de raio 11.
- **Recursos em dois grupos** (Novo trabalho): "Formatos de legenda" com chips
  `Legenda .srt` / `Legenda .vtt` (pílula de 30 px, "v" quando ligado) e,
  logo abaixo, o tamanho das legendas; depois "Processamento e arquivo" com
  linhas inteiras clicáveis e chave compacta 36 × 20 (diarização, tempo das
  palavras, miniaturas, mover o original e, abaixo do divisor, Ollama). Linha
  ligada ganha fundo `surface` e borda `line`; tudo desenhado com
  supersampling 4×, cores do tema, foco por `Tab` e alternância por
  `Espaço`/`Enter`.
- **Tamanho das legendas** vira seletor segmentado em pílula (Curta /
  Equilibrada / Longa) com uma linha de dica que muda na hora; fica apagado
  quando nenhum formato de legenda está ligado. As preferências salvas
  continuam valendo (a variável guarda os mesmos rótulos de antes).
- **Integrar com Ollama** num subcartão que recolhe: desligado mostra uma
  linha ("gera transcrição e legenda sem IA de texto"); ligado mostra o que
  ele acrescenta e o selo do modelo (`Modelo: qwen3:14b`).
- **Zona de soltar ampla**: a área inteira é tracejada (raio 14, traço 1,75)
  e clicável, com o selo 56 × 56 da nuvem no centro, a chamada, "ou clique
  para procurar no computador" e os formatos em pílulas mono (MP4, MKV, MOV,
  AVI, MP3, WAV, M4A, + outros) que quebram linha quando a janela estreita.
  Mouse em cima ou arquivo arrastado: véu do acento, tracejado e selo no
  acento (o selo sobe 2 px ao arrastar). Tudo numa imagem do Pillow 4×, sem
  piscar ao passar entre os elementos.
- **Painel de opções com rolagem** (roda do mouse em qualquer controle, barra
  própria que some quando tudo cabe): na janela inicial de 1200 × 800 a pasta
  de saída ficava escondida. A roda desce suave (48 px por clique,
  animado em ~12 quadros), sem pular para o fim, e funciona com o mouse
  em cima de qualquer controle (botões, chaves, seletores, campo da pasta).
- **Idioma e Qualidade em seletores próprios** (`CustomSelect`): campo de raio
  11 com borda 1,5 (acento ao abrir), chevron fino, menu sem moldura 6 px
  abaixo, item escolhido com véu do acento e "v", setas/`Enter`/`Escape`,
  fecha ao clicar fora. A qualidade mostra o nome ("Máxima qualidade") e um
  selo técnico ("large-v3 · lento"); as preferências salvas seguem valendo.
- **Pasta de saída numa barra única** (`UnifiedPathField`): ícone, campo de
  texto sem borda nativa e botão "Alterar" embutido (raio 9); a borda da
  barra vai para o acento quando o campo ganha foco.
- **Todas as telas e avisos no mesmo visual** (as 7 telas restantes):
  - **Avisos** (`lauda/dialogs.py`): os 13 avisos deixam a caixa nativa do
    sistema e ganham janela própria no tema. Ela traz:
    - selo de ícone na cor do tipo (dúvida e informação no acento, aviso em
      âmbar, erro em vermelho);
    - título curto e explicação;
    - caminho numa caixa mono;
    - botões em pílula e em português;
    - `Esc` cancela e `Enter` confirma; "Apagar o histórico" e "Fechar
      mesmo assim" usam botão vermelho.
  - **Relatório, Transcrição e Legendas**:
    - trabalhos em chips com borda, mais um campo "Procurar trabalho...";
    - cabeçalho com o nome em destaque, a pasta em mono e pílulas de duração
      e modelo;
    - 4 números no topo do Relatório (Duração, Qualidade, Velocidade,
      Confiança), com as seções do laudo destacadas;
    - transcrição em fonte de leitura, com parágrafos inteiros; "Copiar"
      continua levando o arquivo como está;
    - legendas com o número e o tempo destacados;
    - rodapé com botões em pílula e ícone.
  - **Arquivos** (`lauda/files_page.py`): uma tabela de verdade no lugar da
    desenhada com caracteres. Tem:
    - 3 números (Trabalhos, Velocidade média, Merecem um olhar);
    - busca e filtro Todos/Com avisos;
    - Qualidade e Situação em pílula (OK, N avisos, Laudo sumiu, Erro);
    - clique para selecionar e duplo clique para abrir o laudo;
    - painel com os detalhes técnicos do selecionado.
  - **Configurações**:
    - tema num seletor Claro/Escuro;
    - Ollama num subcartão com o estado em pílula (Verificando, Pronto,
      Falta o modelo, Sem Ollama, Baixando);
    - opções salvas em pílulas.
  - **Desempenho**:
    - abas num seletor segmentado;
    - os 4 jeitos de trabalhar em cartões de opção;
    - "O que isso quer dizer agora" em 3 blocos com número e barra
      (Processador, Memória deste trabalho, Placa de vídeo).

    A janela "seu computador" segue o padrão dos avisos, com uma linha por
    item e o nível em pílula (Boa, OK, Apertada, Ruim).
  - **Ajuda** (`lauda/help_page.py`):
    - 4 cartões de passo com número e ícone;
    - "O que você recebe" com a extensão em pílula mono;
    - "Bom saber" em cartões com ponto colorido.
  - **Registro** (`lauda/log_page.py`):
    - cada linha traz a hora discreta e o nível em pílula (Info, Aviso,
      Erro);
    - filtro Tudo/Avisos/Erros;
    - estado vazio com selo;
    - pílula com a etapa atual.
  - Todo texto visível começa com maiúscula. Saíram o "..." e o "—", que a
    fonte do Tk não desenha no Linux.

### Corrigido

- `tinted_icon` criava a imagem na primeira janela Tk aberta, não na do widget.
- Retângulo na cor dos painéis aparecendo atrás de "Processar" e "Pausar": os
  cantos eram pintados sobre a cor errada (a barra usa a cor da janela).

## [0.19.0-beta] — 2026-12-04

### Mudado

- **Fonte da interface** escolhida entre as instaladas (Segoe UI, Noto Sans,
  Cantarell, DejaVu Sans, Adwaita Sans, Liberation Sans; monoespaçada: Cascadia
  Mono, Consolas, Noto Sans Mono, DejaVu Sans Mono, Liberation Mono). Antes o
  Linux pedia "TkDefaultFont", que não é uma família.
- Aviso do "Integrar com Ollama" quebra pela largura do painel.
- Abas de Relatório, Transcrição e Legendas mostram o **assunto** da pasta do
  trabalho; nomes longos são cortados no meio com `...`.
- Histórico com colunas separadas por `|` e coluna "ARQUIVO / ASSUNTO".
- Botão desligado (ex.: "Pausar") ganha contorno.

### Corrigido

- Bloco branco à direita das abas no tema escuro, ao trocar de tema com o app aberto.
- Marcas claras nos cantos dos itens parados do menu lateral.

## [0.18.0-beta] — 2026-12-04

### Adicionado

- **Uma pasta por trabalho** em `<saída>/Lauda-Transcrições/<assunto>_<DD-MM-AAAA>/`
  (`organize.py`), com o original e o zip. A data vem dos metadados do arquivo,
  do nome dele ou da modificação, nessa ordem; nomes repetidos ganham `-2`, `-3`.
- **Assunto pelo Ollama** (`suggest_title`): o Lauda liga o Ollama se precisar e
  desliga ao terminar. Sem ele, ou com transcrição curta, vale o nome do arquivo.
- **Mover o original** para a pasta do trabalho, só depois do zip pronto e sem
  nunca sobrescrever. Interruptor no app; na CLI `--mover-original/--nao-mover-original`
  e `--titulo-auto/--sem-titulo-auto`.
- `lauda reorganizar`: migra trabalhos antigos para o formato novo. Sem
  `--aplicar` só mostra o plano; cópias repetidas vão para a lixeira apenas se
  forem idênticas, e nada com vídeo ou áudio dentro vai para a lixeira.

### Mudado

- Os arquivos soltos que as abas do app leem ficam em `Lauda-Transcrições/.arquivos/`.

## [0.17.0-beta] — 2026-09-25

### Adicionado

- **Segundo motor de transcrição, para as placas que não são NVIDIA**
  (`onnx_engine.py`): ONNX Runtime com DirectML, que fala com qualquer placa
  DirectX 12 — AMD, Intel e integradas, do mesmo jeito. O motor principal
  (CTranslate2) continua atendendo CPU e NVIDIA, que é onde ele é mais rápido.
- **Medição de desempenho na própria máquina** (`gpu_bench.py`), com o botão
  "Medir a minha placa" na página Desempenho. Ele transcreve 20 segundos do
  arquivo do usuário nos dois motores e guarda quem ganhou, por placa e por
  modelo. **É a medição que decide qual motor roda os trabalhos seguintes.**
- `requirements-amd.txt`, opcional, com o que esse motor precisa. O instalador
  do Windows já vem com tudo dentro.

### Mudado

- **Sem medição, o trabalho fica no processador.** Não é conservadorismo: numa
  máquina medida aqui — Ryzen 5 5600X de 6 núcleos com uma RTX 4060 pelo
  DirectML — o processador ganhou de 8,3x para 5,1x tempo real. Num
  processador fraco com uma placa boa a conta se inverte, e é exatamente por
  isso que quem responde é a máquina de cada um, e não uma regra fixa aqui.
- O motor da placa **não marca o tempo de cada palavra**. Quem pediu o BLOCO C
  recebe o aviso no laudo em vez de um bloco que some.

### Notas técnicas

Três armadilhas do DirectML foram pagas em depuração e estão amarradas no
código, com o porquê:

1. **`use_io_binding=True` é obrigatório.** Sem ele o DirectML não erra um
   pouco: devolve lixo. O mesmo arquivo e o mesmo áudio saem como
   "further donuts 행 Unf eran praw" em vez de português.
2. **Tensor de comprimento zero não pode ser alocado na placa** — criar um
   derruba o processo na hora, sem exceção. O cache vazio do primeiro passo
   nasce na CPU.
3. **O modelo é fp16**, o que dá o mesmo texto do fp32 e metade do download.

Só os modelos com build ONNX publicado entram: `tiny`, `base`, `small` e
`large-v3-turbo`. Trocar um modelo sem build por outro parecido seria mudar a
qualidade sem avisar, então o `large-v3` e o `medium` continuam no processador.

## [0.16.0-beta] — 2026-09-25

### Adicionado

- **Identificação do fabricante da placa de vídeo** (`gpus.py`): NVIDIA, AMD,
  Intel, Apple, integrada ou dedicada, pelo identificador do fabricante no
  barramento PCI — registro no Windows, `/sys` no Linux, sem abrir subprocesso.
  É a única fonte que continua certa quando o driver certo não está instalado.
  Adaptador de área de trabalho remota e de máquina virtual não contam como
  placa.
- O `lauda doctor` lista uma linha por adaptador, dizendo se ele acelera a
  transcrição.

### Mudado

- **O programa passou a distinguir quatro situações de placa de vídeo**, que
  antes saíam todas como "nenhuma GPU CUDA detectada": não ter placa; ter uma
  de outro fabricante; ter uma NVIDIA que o CTranslate2 não consegue abrir; e
  ter uma NVIDIA funcionando. Só a terceira pede conserto, e agora ela diz
  qual: driver ou cuDNN. Quem tem uma Radeon lia a mensagem antiga como driver
  quebrado e ia atrás de um defeito que não existe.
- **A transcrição na CPU ficou ~13% mais rápida.** O limite de CPU passou a
  contar **núcleos físicos** em vez de threads lógicas: as duas threads de um
  mesmo núcleo disputam a unidade de cálculo que as multiplicações de matriz já
  saturam sozinhas. Medido num Ryzen 5 5600X (6 núcleos, 12 threads), 4 minutos
  de áudio com o modelo `small`, saída idêntica nas quatro rodadas — 12 threads:
  29,9 s e 26,6 s; 6 núcleos: 24,8 s e 24,2 s. "CPU 100%" agora significa 6
  aqui, não 12.
- **O limite de CPU passou a valer também para a diarização.** O torch abria
  uma thread por thread lógica e comia a máquina inteira na etapa de quem fala
  — justamente a mais longa de quem roda tudo no processador.
- O diagnóstico mostra o **nome comercial do processador** ("AMD Ryzen 5 5600X")
  em vez de "AMD64 Family 25 Model 33 Stepping 0", e nota o processador pelos
  núcleos físicos.

### Corrigido

- **No aplicativo instalado, a VRAM da placa não era lida.** O nome e a memória
  da GPU vinham só do `nvidia-smi`, que não está no PATH do pacote; sem eles o
  orçamento de VRAM ficava indefinido e o modelo era escolhido sem conferir se
  cabia na placa. Agora, quando o `nvidia-smi` falta, os dois vêm do registro.

## [0.15.0-beta] — 2026-09-24

### Corrigido

- **"Abrir o local do arquivo" abria Documentos.** O `explorer` não lê os
  argumentos pelo caminho normal: ele pega a linha de comando inteira e procura
  o texto `/select,` logo depois do nome do programa. Mandando a lista
  `["explorer", "/select,<caminho>"]`, o Python envolve o argumento todo em
  aspas assim que o caminho tem espaço — a linha passa a começar com `"`, o
  `/select,` deixa de estar onde o explorer procura, e ele abre a pasta padrão
  dele. Só aparecia com espaço no caminho, que é o caso da pasta de saída
  padrão, dentro de "Lauda Local". Agora as aspas vão por dentro:
  `/select,"<caminho>"`.

### Mudado

- **A legenda `.srt` passou a sair por padrão.** Ela é o `[BLOCO B]` do laudo
  noutro formato — os mesmos trechos, os mesmos tempos, o mesmo falante —, e
  tudo de que precisa já está na memória quando o laudo é escrito: custa
  milissegundos e algumas dezenas de KB. Deixá-la desligada por padrão só
  produzia a pergunta "cadê a legenda?". O `.vtt`, que é o mesmo conteúdo para
  vídeo em página web, continua sendo escolha.
- Quem já usava recebe a virada **uma vez**: a preferência `srt: false` gravada
  pela versão anterior é ignorada nesta abertura, e não nas seguintes. Sem
  isso, um padrão novo nunca chega a quem já é usuário — que é justamente quem
  sentiu falta da legenda.
- Na página Legendas, o formato só entra no rótulo da aba **quando é preciso
  para distinguir** (o mesmo trabalho com `.srt` e `.vtt`). Com um formato só,
  o `(.srt)` era repetição comendo sete caracteres do nome do arquivo.

### Adicionado

- **"Gerar as que faltam"**, na página Legendas: escreve a legenda dos
  trabalhos que já foram processados, lendo os trechos do `.data.json` de cada
  um. Nada é transcrito de novo — nos oito trabalhos da máquina de teste, 2.291
  legendas em 0,2 s. O que já existe não é sobrescrito; `.data.json` ilegível
  ou trabalho sem fala guardada aparecem na contagem em vez de sumirem.

## [0.14.0-beta] — 2026-09-24

### Adicionado

- **Página Legendas**, com uma aba por arquivo `.srt` e `.vtt` da pasta de
  saída — os tempos de entrada e saída exatamente como estão no arquivo.
- **Página Registro**, separada da Relatório. Antes o registro ao vivo era um
  modo escondido dela, com um botão alternando as duas coisas no mesmo lugar;
  achar o laudo enquanto o trabalho rodava virava caça ao tesouro. A página tem
  botões para abrir a pasta dos logs e copiar o registro — que é o que se pede
  quando alguém relata um problema.

### Mudado

- **Relatório ganhou as mesmas abas da Transcrição**: uma por arquivo
  processado, com o nome do arquivo de origem, Atualizar, e os três botões
  embaixo. Na página do laudo, o terceiro botão abre o próprio arquivo.
- As três páginas de arquivo (Relatório, Transcrição, Legendas) passaram a ser
  **o mesmo componente** (`pages.py`) com outro sufixo. Eram três cópias em
  potencial — e três cópias garantem que uma correção seja aplicada em duas.
- A barra lateral tem nove páginas.

## [0.13.1-beta] — 2026-09-24

### Corrigido

- **A área das abas da Transcrição tinha um vão acima e abaixo.** A barra de
  rolagem é um `tk.Canvas`, e um Canvas sem tamanho pede ~265 px de altura por
  padrão: esse pedido esticava a linha do grid, e as abas ficavam boiando no
  meio dela. Agora a barra pede 1 px no sentido em que ela se estica, e a área
  tem exatamente a altura das abas.
- A barra de rolagem **some** quando todas as abas cabem, em vez de ficar de
  enfeite.

## [0.13.0-beta] — 2026-09-24

### Corrigido — uma transcrição pronta deixou de ser jogada fora

Três trabalhos de um usuário morreram assim: a transcrição terminava, a
**diarização** demorava, o vigia de travamento matava o processo por silêncio,
o supervisor tentava de novo com o ambiente rebaixado — e o rebaixamento
**invalidava o ponto de retomada**, obrigando a transcrever o arquivo inteiro
outra vez. Três rodadas de horas, e no fim nada foi entregue, com o texto
completo guardado no disco o tempo todo.

Três mudanças fecham esse buraco:

- **A diarização dá sinal de vida.** Ela percorria 1094 trechos em silêncio
  absoluto; agora avisa a cada 20 e o progresso anda na tela. O supervisor
  deixa de confundir lentidão com travamento — que era a causa raiz.
- **O rebaixamento é da etapa que falhou.** Travou identificando quem fala?
  Desliga **a diarização**, não o modelo de transcrição. Antes, trocar o modelo
  invalidava tudo que já estava pronto.
- **As opções de quem fala saíram da identidade do ponto de retomada.** A
  diarização roda depois da transcrição, então mudá-la (ou desligá-la) não
  invalida um texto pronto. Mexer em "quem fala" deixou de custar uma
  transcrição inteira. Quando o ponto salvo é **da** diarização e essas opções
  mudam, ele volta uma etapa — e só a diarização é refeita.

### Adicionado

- **Botão "Atualizar"** na página Transcrição, e a página passa a reler a pasta
  **sempre que é aberta**. Transcrição que chega depois aparece; arquivo que foi
  apagado some. A aba que estava aberta é mantida.

## [0.12.0-beta] — 2026-09-24

### Adicionado

- **Pausar e retomar.** Com um trabalho em andamento, o botão fica ao lado de
  "Processar": ele **congela o processo** onde está — uso de processador a zero
  — e devolve do mesmo ponto ao retomar. Nada é refeito, porque nada é perdido.
  O vigia de travamento tira folga junto: sem isso, pausar por mais de cinco
  minutos seria o mesmo que matar o trabalho.
- O tempo parado **não entra na estimativa** do que falta.

### Mudado

- **As abas da Transcrição agora vêm da pasta de saída**, não do histórico.
  Quem já tinha cinco transcrições na pasta não via nenhuma delas: o histórico
  só conhece o que o aplicativo processou, e só desde a versão que passou a
  guardar o caminho do texto. A pasta é o que a pessoa enxerga no Explorador, e
  é com ela que as abas têm de bater.
- Trocar a pasta de saída troca as abas.
- A área das abas **rola** depois de três linhas: nenhuma transcrição fica
  escondida, e o texto não é empurrado para fora da tela.

### Ressalvas

- Pausar não devolve memória: o modelo continua carregado. Para liberar a
  máquina de verdade, feche — o ponto de retomada assume a partir daí.
- Fechar o aplicativo pausado perde a etapa em andamento (não o que já foi
  transcrito).

## [0.11.0-beta] — 2026-09-23

### Adicionado

- **A página Transcrição virou uma aba por arquivo.** Com uma fila de cinco
  arquivos, ela mostrava só o último — os outros quatro existiam apenas na
  pasta de saída. Agora cada trabalho vira uma aba com o **nome do arquivo de
  origem**, e trocar de aba troca o texto na tela.
- **Botão "Abrir o local do arquivo"**: abre a pasta de saída com o `.txt`
  **já selecionado**, pronto para copiar ou arrastar. Diferente de "abrir o
  laudo", que escancara o arquivo no bloco de notas.
- A página também diz de qual arquivo é o texto na tela — nome, duração,
  modelo e o caminho completo —, além de botões para copiar a transcrição e
  abrir o laudo daquele mesmo trabalho.

### Mudado

- O histórico passou a guardar o caminho do texto corrido
  (`transcript_path`), que é o que alimenta as abas. Entradas gravadas por
  versões anteriores continuam sendo lidas; elas só não aparecem como aba.
- Aba de arquivo que saiu do disco (apagado, pasta movida) some da página:
  aba que abre o vazio é pior que aba nenhuma.

## [0.10.0-beta] — 2026-09-23

### Mudado

- **O projeto passou a se chamar Lauda Local.** *Lauda* é a página padrão de
  texto — o que o programa entrega — e *Local* é a promessa que ele cumpre. O
  pacote Python virou `lauda`, o executável `Lauda Local.exe`, os comandos
  `lauda` e `lauda-app`, e o perfil do usuário `~/.lauda`.
- **A migração de perfil agora conhece os dois nomes anteriores**: na primeira
  abertura, `~/.vellum` ou `~/.mediaintel` (preferências, histórico e pontos de
  retomada) é **copiado** para `~/.lauda`, sem apagar a pasta antiga.
- **O instalador remove sozinho as duas versões anteriores** — Vellum e
  MediaIntel Local —, para não sobrar programa repetido na lista.
- O prefixo de variáveis de ambiente é `LAUDA_`; os antigos `VELLUM_` e
  `MEDIAINTEL_` continuam sendo lidos.

## [0.9.0-beta] — 2026-09-08

### Mudado

- **O projeto passou a se chamar Vellum.** Antes era MediaIntel Local. O pacote
  Python virou `vellum`, o executável `Vellum.exe` e o perfil do usuário
  `~/.vellum`.
- **Migração automática do perfil antigo**: na primeira abertura, `~/.mediaintel`
  (preferências, histórico e pontos de retomada) é **copiado** para o perfil
  novo, sem apagar a pasta antiga. O instalador remove a versão anterior
  sozinho.
- No aplicativo empacotado, os modelos passaram a ficar no perfil do usuário:
  desinstalar e reinstalar não obriga mais a baixar tudo de novo.
- **A página Desempenho virou três abas**: Resumo (quatro presets com nome
  comum), Limites (os quatro controles finos) e Diagnóstico (o que foi medido,
  sempre visível). O Resumo avisa **antes** quando o modelo será rebaixado por
  falta de memória, e explica que na GPU o medidor do processador fica parado de
  propósito.

### Adicionado

- **Tamanho das legendas** como escolha: curtas (1–2 s), equilibrada (5–8 s,
  padrão) ou blocos longos. Com "marcar o tempo das palavras" ligado, o corte
  cai na palavra. Nenhum modo perde texto, atravessa pausa longa ou mistura
  falantes.

### Corrigido

- A janela do aplicativo empacotado mostrava o ícone padrão do Tk.
- Legenda estourava a largura de duas linhas porque o rótulo do falante não
  entrava no orçamento de caracteres.

### Recusado, com justificativa

- Janela deslizante / transcrição em pedaços: o motor já percorre o arquivo
  inteiro em fluxo, e fatiar criaria a emenda onde o texto some. Ver
  "O que não se aplica a este desenho" no `ARCHITECTURE.md`.

## [0.8.0-beta] — 2026-09-07

### Adicionado

- **Fila de arquivos serial**: solte vários de uma vez; eles rodam um por vez.
  Soltar durante um trabalho põe no fim da fila, e um arquivo com erro não para
  os outros. A fila inteira usa as opções de quando você clicou em Processar.
- **Histórico** na página Arquivos, em `~/.lauda/history.json`: quando,
  duração, qualidade, CPU ou GPU, velocidade, cobertura, avisos e a confiança da
  transcrição, com destaque para o que merece um olhar.
- Seção Ollama em Configurações: status, verificação e download do modelo com
  porcentagem.

### Corrigido

- O pedido de um modelo com tag (`qwen3:14b`) era atendido por outro da mesma
  família (`qwen3:8b`) **e relatado como o pedido**.
- Os dois processos giravam o mesmo arquivo de log, o que falha no Windows.

## [0.7.0-beta] — 2026-09-06

### Adicionado

- **Primeira versão distribuível**: instalador para Windows (PyInstaller + Inno
  Setup), com ffmpeg LGPL embutido.
- **Cobertura da linha do tempo**: todo laudo mede quanto do arquivo virou texto
  e lista os trechos sem fala que **não** são silêncio.
- Diagnóstico da máquina ao abrir, com aviso e escolha entre fechar e continuar.
- Registro ao vivo durante o trabalho e estimativa de tempo restante.

## [0.6.0] — 2026-09-05

### Adicionado

- Janela nativa redesenhada: barra lateral com sete páginas, arrastar-e-soltar,
  interruptores arredondados e trilha de cinco etapas.
- Tema claro/escuro seguindo o Windows.

## [0.5.0] — 2026-09-04

### Adicionado

- Primeira versão completa: CLI, VAD, legendas SRT/VTT, diarização, camada
  visual, resumo opcional via Ollama e recuperação por pontos de retomada.
