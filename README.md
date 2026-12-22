# Lauda Local

Este fork IaKee integra o projeto original até `6a8deed` e usa **React,
TypeScript e Electron como interface desktop principal**, na versão
**0.22.0-beta** do fork. O motor de transcrição continua sendo Python e roda
em um processo separado. Não é necessário abrir um navegador nem manter um
servidor web para usar o aplicativo.

Para preparar o aplicativo neste clone, com Node.js 22.12+ e o ambiente
Python já instalado:

```powershell
npm ci
npm run build
npm start
```

Depois, abra por `Lauda Local.bat`, `lauda-app` ou `lauda app`.
Para desenvolvimento: `npm run electron:dev`.

O desktop Electron tem fila persistente de múltiplos arquivos e pastas,
pausa/retomada real do worker, limites de recursos e presets, medição DirectML,
configuração e download de modelos Ollama, geração de legendas antigas,
histórico, logs e reorganização com prévia. Em **Logs**, os números de linha
permanecem iguais aos dos arquivos, mesmo com busca, filtros e paginação.
**Exportar…** salva a visão filtrada de todas as páginas carregadas ou o arquivo
completo da fonte em `.log`/`.txt`, pelo diálogo nativo. A prévia é conferida novamente ao
aplicar; originais só são movidos se a opção for marcada, e cópias antigas são
preservadas. Os resultados continuam compatíveis com os formatos anteriores.

A fila pode ser pausada por inteiro e reordenada por arraste ou pelas setas,
sem reiniciar o arquivo em andamento. Em **Agendar execução da fila**, escolha
a data e hora local. A opção de abertura automática usa o Agendador do Windows;
requer o computador ligado e a sessão do usuário iniciada. Acordar o PC é
opcional e depende das configurações de energia. Veja [fila e agendamento](docs/FILA-AGENDAMENTO.md)
e a [revisão de dev_iakee](docs/REVISAO-DEV-IAKEE.md).

Veja [o port desktop](docs/PORT-ELECTRON.md) para os recursos, instalação e
validação da interface Electron.

