# Desktop Electron — fork IaKee 0.22.0-beta

A interface principal é React + TypeScript + Electron. O Python permanece como
motor local de mídia e modelos; não é reescrito em JavaScript. O aplicativo
carrega o HTML compilado do disco, sem servidor HTTP em produção.

## Uso neste clone

Requer Node.js 22.12+, o ambiente Python do projeto e ffmpeg/ffprobe. Prepare
com `npm ci`, `npm run build` e `pip install -e .`; depois abra
`Lauda Local.bat`, `lauda-app` ou `lauda app`. `npm start` também funciona.
O clone usa o Python em `.venv`. `LAUDA_PYTHON` permite indicar outro
interpretador. Modelos ficam no diretório configurado por `LAUDA_MODELS_DIR`.

Para transcrever na RX 580/AMD/Intel, consulte o [guia ASR Vulkan e DirectML](ASR-AMD-INTEL.md).
A RUN-53 acrescenta seleção explícita **GPU Vulkan**, download separado de pesos
GGML, confirmação do backend e da placa na inferência, e estados de preparação
nas três telas de modelos. O modo Automático conserva CPU/DirectML. O ensaio
`--run53` exige `LAUDA_VULKAN_MEDIA` e `LAUDA_VULKAN_MODELS` locais, não baixa
pesos, e cobre inferência, palavras, pausa/retomada/cancelamento e entregas reais.

Esta entrega prepara o aplicativo desktop tanto no clone de desenvolvimento quanto
no empacotamento Windows separado (`release/`):

- `dist/` permanece exclusivo do compilado React/Vite/Electron (`dist/renderer/` e `dist/electron/`), nunca apagado pelos scripts Python de empacotamento.
- `python scripts/build_release.py --target backend --skip-installer` (em `.venv-build`) gera `release/backend/lauda-worker/lauda-worker.exe` com despacho `--bridge` e `--worker`.
- `npm run package:electron` monta `release/electron/Lauda Local/` com destinos internos separados (`resources/app/`, `resources/backend/`, `resources/ffmpeg/`) e gera `release/installers/LaudaLocal-Electron-<versão>-setup.exe` via `packaging/installer-electron.iss` quando o Inno Setup 6 está presente (`--export-dir <pasta> --stack <cpu|amd|gpu>` exporta por stack).
- A homologação em Windows limpo (sem Python, Node ou clone: instalação, fila, modelos, agendamento, atualização preservando `~/.lauda` e desinstalação) depende da geração do binário completo em `.venv-build` + Inno Setup 6 + `build-tools` ffmpeg LGPL.

## Recursos portados

| Área | Comportamento |
|---|---|
| Novo trabalho | Múltiplos arquivos, pastas e arrastar/soltar; todas as opções usuais do motor |
| Fila | Serial, persistente; pausa global; reordenação dos pendentes sem reiniciar o ativo; agendamento por data/hora; erro isolado; retomada por checkpoint |
| Pausa | Confirmação após suspensão real; Windows congela a árvore do worker, incluindo o redirecionador do venv |
| Organização | Pasta e ZIP por trabalho; título Ollama opcional; mover original é uma escolha explícita |
| Relatório | Leitura, busca por trabalho, copiar, abrir, mostrar arquivo e ZIP |
| Transcrição | Texto corrido e blocos com tempos e falantes quando o JSON existe |
| Legendas | SRT/VTT com tempos; gerar somente as ausentes sem transcrever; atualizar ZIP |
| Arquivos | Histórico compatível, cobertura, velocidade, falhas e links para os resultados |
| Reorganização | Prévia antes de aplicar, nomes preservados, arquivo alterado invalida prévia, cópias antigas preservadas |
| Desempenho | Diagnóstico real, quatro presets, CPU/RAM/GPU/VRAM e medição CPU × DirectML |
| Configurações | Tema do Windows/claro/escuro, modelo Ollama, níveis de raciocínio e download de pesos com progresso |
| Logs | Aplicativo/worker, números originais por arquivo, atualização ao vivo, busca, níveis, paginação, copiar, exportar `.log`/`.txt` e pasta dos logs |

