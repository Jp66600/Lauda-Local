# Execução em CPU e AMD: estado e validação

Implementação inicial em 15/12/2026, revisões até 17/12/2026 (RUN-17). Esta
documentação distingue contratos, ensaios reais pontuais e homologação da matriz
completa. RUN-11 a RUN-17 têm inferência real em CPU e alocação GPU na Radeon RX 580
via Vulkan; DirectML ASR, perfis de 8/16 GB de RAM e OOM físico permanecem pendentes. Registros de 15/12 abaixo são históricos.

**Atualização RUN-53 (20/12/2026):** ASR whisper.cpp Vulkan foi executado na
RX 580 com cinco modelos/quantizações, e ONNX DirectML com small FP16.
Instalação, comparação com CPU int8, memória amostrada, evidências e limites
estão em [ASR AMD/Intel](ASR-AMD-INTEL.md). A pendência DirectML acima descreve
a rodada RUN-17; não altera os recortes ainda pendentes de 8/16 GB e OOM físico.

## O que foi integrado

- Preferências, fila e histórico usam substituição atômica, backup `.bak` e
  lock de diretório compartilhado entre Electron e Python. JSON corrompido é
  preservado em `.corrupt-*`; recuperação por backup é registrada. Sem backup
  válido, a escrita é recusada. ACL negada e concorrência não viram perfil vazio.
  Um lock deixado por encerramento forçado é recusado: verifique que nenhum
  escritor está ativo antes de remover **somente** o diretório `<arquivo>.lock`.
- O agendamento confirma persistência antes de pedir pausa ao worker. Uma falha
  de gravação restaura horário, execução e pausa anteriores. A tarefa recém-criada
  é removida em caso de falha; o handler preserva o erro quando essa limpeza falha.
- stderr do worker é drenado em paralelo com cauda limitada a 128 KiB. Parsing
  JSON e erros internos do consumidor são tratados separadamente. Encerramento
  de operações Electron usa a mesma função de término de árvore.
- Cada perfil tem seu próprio `userData` e lock de instância Electron. Payloads
  de opções, preferências, eventos e fila são validados nas fronteiras afetadas.
  Filas legadas em array são migradas explicitamente para o formato versão 2.
- Configurações permitem CPU para ambos os motores ou escolhas independentes,
  modelo preferido/reserva, autorização de fallback, contexto, threads e prazos.
  **GPU em 0% em Desempenho afeta o ASR**. Para CPU nos dois motores, selecione
  **Somente CPU** em Configurações. Ollama recebe `num_gpu=0`; a alocação
  observada fica registrada, e ausência de evidência continua desconhecida.
- O perfil **Somente CPU** também impede CUDA na diarização opcional. A tela
  Novo trabalho mostra o perfil ativo e os seletores de dispositivo exibem CPU
  enquanto ele estiver ligado. O job captura suas opções ao entrar na fila;
  mudar preferências depois não modifica trabalhos já adicionados.
- O JSON e o laudo registram as threads do ASR. Nas chamadas de resumo e título,
  `threads_requested` e `num_gpu_requested` são solicitações, sem prometer teto
  rígido no servidor. `cpu_policy` distingue **confirmada**, **não atendida** e
  **não verificável**, segundo a alocação observada no modelo da resposta em
  `/api/ps`. Modelo ausente, resposta sem alocação válida ou consulta indisponível
  mantêm dispositivo desconhecido. Consulta após a resposta não mede utilização
  nem prova que outro cliente não alterou o carregamento entre as chamadas.
- Configurações mostram o destino efetivo do Ollama e diferenciam loopback de
  servidor externo. Texto de transcrição é enviado para esse destino. Loopback
  sozinho não comprova inferência offline, pois o servidor pode oferecer modelos
  cloud. Não há reinício de serviço existente para impor configurações.
- Resumo tem orçamento total para todas as partes; título tem orçamento próprio.
  Repetições são limitadas a 0–2 por modelo. Timeout não dispara nova inferência,
  pois a parada da requisição anterior no servidor não foi confirmada. Erros de
  carregamento podem usar reserva instalada se autorizado, sem download implícito.
- ASR e legendas são gravados antes do Ollama. Os botões **Repetir resumo** e **Repetir título**
  leem o `.data.json`, preserva ASR e não move o original novamente. O título
  sugerido fica no JSON; repetir não renomeia uma pasta já entregue. Falha só no
  título conserva o resumo válido quando a repetição pede apenas título.
- Modelos ASR têm escopo da etapa, ciclos são coletados antes do Ollama e o
  descarregamento do modelo Ollama é solicitado após cada resposta quando a opção
  está ligada. Isso não encerra o serviço e pode afetar outros clientes usando
  simultaneamente o mesmo modelo. A evidência de descarregamento é uma solicitação,
  não uma garantia de liberação imediata de RAM/VRAM.
- DirectML continua condicionado a uma medição favorável por placa/modelo. Sua
  falha retorna ao ASR CPU com motivo registrado. O resultado registra o motor
  efetivo; timestamps por palavra indisponíveis no caminho ONNX geram aviso.
- Retomada incremental é **opt-in**: `asr_chunk_seconds` de 30 a 300. Uma janela
  completa é a unidade de confirmação. Arquivo normalizado e opções vinculam os
  checkpoints; janelas confirmadas não são duplicadas. O modo padrão contínuo
  continua existindo. A equivalência testada é entre execução contínua **do modo
  em janelas** e retomada desse mesmo modo. O ensaio real de 15 minutos abaixo
  mede retomada, bordas e escrita; o Whisper sem divisão produz texto/tempos
  diferentes. A opção continua desligada por padrão.

## Retomada incremental ASR — RUN-13, 17/12/2026

Uma janela completa, gravada com fsync e substituição atômica, é o ponto de
confirmação. O snapshot vincula SHA-256 do WAV, opções ASR, diretório de modelos
e versão do formato. Trocas de áudio/opções invalidam seu aproveitamento;
conteúdo malformado com identidade atual é recusado antes da inferência e
preservado para diagnóstico. Snapshots preliminares sem versão são recalculados.
Não há lock persistente no snapshot: assim como o JSON exportado, ele pertence
ao único worker serial do perfil. Essa regra não muda os locks dos arquivos
compartilhados de preferências/fila/histórico. Morte antes do rename mantém a
versão anterior; um temporário incompleto pode permanecer até a limpeza do
checkpoint. Não execute dois escritores sobre o mesmo checkpoint.

