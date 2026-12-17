# Fila e agendamento no desktop Electron

## Organizar e pausar

1. Adicione arquivos ou uma pasta em **Novo trabalho**.
2. Use **Iniciar fila**. O processamento continua serial: um arquivo por vez.
3. **Pausar fila** solicita a suspensão em memória do worker atual e segura os
   próximos arquivos (`Pausa solicitada`), inclusive se o atual terminar ou
   falhar durante a solicitação. Quando o processo é congelado, o cabeçalho
   exibe **Pausada** (distinguindo pausa em memória, com modelo carregado, de
   pausa entre arquivos via checkpoint em disco). Se o sistema não permitir
   congelar ou se o trabalho estiver na etapa do Ollama, o cabeçalho muda para
   **Pausa recusada — próximos aguardando pausados; atual continua**, mesmo
   enquanto novos eventos de progresso continuam chegando.
4. Arraste os itens aguardando ou use as setas. Também é possível focar um item
   e usar **Alt + ↑ / ↓**. O arquivo ativo fica fixo; mudar a ordem não recria
   seu worker nem altera suas opções, progresso ou pontos de retomada. Cada
   item exibe as opções capturadas ao entrar na fila.
5. **Retomar fila** solicita o descongelamento do worker atual (**Retomando
   fila**). Se o sistema falhar ao descongelar temporariamente, o cabeçalho
   exibe **Retomada recusada — tentando novamente** até confirmar a retomada ou
   o usuário pausar/cancelar. Quando não há mais itens aguardando ou após
   **Cancelar atual e parar**, o cabeçalho distingue **Fila parada**,
   **Fila concluída** e **Fila encerrada**.

**Cancelar só o atual** conserva os checkpoints. Se a fila estiver pausada,
os próximos continuam aguardando. **Cancelar atual e parar** também desativa a
execução da fila. Os itens pendentes permanecem disponíveis para outro início.

## Escolher um horário, recorrência e janela

Abra **Agendar execução da fila**, escolha uma data e hora futura no fuso local
do computador e salve. É necessário haver trabalho ativo ou arquivos aguardando.
Agendar solicita a pausa do ativo e guarda ordem, opções e horário em disco.
Ao chegar o horário, o ativo retoma e a fila segue a ordem escolhida.

- **Recorrência (`Uma vez`, `Todos os dias`, `Dias da semana`):** permite repetir
  a execução diariamente ou em dias específicos da semana. Quando todos os
  arquivos da fila terminam, o agendamento recorrente é encerrado e a tarefa do
  Windows é removida automaticamente.
- **Janela de execução:** ao habilitar **Limitar janela de execução**, defina o
  horário de encerramento (se menor ou igual ao início, encerra no dia seguinte,
  como `22:00` até `06:00`). Com **Pausar fila automaticamente ao fim da janela**
  ativado, o aplicativo pausa o worker em memória (ou entre arquivos) ao atingir
  o fim da janela; em recorrências, o próximo início avança para o dia seguinte
  ou próximo dia selecionado.
- **Condições (`Somente na tomada` e `Aguardar computador ocioso`):** o
  agendamento aguarda energia externa (AC) e/ou o tempo mínimo de inatividade do
  usuário (`1` a `240` min) antes de iniciar. Com **Pausar automaticamente se a
  condição deixar de valer** marcado, desconectar da tomada ou usar o computador
  pausa a fila mantendo o agendamento armado para retomar quando as condições
  voltarem dentro da janela.
- **Abrir o Lauda automaticamente no Windows:** cria uma tarefa do próprio
  usuário no Agendador de Tarefas (`TimeTrigger` para execução única e
  `CalendarTrigger` com `ScheduleByDay`/`ScheduleByWeek` para recorrências), sem
  senha nem privilégios de administrador. Quando **Somente na tomada** está
  marcado, o XML define `DisallowStartIfOnBatteries=true` (evita abrir o app na
  bateria) e mantém `StopIfGoingOnBatteries=false` para que o próprio Lauda faça
  pausa segura em vez de encerrar o processo abruptamente.
- **Permitir acordar o PC:** é opcional. Depende dos temporizadores de ativação,
  hardware e plano de energia do Windows; não liga um computador desligado.