Em **Logs**, cada número pertence ao arquivo indicado, antes da busca ou dos
filtros. Aplicativo / supervisor mantém a numeração independente de `lauda.log`
e `electron-main.log`. A tela mantém uma cauda limitada e até 400 registros no
DOM; avisa quando há conteúdo anterior. A contagem do prefixo usa leitura
assíncrona em blocos com cache incremental. O gutter não entra na seleção/cópia,
e linhas longas quebram mantendo o número no topo.

**Exportar…** oferece **Exportar visão filtrada atual** (todas as correspondências
carregadas, incluindo as outras páginas, sem números) e **Exportar arquivo completo
da fonte** (sem filtros nem limite de 512 KiB). O diálogo nativo oferece `.log` e
`.txt`; cancelar não gera erro. A exportação completa copia os bytes do worker ou
concatena as duas fontes do aplicativo com cabeçalhos de arquivo. O processo
principal usa blocos de 64 KiB, temporário no destino e renomeação após sincronizar;
o IPC valida fonte/escopo e limita a visão filtrada a 4 MiB UTF-8. O destino não
pode substituir os logs originais. A confirmação mostra o caminho e **Revelar na pasta**.

`node scripts/desktop-smoke.mjs --run52` exercita números, busca, níveis, paginação,
seleção, cancelamento do diálogo, exportação filtrada entre páginas e completa,
revelação, polling, rotação, fontes do aplicativo e ambos os temas. O diálogo é
interceptado no processo principal para manter o teste autônomo; a escrita e o
IPC são reais. Capturas ficam em `build/run52-claro.png` e `build/run52-escuro.png`.

DirectML, diarização e Ollama continuam dependendo dos componentes opcionais
do motor. A interface informa indisponibilidade; não inventa aceleração nem
baixa grandes modelos em segundo plano sem o comando do usuário.

## Arquitetura e persistência

Em **Novo trabalho → O que você quer fazer?**, selecione de 1 a N saídas
independentes logo abaixo dos arquivos. Todos os formatos do catálogo estão
nesse bloco único: texto, laudo, falas em seis formatos, SRT/VTT, MP4/MKV e JSON.
As opções de fala, densidade, codec e estilo aparecem conforme as entregas
marcadas. Escolher saídas preserva modelo, resumo, identificação e tempos por
palavra. Dicas oferecem ativação explícita de falantes/resumo quando útil.
**Limpar seleção** mostra um alerta e bloqueia o envio até haver alguma saída;
ZIP é uma opção separada. Pastas monitoradas usam o mesmo seletor e preservam
as opções das regras antigas com campo `goal`, sem reaplicar seus presets.

Em **Novo trabalho → Falantes deste vídeo**, use **Adicionar falante** para
informar um nome por linha. Enter avança para a próxima linha ou cria uma nova;
**Remover** retorna o foco ao campo anterior (ou a **Adicionar falante** ao
esvaziar a lista). Vírgulas e ponto e vírgula fazem parte do nome. Linhas vazias
são ignoradas e nomes repetidos, sem distinguir maiúsculas, são enviados uma
única vez. Cada arquivo aceita até 128 falantes e 128 caracteres por nome.
Itens aguardando na fila oferecem o mesmo editor; clique em **Salvar falantes
deste vídeo** para aplicar. A lista pertence ao arquivo e permanece ao reabrir
o aplicativo. Presets de voz continuam disponíveis no mesmo painel.

`electron/contracts.ts` define o contrato tipado entre renderer e preload.
O preload CommonJS isolado oferece métodos específicos; IPC é aceito somente
da janela principal. O renderer não tem Node nem acesso direto ao filesystem.
Navegação externa e novas janelas são bloqueadas.

`electron/jobs.ts` é a máquina de estados da fila. Ela mantém um worker por vez,
e só inicia o próximo após encerrar o processo anterior. Falhas, conclusão e
cancelamento são estados distintos. A fila é salva em
`~/.lauda/electron-queue.json`; itens interrompidos voltam como pendentes ao
reabrir, aguardando Iniciar fila, exceto se houver agendamento vencido. As opções
são capturadas na entrada na fila. Veja [fila e agendamento](FILA-AGENDAMENTO.md)
para pausa global, abertura automática no Windows e limites da retomada.