O progresso distingue inferência dentro da janela de janela **salva**. O modo
em janelas também é respeitado com `resume=False`, sem ler/gravar checkpoints.
Tempos de segmentos/palavras são limitados à janela, incluindo a cauda com
duração fracionária; IDs finais são sequenciais. Idioma detectado em fala,
metadados de lote/VAD e avisos de fallback anteriores sobrevivem à junção.
Se o ASR falhar, o pipeline mantém WAV/janelas confirmadas e o original no
caminho de entrada; somente a conclusão do ASR permite limpar o checkpoint
e mover o original. O modo padrão sem divisão continua disponível.

Ensaio com inferência real, sem mocks/download: Windows 11 build 26200,
Python 3.12.10, faster-whisper 1.2.1/CTranslate2 4.8.2, tiny no snapshot
`d90ca5fe260221311c53c58e660288d3deb8d356`, CPU/int8, quatro threads, beam 1,
temperatura 0, inglês e VAD/timestamps por palavra padrão. Máquina com 8 núcleos
físicos/16 lógicos e 31,91 GiB; Radeon RX 580 presente, sem uso pelo ASR.
Quinze minutos de fala sintética inglesa local repetida, SHA-256
`d8d362b58c51fd40a6de5fd2edb3ba13586d69ba0ca6ca025e479d1dea3a22a8`;
a duração do trecho original não coincide com as bordas de 30 segundos.

| Medida | Resultado |
| --- | --- |
| Execução sem interrupção em 30 janelas | 19,844 s; 170 segmentos |
| Morte real do worker | Após 15 janelas salvas (450 s de mídia) |
| Retomada em outro interpretador | 10,130 s; 15 janelas recuperadas, 15 inferidas |
| Comparação com execução sem interrupção no mesmo modo | Texto, segmentos, palavras, tempos e idioma exatamente iguais |
| Checkpoint final / total de bytes gravados | 95.830 / 1.473.057 bytes |
| Tempo total / máximo de uma gravação, incluindo fsync | 0,135 / 0,0068 s |
| Recargas de modelo | 30; soma de 5,349 s |
| Whisper nativo sem divisão, mesmos parâmetros | 12,514 s; texto diferente |

O snapshot regrava o prefixo completo: o volume acumulado cresce com o número
de janelas. Aqui as gravações consumiram cerca de 0,68% do tempo da execução;
recargas foram cerca de 27%. São medidas desta máquina/amostra, sem projetar
limites para uma hora ou pouca RAM. O modo em janelas foi aproximadamente 1,59x
mais demorado que o nativo nesta amostra.

A comparação de tokens com o modo nativo teve similaridade de sequência de
74,62% (1.813 e 1.808 tokens); isso **não é WER nem avaliação humana**. Nas
bordas o contexto é reiniciado, portanto não se promete equivalência de texto
ou qualidade ao Whisper contínuo. A primeira tentativa usou português sobre a
mesma fala inglesa: validou retomada exata, mas não é a comparação final de
qualidade. O ensaio final usa inglês. Conversa natural, outros modelos/GPU e
perfis de 8/16 GB não foram homologados por esta run; a calibração cabe à RUN-14.

`tests/test_incremental_asr_real.py` repete esse ensaio em processos separados,
gera todos os formatos, confere texto das legendas e coleta os custos reais de
escrita e recarga. `tests/test_incremental_asr.py` cobre falha de fsync/rename,
morte real entre fsync e rename, snapshots inválidos, troca de identidade,
falha na segunda janela e opções de retomada. O cenário `--run13` do harness
Electron valida edição, persistência/reabertura, recusa de janela inválida e
opções capturadas pela fila/worker; seu vídeo sem áudio não é inferência ASR.

Para repetir com pesos/fala já disponíveis, defina `LAUDA_CPU_TEST_MODEL`
(diretório CTranslate2), `LAUDA_CPU_TEST_MEDIA` (WAV PCM mono/16 bits),
`LAUDA_INCREMENTAL_REAL=1` e, opcionalmente, `LAUDA_INCREMENTAL_OUTPUT`.
`LAUDA_INCREMENTAL_LANGUAGE` aceita o idioma da amostra (padrão `en`). Execute:

```powershell
.venv/Scripts/python.exe -m pytest tests/test_incremental_asr_real.py
node scripts/desktop-smoke.mjs --run13
```

Resultados e métricas gravados localmente em JSON/XML durante o ensaio.

## Fontes de suporte consultadas em 15/12/2026