[![CI](https://github.com/Jp66600/Lauda-Local/actions/workflows/ci.yml/badge.svg)](https://github.com/Jp66600/Lauda-Local/actions/workflows/ci.yml)
[![Licença: MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue.svg)](LICENSE)
[![Python 3.12](https://img.shields.io/badge/python-3.12-blue.svg)](https://www.python.org/downloads/)
[![Windows · Linux · macOS](https://img.shields.io/badge/windows%20%C2%B7%20linux%20%C2%B7%20macOS-lightgrey.svg)](#pré-requisitos)

**Transcrição e laudo de áudio e vídeo no seu computador.**

Você aponta um arquivo; ele devolve um **laudo em `.txt`** com metadados
técnicos, diagnóstico do áudio, idioma detectado e transcrição com marcação de
tempo — mais a **legenda `.srt`**, um **`.json`** estruturado e, se quiser,
também o `.vtt`.

A mídia é processada no seu computador. Resumo e título opcionais enviam texto
ao destino Ollama configurado, que pode ser outro computador; o endereço efetivo
aparece em Novo trabalho e Configurações. Sem API paga, conta ou telemetria.
Modelos previamente baixados podem ser reutilizados offline.

**GPU AMD/Intel para transcrição:** o desktop oferece `whisper.cpp` Vulkan com
pesos GGML separados e seleção explícita em **Usar GPU Vulkan**. tiny, small,
medium, large-v3-turbo e large-v3 quantizados foram executados na RX 580 de 8 GB.
O guia **Configurar aceleração AMD/Intel** informa o passo faltante nas telas de
trabalho, desempenho e modelos. Veja [instalação, medições e limites](docs/ASR-AMD-INTEL.md).
O modo Automático conserva CPU/DirectML; downloads de GGML são explícitos.

Em **Novo trabalho**, selecione arquivos ou arraste uma pasta. Em **O que você
quer fazer?**, marque uma ou mais saídas independentes: texto corrido, laudo,
falas (TXT/Markdown/DOCX/PDF/CSV/JSON), legendas (SRT/VTT), vídeo legendado
(MP4/MKV) e dados JSON. Modelo, resumo e tempos por palavra são escolhas separadas.
O contador e a lista mostram as entregas; **Limpar seleção** exige escolher ao
menos uma saída para processar. O pacote ZIP é opcional. A seleção mostra tipo
e tamanho; **Abrir pasta**, ao lado de **Alterar**, abre o destino atual.
O estilo do vídeo fica em **Personalizar estilo e prévia**, junto às saídas de vídeo.

Em **Configurações → Pastas monitoradas** ou no bloco de mesmo nome em
**Novo trabalho**, adicione pastas locais de gravação. Escolha as
saídas individualmente, Projeto, subpastas e janela de estabilidade (padrão 10 s). As opções são
capturadas na regra; os limites de recursos vigentes continuam valendo.
O destino das saídas deve ficar fora das pastas monitoradas. Arquivos existentes
são ignorados por padrão; incluí-los exige confirmação. O monitoramento funciona
enquanto o aplicativo estiver aberto, com varredura a cada 2 s, e no Windows
exige leitura exclusiva para recusar gravações ainda abertas. Arquivos temporários,
nomes iniciados por ponto/til e links/junções são ignorados.

**Iniciar fila automaticamente** inicia apenas uma fila ociosa, respeitando pausa,
parada e agendamento. Desligado, apenas acrescenta itens à fila; uma fila já em
execução continua normalmente. Pausar uma regra interrompe a detecção; ao retomar,
novas chegadas acumuladas aguardam a estabilidade. Remover a regra preserva os
trabalhos já enfileirados. A deduplicação por conteúdo é persistida por regra na
mesma gravação do item da fila e sobrevive a reinício e limpeza de concluídos;
recriar uma regra começa um histórico novo. Caminhos antigos ignorados na criação
permanecem ignorados nessa regra. O indicador no cabeçalho mostra o monitoramento
ativo e a atividade fica registrada no painel e em `logs/electron-main.log` do
perfil. Limites: 32 regras sem sobreposição, 50000 entradas por pasta e 50000
recibos de deduplicação por perfil; ao atingir um limite, o monitoramento informa
o erro e preserva os dados.

A verificação do ambiente aparece como indicador compacto; **Ver detalhes** mostra
requisitos das opções selecionadas, caminhos e versões, pesos ASR, espaço livre e destino do Ollama.
Ela orienta a instalação sem baixar pesos nem iniciar serviços. GPU e diarização
são opcionais; ASR e legendas podem funcionar sem Ollama. Em novos perfis, o título
por IA começa desligado. Resumo e título só exigem Ollama quando ativados. Veja os detalhes em
[diagnóstico do desktop](docs/PORT-ELECTRON.md#diagnóstico-inicial).

Em **Configurações → Modelos e Downloads** ou **Resumo e IA (Ollama)**, o diagnóstico
distingue instalação ausente, serviço parado e destino inacessível. Se o Ollama
local estiver instalado e parado, use **Iniciar Ollama agora**: o app confirma o
servidor e libera os downloads automaticamente. Sem instalação, o botão abre o
site oficial. **Ver detalhe técnico** mostra o erro completo; **Editar Destino do
Ollama** leva ao endereço salvo.

```bash
lauda run entrevista.mp4 --diarize -o saida
```

…ou abra a janela e arraste o arquivo para dentro:

```bash
lauda-app
```

---

## Por onde começar

| Você quer | Faça isto |
|---|---|
| **Só usar**, no Windows | Baixe o instalador em [Releases](https://github.com/Jp66600/Lauda-Local/releases). Ele traz tudo dentro, inclusive o ffmpeg, e não precisa de Python. |
| **Usar pelo terminal** | [Instalação](#instalação) → `lauda run arquivo.mp4 -o saida` |
| **Mexer no código** | [CONTRIBUTING.md](CONTRIBUTING.md) — ambiente, testes e as nove regras que não se quebram |
| **Entender como foi feito** | [ARCHITECTURE.md](ARCHITECTURE.md) — o mapa curto: onde fica cada coisa e como um trabalho corre |

### Os manuais

Todos gerados por script a partir do código, então não envelhecem sozinhos:

| Documento | Páginas | Para quem |
|---|---|---|
| [Guia rápido](docs/Lauda-Local-Guia-Rapido.pdf) | 4 | quem só quer transcrever um arquivo hoje |
| [Manual completo](docs/Lauda-Local-Manual.pdf) | 20 | cada tela, cada opção e o que fazer quando dá errado |
| [Decisões técnicas](docs/Lauda-Local-Decisoes-Tecnicas.pdf) | 17 | o porquê de cada escolha, as medições e os limites assumidos |
| [Front-end](docs/Lauda-Local-Front-End.pdf) | 17 | como a interface foi construída e como pedir mudanças nela |

---

## O que há de novo

A lista completa está no [CHANGELOG.md](CHANGELOG.md). Os destaques recentes:

**0.20.0-beta**
- Ícones novos (17), desenhados em SVG e exibidos suavizados na cor do tema:
  folha com linhas na Transcrição, claquete nas Legendas, gráfico com eixos,
  engrenagem, globo, controles, pasta, ajuda, nuvem de envio, play, check e
  fechar.
- Etapas do processamento com ícones de estado (feita, atual, por vir).
- Botões "Processar" e "Pausar" em pílula, alinhados com as etapas.
- Recursos em dois grupos: chips para os formatos de legenda e linhas
  clicáveis com chave compacta para o resto.
- Tamanho das legendas em seletor segmentado; Ollama num subcartão que
  recolhe quando desligado.
- Zona de soltar ampla, com selo da nuvem e os formatos em pílulas.
- Painel de opções com rolagem; idioma e qualidade em seletores próprios;
  pasta de saída numa barra única com "Alterar" embutido.
- Todas as telas no mesmo visual:
  - avisos em janela própria no tema;
  - trabalhos em chips com busca;
  - Arquivos como tabela com filtro e detalhes;
  - tema num seletor Claro/Escuro;
  - Desempenho em cartões e blocos com barra;
  - Ajuda em cartões;
  - Registro com nível em pílula e filtro.

**0.19.0-beta**
- Ajustes visuais: fonte escolhida entre as instaladas (Segoe UI, Noto Sans,
  Cantarell…), aviso do Ollama sem corte, abas com o assunto da pasta, tema
  escuro sem o bloco branco nas abas, menu lateral sem marcas nos cantos,
  botão desligado com contorno e histórico com colunas separadas por `|`.

**0.18.0-beta**
- **Cada trabalho na sua pasta**, em `Lauda-Transcrições/<assunto>_<DD-MM-AAAA>/`,
  com o arquivo original e a transcrição em zip. O assunto vem do Ollama local
  (ligado e desligado pelo próprio Lauda); sem ele, a pasta leva o nome do
  arquivo. O original só é movido depois que o zip está pronto.
- `lauda reorganizar` leva os trabalhos antigos para o mesmo formato (com modo
  de teste antes de mexer em qualquer coisa).

**0.17.0-beta**
- **A placa AMD, Intel ou integrada agora transcreve**, por um segundo motor
  (ONNX Runtime + DirectML). Quem decide se ela entra é uma **medição feita na
  sua máquina**, não um palpite meu: o botão "Medir a minha placa", na página
  Desempenho, roda os dois motores num trecho do seu arquivo e fica com o mais
  rápido.

**0.16.0-beta**
- **O programa identifica o fabricante da placa de vídeo** — NVIDIA, AMD, Intel
  ou integrada — e diz se ela vai ser usada, e por que não. Antes as três
  situações saíam como "nenhuma GPU CUDA", e quem tinha uma Radeon ia atrás de
  um defeito que não existe.
- **A transcrição na CPU ficou ~13% mais rápida**: o motor passou a contar
  núcleos físicos em vez de threads lógicas.

**0.15.0-beta**
- **A legenda `.srt` sai por padrão.** Ela é o `[BLOCO B]` do laudo noutro
  formato, e tudo de que precisa já está pronto quando o laudo é escrito.
- **"Gerar as que faltam"**, na página Legendas: escreve a legenda dos
  trabalhos já processados a partir do `.data.json`, sem transcrever nada de
  novo.
- **"Abrir o local do arquivo" abria Documentos** quando o caminho tinha
  espaço. Corrigido.

**0.14.0-beta**
- **Relatório e Legendas ganharam as mesmas abas da Transcrição**: uma por
  arquivo da pasta de saída, com Atualizar, nome do arquivo e os três botões.
- **Registro virou página própria**, em vez de um modo escondido da Relatório.

**0.13.0-beta**
- **Falha na diarização deixou de custar a transcrição.** Ela agora dá sinal de
  vida (antes ficava muda e era confundida com travamento), o rebaixamento
  desliga a etapa que falhou em vez do modelo, e mexer em "quem fala" não
  invalida mais um texto pronto.
- Botão **Atualizar** na página Transcrição, que também relê a pasta sempre que
  é aberta.

**0.12.0-beta**
- **Pausar e retomar** um trabalho em andamento: o processo congela onde está
  (processador a zero) e volta do mesmo ponto. Nada é refeito.
- **As abas da Transcrição leem a pasta de saída**: tudo que está lá vira aba,
  inclusive o que foi transcrito em outro dia.

**0.11.0-beta**
- **Uma aba por arquivo na página Transcrição**, com o nome do arquivo de
  origem. Processou cinco de uma vez? As cinco transcrições ficam a um clique,
  em vez de só a última.
- **Botão "Abrir o local do arquivo"**: a pasta de saída abre com o `.txt` já
  selecionado, pronto para copiar.

**0.10.0-beta** — o projeto virou **Lauda Local**. Já se chamou *MediaIntel
Local* e *Vellum*; quem usava não perde nada, porque o perfil antigo é copiado
para o novo na primeira abertura e o instalador remove as versões anteriores
sozinho.

**0.9.0-beta**
- **Tamanho das legendas** virou escolha: curtas (1–2 s), equilibradas (5–8 s)
  ou blocos longos. Nenhum modo perde texto nem deixa legenda na tela durante
  uma pausa.
- **Página Desempenho em três abas**: quatro opções prontas (Leve, Equilibrado,
  Rápido, Máximo), os controles finos e o diagnóstico da máquina sempre visível.
  Ele avisa **antes** quando o trabalho vai exigir mais memória do que sobrou.

**0.8.0-beta**
- **Fila de arquivos**: solte vários de uma vez; rodam um por vez, e um arquivo
  com erro não para os outros.
- **Histórico** de tudo que já passou, com cobertura, velocidade e confiança.

**0.7.0-beta**
- **Cobertura da linha do tempo**: todo laudo mede quanto do arquivo virou texto
  e lista os trechos sem fala que **não** são silêncio. É a rede de segurança
  contra o pior defeito possível num transcritor — sumir com um pedaço sem
  avisar.
- Instalador para Windows, com ffmpeg embutido.

---

## O que ele faz

- Lê metadados completos com **ffprobe** (container, streams, tags, capítulos).
- Extrai e normaliza o áudio com **ffmpeg** (WAV PCM 16 bits, 16 kHz, mono).
- Diagnostica o áudio: volume médio/pico, clipping, silêncio, avisos de qualidade.
- Transcreve offline com **faster-whisper** (CTranslate2), com **VAD** ligado.
- Detecta o idioma (ou aceita o idioma forçado por você).
- Gera timestamps por segmento — e por palavra, se você pedir.
- Identifica quem fala (**diarização**), com backend que dispensa token do Hugging Face.
- Escreve `report.txt`, `transcript.txt`, `data.json` e `.srt` — e o `.vtt`, se você pedir.
- Identifica a placa de vídeo (NVIDIA, AMD, Intel ou integrada), escolhe sozinho
  device/modelo conforme ela e a RAM, e **cai para CPU** se a GPU falhar.
- Tem CLI e **aplicativo em janela própria**, com modo claro e escuro.
- Deixa você **limitar quanto da máquina** ele pode usar (CPU, RAM, GPU, VRAM).
- **Retoma de onde parou** se travar ou for interrompido, sem transcrever de novo.
- Opcional: cortes de cena + thumbnails (vídeo) e resumo com **Ollama** local.

## O que ele NÃO faz

- Não é editor de áudio/vídeo: não corta, não converte, não exporta mídia.
- Não envia nada para a nuvem (nem para "melhorar o modelo").
- Não faz tradução automática.
- Não substitui revisão humana: Whisper erra, principalmente com sotaque
  carregado, música, ruído e falas sobrepostas.
- Não faz alinhamento forçado (wav2vec2): usa os timestamps por palavra do
  próprio Whisper e só refina as bordas dos segmentos.
- Não descreve o conteúdo visual do vídeo por padrão (o gancho para um VLM
  local existe, mas vem desligado).

---

## Pré-requisitos

| Item | Versão | Obrigatório |
|---|---|---|
| Python | 3.11 – 3.13 (**3.12 recomendado**) | sim |
| ffmpeg + ffprobe | 6 ou superior, no PATH | sim |
| GPU NVIDIA | CUDA 12 + cuDNN 9 | não (acelera muito) |

> **CPU e Ollama em AMD:** configurações por motor, diagnóstico e estado da homologação estão no [guia CPU/AMD](docs/CPU-AMD-VALIDATION.md).

> **Placa AMD ou Intel?** O motor principal (CTranslate2) usa CPU ou CUDA.
> O motor opcional ONNX/DirectML pode usar essas placas no Windows quando
> vencer a medição em Desempenho → "Medir a minha placa". Sem medição, o
> processamento continua na CPU. Veja
> [Placa de vídeo: quem acelera e quem não](#placa-de-vídeo-quem-acelera-e-quem-não).

> **Python 3.14 ainda não funciona**: `ctranslate2` não publica wheels para essa
> versão. Use 3.12.

### Instalando o ffmpeg

```bash
winget install --id Gyan.FFmpeg -e
```

- **macOS**: `brew install ffmpeg`
- **Linux (Debian/Ubuntu)**: `sudo apt install ffmpeg`

Se preferir não mexer no PATH, aponte os binários no `.env`:

```
LAUDA_FFMPEG=C:\ffmpeg\bin\ffmpeg.exe
LAUDA_FFPROBE=C:\ffmpeg\bin\ffprobe.exe
```

---

## Instalação

### Baixar

Quem só quer **usar** no Windows: pegue o instalador em
[Releases](https://github.com/Jp66600/Lauda-Local/releases) — ele traz tudo dentro,
inclusive o ffmpeg, e não precisa de Python.

Quem quer **mexer no código**:

```bash
git clone https://github.com/Jp66600/Lauda-Local.git
cd Lauda-Local
```

### Windows (PowerShell)

```bash
py -3.12 -m venv .venv; .\.venv\Scripts\Activate.ps1; pip install -r requirements.txt; pip install --no-deps -e .
```

> **Atenção ao `&&`**: o Windows PowerShell 5.1 (o que vem no Windows) não
> aceita `&&` como separador — ele responde
> *"O token '&&' não é um separador de instruções válido nesta versão"*. Use
> `;` para encadear comandos, como nos exemplos deste README. O PowerShell 7+
> (`pwsh`) aceita os dois.

### macOS / Linux

```bash
python3.12 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt && pip install --no-deps -e .
```

### Com uv (opcional, mais rápido)

```bash
uv venv --python 3.12; uv pip install -r requirements.txt; uv pip install --no-deps -e .
```

Copie o `.env.example` para `.env` se quiser mudar os padrões:

```bash
copy .env.example .env
```

---

## O aplicativo (janela própria, sem navegador)

### Saídas esperadas (1 a N por processamento)

Em **Novo trabalho → Saídas esperadas**, escolha uma ou várias entregas para o
mesmo processamento: laudo técnico (TXT), texto corrido (TXT), legendas (SRT
e/ou VTT, cada uma com seu tamanho de legenda), dados estruturados (JSON) e
**falas com horários e falantes** em TXT, Markdown, JSON, CSV, DOCX e/ou PDF (com as
opções "Incluir horários" e "Incluir falantes"). Nas falas, um nome só aparece
quando a voz foi confirmada ou revisada no editor; sugestões saem como
"possível" e trechos sem falante como "Sem falante atribuído". Também é possível
marcar **vídeo com legenda gravada** (MP4 ou MKV, com perfil de codificação,
editor visual de estilo, presets reutilizáveis, importação de modelo `.json`/`.ass`
e prévia real com proteção contra texto fora da área segura; os arquivos de vídeo
saem diretamente na pasta visível do trabalho, fora do ZIP, e entradas apenas de
áudio recebem explicação e são puladas sem criar vídeo). O resumo **O que será
gerado** mostra o plano antes de enfileirar; sem nenhuma saída, o botão fica
bloqueado.

O plano é capturado em cada item da fila. Na fila, cada entrega mostra seu
estado (concluída, falhou, cancelada, sem conteúdo) e caminho; uma falha numa
entrega não apaga as outras, e **Repetir saídas que faltaram** regrava só o que
falhou a partir da transcrição salva, sem transcrever de novo nem precisar da
mídia original. O `.data.json` da pasta de trabalho é sempre gravado (é ele que
permite retomar, editar e repetir), mas só entra no ZIP se "Dados estruturados"
estiver marcado. Preferências antigas (Laudo/Texto/JSON/SRT/VTT) são migradas
automaticamente.

Crie o atalho uma única vez:

```bash
powershell -ExecutionPolicy Bypass -File scripts\create_shortcut.ps1
```

Isso põe **Lauda Local** na Área de Trabalho, com ícone próprio, apontando
direto para `lauda-app.exe`. Dois cliques abrem uma **janela nativa** — não
é site, não abre navegador e não fica console preto atrás. Use `-StartMenu` para
criar também no Menu Iniciar, ou `-NoDesktop` para só lá.

A janela tem uma **barra lateral** com nove páginas — Novo trabalho, Relatório,
Registro, Transcrição, Legendas, Arquivos, Desempenho, Ajuda e Configurações. Em "Novo trabalho" você
**arrasta o áudio ou vídeo** para a área tracejada (ou clica nela para abrir o
explorador de arquivos do sistema); à direita ficam idioma, qualidade, os
recursos opcionais e a pasta de saída; no rodapé, o botão Processar e uma
**trilha de cinco etapas** que acende conforme o trabalho anda. O relatório
aparece na página Relatório assim que termina.

Dá para soltar (ou escolher) **vários arquivos de uma vez**: o primeiro vai para
o cartão e o resto entra numa fila, processada **um por vez** — dois modelos
carregados ao mesmo tempo brigam pela mesma memória. Arquivo com erro no meio da
fila não interrompe os outros, e a fila inteira roda com as opções de quando
você clicou em Processar. O **tamanho das legendas** é escolha sua — curtas
(1–2 s), equilibradas (5–8 s, o padrão) ou blocos longos —, e não mais um
acidente de como o modelo cortou os trechos.

Terminada a fila, a página **Transcrição** tem **uma aba por arquivo**, com o
nome do arquivo de origem: clicar troca o texto na tela. Embaixo dele, um botão
**Abrir o local do arquivo** escancara a pasta de saída com o `.txt` já
selecionado — não precisa caçar nada. A página **Arquivos** guarda o
**histórico** de todos os trabalhos (duração, qualidade, CPU ou GPU, velocidade,
cobertura, avisos e confiança), em `~/.lauda/history.json`.

O arrastar-e-soltar precisa do extra `desktop`
(`pip install "lauda[desktop]"`). Sem ele a área continua funcionando
pelo clique, e o texto muda para não prometer o que não faz.

**Diagnóstico na abertura**: ao abrir, o aplicativo olha processador, memória,
placa de vídeo, espaço em disco e a presença do ffmpeg. O veredito fica na página
**Desempenho**; se a máquina for fraca demais, aparece um aviso com o que foi
medido, o caminho dos controles de desempenho e a escolha entre **fechar o
aplicativo** e **continuar mesmo assim**. Dá para marcar "não avisar de novo" —
fica guardado em `~/.lauda/ui.json`.

**As escolhas ficam guardadas**: idioma, qualidade, os interruptores de recurso
e a pasta de saída voltam como você deixou, em `~/.lauda/ui.json`. A página
**Configurações** resume o que está guardado e tem o botão **Restaurar padrões**;
o passo a passo mudou para a página **Ajuda**.

**Enquanto processa, a janela abre a página Registro** — arquivo, modelo, device
e cada etapa, conforme acontecem. Ao terminar ela pula para a Relatório, com a
aba do arquivo novo já selecionada. Tudo também vai para `~/.lauda/logs/`; o
processo que faz o trabalho pesado escreve num arquivo separado
(`lauda-worker.log`), porque dois processos girando o mesmo arquivo rotativo dá
erro no Windows.

**Relatório, Transcrição e Legendas são a mesma página com outro sufixo**: uma
aba por arquivo da pasta de saída, com o nome do arquivo de origem, e embaixo
os botões de abrir o local do arquivo, copiar o texto e abrir o laudo daquele
trabalho. A fonte é sempre a pasta — o que você já tinha lá de outros dias
aparece igual. Na página Legendas, **"Gerar as que faltam"** escreve a legenda
dos trabalhos já processados lendo os trechos do `.data.json` de cada um: é o
mesmo `[BLOCO B]` do laudo noutro formato, então nada é transcrito de novo.

**Tempo restante**: depois de 8% do trabalho o app passa a dizer quanto falta,
pelo ritmo medido — antes disso a conta seria dominada pelo carregamento do
modelo e daria um número ridículo. Aparece no status e sob a etapa atual.

**Cobertura da linha do tempo**: todo relatório mede quanto do arquivo virou
texto e lista os trechos que ficaram de fora **e não são silêncio** — pausa é
sucesso, não buraco. Abaixo de 95% o app avisa na tela e no log. É a resposta
para a pergunta que nenhum relatório respondia: *o arquivo inteiro foi lido?*

**Quando o trabalho termina**, em Configurações: abrir a pasta de saída e deixar
uma cópia da legenda ao lado do vídeo — é isso que faz o player achá-la sozinho.
As duas vêm ligadas; a cópia na pasta de saída continua onde estava.

**Modo escuro**: o botão na página **Configurações** alterna claro/escuro, e a
escolha fica guardada em `~/.lauda/ui.json`. Sem escolha salva, o app segue
o tema do Windows. Também dá para forçar na abertura:

```bash
.\.venv\Scripts\lauda.exe app --theme escuro
```

Pelo terminal, a mesma janela:

```bash
.\.venv\Scripts\lauda.exe app
```

A interface de navegador (Gradio) continua existindo como alternativa —
`lauda ui` — útil para acessar de outro computador da rede local.

---

## Primeiro uso

**1. Cheque o ambiente:**

```bash
lauda doctor
```

Ele mostra ffmpeg, GPU/VRAM, RAM, modelos em cache e por que a diarização está
desligada. Se o ffmpeg aparecer como `AUSENTE`, resolva isso antes de seguir.

**2. Gere um arquivo de exemplo** (áudio sintético + vídeo mudo + arquivo inválido):

```bash
python scripts/make_test_media.py
```

**3. Processe:**

```bash
lauda run tests/_media/tone.wav --model tiny --output ./saida
```

**4. Um caso real, com as duas legendas e timestamps por palavra:**

```bash
lauda run "C:\videos\entrevista.mp4" -m small -l pt --vtt --words -o .\saida
```

Saída em `./saida`: um `entrevista.zip` para cada arquivo processado, com a pasta
`entrevista/` dentro. O app mantém uma cópia solta em `./saida/.arquivos/`, que é de
onde as abas leem.

```
entrevista.report.txt      laudo completo (o produto principal)
entrevista.transcript.txt  só o texto corrido
entrevista.data.json       estrutura machine-readable
entrevista.srt             a legenda (sai por padrão)
entrevista.vtt             a mesma legenda para vídeo na web (se pedida)
```

---

## Comandos

```bash
lauda run <arquivo> [opções]
```

| Opção | Padrão | Para que serve |
|---|---|---|
| `-o, --output` | `./saida` | Pasta de saída |
| `-m, --model` | `small` | `tiny`…`large-v3-turbo` |
| `-l, --lang` | `auto` | `auto`, `pt`, `en`, `es`, … |
| `-d, --device` | `auto` | `auto`, `cpu`, `cuda` |
| `--compute-type` | `auto` | `int8`, `int8_float16`, `float16`, `float32` |
| `--beam-size` | `5` | 1 é mais rápido, 5 é mais preciso |
| `--vad / --no-vad` | ligado | Filtro de voz (evita alucinação em silêncio) |
| `--words` | desligado | Timestamps por palavra (Bloco C do TXT) |
| `--diarize` | desligado | Identificar falantes (ver *Diarização*) |
| `--diarize-backend` | `auto` | `auto`, `pyannote`, `ecapa` |
| `--num-speakers` | — | Número exato de falantes, se você souber |
| `--min-speakers`, `--max-speakers` | — | Faixa esperada de falantes |
| `--speaker-threshold` | `0.30` | Distância de cosseno no backend `ecapa` |
| `--srt` / `--no-srt` | **ligado** | Gerar a legenda `.srt` |
| `--vtt` | desligado | Gerar também a legenda `.vtt` (vídeo na web) |
| `--legenda-tamanho` | `equilibrada` | Tamanho das legendas: `curta` (1–2 s), `equilibrada` (5–8 s) ou `longa` (blocos de até 1 min) |
| `--no-json` | — | Não gerar o `.data.json` |
| `--saidas` | — | Plano de entregas, separado por vírgula (substitui `--srt`/`--vtt`/`--json`): `report.txt`, `transcript.txt`, `subtitles.srt`, `subtitles.vtt`, `data.json` |
| `--visual` | desligado | Cortes de cena + thumbnails (só vídeo) |
| `--summarize` | desligado | Bloco de resumo via Ollama local |
| `--batch-size` | `0` | Modo rápido: transcreve em lotes (0 = desligado) |
| `--cpu` | `100` | Limite de CPU em % (vira nº de threads) |
| `--ram` | `50` | Limite de RAM em % (teto para escolher o modelo) |
| `--gpu` | `100` | Limite de GPU em % (**0 desliga a placa**) |
| `--vram` | `100` | Limite de VRAM em % (teto para escolher o modelo) |
| `--recover / --no-recover` | ligado | Supervisiona: mata se travar e retoma |
| `--resume / --no-resume` | ligado | Usar pontos de retomada salvos |
| `--stall-timeout` | `300` | Segundos sem sinal antes de considerar travado |
| `--attempts` | `3` | Tentativas antes de desistir |
| `--prompt` | — | Prompt inicial: nomes próprios, jargão, siglas |
| `--keep-temp` | desligado | Não apagar o WAV temporário (debug) |
| `-v`, `-q` | — | Log detalhado / silencioso |

Outros comandos:

```bash
lauda app          # aplicativo em janela própria (o normal)
lauda doctor       # diagnóstico do ambiente
lauda models       # tabela de modelos e o que cabe na sua máquina
lauda checkpoints  # trabalhos interrompidos que dá para retomar
lauda disco        # quanto ocupa em disco e o que dá para liberar
lauda ui           # interface no navegador (alternativa, precisa do Gradio)
```

### Interface local

```bash
pip install "lauda[ui]"; lauda ui
```

A UI abre em `http://127.0.0.1:7860` e traz arrastar-e-soltar, seletor de
modelo e idioma, todos os toggles, barra de progresso por etapa
(`probe → extract → vad → asr → align → diarize → render`), escolha da pasta de
saída, download dos arquivos gerados e histórico da sessão. `--share` expõe a
porta na **rede local** (`0.0.0.0`); nunca cria túnel público.

---

## Limites de uso da máquina

A página **Desempenho** tem três abas. **Resumo** traz quatro opções prontas —
**Leve**, **Equilibrado**, **Rápido** e **Máximo** — e diz, em português, o que
elas significam agora: onde a transcrição vai rodar, com quantas threads e com
qual modelo. Ela também compara o trabalho pedido com o que os limites liberam e
**avisa antes** quando o modelo vai ser rebaixado por falta de memória.
**Diagnóstico** mostra o que foi medido no computador, item a item, sempre na
tela.

A aba **Limites** tem os quatro controles finos. Eles não são enfeite — cada um
mexe em algo concreto:

| Controle | O que realmente faz |
|---|---|
| **CPU** | Vira número de threads do motor e do ffmpeg. Em 25%, o app usa 1/4 dos núcleos. Abaixo de 60% também rebaixa a prioridade do processo. |
| **RAM** | Teto de memória considerado ao escolher o modelo em CPU. Modelo que não cabe é trocado por um menor, com aviso no relatório. |
| **GPU** | Em **0% a placa é ignorada** e tudo roda na CPU. Acima disso, controla o paralelismo (`num_workers`). |
| **VRAM** | Teto de VRAM para escolher o modelo. É o que impede um modelo grande demais de estourar a placa. |

**Honestidade sobre a GPU**: o CUDA não tem um botão de "usar 50% da placa".
O controle mais próximo que dá para oferecer sem mentir é ligar/desligar e
ajustar o paralelismo — e é isso que o slider faz. Já os limites de memória
mudam de verdade qual modelo é carregado.

Pela linha de comando:

```bash
lauda run entrevista.mp4 --cpu 50 --gpu 0
```

A escolha feita na janela fica salva em `~/.lauda/ui.json`.

---

## Modo rápido (opcional)

O faster-whisper sabe transcrever em lotes. Medimos, no mesmo áudio de 5 minutos:

| Cenário | Tempo | Trechos | Trecho médio |
|---|---|---|---|
| GPU, sequencial | 12,54 s | 60 | 4,3 s |
| **GPU, em lote (16)** | **6,25 s** | 10 | 29,7 s |
| CPU, sequencial | 30,83 s | 62 | 4,9 s |
| **CPU, em lote (8)** | **23,05 s** | 10 | 30,4 s |

**2x mais rápido na GPU — e trechos ~6x mais longos.** Um trecho de 30 segundos
é inútil como legenda e atrapalha a diarização, que atribui um falante por
trecho. Por isso o modo rápido é **opt-in** e nunca o padrão:

```bash
lauda run entrevista.mp4 --batch-size 16
```

Na janela, o interruptor **Modo rápido** fica na página Desempenho, com o custo escrito
ao lado.

---

## Quanto ocupa em disco

```bash
lauda disco
```

Uma instalação completa passa de 3 GB de bibliotecas — e **61% disso são as
bibliotecas CUDA**, que só existem para acelerar na placa de vídeo. O comando
mostra a conta por componente e diz o que dá para remover:

| Componente | Tamanho | Precisa? |
|---|---|---|
| aceleração por GPU (CUDA) | ~1,9 GB | não, se rodar em CPU |
| diarização (PyTorch e cia.) | ~726 MB | não, se não separar falantes |
| núcleo da transcrição | ~236 MB | **sim** |
| interface no navegador | ~148 MB | não, o app nativo dispensa |
| geração dos PDFs | ~34 MB | não, só para regerar os manuais |
| modelos baixados | varia | baixa de novo quando precisar |

Uma instalação só de CPU, sem diarização e sem interface web, fica em torno de
**400 MB**. Para liberar um modelo específico:

```bash
lauda disco --remover large-v3-turbo
```

---

## Se travar: pontos de retomada

Processar áudio longo é demorado, e coisas dão errado — a placa engasga, falta
memória, o computador desliga. O app trata isso em duas camadas.

**1. Pontos de retomada.** Depois de cada etapa cara, o estado parcial é
gravado em `~/.lauda/checkpoints/`. Se o processo morrer, a próxima
execução **do mesmo arquivo com as mesmas opções** continua de onde parou. Na
prática: a transcrição não é refeita. O áudio já extraído também fica guardado.

Trocar a pasta de saída ou pedir legenda **não** invalida o ponto salvo; trocar
o modelo, o idioma ou desligar a GPU, sim — porque aí o resultado seria outro.

**2. Supervisor.** O processamento roda num processo separado, vigiado. Se ele
parar de dar sinal de vida, o supervisor **mata o processo** (um travamento
dentro de código nativo não responde a nada mais suave), volta do último ponto
salvo e tenta de novo com o ambiente rebaixado: primeiro sem GPU, depois com um
modelo menor.

Ver e limpar o que ficou guardado:

```bash
lauda checkpoints
```

```bash
lauda checkpoints --limpar
```

Para desligar o supervisor (roda direto no processo atual):

```bash
lauda run entrevista.mp4 --no-recover
```

---

## Tabela de modelos

Memória aproximada com `int8`. As colunas de velocidade são **ordens de
grandeza esperadas, não benchmarks medidos neste projeto** — meça na sua
máquina com `-m tiny` antes de escolher. A unidade é *x tempo real*: 10x
significa "10 minutos de áudio em 1 minuto".

| Modelo | Memória | GPU 4 GB (int8_float16) | CPU 8–12 threads (int8) | Qualidade |
|---|---|---|---|---|
| `tiny` | 0,5 GB | muito rápida | ~5–10x | rascunho |
| `base` | 0,7 GB | muito rápida | ~3–6x | fraca |
| `small` | 1,2 GB | rápida | ~1,5–3x | **boa — padrão** |
| `medium` | 2,4 GB | média | abaixo de 1x | muito boa |
| `large-v3-turbo` | 2,2 GB | média | ~1x | **melhor custo/benefício** |
| `distil-large-v3` | 2,2 GB | média | ~1x | quase large, mais rápida |
| `large-v3` | 3,6 GB | não cabe em 4 GB | bem abaixo de 1x | melhor absoluta |

Regra prática para calibrar expectativa: **áudio de 10 minutos com `small` em
CPU moderna termina em minutos, não em horas**. O relatório sempre informa o
fator real (`Velocidade: 2,10x tempo real`) — use esse número, não a tabela.

O app não deixa você estourar a memória: se o modelo pedido não couber no
orçamento (VRAM − 0,8 GB, ou metade da RAM na CPU), ele **rebaixa
automaticamente** e escreve o motivo no relatório e no terminal.

---

## Modelos offline

Baixe uma vez:

```bash
python scripts/download_models.py --model small --model large-v3-turbo
```

Os pesos vão para `./models` (pasta ignorada pelo git). Para garantir que nada
seja baixado durante o processamento:

```bash
set LAUDA_OFFLINE=1
```

(no PowerShell: `$env:LAUDA_OFFLINE=1`; no bash: `export LAUDA_OFFLINE=1`)

---

## Diarização (identificar quem fala)

Instale as dependências (só uma vez):

```bash
pip install -c requirements.txt -r requirements-diarize.txt
```

Depois basta ligar a flag:

```bash
lauda run entrevista.mp4 -m small -l pt --diarize
```

O relatório passa a trazer `SPEAKER_00`, `SPEAKER_01`… nos segmentos, o tempo
de fala por falante na seção 6 e os rótulos nas legendas.

### Dois backends

| Backend | Modelo | Token do Hugging Face | Quando usar |
|---|---|---|---|
| `ecapa` | `speechbrain/spkrec-ecapa-voxceleb` | **não precisa** | padrão prático; funciona sem burocracia |
| `pyannote` | `pyannote/speaker-diarization-3.1` | **obrigatório** (modelo *gated*) | melhor qualidade, sobretudo com fala sobreposta |

Com `--diarize-backend auto` (padrão) o app usa o pyannote quando há token ou
pesos locais e, caso contrário, cai para o ECAPA.

**Como o ECAPA funciona aqui**: cada segmento transcrito é dividido em trechos
de até 4 s, cada trecho vira um *embedding* de locutor, e os trechos são
agrupados por clusterização aglomerativa (distância de cosseno). Se você sabe
quantas pessoas falam, `--num-speakers 2` melhora bastante o resultado.
Se estiver juntando pessoas demais, baixe o `--speaker-threshold`; se estiver
inventando falantes, suba.

**Limite honesto**: a diarização só rotula o que o Whisper transcreveu. Fala
sobreposta vira um falante só, e vozes parecidas podem ser fundidas.

### Pessoas, presets de reunião e perfis de voz

Em **Configurações → Pessoas e Vozes** cadastre pessoas e monte
presets com os participantes esperados. O banco fica em `voice_profiles.json`
no perfil local e guarda só vetores ECAPA normalizados (192 valores) e
metadados — nunca cópia do áudio. Excluir uma pessoa remove o vetor e as
referências nos presets.

Em **Novo trabalho**, ative **Identificar quem fala** e escolha o **Preset de reunião**. Ao
enfileirar, nomes e vetores são capturados no item da fila: editar o banco
depois não altera itens já enfileirados nem resultados anteriores. As
preferências guardam apenas o id do último preset. Com diarização ligada, cada
falante é comparado só com o preset (atribuição 1-para-1): cosseno >= 0,80 com
margem 0,08 confirma; >= 0,60 vira **sugestão**, sem renomear; o restante fica
`Convidado / SPEAKER_nn`. O cosseno não é probabilidade de identidade. Os nomes
do preset entram como contexto no Whisper e no Ollama (um endpoint externo os
recebe); os vetores, não.

No **Editor** da Transcrição, o painel **Identificação e aprendizado de voz**
mostra escore e situação por falante, com **Aceitar sugestão** e **Corrigir
identificação** (registrados como `review_status` no JSON). Depois de salvar,
selecione até 20 trechos de um único falante (0,6 a 30 s cada, até 60 s),
confirme que ouviu uma voz limpa e use `Associar voz ao perfil de <Pessoa>`.
Também é possível usar **Importar amostra** na linha da pessoa, em Configurações,
e ouvir os primeiros 30 segundos antes de confirmar. O aprendizado
exige os pesos ECAPA já instalados em `models/speechbrain/spkrec-ecapa-voxceleb`
(nada é baixado) e só vale para novos itens da fila.

### Ligando o pyannote (opcional)

1. `pip install "pyannote.audio>=3.3,<4"`
2. Aceite os termos dos modelos *gated*, logado na sua conta do Hugging Face:
   - <https://hf.co/pyannote/segmentation-3.0>
   - <https://hf.co/pyannote/speaker-diarization-3.1>
3. Crie um token em <https://hf.co/settings/tokens> e coloque no `.env`:
   `HF_TOKEN=hf_...`
4. `lauda doctor` deve mostrar `Diarização: pronta`.

Sem token e sem pesos locais, o app usa o ECAPA — e, se nem ele estiver
instalado, desliga a diarização com aviso explícito em vez de quebrar.

---

## Resumo com Ollama (opcional)

Se você já roda o [Ollama](https://ollama.com) na máquina, o relatório ganha um
bloco com resumo, tópicos, itens de ação e citações. Usando loopback, o texto
permanece no computador; um endpoint externo recebe a transcrição:

```bash
ollama pull qwen3:14b; lauda run entrevista.mp4 --summarize
```

Configure host e modelo no `.env` (`OLLAMA_HOST`, `OLLAMA_MODEL`).
Transcrições longas são resumidas em duas passadas (parciais → consolidação)
para caber na janela de contexto de modelos pequenos. Se o Ollama não estiver
no ar, ou o modelo não estiver baixado, o bloco sai como `[INDISPONÍVEL]` com o
motivo e **o pipeline continua normalmente**.

Em **Resultados → Perguntar sobre este trabalho**, consulte uma transcrição já
pronta sem executar novamente o Whisper. Escolha um modelo de texto instalado
e use **Tarefas por pessoa**, **Decisões tomadas**, **Rascunho de e-mail de
follow-up**, **Riscos e pendências** ou escreva sua pergunta. Confira o modelo
e o endpoint exibidos: um destino externo receberá o texto consultado.

As citações com timestamps que correspondem aos trechos consultados saltam para
o player na aba Transcrição. Use **Copiar resposta**, **Cancelar consulta** ou
**Limpar conversa** conforme necessário. O histórico fica apenas em memória
durante a visita a Resultados, separado por trabalho, e nunca altera a
transcrição. Ao trocar de trabalho ou sair da página, uma consulta em andamento
é cancelada; o encerramento no servidor Ollama não pode ser garantido.

Para trabalhos longos, a consulta prioriza trechos relevantes à pergunta e
informa quando usa contexto parcial. Confira as evidências antes de usar uma
resposta: a seleção pode omitir trechos e o modelo pode errar. O chat limita o
contexto a 8192 tokens (4096 por padrão), reserva espaço para a resposta e
respeita o timeout configurado, até 300 segundos (120 por padrão). O histórico
é limitado a seis respostas por trabalho e vinte trabalhos nesta visita.

---

## Tamanho da legenda por pessoa

A timeline do **Editor de vídeo** reúne faixas de vídeo, áudio e legendas sob a
mesma régua e agulha. As miniaturas e a forma de onda real são preparadas em
segundo plano e reutilizadas de `.lauda/timeline/`, na pasta do trabalho.
Os cabeçalhos permitem ocultar vídeo/legendas na prévia, silenciar o áudio e
bloquear a edição. Esses controles valem para a sessão de edição; a exportação
usa as legendas salvas. Use Ctrl + roda para ampliar até 64× sem perder o ponto
sob o cursor. As faixas de áudio/vídeo também aceitam setas, Shift + setas e
Home/End para posicionar a agulha. Em janelas baixas, as faixas têm rolagem interna.

No **Editor de vídeo**, selecione uma fala e use **Tamanho de legenda por pessoa**
no inspetor. Defina **Palavras máximas na tela**, aplique às falas daquela pessoa
e use **Salvar e regerar saídas**. Por exemplo, Ana pode exibir até 4 palavras
e Bia até 7. O texto completo é preservado e mostrado em partes, com o mesmo
limite em SRT/VTT, vídeo legendado e clipes. O nome do falante não entra na conta.
Sem tempos de palavras compatíveis, as divisões internas usam tempos estimados.

Você pode guardar a preferência no cadastro da pessoa e reutilizá-la no editor.
Novos trabalhos que usem essa pessoa no preset herdam o ajuste quando a voz é
identificada. Limpar o ajuste do vídeo não altera o cadastro. CPS de referência
de leitura fica como opção auxiliar.

Amostras de transcrição revisadas alimentam também uma referência de ritmo de
fala (média e variação), usada com influência pequena no desempate entre vozes.
A similaridade acústica continua obrigatória; a heurística de ritmo não é uma
probabilidade de identidade nem garantia de melhora de acurácia. Transcrever
novamente, sem confirmar amostras, não treina automaticamente o cadastro.

---

## Camada visual (vídeo)

```bash
lauda run video.mp4 --visual
```

Só ffmpeg, sem modelo de visão: conta cortes de cena, extrai uma thumbnail a
cada 30 s numa pasta `{nome}.assets/` e compara resolução codificada vs.
exibida (considerando rotação). O gancho `describe_frames_hook` em
`visual.py` existe para plugar um VLM local (LLaVA/Qwen-VL via Ollama) no
futuro e vem **desligado de propósito**.

---

## Docker (opcional)

O MVP não exige Docker. Se quiser isolar o ambiente:

```bash
docker build -t lauda .
```

```bash
docker run --rm -v "$PWD/midia:/data:ro" -v "$PWD/saida:/saida" -v "$PWD/models:/app/models" lauda run /data/entrevista.mp4 -m small -o /saida
```

A imagem é CPU-only e já traz o ffmpeg. Os modelos ficam num volume, então a
imagem não carrega pesos. Para GPU, troque a base por
`nvidia/cuda:12.4.1-cudnn-runtime-ubuntu22.04` e rode com `--gpus all`.

---

## Placa de vídeo: quem acelera e quem não

O motor de transcrição é o **CTranslate2**, e ele tem exatamente dois caminhos:
`cpu` e `cuda`. Dá para conferir na sua instalação:

```bash
python -c "import ctranslate2 as c; print(c.get_supported_compute_types('cpu'))"
```

Não existe ROCm, DirectML nem Metal nessa lista. Na prática:

| A sua placa | Acelera? | O que o programa faz |
|---|---|---|
| **NVIDIA** com driver e cuDNN em dia | sim, pelo CUDA | usa a placa; é o caminho mais rápido de todos |
| **NVIDIA** sem cuDNN / driver antigo | não, mas dá para consertar | avisa, diz o que falta e roda no processador |
| **AMD** (Radeon, RX, APU) | **sim, pelo DirectML** — se ela ganhar a medição | mede os dois motores na sua máquina e fica com o mais rápido |
| **Intel** (UHD, Iris, Arc) | **sim, pelo DirectML** — idem | idem |
| **Apple Silicon** | não | roda no processador |
| nenhuma identificada | não | roda no processador |

### Por que a sua placa precisa "ganhar uma medição"

Porque a resposta muda de máquina para máquina, e eu não tenho a sua.

O motor principal (**CTranslate2**) é muito bem otimizado no processador. O
motor da placa (**ONNX Runtime + DirectML**) depende de uma camada de
compatibilidade do Windows. Numa máquina medida aqui — um Ryzen 5 5600X de 6
núcleos com uma RTX 4060 pelo DirectML — **o processador ganhou**: 8,3x contra
5,1x tempo real. Num processador fraco com uma Radeon boa, a conta se inverte,
porque um lado escala com o processador e o outro com a placa.

Ligar a placa no escuro deixaria parte das pessoas mais lenta sem aviso. Então
o programa não chuta: o botão **"Medir a minha placa"**, na página Desempenho,
transcreve 20 segundos do **seu** arquivo nos dois motores e guarda quem
ganhou — por placa e por modelo. Dali em diante, os trabalhos usam o vencedor.

O que o motor da placa **não** faz: marcar o tempo de cada palavra (o BLOCO C
do laudo). Quem pediu isso recebe o aviso no laudo, em vez de um bloco que
some. Só os modelos com build ONNX publicado entram — `tiny`, `base`, `small`
e `large-v3-turbo`; com `large-v3` ou `medium` o trabalho fica no processador.

A página **Desempenho → Diagnóstico** diz em qual linha você está, pelo nome da
sua placa. Ter uma Radeon **não** é defeito de instalação e não há driver
faltando: só não existe o caminho.

### E quando a placa perde a medição

O que muda a velocidade é o processador, e o programa já o usa do melhor jeito:

- a conta do limite de CPU é sobre **núcleos físicos**, não threads lógicas — as
  duas threads de um núcleo disputam a mesma unidade de cálculo, e usar todas
  deixa a transcrição ~13% **mais lenta** (medido; está nas *Decisões técnicas*);
- o modelo é carregado em `int8`, que é o formato mais rápido do CTranslate2 em
  CPU;
- o limite de CPU vale também para a etapa de quem fala.

Se ainda estiver devagar, o que sobra é escolher um modelo menor na qualidade
(`small` em vez de `large-v3`) — é o que mais muda o tempo.

### Instalando o motor da placa a partir do código

O instalador do Windows já vem com ele dentro. Quem roda do código precisa de
um ambiente separado (não misture `-r requirements.txt -r requirements-amd.txt`,
pois `transformers<5` exige `huggingface-hub<1` e `onnxruntime-directml`
substitui `onnxruntime`; stack ainda não validada em hardware nesta base):

```bash
pip install -r requirements-amd.txt
pip install --force-reinstall --no-deps "onnxruntime-directml>=1.20,<2"
pip install --no-deps -e .
```

A ordem importa: o `onnxruntime-directml` ocupa a mesma pasta que o
`onnxruntime` comum (que vem com o `faster-whisper`), e vale o último instalado.
O pacote DirectML também traz o provedor de CPU, então nada se perde.

**Conflito conhecido:** o `transformers` exige `huggingface-hub<1` e o `gradio`
exige `>=1.16`. Instalando o motor da placa, a interface de navegador
(`lauda ui`) pode parar de funcionar. A janela nativa, que é o produto, não é
afetada — e o instalador do Windows nunca teve Gradio dentro.

---

## Troubleshooting

**`ffmpeg AUSENTE` / "Não encontrei ffmpeg"**
Instale (seção acima) e abra um terminal novo, ou aponte `LAUDA_FFMPEG` /
`LAUDA_FFPROBE` no `.env`. O app procura no PATH e nos diretórios comuns
(`C:\ffmpeg\bin`, WinGet Links, scoop, Homebrew, `/usr/bin`).

**`Could not locate cudnn_ops64_9.dll` (ou erro de cuBLAS)**
O CTranslate2 4.x precisa de CUDA 12 + cuDNN 9. Caminho mais simples:

```bash
pip install -c requirements.txt -r requirements-gpu.txt
```

Se ainda falhar, o app cai sozinho para CPU e registra
`Fallback para CPU: ...` no relatório. Para forçar: `--device cpu`.

**GPU sem VRAM / `out of memory`**
Use um modelo menor (`-m small`), ou `--compute-type int8`, ou `--device cpu`.
Com 4 GB de VRAM, `large-v3` não cabe — use `large-v3-turbo`.

**pyannote "gated" / 401 no Hugging Face**
Você não aceitou os termos do modelo com a mesma conta do token. Veja a seção
*Diarização* — ou simplesmente use `--diarize-backend ecapa`, que não pede token.

**`WinError 1314` ao carregar o modelo de diarização**
O speechbrain tenta criar links simbólicos, e o Windows exige privilégio para
isso. O app já força cópia em vez de symlink; se você viu esse erro, atualize o
projeto ou ative o Modo de Desenvolvedor do Windows.

**Diarização junta ou inventa falantes**
Passe `--num-speakers N` se souber quantas pessoas falam. Sem isso, ajuste
`--speaker-threshold` (padrão 0,30): menor separa mais, maior junta mais.

**O processamento travou**
O supervisor detecta sozinho (300 s sem sinal, por padrão), encerra e retoma do
último ponto salvo, tentando de novo sem GPU e depois com um modelo menor.
Se ainda assim não concluir, o ponto salvo continua no disco: rodar de novo
aproveita o que já deu certo. Veja com `lauda checkpoints`.

**Quero que ele pare de comer a máquina inteira**
Baixe os sliders na página Desempenho, ou use `--cpu 40 --gpu 0`. Abaixo de 60% de
CPU o app também roda em prioridade menor, então o computador continua usável.

**Ollama: "não respondeu" ou "modelo não está baixado"**
O padrão é **`qwen3:14b`**. Se ele não estiver baixado e o **`qwen3:8b`**
estiver, o resumo sai com o menor e o relatório registra a troca — baixar 9 GB
no meio de um trabalho não é opção, e desistir do resumo também não.

Suba o servidor (`ollama serve`) e baixe o modelo (`ollama pull qwen3:14b`),
ou ajuste `OLLAMA_HOST`/`OLLAMA_MODEL` no `.env`.

**Áudio sem fala / transcrição vazia**
Normal em música, ruído e tons puros: o VAD descarta o que não é voz. O
relatório informa `Fala detectada: não` e lista os avisos na seção 3.

**Texto repetido ou inventado**
Clássico do Whisper em silêncio ou áudio muito baixo. Mantenha o VAD ligado
(padrão), suba o volume da gravação, ou use um modelo maior. `--no-vad` só
para depurar.

**PowerShell: "O token '&&' não é um separador de instruções válido"**
Você está no Windows PowerShell 5.1. Troque `&&` por `;`, ou rode os comandos
em linhas separadas. Isso não tem nada a ver com o app.

**Windows: acentos quebrados no terminal**
O app já força UTF-8 na saída. Se ainda ver `Mem�ria`, rode
`chcp 65001` antes ou use o Windows Terminal.

**Arquivo grande demora muito**
Meça primeiro com `-m tiny`. Depois escolha o modelo pela tabela acima. O
processamento é streaming: um vídeo de 4 GB não é carregado na RAM.

---

## Limites honestos do Whisper

Em **Novo trabalho → Opções avançadas**, a **Segunda passada seletiva** revisa
somente trechos com `avg_logprob` baixo, probabilidade de silêncio alta ou
compressão suspeita. Os três limiares são configuráveis. A revisão usa o WAV já
extraído, um modelo instalado e estratégia distinta de decodificação; não baixa
pesos e nunca usa a hipótese anterior como prompt. O glossário externo continua
disponível. Modelos sem essas métricas, como o caminho ONNX atual, não oferecem
seleção por confiança.

Compare **Primeira passada** e **Segunda passada** na página Transcrição e ouça
o trecho no editor antes de alterar. O texto e as legendas originais são
preservados; hipóteses, estratégia, dispositivo e delta de logprob ficam em
`asr_reviews` no JSON e sobrevivem à re-exportação. Pontuações de estratégias
ou modelos diferentes não garantem melhor acurácia. Falhas da revisão ficam
registradas por trecho e não descartam o ASR principal.

Na CLI: `lauda run reuniao.mp4 --second-pass --review-model large-v3
--review-logprob -1 --review-no-speech 0.6 --review-compression 2.4
--nao-mover-original -o saida` (uma única linha; instale o modelo antes).

- **Sotaque e fala rápida** derrubam a acurácia, principalmente nos modelos
  pequenos.
- **Música e ruído de fundo** produzem texto inventado. Use o VAD.
- **Falas sobrepostas** viram uma linha só — e sem diarização não dá para saber
  de quem é.
- **Silêncio prolongado** é a maior fonte de alucinação: o modelo "preenche" o
  vazio. Por isso o VAD vem ligado por padrão.
- **Números, siglas e nomes próprios** erram muito. Use `--prompt "Fulano,
  ACME, SUS, CNPJ"` para ancorar o vocabulário.
- Os timestamps por palavra são **estimativas** do decoder, não alinhamento
  forçado. Alinhamento fino chega na Fase 3.

---

## Formatos aceitos

Qualquer coisa que o ffmpeg abra. Testados:

- **Áudio**: wav, mp3, m4a, aac, flac, ogg, opus, wma
- **Vídeo**: mp4, mkv, webm, mov, avi, m4v

Arquivo que o ffmpeg não abre é recusado com mensagem clara e código de saída 2.

---

## Estrutura do projeto

```
src/lauda/
  probe.py        ffprobe -> metadados
  extract.py      ffmpeg  -> WAV 16 kHz mono (temporário, sempre removido)
  audio_stats.py  volume, clipping, silêncio
  hardware.py     CUDA/VRAM/RAM -> device, compute_type, modelo
  transcribe.py   faster-whisper + VAD + fallback para CPU
  align.py        refino dos limites de segmento pelas palavras
  diarize.py      diarização (ECAPA sem token, ou pyannote)
  textstats.py    contagens e palavras frequentes sem stopwords
  subtitles.py    SRT/VTT
  summarize.py    resumo com Ollama local (opcional)
  visual.py       cortes de cena + thumbnails (opcional)
  report.py       renderização do laudo TXT
  serialize.py    .data.json
  pipeline.py     orquestração + progresso por etapa
  limits.py       limites de CPU/RAM/GPU/VRAM
  disk.py         contabilidade de espaço em disco
  checkpoint.py   pontos de retomada
  worker.py       processo filho que executa um trabalho
  runner.py       supervisor: mata se travar e retoma
  cli.py          interface de linha de comando
  launcher.py     lançador do aplicativo Electron
  electron_bridge.py  ponte JSON para o processo principal Electron
  ui.py           interface Gradio local (alternativa)

scripts/
  download_models.py   baixa modelos para uso offline
  make_test_media.py   gera as mídias de exemplo dos testes
  make_icon.py         gera assets/lauda.ico
  _pdf_common.py       estilo compartilhado dos PDFs
  make_manual.py       gera o manual completo
  make_quickstart.py   gera o guia rápido
  make_decisions.py    gera o documento de decisões técnicas
  make_frontend.py     gera o guia do front-end
  create_shortcut.ps1  cria o atalho na Área de Trabalho

Lauda Local.bat   lançador alternativo (duplo clique na pasta)
```

Para regenerar os PDFs depois de mexer nas opções ou na tela:

```bash
.\.venv\Scripts\python.exe scripts\make_manual.py; .\.venv\Scripts\python.exe scripts\make_quickstart.py; .\.venv\Scripts\python.exe scripts\make_decisions.py; .\.venv\Scripts\python.exe scripts\make_frontend.py
```

(precisa de `pip install "lauda[docs]"` uma vez)

## Empacotar para distribuir

Para gerar o instalador que vai para outra pessoa — executável sem Python,
ffmpeg embutido e atalhos:

```bash
py -3.12 -m venv .venv-build; .\.venv-build\Scripts\python.exe -m pip install -r requirements.txt -r packaging\requirements-build.txt; .\.venv-build\Scripts\python.exe -m pip install --index-url https://download.pytorch.org/whl/cpu -c requirements.txt -r requirements-diarize.txt; .\.venv-build\Scripts\python.exe -m pip install --no-deps -e .
```

```bash
.\.venv-build\Scripts\python.exe scripts\build_release.py --target backend --skip-installer
npm run package:electron
```

Consulte [docs/RELEASE-VERSIONS.md](docs/RELEASE-VERSIONS.md) para travas por
stack/hardware, verificação de versão (`scripts/check_release_integrity.py`) e
atualização a partir do `upstream`.

Sai em `release/`: o backend portátil em `release/backend/lauda-worker/`, o
aplicativo em `release/electron/Lauda Local/` e o instalador
`release/installers/LaudaLocal-Electron-<versão>-setup.exe` (`dist/` é
preservado intacto).

O ambiente de build é separado de propósito. Ele **não** tem as bibliotecas
CUDA (1,7 GB) nem o Gradio: o aplicativo de janela não usa nenhum dos dois, e
eles triplicariam o download. Quem tiver placa NVIDIA instala o extra `gpu`
depois. O `build_release.py` recusa rodar se encontrar esses pacotes.

O **ffmpeg vai junto**, numa compilação **LGPL** (`build-tools/`, baixada de
[BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds)). Foi essa a
escolha porque as compilações comuns são GPL: distribuí-las obrigaria o projeto
inteiro a virar GPL. A LGPL permite embutir ao lado de um aplicativo MIT, com o
aviso que está em `packaging/LICENCAS.txt`. Rodando a partir do código nada
muda — o ffmpeg do sistema continua valendo.

O instalador precisa do [Inno Setup](https://jrsoftware.org/isinfo.php)
(`winget install --id JRSoftware.InnoSetup`). Sem ele o script gera só a pasta
portátil.

## Testes

```bash
pytest -q
```

São **151 testes**. `ruff` e `mypy` passam sem apontamentos:

```bash
ruff check src tests scripts; mypy src/lauda
```

Os testes de mídia exigem ffmpeg (senão são pulados) e usam arquivos gerados
por `python scripts/make_test_media.py`. Para exercitar transcrição e
diarização de verdade (baixa os modelos na primeira vez):

```bash
LAUDA_TEST_ASR=1 LAUDA_TEST_DIARIZE=1 pytest -q
```

O bloco do Ollama é testado contra um servidor HTTP simulado — nenhum teste
depende de rede externa.

---

## Roadmap

- [x] **Fase 1** — ffprobe + extração + faster-whisper + TXT + JSON
- [x] **Fase 2** — VAD, idioma, SRT/VTT, progresso real, escolha de modelo
- [x] **Fase 3** — refino de limites por palavra + diarização (ECAPA e pyannote)
- [x] **Fase 4** — UI local com Gradio (drag-and-drop, toggles, histórico)
- [x] **Fase 5** — camada visual, resumo com Ollama, Dockerfile

Ideias para depois: alinhamento forçado com wav2vec2, descrição visual com VLM
local, processamento em lote de uma pasta inteira.

## Contribuindo

Contribuição não precisa ser código: relatar um arquivo que transcreveu mal, ou
dizer que uma tela ficou confusa, vale tanto quanto um *pull request*.

- [CONTRIBUTING.md](CONTRIBUTING.md) — como preparar o ambiente, o que rodar
  antes de abrir um PR e **as nove regras que não se quebram**.
- [ARCHITECTURE.md](ARCHITECTURE.md) — o mapa do código, para quem chega agora.
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — como se conversa por aqui.
- [SECURITY.md](SECURITY.md) — relatar falha de segurança (nunca em issue
  pública).
- [CHANGELOG.md](CHANGELOG.md) — o que mudou em cada versão.

Três coisas que o projeto **não** vai fazer, para poupar seu tempo: mandar seu
arquivo para a nuvem, virar aplicação web, ou coletar telemetria. O porquê de
cada uma está em `docs/Lauda-Local-Decisoes-Tecnicas.pdf`.

## Licenças

O código deste projeto é **MIT** — veja [LICENSE](LICENSE).

As dependências e a compilação do ffmpeg que vai embutida no instalador (LGPL,
do BtbN) estão listadas em [LICENSES.md](LICENSES.md).