O processo principal inicia `lauda.electron_bridge` por argumentos, sem shell.
O supervisor mantém checkpoints e comunica progresso, pausa e retomada por
linhas JSON. Sua entrada de controle fica isolada do worker. As tarefas de
manutenção usam `desktop_services.py` e não concorrem com o processamento.

Prévia de reorganização fica guardada no processo principal e chega ao renderer
como um identificador. O backend confere tamanho e data de cada origem/destino
antes de aplicar. Datas em nanosegundos são strings para manter a precisão ao
atravessar JavaScript. Nenhuma cópia é apagada por esse fluxo.

Preferências e histórico continuam em `~/.lauda`. `--lauda-profile-dir=<caminho>`
e `LAUDA_PROFILE_DIR` isolam o perfil ativo; o Electron deriva `userData` e o
lock de instância única por perfil (`uma instância por perfil`), sem bloquear
outros perfis nem iniciar workers duplicados no mesmo perfil (detalhes em
[fila e agendamento](FILA-AGENDAMENTO.md)). Tokens HF são herdados pelo
ambiente; não entram nos arquivos temporários de opções nem na fila persistida.

## Diagnóstico inicial

Novo trabalho consulta o ambiente ao abrir e após alterar as opções da seleção.
O botão **Verificar ambiente** refaz a consulta. A fila existente mantém suas
opções capturadas; o diagnóstico da seleção não homologa os jobs já enfileirados.
Desempenho também oferece o relatório das opções e limites salvos.

O relatório mostra o Python efetivamente usado (caminho/versão), ffmpeg e
ffprobe, build do renderer/main/preload, pesos do motor/modelo ASR efetivo,
dependências necessárias e opcionais, GPU/alternativa CPU e espaço livre nos
volumes de resultados/cache. Usa a revisão atual do cache Hugging Face e os
aliases do faster-whisper instalado. Arquivos vazios ou ausentes são pendência;
arquivos presentes não comprovam carga, integridade, memória suficiente ou
permissão para gravar. Falhas mostram correção antes de iniciar uma fila longa.
A consulta é orientativa: permite processar mídia sem áudio ou sem resumo,
sem bloquear a fila por uma etapa que pode não ser necessária naquele arquivo.

O endereço Ollama vem da opção salva, de `OLLAMA_HOST` quando ausente ou de
`http://127.0.0.1:11434`. O diagnóstico distingue loopback (incluindo IPv6) de
servidor externo e preserva o destino quando o serviço não responde. Resumo e
título enviam texto a esse endereço. As consultas GET de versão, modelos
instalados e carregados não iniciam serviço, inferência nem download. Respostas
inválidas aparecem como erros por rota, preservando as demais informações.

Em Configurações, **Verificar** e **Baixar modelo** usam o destino salvo: salve
edições antes de verificar/baixar. Downloads exigem comando explícito e exibem
progresso enquanto a operação acontece. Espaço do servidor e downloads iniciados
por outros clientes não são verificáveis por estas consultas. GPU/driver do
servidor também não são deduzidos do hardware do cliente.

As duas abas de modelos/IA compartilham diagnóstico acionável: **serviço parado**,
**não instalado**, **servidor externo inacessível**, timeout, endereço inválido ou
erro da API. Uma falha de socket interrompe as consultas seguintes; o erro técnico
consolidado fica recolhido em **Ver detalhe técnico**. **Iniciar Ollama agora** é
uma tarefa explícita e cancelável para o destino loopback salvo, com descoberta
do executável no PATH e nas pastas padrão. Usa `ollama serve` sem console, respeita
a porta local configurada, confirma a API e atualiza os botões de download. Um
serviço já disponível é preservado; o serviço confirmado continua disponível
após o fechamento do Lauda. Falhas/cancelamento encerram somente o processo criado
pela tentativa. Para instalação ausente há acesso ao site oficial; para problemas
de destino/rede há atalho para editar **Destino do Ollama**.