- [Hardware do Ollama](https://docs.ollama.com/gpu): consultar a seção específica
  de Windows para ROCm/HIP e a seção Vulkan para outros caminhos. A RX 580 deste
  ambiente não consta na tabela Windows ROCm consultada. Isso não homologa nem
  descarta um caminho Vulkan na versão instalada; é necessário ensaio específico.
- [Modelos carregados](https://docs.ollama.com/api/ps): `size`, `size_vram`,
  quantização e contexto são evidências de alocação. Zero VRAM indica CPU,
  alocação parcial indica modo misto e alocação integral indica GPU, quando os
  campos são válidos. A API não atribui essa GPU à AMD nem identifica ROCm/Vulkan.

### Revisão do perfil CPU — 16/12/2026

Fontes oficiais consultadas nesta revisão: [modelos em execução](https://docs.ollama.com/api/ps),
[interpretação de CPU/GPU no Ollama](https://docs.ollama.com/faq#how-can-i-tell-if-my-model-was-loaded-onto-the-gpu)
e [opções da API](https://github.com/ollama/ollama/blob/main/api/types.go).
O pedido de CPU via API precisa ser confrontado com a evidência do servidor;
isso também vale para um endpoint externo ou um serviço já gerenciado pelo usuário.

Ensaio opt-in de ASR real, sem downloads, com um diretório CTranslate2 já completo
e uma amostra curta de fala disponível localmente:

```powershell
.venv\Scripts\python.exe -m pytest tests/test_cpu_profile.py -q
```

O teste usa perfis e saídas temporários, força o modo offline, cria vídeo a partir
do áudio com ffmpeg e valida TXT/JSON/SRT/VTT/ZIP com CPU e threads registradas.
Exercita resumo/título desligados e serviço Ollama ausente; esse cenário de falha
preserva a transcrição. **Não homologa inferência CPU do Ollama**. Sem as duas
variáveis, somente os quatro cenários de inferência são pulados.
Para persistência e interface reais, execute `npm run build` e depois
`node scripts/desktop-smoke.mjs --run10`, usando o Python do projeto em `LAUDA_PYTHON`.
O cenário padrão Electron usa vídeo sem áudio e não carrega modelos. Com as duas
variáveis acima definidas, o mesmo `--run10` acrescenta duas filas reais de áudio
e vídeo, com reinício entre elas e `LAUDA_OFFLINE`/`HF_HUB_OFFLINE` ativos. Verifica
os seis formatos, texto, tempos, CPU e quatro threads no worker; resumo/título
ficam desligados nesse ensaio de ASR.

Nesta máquina, os quatro cenários de ASR passaram em 16/12/2026 com faster-whisper
tiny já instalado, duas threads, fala sintética local e GPU presente mas desativada
pelo perfil. O harness Electron também concluiu quatro jobs reais (duas filas de
áudio/vídeo com quatro threads e reinício entre elas), todos com TXT/JSON/SRT/VTT/ZIP.
Inferência real de resumo/título continua **não executada**: o serviço
Ollama configurado não respondeu e os diretórios de modelos consultados não tinham
manifestos utilizáveis. Os contratos HTTP simulados são evidência de protocolo,
sem substituir esse ensaio real.

### Revisão de modelos e limites — 17/12/2026 (RUN-11)

O bloqueio de serviço/modelo acima é histórico: nesta revisão o usuário pediu
explicitamente iniciar o Ollama e executar inferência real. O servidor 0.40.15
foi iniciado em loopback; como o diretório configurado estava vazio, foi feito
download explícito de `qwen3:0.6b` (522.653.767 bytes, Q4_K_M, digest
`7df6b6e09427a769808717c0a93cadc4ae99ed4eb8bf5ca557c90846becea435`).
Os testes do aplicativo continuam sem download implícito.

As configurações exibem pesos em disco como estimativa mínima, contexto máximo
informado por `/api/show`, RAM disponível e VRAM total do cliente em loopback.
Isso não confirma capacidade do servidor: contexto/cache/runtime também ocupam
memória, VRAM total não é VRAM livre e o endpoint pode ser um proxy. Servidor
externo mantém capacidade desconhecida. A comparação apenas avisa; não troca
modelos nem reduz contexto. Após a resposta, o JSON registra a alocação em
`/api/ps`, contexto solicitado/observado e eventual divergência.

Modelo sem tag usa uma tag realmente instalada, com preferência por `latest`
se existir. A reserva que carrega permanece nas partes seguintes do resumo.
Erros HTTP preservam o diagnóstico do servidor; motivo da troca, modelo efetivo,
raciocínio enviado por candidato e opções da etapa ficam registrados, inclusive
no título. Resumo com menos de 20 palavras usa a transcrição como fonte do
título, evitando recusar fala suficiente por causa de um resumo conciso. A regra
vale também ao repetir somente o título. Metadados opcionais são coletados depois da resposta para não atrasar
o primeiro pedido dentro de um prazo curto; a consulta em Configurações permite
avaliá-los antes de iniciar um job.

Ensaios reais aprovados com quatro threads, sem mocks:

- Resumo e título em CPU, raciocínio do resumo desligado e ligado, preferido
  ausente com reserva instalada autorizada, política recusada e ambos ausentes.
- Texto longo dividido em partes com contexto explícito de 1024 tokens; título
  com orçamento próprio de 60 segundos. Contexto observado igual ao solicitado.
- Áudio e vídeo com ASR tiny local, resumo/título reais e os seis formatos
  TXT/transcrição/JSON/SRT/VTT/ZIP. Originais preservados.
- Inferência adicional em modo automático: `/api/ps` observou GPU com
  689.229.004 bytes alocados, todos em VRAM, e contexto 2048. Logs locais do
  servidor identificaram Vulkan/Radeon RX 580. É evidência deste ensaio curto
  com este modelo; não conclui a matriz AMD, ensaios de falha ou pouca memória.

Em CPU, o mesmo modelo apresentou 783.663.757 bytes de alocação e zero VRAM em
resumo e título. Esses números são amostras, não limites nem presets homologados.
Os testes verificam estrutura e execução,
não qualidade editorial de um modelo de 0,6B.

```powershell
.venv/Scripts/python.exe -m pytest tests/test_ollama_real.py -q
node scripts/desktop-smoke.mjs --run11
```

Sem `LAUDA_OLLAMA_TEST_MODEL`, os ensaios reais são pulados; testes HTTP isolados
em `test_ollama_selection.py` cobrem falha de carga por memória e reserva que
também falha. **Ainda falta ensaio real de modelo que não cabe/modelo grande**;
falha HTTP simulada não substitui essa validação. Nenhum modelo grande foi
baixado para provocar pressão de memória nesta revisão.

Fontes oficiais consultadas em 17/12/2026:
[API de modelos carregados](https://docs.ollama.com/api/ps),
[controles de raciocínio](https://docs.ollama.com/capabilities/thinking),
[contexto e custo de memória](https://docs.ollama.com/context-length) e
[tipos da API e metadados de modelo](https://github.com/ollama/ollama/blob/main/api/types.go).

- [Chat](https://docs.ollama.com/api/chat) e
  [FAQ](https://docs.ollama.com/faq): opções por requisição, duração de residência
  e inspeção de alocação. Memória alocada não é utilização instantânea da GPU.

Para homologar AMD, correlacione resposta de inferência, `/api/ps`, GPU/driver
do **servidor** e logs do backend na mesma janela temporal. Hardware do cliente
não identifica hardware de um servidor externo. Não inferir suporte de Ollama
a partir da instalação de `requirements-amd.txt`: esse arquivo pertence ao ASR.

### Revisão de cancelamento e recuperação — 17/12/2026 (RUN-12)

O prazo total do resumo cobre todas as partes, consultas HTTP, leitura de corpos
de erro e metadados; o título tem orçamento independente. Respostas que chegam
lentamente não reiniciam esse prazo. Diagnóstico local opcional também tem limite
de espera e sua falha não descarta uma resposta de inferência válida. Respostas
HTTP e JSON são limitadas a 8 MiB. Recusas HTTP/respostas inválidas podem repetir
conforme a opção de 0–2 repetições por candidato, dentro do mesmo prazo. Timeout
e interrupção de transporte não iniciam outra inferência automaticamente, pois
a parada no servidor é desconhecida. A reserva continua dependendo de autorização.

Durante resumo/título, **Pausar fila** impede os próximos arquivos; a inferência
remota atual continua até responder ou esgotar o prazo. A interface informa essa
condição. Retomar não cria outro worker nem outra requisição. **Cancelar só o
atual** encerra a árvore local e permite avançar a fila; o aviso de parada remota
não confirmada permanece no item cancelado. O Electron dá 3 s ao encerramento
cooperativo antes de forçar a árvore. Meta de aceite do ensaio: confirmação local
em até 5 s; não representa prazo de parada do servidor compartilhado. Somente
processos Ollama iniciados pelo aplicativo podem ser encerrados por ele.

Os caminhos das saídas ASR são publicados antes de HTTP. Trabalhos cancelados ou
com erro podem usar **Repetir resumo**/**Repetir título** quando têm `.data.json`.
Essas ações leem o JSON mesmo se o original foi movido: não executam ASR nem
movem a mídia outra vez. O título sugerido fica no JSON; pastas existentes mantêm
o nome. Um resumo concluído é gravado antes do título; uma repetição que falha
preserva o resumo anterior válido e registra o motivo. Se o worker morrer no
título, o supervisor recupera esse JSON com aviso, desliga as etapas opcionais
nessa recuperação e preserva o resumo. Gravações do JSON são atômicas; metadados
ASR, inclusive `temperature`, sobrevivem à serialização. O item da fila mostra
**Concluído com avisos** quando alguma etapa falha parcialmente.

Validações desta revisão:

- Build aprovado, 49 testes Node e 632 testes Python aprovados (25 pulados;
  ensaios reais executados separadamente). Tkinter excluído devido ao aborto
  nativo histórico. Ruff, mypy win32/Linux/macOS e validação do harness aprovados.
- HTTP de fixture: conexão interrompida, OOM, JSON inválido/vazio, recuperação
  transitória limitada, bytes lentos em tags/chat/erro/metadados, prazo esgotado
  sem iniciar serviço, diagnóstico local lento e erro de gravação/rename/fsync.
  O cenário de prazo de 1 s exige retorno em menos de 1,8 s no ambiente de teste.
- `node scripts/desktop-smoke.mjs --run12`: Electron/preload/IPC/supervisor reais,
  ASR sintético salvo, pausa honesta, cancelamento com saídas/aviso, próximo job
  único e botão de repetição de título com falha parcial visível. Nenhum modelo
  é carregado por esse cenário; ele não comprova aceleração.
- Quatro ensaios opt-in reais com Ollama 0.40.15, qwen3:0.6b Q4_K_M já instalado,
  quatro threads e contexto 2048: cancelamento ao enviar a segunda parte em CPU
  e automático, e timeout seguido de repetição de resumo/título nos dois modos.
  Alocações observadas: CPU sem VRAM e GPU em `/api/ps`; logs do mesmo serviço
  identificam Vulkan/Radeon RX 580. Cancelamentos locais de aproximadamente
  **0,44 s** nos dois dispositivos; prazo real de resumo de 1 s retornou em
  **1,00–1,01 s** na etapa. ASR tiny real gerou a transcrição; o original foi
  movido pela execução inicial e continuou íntegro após as repetições. O serviço
  compartilhado permaneceu respondendo. Nenhum mock ou download nesses ensaios.

O teste de cancelamento usa um proxy local que encaminha ao Ollama real e
registra duas partes enviadas, primeira geração concluída, alocação e tempo do
controle. Após cancelar localmente, aguarda o pedido encaminhado terminar e
descarrega somente o modelo de teste antes do próximo dispositivo. Isso evita
que uma alocação CPU deixada pelo cancelamento contamine o ensaio automático.
Não interpreta desconexão do cliente como confirmação de parada remota.

Para repetir com pesos e serviço existentes:

```powershell
.venv/Scripts/python.exe -m pytest tests/test_ollama_recovery_real.py -q
```

Sem essas variáveis, os ensaios reais são pulados. O teste usa perfis/saídas
temporários, pesos ASR locais em modo offline e não inicia Ollama. Continuam pendentes OOM real e a matriz
completa de desconexão/resposta inválida/falha de título em CPU/AMD. OOM simulado
não homologa falta de memória real; GI-28 permanece com validação pendente.

## Comandos reproduzíveis sem modelos e sem rede externa

No Windows, com Python 3.12, dependências já instaladas e ffmpeg disponível:

```powershell
npm run build
npm test
npm run test:desktop
.venv/Scripts/python.exe scripts/check_release_integrity.py --check-env --check-dev-env
.venv/Scripts/python.exe -m pytest tests/test_amd_workflows.py tests/test_summarize.py tests/test_runner.py tests/test_gpu_engine.py tests/test_release_integrity.py
.venv/Scripts/python.exe -m ruff check src tests scripts
.venv/Scripts/python.exe -m mypy src --platform win32
```

O harness gera dois vídeos sem áudio, usa duas janelas ocultas com perfis
temporários, testa preload/IPC reais, preferências, payload inválido, pausa,
reordenação por teclado/botão, nove páginas, agendamento interno, instância duplicada, reabertura, um erro de mídia isolado e dois jobs Python concluídos.
Tem prazo total, mata as próprias árvores e limpa os perfis. Ele **não** valida
inferência nem registro nativo de tarefas. No Linux, use `xvfb-run -a`.
O CI inclui `dev_giordano`, build/Node, Ruff/mypy, Python e esse harness;
nenhuma etapa publica um release. Execução remota no GitHub ainda não realizada.

## Ensaio opt-in de hardware

Diagnóstico sem inferência, sem iniciar serviço e sem download:

```powershell
.venv/Scripts/python.exe scripts/validate_hardware.py --case cpu-cpu --output build/hardware/cpu-cpu.json
```

Inferência é opt-in e exige modelos ASR/Ollama previamente instalados, um
servidor já respondendo e `psutil` instalado explicitamente no ambiente de
ensaio. Use áudio de fala conhecido e parâmetros JSON sem segredos:

```powershell
.venv/Scripts/python.exe scripts/validate_hardware.py --run --case cpu-cpu --input samples/fala-1min.wav --input samples/fala-15min.wav --options-json samples/cpu-options.json --max-seconds 3600 --max-ram-mb 6000 --output build/hardware/cpu-cpu.json
```

Os números são exemplos de limites escolhidos **antes** do ensaio, não metas
homologadas. O coletor registra ambiente, commit, opções, progresso, tempos por
etapa, razão execução/duração, tentativas e picos de RAM por etapa. Soma o
processo/filhos do supervisor e as árvores dos processos Ollama locais, incluindo
runners cujo nome não contém `ollama`, sem contar o mesmo PID duas vezes.
O pico combinado usa valores do mesmo instante, não a soma de máximos de
instantes distintos. Esse pico é uma amostragem RSS, não atribuição exclusiva de
memória de um serviço compartilhado. Em servidor externo, a RAM do Ollama é
desconhecida e o coletor recusa homologar o limite combinado. O JSON completo do resultado é preservado na evidência; os arquivos
temporários dos jobs são limpos. Não declara AMD aprovada sem evidência do backend.

Os limites precisam ser positivos/finitos e ficam no JSON antes dos resultados.
Há coleta inicial, periódica (100 ms mais o custo da leitura) e final. Exceder
RAM/prazo solicita cancelamento e **recusa a aprovação mesmo se o worker terminar
com sucesso nessa corrida**. Erro de medição também recusa a aprovação. Avisos
esperados de CPU/janelas não são confundidos com falha: o coletor verifica etapas,
resumo/título habilitados, fala/segmentos e os artefatos solicitados antes de limpar
o temporário. Não impõe um teto rígido ao Ollama ou simula pouca RAM.
As raízes do serviço existente são identificadas no início; seus filhos são
relidos em cada amostra. Reiniciar esse serviço invalida a medição. Fixar as
raízes evita varrer nomes/RAM de toda a máquina a cada tick; o JSON registra
tempo total/máximo gasto no coletor para tornar seu custo visível. O campo
`execution_to_audio_ratio` usa tempo total/duração; o `realtime_factor` legado
do resultado usa a razão inversa e não deve ser interpretado da mesma forma.

### Ensaios longos CPU — RUN-14

`tests/test_long_cpu_real.py` repete fala PCM local até 1, 15 e 60 minutos e
executa a matriz CPU 25%/100% em subprocessos, com ASR tiny/int8, beam 1,
janelas de 30 s, lote desligado e resumo/título reais em qwen3:0.6b CPU,
contexto 2048. Os limites prévios são 600 s e 6000 MiB de RSS combinado por
arquivo; cada execução tem timeout externo de 660 s. Registra hashes da mídia,
fonte e pesos, RAM instalada, versões/quantização e opções. Fala sintética
repetida não representa precisão em conversa natural nem todos os tamanhos
de modelo/lote. Não ajustar presets globais com essa amostra isolada.

Para repetir, instale `psutil` no ambiente de ensaio e defina os quatro opt-ins:

```powershell
.venv/Scripts/python.exe -m pytest tests/test_long_cpu_real.py
```

O cenário `node scripts/desktop-smoke.mjs --run14`, com as três variáveis de
pesos/fala acima e `LAUDA_PYTHON` explícito, usa Electron/preload/IPC/Python e
15 minutos de fala reais. Mede resposta dos controles (limite prévio 5 s),
confere snapshot congelado na pausa, retoma/cancela, reabre o app e recupera
as janelas confirmadas. Um prazo real de 1 s no resumo preserva ASR/formatos e
libera a próxima entrada da fila. O watchdog e a limpeza do harness continuam
ativos. As evidências de RAM de 32 GB não homologam perfis reais de 8/16 GB.

Em 17/12/2026, a matriz de seis cenários passou em Windows 11 build 26200,
Ryzen 7 5700X (8 núcleos físicos/16 lógicos), 31,91 GiB RAM, Python 3.12.10,
faster-whisper 1.2.1/CTranslate2 4.8.2, Ollama 0.40.15 e psutil 7.2.2.
Tiny usa o snapshot `d90ca5fe260221311c53c58e660288d3deb8d356`; qwen3:0.6b
Q4_K_M usa o digest `7df6b6e09427a769808717c0a93cadc4ae99ed4eb8bf5ca557c90846becea435`.
A RX 580 presente não foi usada nesses ensaios. Nenhum download ou alteração
do perfil pessoal. Resultado consolidado (6 aprovações, 910,05 s no total).

| Fala | Threads | ASR (s) | Resumo (s) | Título (s) | Total (s) | Total/duração | Pico RSS combinado (MiB) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 min | 2 | 1,939 | 4,308 | 1,795 | 15,375 | 0,2562 | 1.032,9 |
| 1 min | 8 | 1,903 | 3,420 | 1,365 | 12,391 | 0,2065 | 938,7 |
| 15 min | 2 | 26,731 | 74,833 | 1,813 | 109,985 | 0,1222 | 1.096,0 |
| 15 min | 8 | 23,679 | 47,002 | 1,409 | 80,000 | 0,0889 | 1.177,2 |
| 60 min | 2 | 114,830 | 258,866 | 1,723 | 383,219 | 0,1064 | 1.060,1 |
| 60 min | 8 | 97,613 | 200,583 | 1,641 | 302,391 | 0,0840 | 1.058,6 |

As duas amostras de uma hora geraram respectivamente 53 e 57 chamadas de resumo
(partes/reduções), além do título. Todas as alocações observadas foram CPU, sem
VRAM. O total inclui supervisão/coleta, além dos tempos das etapas. A tabela
calcula a razão a partir do total final: nos cinco primeiros JSONs, o campo da
razão foi coletado antes da drenagem final do monitor; a implementação entregue
já usa o total final. Os JSONs originais permanecem como evidência daquela revisão.

O coletor foi otimizado durante esta execução: os cinco primeiros cenários
varriam a máquina por amostra e coletaram em intervalos de alguns segundos.
O último usa raízes estáveis e filhos dinâmicos: 1.673 amostras, 72,7 ms por
leitura em média e 407 ms no máximo, incluindo a descoberta inicial. Isso é
custo de parede da leitura, não tempo de CPU nem tempo somável ao total (a
amostragem ocorre em paralelo). A frequência e o RSS amostrado não são teto
rígido de memória. O desktop estava em uso e parte das verificações de qualidade
rodou durante os ensaios; estes números não são um benchmark com CPU exclusiva.
Por essas limitações e pela falta dos ambientes de 8/16 GB, não se recalibraram
presets globais nem se declarou GI-24 concluído.

Repetição das duas amostras de 1 minuto com o monitor final: **2 aprovações em
20,77 s**.
Com 2/8 threads, totais de 10,469/8,093 s, picos de 1.037,7/1.027,5 MiB e
63/45 amostras. A razão tempo total/duração foi validada após a coleta final.

O harness real `--run14` também passou: pausa em
120 ms, retomada em 127 ms e cancelamento em 671 ms, todos abaixo do limite
prévio de 5000 ms. Cinco janelas confirmadas sobreviveram ao cancelamento e
reinício, e as cinco foram recuperadas na execução seguinte. O timeout real
do resumo preservou texto, seis formatos e original; o próximo job concluiu.
São evidências desta máquina de 32 GB, sem OOM real ou homologação 8/16 GB.

## Matriz consolidada de homologação — RUN-17, 17/12/2026

### Separação de instalação e dependências: ASR vs. Ollama

| Componente | Dependências e origem | Papel e diagnóstico |
|---|---|---|
| **ASR em CPU** | `requirements.txt` (`faster-whisper`, `ctranslate2`), `ffmpeg`/`ffprobe` | Motor padrão `ctranslate2` (`int8`); não exige CUDA, DirectML nem Ollama. |
| **ASR em AMD/Intel (Windows)** | `requirements-amd.txt` (`onnxruntime-directml`, `optimum`) + builds ONNX (`tiny`, `base`, `small`, `large-v3-turbo`) | Só entra após medição favorável em **Desempenho → Medir a minha placa**; sem timestamps por palavra no bloco C. |
| **Resumo e título (Ollama)** | Serviço `ollama` (`http://127.0.0.1:11434` ou endpoint externo) + modelo LLM instalado (`ollama pull <modelo>`) | Independente de `requirements-amd.txt`. Uso de GPU AMD no Ollama depende do backend próprio do servidor (Vulkan ou ROCm/HIP) e é comprovado por `/api/ps` + novos bytes do log do servidor. |

### Estado das células no hardware disponível

Hardware de referência desta rodada (**17/12/2026**, base `06d962d` + ajustes locais da RUN-17):
Windows 11 Pro build 26200, Ryzen 7 5700X (8 núcleos físicos / 16 lógicos), 31,91 GiB RAM,
Radeon RX 580 Series 8 GiB (driver `31.0.21925.1001`), Python 3.12.10, `faster-whisper` 1.2.1,
`ctranslate2` 4.8.2, `onnxruntime` 1.31.1 (`AzureExecutionProvider`, `CPUExecutionProvider`; sem
`onnxruntime-directml` e sem `optimum`), `psutil` 7.2.2, `ffmpeg` 9.0.2, Node 22.14.0, Electron 45.7.0,
Ollama 0.40.15. Modelos usados: `tiny` CTranslate2 (`d90ca5fe260221311c53c58e660288d3deb8d356`) e
`qwen3:0.6b` (`Q4_K_M`, digest `7df6b6e09427a769808717c0a93cadc4ae99ed4eb8bf5ca557c90846becea435`).

| Célula / Cenário | Estado | Dispositivos comprovados e medidas | Evidências e motivo |
|---|---|---|---|
| **CPU ASR + CPU Ollama** (resumo + título, 2 arquivos em fila, pausa/retomada, offline) | **aprovado** (nesta máquina) | ASR `cpu/ctranslate2` (0,863–1,037 s); resumo `cpu` `confirmada` (2,987–3,563 s); título `cpu` `confirmada` (1,693–1,886 s); total coletor 7,187 s (ratio 0,368), pico 324,3 MiB worker / 863,2 MiB Ollama / 1059,1 MiB combinado; 6 formatos íntegros. | evidências locais do ensaio. |
| **CPU ASR + AMD Ollama** (RX 580 Vulkan, resumo + título, 2 arquivos em fila, descarga entre etapas, offline) | **aprovado** (combinação RX 580 / Vulkan) | ASR `cpu/ctranslate2` (0,861–1,032 s); resumo/título `gpu` (5,026–5,560 s / 3,382–3,731 s); total coletor 10,546 s (ratio 0,540), pico 281,6 MiB worker / 959,3 MiB Ollama / 1155,4 MiB combinado; log confirma `Vulkan0 (Radeon RX 580 Series)` e `29/29 layers to GPU`; modelo ausente em `/api/ps` ao final. | evidências locais do ensaio. |
| **DirectML ASR + AMD Ollama** | **não executado** | `onnxruntime-directml`, `optimum` e pesos ONNX locais ausentes; provedores atuais apenas `AzureExecutionProvider` e `CPUExecutionProvider`. | evidências locais do ensaiosem instalação/download implícito. |
| **AMD indisponível + fallback CPU** (ASR `auto` sem DirectML + Ollama CPU) | **aprovado** (nesta máquina; iGPU/driver incompatível não testados) | ASR `device=auto` caiu para `cpu/ctranslate2` (1,085 s); resumo `cpu` `confirmada` (2,826 s); título `cpu` `confirmada` (1,470 s); total 6,688 s (ratio 0,343), pico 334,2 MiB worker / 857,7 MiB Ollama / 1053,8 MiB combinado. | evidências locais do ensaio; iGPU/troca de driver/ROCm permanecem **não executados**. |
| **Ollama ausente + conclusão sem resumo/título** | **aprovado** | ASR `cpu/ctranslate2` (0,797 s), total 1,906 s (ratio 0,098), pico 280,3 MiB worker / 340,4 MiB combinado; 6 formatos íntegros sem `partial_failures` no coletor e na fila Electron (`127.0.0.1:9`). | evidências locais do ensaio. |
| **Falhas RUN-12 repetidas em CPU e RX 580/Vulkan** (cancelamento em partes, timeout 1s + repetição sem ASR/original, queda de conexão, JSON inválido, conteúdo vazio, falha no título + repetir só título) | **aprovado** (sem OOM real) | 12/12 cenários reais aprovados (`cpu` e `auto` GPU); `bounded_json` corrigido para não duplicar requisição em `IncompleteRead`; `pipeline.py` corrigido para persistir `outputs["original"]` no `.data.json`. | evidências locais do ensaio. |
| **OOM físico (modelo grande que não cabe)** | **não executado** | Sem download de modelo pesado ou pressão física de RAM/VRAM; coberto apenas por HTTP de fixture. | Pendência explícita herdada de RUN-11/RUN-12/RUN-15/RUN-16. |
| **Longos 1/15/60 min em 8/16 GB RAM** | **não executado** (aprovado apenas em 32 GB) | Em 32 GB: 6 cenários 1/15/60 min (2/8 threads) aprovados na RUN-14, pico 938,7–1177,2 MiB; máquinas reais de 8/16 GB indisponíveis. | medições locais de 32 GB (RUN-14). |
| **CI remota no GitHub e suíte Tkinter no Windows** | **não executado** (remoto) / **falhou** (aborto nativo Tkinter Windows) | Sem push/execução no GitHub Actions nesta rodada local; `tests/test_desktop.py` mantém aborto nativo Windows `0x80000003` documentado desde RUN-01/RUN-08. | Registro RUN-08; suíte sem Tkinter e harness `npm run test:desktop` locais aprovados. |

### Como repetir o pacote consolidado RUN-17

Sem pesos/rede (CI): use os comandos da seção **Comandos reproduzíveis sem modelos e sem rede externa**.
Com `tiny` local, `fala.wav`, Ollama ativo (`qwen3:0.6b`) e log explícito do servidor:

```powershell
.venv/Scripts/python.exe -m pytest tests/test_ollama_recovery_real.py -v
node scripts/desktop-smoke.mjs --run17
```

O coletor `scripts/validate_hardware.py --run` aceita `--server-log` e `--expect-adapter` para correlacionar somente os bytes novos do log nos casos `cpu-amd` e `dml-amd`, recusando aprovação quando houver rotação, truncamento ou ausência de offload para GPU.

## Matriz inicial de homologação — registro histórico de 15/12/2026

As revisões RUN-10 a RUN-17 acima substituem o estado inicial de 15/12/2026 mantido abaixo apenas para rastreabilidade.

| Cenário | Estado desta execução | Evidência ainda necessária |
| --- | --- | --- |
| CPU ASR + CPU Ollama | não executado com inferência real | Fala curta/vídeo, resumo/título, CPU comprovada, reinício e segunda execução offline |
| CPU ASR + AMD Ollama | não executado | Modelo instalado, servidor, backend/driver AMD e resposta real |
| DirectML ASR + AMD Ollama | não executado | Runtime/build ONNX, medição favorável e ensaio completo |
| AMD indisponível + fallback CPU | contratos simulados aprovados | Repetir com modelos e fallback reais |
| Ollama ausente + saídas ASR | fluxo sem áudio e contratos aprovados | Repetir com fala e ASR real |
| Longos 1/15/60 min, RAM 8/16 GB | não executado | Medições por etapa, memória e resposta dos controles; metas por máquina |
| Cancelamento/timeout/OOM/resposta inválida | HTTP/supervisor testados | Repetir em CPU e AMD, incluindo resumo em partes e título após resumo válido |
| Corrupção/concorrência/erro de gravação | testes locais aprovados | Crash de escritor com recuperação operacional do lock e ACL/volume reais |
| Processos descendentes e perfis | fluxo integrado aprovado | Netos/orfandade após saída excepcional, timeout e fechamento durante carga |

Antes de aprovar uma célula, registrar data, commit e diff, SO, CPU/RAM,
GPU/VRAM e driver do servidor, versões dos motores, nomes/digests/quantização,
opções, dispositivos comprovados, tempos, picos e evidência de formatos íntegros.
Validar dois arquivos em fila, pausa/retomada/cancelamento, reinício/offline,
ausência de medição, CPU/GPU vencedora, runtime ausente, build ONNX ausente,
recusa/interrupção de conexão, JSON inválido/vazio e memória insuficiente.
Marcar cada célula como aprovado, falhou, não executado ou não aplicável com
motivo. Simulação e instalação de dependências não substituem essas evidências.

## Ambiente observado inicialmente — 15/12/2026

Windows, Radeon RX 580 Series, driver `31.0.21925.1001`. O servidor padrão
`http://127.0.0.1:11434` não respondeu. Não foram encontrados manifestos Ollama no
diretório padrão consultado; o cache ASR `tiny` do checkout contém arquivos de
peso com zero bytes. Esses dados bloqueiam inferência real; nenhum peso foi
baixado. O coletor gera os detalhes locais em diretório de saída configurado.

A tentativa da suíte Python completa abortou com exceção nativa `0x80000003`
em `tkinter.Canvas.create_image` ao construir a interface alternativa Tkinter.
Essa falha não é um teste aprovado. A suíte sem `tests/test_desktop.py` é
registrada separadamente, assim como o harness Electron real.

## Verificações locais iniciais — 15/12/2026

- Build TypeScript/Vite/Electron aprovado; 29 testes Node aprovados.
- 524 testes Python aprovados e 9 pulados, excluindo explicitamente o arquivo
  `tests/test_desktop.py` após o abort nativo já descrito; 59,82 segundos.
- Ruff aprovado; mypy aprovado em win32, Linux e macOS. A última checagem win32
  também passou após as correções finais.
- Harness ampliado aprovado: dois perfis reais, dois jobs concluídos, um erro de
  mídia isolado, payload inválido recusado, duplicata encerrada, reabertura,
  nove páginas e reordenação por teclado e botão.
- Nenhuma dessas verificações carregou pesos ASR/Ollama ou homologou AMD.

## Diagnóstico Ollama e inferência AMD — RUN-15, 17/12/2026

Configurações mostra o estado de cada modelo preferido/reserva separadamente do
estado geral do servidor. Detectar ou carregar pesos não certifica aptidão para
inferência. A consulta passiva declara **inferência não testada**. O JSON de cada
chamada separa `allocation_state` de `inference_state`, registra horário UTC e
avisa que outro cliente pode mudar a carga antes da leitura posterior de `/api/ps`.
Backend, fabricante e driver não expostos pela API permanecem não verificáveis.
Metadados inválidos não confirmam alocação. O diagnóstico não carrega modelos,
inicia serviços ou baixa pesos; hardware do cliente não é atribuído ao servidor.

Consulta de suporte em **17/12/2026**: [hardware Ollama](https://docs.ollama.com/gpu),
[API de modelos carregados](https://docs.ollama.com/api/ps) e
[logs de diagnóstico](https://docs.ollama.com/troubleshooting). A documentação
atual apresenta Vulkan como habilitado por padrão quando esse backend está
instalado. A RX 580 não consta na tabela ROCm Windows consultada; este ensaio
comprova somente Vulkan na versão instalada. Não declara suporte ROCm ou Linux.

Combinação ensaiada: Windows 11 Pro build 26200, 31,91 GiB RAM, 8 núcleos/16
lógicos, Radeon RX 580 Series de 8 GiB, driver Windows 31.0.21925.1001,
Python 3.12.10, servidor Ollama 0.40.15 existente em loopback. qwen3:0.6b
Q4_K_M, digest `7df6b6e09427a769808717c0a93cadc4ae99ed4eb8bf5ca557c90846becea435`,
contexto 2048, quatro threads solicitadas, raciocínio desligado. Texto sintético
curto sobre um projeto de transcrição; nenhum áudio pessoal, download ou
reinício do serviço foi necessário.

| Ensaio real | Resultado | Evidência |
| --- | --- | --- |
| Resumo/título do Lauda em CPU | Aprovado | 783663757 bytes totais, zero VRAM; política CPU confirmada nas duas chamadas. |
| Resumo/título do Lauda em automático | Aprovado nesta combinação AMD | 689229004 bytes totais/em VRAM; novos logs mostram Vulkan0/Radeon RX 580 e 29/29 camadas na GPU em ambas as cargas. |
| Resumo/título via API com 14 camadas GPU | Aprovado, modo misto controlado | 796236184 bytes totais/410643333 VRAM; não prova fallback automático por pouca VRAM. |
| Placa não reconhecida/driver incompatível e pouca VRAM | Não executado em ambiente real | Não houve troca de driver nem modelo grande para provocar exaustão. |
| GPU integrada/ROCm/Linux/outro driver | Não executado | Hardware/ambiente não disponíveis; não extrapolar o resultado da RX 580. |

Tempos totais do servidor (carga incluída), resumo/título: CPU 3,299/1,456 s;
automático GPU 6,541/3,268 s. São ensaios curtos e não servem para escolher o
motor mais rápido nem calibrar presets. Inferência aprovada significa conteúdo
de resumo/título não vazio e estruturado, resposta concluída e alocação observada;
não é avaliação de qualidade editorial ou de todas as respostas possíveis.

Comandos reproduzíveis, PowerShell na raiz do clone, com servidor/pesos existentes:

```powershell
.venv/Scripts/python.exe -m pytest tests/test_ollama_diagnostics_real.py -k 'not mixed' -q
.venv/Scripts/python.exe -m pytest tests/test_ollama_diagnostics_real.py -k mixed -q
```

O teste CPU/automático lê somente bytes novos do log explícito, limita o trecho
a 2 MiB e recusa rotação/truncamento. Exige adaptador e offload nos logs novos
quando `LAUDA_OLLAMA_EXPECT_ADAPTER` é definido. Log compartilhado não exclui
outros clientes: execute sem concorrência e confira o processo/endpoint. O teste
misto usa a API com `num_gpu=14`; não muda as opções do Lauda nem configura o
servidor. Os modelos usados são descarregados pela API, sem encerrar o serviço.
Em outro equipamento ajuste as expectativas; sem comprovação mantenha desconhecido.

Evidências: evidências locais do ensaio`diagnostics-auto.json`,
`diagnostics-mixed.json`, `display-driver.json`; XML em
evidências locais do ensaio. Nesta revisão passaram **673 testes Python**
(35 opt-ins/plataforma pulados; `test_desktop.py` excluído pelo aborto Tkinter
histórico), **49 Node**, build, Ruff, mypy em win32/linux/darwin e
`node scripts/desktop-smoke.mjs --run15`. O harness usa HTTP sintético para estados
CPU/GPU/misto/desconhecido, servidor/modelo ausentes e os controles existentes;
as três inferências reais acima são verificações separadas.

RUN-15/GI-26 permanece **implementada com validação pendente** pela matriz real
de incompatibilidade/pouca VRAM. A revisão da RUN-16 pode usar os contratos e a
evidência desta combinação; RUN-14 e a homologação ampla da RUN-17 seguem pendentes.

## Coordenação de recursos ASR/Ollama — RUN-16, 17/12/2026

A revisão da RUN-16 corrigiu retenção de modelos nos caminhos de sucesso e
fallback. Uma falha de carregamento CUDA mantinha o traceback ativo enquanto
carregava CPU; uma falha DirectML podia manter sessões em ciclos, inclusive
através dos argumentos do log. Agora o traceback sai de escopo, o log guarda
texto e os ciclos são coletados antes do fallback. Modelos CTranslate2 também
são liberados antes do retorno de cada chamada/janela bem-sucedida.

O resultado informa por que o ASR ficou na CPU: modelo sem build ONNX,
DirectML indisponível, ausência de medição ou medição favorável à CPU. A escolha
explícita de CPU continua prevalecendo mesmo com Ollama automático na GPU.
O diagnóstico evita afirmar que CPU é mais rápida sem medição. O aviso ONNX
explica que as legendas usam tempos de segmentos, sem precisão por palavra.

Regressões sintéticas cobrem retenção em carga/inferência GPU, liberação em
sucesso, preservação de SRT/VTT e retomada de checkpoint após falha de resumo
com ASR ONNX ou fallback CPU. Elas verificam contratos, sem homologar DirectML
ou exaustão de memória real.

Ensaio real nesta máquina: Windows 11, 31,91 GiB RAM, Radeon RX 580 de 8 GiB;
Python 3.12.10, faster-whisper 1.2.1, ONNX Runtime 1.31.1 com providers
Azure/CPU (sem DirectML), Optimum ausente. ASR tiny local, quatro threads,
idioma inglês, beam 1; Ollama 0.40.15 existente, qwen3:0.6b Q4_K_M, contexto
2048, raciocínio desligado, descarga habilitada. Modelo e driver da combinação
AMD são os registrados na RUN-15 acima. Nenhum download/reinício do serviço.

| Ensaio | Resultado | Limite da evidência |
| --- | --- | --- |
| Dois arquivos em sequência, ASR CPU + Ollama GPU | Aprovado | Fala sintética local repetida em dois arquivos; seis formatos íntegros e tempos válidos. |
| Referências ASR antes de resumo e título | Aprovado | Zero wrappers Python vivos por weakref; não mede toda a memória nativa do driver. |
| Descarga Ollama entre etapas e arquivos | Aprovado | Modelo ausente de `/api/ps` após cada resumo/título e job; não prova bytes VRAM livres do sistema. |
| Atribuição AMD | Aprovado nesta combinação | Somente bytes novos do log: Vulkan0/Radeon RX 580 e offload 29/29 camadas, correlacionados às respostas/alocação GPU. |
| Fila real Electron/preload/IPC/worker Python | Aprovado | Dois jobs, resumo/título GPU, ASR CPU, formatos, opções capturadas e original preservados. |
| ASR DirectML + Ollama AMD | Não executado | Runtime sem provider DirectML, Optimum e pesos ONNX locais ausentes; não houve instalação/download. |
| RAM/VRAM insuficiente real | Não executado | Falhas sintéticas não equivalem a exaustão física; dependências RUN-14/RUN-15 mantêm suas pendências. |

No ensaio Python as entradas levaram **11,672 s** e **10,125 s**. Pico combinado
de RSS do worker e processos Ollama amostrados: **1072,9 MiB** e **1072,8 MiB**,
com 74/67 amostras. Esse total inclui processos locais compartilhados, sem medir
VRAM. Limites definidos antes do ensaio: 120 s e 6000 MiB por entrada. Resultados
curtos tiny/0.6b não calibram presets nem homologam máquinas de 8/16 GB.

Reprodução na raiz do clone, com pesos/servidor existentes:

```powershell
.venv/Scripts/python.exe -m pytest tests/test_stage_resources_real.py -q
node scripts/desktop-smoke.mjs --run16
```

Informe o log do servidor correto e ajuste as expectativas ao equipamento.
O teste real instrumenta as funções originais; não substitui ASR ou HTTP por
respostas falsas. Logs compartilhados não excluem concorrência de outros clientes.
O harness usa perfil temporário e limpa seus processos/fixtures.

Evidências locais: evidências locais do ensaio. Na primeira tentativa Electron o harness gravou o modelo
no nível errado das preferências e recebeu o diagnóstico correto de modelo
ausente; corrigida a fixture para o campo superior, sem alterar o contrato do app.

RUN-16/GI-27 continua **implementada com validação pendente**, exclusivamente
pelos ensaios reais DirectML + AMD e insuficiência de RAM/VRAM ainda ausentes.
RUN-17 pode consolidar os resultados disponíveis e executar a matriz restante;
não deve declarar homologação desses cenários com base nas simulações.

Verificação final RUN-16: **680 testes Python aprovados e 35 pulados**, com
`tests/test_desktop.py` excluído pelo aborto Tkinter conhecido da RUN-08;
**49 Node**, build, Ruff, mypy win32/linux/darwin e `git diff --check` aprovados.