- Com a abertura automática desmarcada, mantenha o aplicativo aberto.
- **Suspensão e horário perdido:**
  - Sem janela definida (`Uma vez`), se o horário passar durante suspensão ou
    com o aplicativo fechado, o agendamento dispara ao reabrir/retomar.
  - Com janela definida em execução única (`Uma vez`), se a reabertura ocorrer
    ainda dentro da janela, a fila inicia e pausa no fim previsto; se a janela já
    tiver encerrado, o agendamento expirado é limpo e a fila permanece pausada
    para não rodar fora do horário autorizado.
  - Em recorrência (`Todos os dias` / `Dias da semana`) com janela, ao reabrir
    após dias perdidos, o aplicativo inicia imediatamente se estiver dentro da
    janela do dia atual (ou avança para o próximo início válido, mantendo a fila
    pausada fora da janela).
- **Precedência manual:** **Iniciar agora** cancela o agendamento e inicia
  imediatamente sem restrições de janela ou condições. **Pausar fila**,
  **Cancelar atual e parar** e **Cancelar agendamento** encerram a recorrência
  e prevalecem sobre qualquer retomada automática futura. Reordenar itens
  aguardando (por setas, arraste ou `Alt + ↑/↓`) preserva o agendamento, a
  janela, as condições e o worker ativo.
- Atualizar o horário registra a nova tarefa antes de substituir a anterior.
  Se o Windows recusar a criação, o aplicativo informa o erro e mantém o estado
  anterior. Pode-se tentar novamente ou manter o aplicativo aberto.

Operações de manutenção em andamento adiam o início até terminarem. As opções de
cada arquivo são aquelas guardadas ao adicioná-lo, mesmo depois de reordenar ou
alterar as preferências.

## Fechar, reabrir e dados existentes

Pausar com o aplicativo aberto mantém o worker e o estado em memória. Fechar
durante um trabalho pede confirmação e cancela esse processo, preservando fila
e checkpoints. Ao reabrir, o arquivo volta a aguardar execução e usa o último
ponto gravado: a parte ainda não salva da etapa poderá ser refeita.

A fila fica em `~/.lauda/electron-queue.json`. O formato versão 2 inclui itens,
pausa global e agendamento. A versão anterior em array continua sendo lida;
antes de convertê-la, o aplicativo salva uma cópia
`electron-queue.v1-<instante>.backup.json`. Preferências e resultados não mudam
de formato. Movimentar o clone/executável exige recriar o agendamento,
pois a tarefa Windows registra o caminho do aplicativo.

As tarefas têm nomes `LaudaLocal-Queue-<perfil>-<id>`. Ao executar, substituir ou
cancelar um horário, o aplicativo remove somente a tarefa desse agendamento e
perfil. Falhas nativas de criação ou remoção preservam a causa real retornada pelo
Windows no registro (`electron-main.log`) e no alerta da interface.

## Reconciliação de tarefas na partida

Ao abrir o aplicativo (e ao retomar de suspensão), o Lauda lista exclusivamente
as tarefas `LaudaLocal-Queue-<perfil>-<id>` pertencentes ao perfil ativo, sem
inspecionar nem alterar tarefas de outros perfis ou do sistema, e compara com o
agendamento salvo em `electron-queue.json`:

- **Tarefas órfãs do perfil:** tarefas antigas ou que falharam ao remover
  anteriormente têm remoção tentada automaticamente. Se o Windows recusar a
  remoção, a causa nativa fica registrada e a interface exibe **Tentar remover
  novamente**.
- **Tarefa apagada manualmente:** o agendamento salvo no Lauda é preservado;
  a interface informa a ausência e permite **Recriar tarefa no Windows** (se o
  horário ainda for futuro) ou **Manter só com o app aberto**.
- **Aplicativo ou clone movido / horário divergente:** ao inspecionar o XML da
  tarefa, divergências em `<Command>`, `<Arguments>`, `<WorkingDirectory>` ou
  `<StartBoundary>` permitem **Atualizar tarefa do Windows** para o aplicativo e
  horário atuais, **Manter só com o app aberto** ou **Cancelar agendamento**.

## Perfis e instância única

O aplicativo adota a regra de **uma instância por perfil**:

- **Resolução do perfil:** `--lauda-profile-dir=<caminho>` tem precedência sobre
  `LAUDA_PROFILE_DIR`, que tem precedência sobre `~/.lauda`. O caminho é
  normalizado com `path.resolve` (e comparado sem distinção de maiúsculas/minúsculas
  no Windows).
- **Isolamento do Electron (`userData`):** cada perfil recebe seu próprio
  `userData` em `<appData>/lauda-profiles/<hash-24>` (exceto quando
  `LAUDA_TEST_USER_DATA` é usado em testes isolados). Como o lock de instância
  única do Electron (`app.requestSingleInstanceLock`) é vinculado ao `userData`,
  perfis distintos executam com locks, janelas, filas, históricos e logs
  independentes.
- **Execução agendada entre perfis:** manter o perfil A aberto não bloqueia a
  abertura manual nem o disparo agendado do perfil B pelo Agendador do Windows,
  porque a tarefa registra `--lauda-profile-dir=<perfil>` e inicia uma instância
  própria para B.
- **Disparos duplicados do mesmo perfil:** o lock é verificado antes de abrir
  janelas ou ler arquivos do perfil. A instância secundária encerra com código 0
  sem iniciar worker e sem disputar locks de JSON; na instância já aberta desse
  perfil, `second-instance` foca a janela e só dispara `queue.checkSchedule()` se
  receber `--run-scheduled-queue=<id>` com o `schedule.id` ativo (sem falha de
  inicialização). Tokens inválidos, obsoletos ou repetidos após o início da fila
  são ignorados, evitando segundo worker.

## Validação

`npm test` cobre as transições de pausa, reordenação, persistência e relógio,
incluindo erros, fechamento, horários perdidos e manutenção simultânea, além do
XML, argumentos e isolamento das tarefas Windows. `npm run build` valida os
contratos entre renderer, preload e processo principal.

O teste integrado local (`npm run test:desktop`) usou vídeos sintéticos, worker
Python real e interface Electron: pausou, reordenou pelos botões da tela,
confirmou o mesmo processo ativo, retomou por horário e concluiu na nova ordem,
isolando um arquivo inválido.

No Windows, `npm run test:schedule` (ou `node scripts/desktop-smoke.mjs --run18`)
executa o fluxo isolado ponta a ponta com o aplicativo fechado: enfileira e
reordena dois arquivos, registra o agendamento nativo no `schtasks.exe`, fecha o
Electron por completo, aguarda o disparo real pelo Agendador de Tarefas na
ordem persistida, confirma a remoção automática da tarefa e reabre o aplicativo,
limpando perfis, processos e tarefas temporários mesmo em caso de falha. O mesmo
cenário exercita também tarefa apagada manualmente, aplicativo movido e remoção
negada preservando tarefas de outros perfis.

### Matriz manual de sessão, energia e atualização (Windows)

Limitações do ambiente impedem automatizar energia/sessão em CI ou script local;
para homologação manual dessas condições, valide na máquina alvo:

| Cenário | Comportamento esperado e limitação |
|---|---|
| **Tela bloqueada (`Win+L`)** | Sessão do usuário permanece ativa (`InteractiveToken`): a tarefa dispara na sessão desbloqueável sem senha salva. |
| **Logout / troca de usuário sem sessão ativa** | `InteractiveToken` não abre interface sem logon ativo do usuário; ao fazer login novamente com `<StartWhenAvailable>true</StartWhenAvailable>`, o Windows ou a reabertura do app retoma o agendamento pendente. |
| **Suspensão / hibernação** | Sem **Permitir acordar o PC**, o PC permanece suspenso; com a opção marcada, depende de suporte de temporizador de ativação no firmware/hardware e plano de energia do Windows. |
| **Horário perdido (PC desligado/suspenso)** | Ao retornar, `<StartWhenAvailable>true</StartWhenAvailable>` ou a abertura manual do aplicativo inicia a fila pendente na ordem salva e limpa a tarefa. |
| **Bateria / tomada** | O XML define `DisallowStartIfOnBatteries=false` e `StopIfGoingOnBatteries=false` para não abortar por alternância de energia; autonomia física continua limitada pela bateria. |
| **Atualização ou mudança de caminho do clone/executável** | Ao abrir na nova pasta, a reconciliação detecta o alvo divergente (`stale-target`) e oferece **Atualizar tarefa do Windows** para o executável/pasta atuais. |