`node scripts/desktop-smoke.mjs --run51` valida as duas abas, instalação ausente,
serviço parado, start explícito, porta customizada, serviço ativo preservado,
download com progresso por API simulada e persistência do daemon após o app.
No Windows, a fixture compila um pequeno lançador com o C# do .NET Framework;
somente o executável/servidor de teste é iniciado, com perfil e pastas temporárias.
Não modifica o serviço pessoal nem baixa modelos reais. Os comandos `serve` e
`OLLAMA_HOST` seguem a [documentação oficial do Ollama para Windows](https://docs.ollama.com/windows)
e a [FAQ de configuração](https://docs.ollama.com/faq), consultadas em 20/12/2026.

Para repetir as regressões e o fluxo Electron/Python sem modelos:

```powershell
python -m pytest tests/test_environment_check.py tests/test_amd_workflows.py
npm run build
node scripts/desktop-smoke.mjs --run09
```

O cenário `--run09` usa um servidor HTTP de teste, perfis e pastas temporários;
confere destino salvo, limites/opções, avisos iniciais, IPC inválido e ausência
do serviço. Não é homologação de inferência Ollama, CPU ou AMD.

## Validação

`npm run build` verifica renderer/preload/main; `npm test` cobre serialização,
compatibilidade de histórico, fila serial, erros, confirmação de pausa e
restauração. A suíte Python verifica serviços de legendas/reorganização,
supervisor real e seleção do inicializador principal.

Para reproduzir o teste integrado em um clone preparado, rode:

```powershell
npm ci
python -m pip install -e .
npm run test:desktop
```

Requer Node 22.12+, Python 3.11–3.13 com as dependências do projeto e
ffmpeg/ffprobe. O comando instala o binário da versão Electron do lockfile
quando ausente (pode usar rede/cache) e compila renderer, preload e main;
usa `.venv` por padrão, ou o interpretador indicado em `LAUDA_PYTHON`.
No Linux, execute `xvfb-run -a npm run test:desktop` em uma sessão sem display.

O harness versionado em `scripts/desktop-smoke*.mjs` usa dois perfis temporários
e dois vídeos sem áudio gerados pelo ffmpeg. Exercita preload/IPC/supervisor e
pipeline Python reais, preferências, reordenação por botão e Alt+seta, nove
páginas, rejeição de payload, instância duplicada, início por horário, erro de
arquivo ausente seguido de trabalhos válidos e persistência após reabertura.
Uma fixture em `tests/fixtures/desktop_smoke` retém o início do ffprobe para
confirmar que o worker vivo é suspenso e retomado sem reinício. O ffprobe e as
demais etapas executam normalmente após liberar essa espera. Não usa ASR,
Ollama, pesos ou downloads de modelos nesse cenário padrão; não homologa inferência CPU/AMD.

`node scripts/desktop-smoke.mjs --run11` acrescenta seleção de modelos/limites
pela tela, contexto inválido recusado, captura das opções e reinício antes do
worker. Com `LAUDA_OLLAMA_TEST_MODEL`, `LAUDA_CPU_TEST_MODEL` e
`LAUDA_CPU_TEST_MEDIA` definidos, executa ainda duas entradas distintas de
áudio/vídeo com ASR/resumo/título reais, reserva autorizada, alocação CPU,
contexto/raciocínio efetivos e seis formatos. Verifica que cada JSON pertence
à sua entrada. Exige servidor/pesos já disponíveis e não baixa modelos.
Veja [o roteiro e as evidências CPU/AMD](CPU-AMD-VALIDATION.md).

`node scripts/desktop-smoke.mjs --run12` valida pausa durante HTTP, cancelamento
local com aviso de parada remota desconhecida, saídas ASR preservadas, avanço
único da fila e repetição de título pelo botão da interface. Usa transcrição
sintética salva e um servidor HTTP de fixture, sem pesos. Trabalhos cancelados
com JSON salvo também oferecem **Repetir resumo/título**; a ação preserva o ASR
e o original e registra falhas parciais. Cancelar a inferência local não encerra
um serviço Ollama compartilhado. Ensaios opt-in com Ollama/ASR reais e seus
limites estão no guia CPU/AMD acima.

`node scripts/desktop-smoke.mjs --run18` (ou `npm run test:schedule` no
Windows) valida o agendamento nativo com o aplicativo fechado, execução na
ordem persistida, remoção automática da tarefa, reabertura e reconciliação de
tarefas apagadas, caminhos movidos e falhas de remoção sem tocar em outros
perfis; veja [fila e agendamento](FILA-AGENDAMENTO.md).

Um processo supervisor limita os cenários a 120 segundos, incluindo chamadas
síncronas e conexões CDP; a preparação e o build antecedem esse prazo. Só imprime aprovação
depois de encerrar processos e remover fixtures. Falha, timeout ou interrupção
tratada também executam a limpeza; falhas de limpeza produzem saída não zero e
informam a pasta preservada. `npm test` inclui regressões de sucesso, falha,
bloqueio síncrono e interrupção com processos descendentes reais. O harness
mantém a janela oculta, usa outro `appData` e não altera o perfil pessoal.

O desktop Electron é a única interface desktop do projeto (junto da CLI `lauda`).

### Segunda passada seletiva (RUN-28)

Em Novo trabalho, nas opções avançadas, habilite **Segunda passada seletiva**.
Escolha o modelo previamente instalado e os limiares de logprob, silêncio e
compressão. As opções atravessam preferências/IPC/fila/worker e entram na
identidade dos checkpoints apenas quando o recurso está ativo. A revisão usa
o WAV normalizado, sem nova extração do vídeo, e conserva as hipóteses originais.

Na Transcrição, expanda cada trecho em **Revisão da segunda passada** para
comparar as hipóteses e o delta; ouça pelo editor e aplique alterações manualmente.
Não há substituição automática, nem promessa de confiança percentual. O JSON
registra estratégias, métricas, dispositivo e erros; editar, regerar saídas e
retomar checkpoints preserva esse registro.

`node scripts/desktop-smoke.mjs --run28` verifica a comparação no renderer,
o mini-player e a preservação das duas hipóteses após editar e salvar pelo
backend Python. Usa fixtures isoladas, sem inferência ou downloads; a evidência
de inferência real deve ser registrada separadamente.

### Presets de reunião e aprendizado de voz (RUN-29/RUN-30)

`Configurações` gerencia pessoas e presets pela operação de manutenção
`voice-profiles` (`save-person`, `save-preset`, `delete-person`,
`delete-preset`, `learn-result`, `learn-sample`), validada em
`electron/voices.ts` e executada por `src/lauda/voice_tasks.py`. A leitura usa
`get-voice-profiles` (bridge `voices`). As operações seguem a regra de
manutenção: só com a fila ociosa ou pausada. A exclusão usa `<dialog>` nativo
com foco inicial em Cancelar; `Esc` não exclui.

A `JobPage` captura o snapshot do preset (`meeting_preset`) em cada item da
fila; `JobQueue` clona participantes e vetores, e a preferência
`meeting_preset_id` guarda só o id. No Editor, aceitar/corrigir sugestões altera
rascunhos; ao salvar, `transcript_edit.py` registra `reviewed_name` e
`review_status` sem mudar escore nem status originais. Salvar recarrega o
resumo sem fechar o Editor. Associar voz exige revisão salva, confirmação e
trechos inalterados (o hash do `.data.json` é conferido antes e depois da
inferência); o perfil guarda só o vetor normalizado.

`npm run test:voices` (`desktop-smoke.mjs --run30`) cria pessoas por teclado,
exclui pelo diálogo, salva o preset, enfileira por arrastar e soltar, confere a
imutabilidade do snapshot, aceita uma sugestão, corrige identificação e
associa voz com ECAPA real. Exige pesos locais (`LAUDA_ECAPA_DIR`, padrão
`models/speechbrain/spkrec-ecapa-voxceleb`) e as falas de
`scripts/voice-test-fixtures.ps1` (`LAUDA_VOICE_FIXTURES`, padrão
`build/run29-media`); nunca baixa modelos e não altera o perfil pessoal.
