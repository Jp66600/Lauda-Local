# Fila e agendamento no desktop Electron

## Organizar e pausar

1. Adicione arquivos ou uma pasta em **Novo trabalho**.
2. Use **Iniciar fila**. O processamento continua serial: um arquivo por vez.
3. **Pausar fila** solicita a suspensão real do worker e segura os próximos
   arquivos, inclusive se o atual terminar ou falhar durante a solicitação.
   O estado **Pausado** no arquivo confirma a suspensão; uma falha é informada
   na mensagem do arquivo e a fila continua impedida de avançar.
4. Arraste os itens aguardando ou use as setas. Também é possível focar um item
   e usar **Alt + ↑ / ↓**. O arquivo ativo fica fixo; mudar a ordem não recria
   seu worker nem altera suas opções, progresso ou pontos de retomada.
5. **Retomar fila** continua o worker atual e depois segue a nova ordem.

**Cancelar só o atual** conserva os checkpoints. Se a fila estiver pausada,
os próximos continuam aguardando. **Cancelar atual e parar** também desativa a
execução da fila. Os itens pendentes permanecem disponíveis para outro início.

## Escolher um horário

Abra **Agendar execução da fila**, escolha uma data e hora futura no fuso local
do computador e salve. É necessário haver trabalho ativo ou arquivos aguardando.
Agendar solicita a pausa do ativo e guarda ordem, opções e horário em disco.
Ao chegar o horário, o ativo retoma e a fila segue a ordem escolhida.

- **Abrir o Lauda automaticamente no Windows** cria uma tarefa do próprio usuário
  no Agendador de Tarefas. Não solicita senha nem privilégios de administrador.
  O computador precisa estar ligado e o usuário com sessão iniciada. Bloquear
  a tela não encerra a sessão. Sair da conta impede essa abertura interativa.
- **Permitir acordar o PC** é opcional. Depende dos temporizadores de ativação,
  hardware e plano de energia do Windows; não liga um computador desligado.
- Com a abertura automática desmarcada, mantenha o aplicativo aberto.
- Se o horário passar durante suspensão ou com o aplicativo indisponível,
  o agendamento persistido é verificado ao reabrir/retomar. O Windows também
  recebe a opção de iniciar uma tarefa perdida quando estiver disponível.
- **Iniciar agora** cancela o horário e começa imediatamente. **Cancelar
  agendamento** mantém a fila pausada. Uma pausa manual também substitui o horário.
- Atualizar o horário registra a nova tarefa antes de substituir a anterior.
  Se o Windows recusar a criação, o aplicativo informa o erro e mantém o estado
  anterior. Pode-se tentar novamente ou manter o aplicativo aberto.

O agendamento é único por fila, sem recorrência. Operações de manutenção em
andamento adiam o início até terminarem. As opções de cada arquivo são aquelas
guardadas ao adicioná-lo, mesmo depois de reordenar ou alterar as preferências.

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
perfil. Uma falha de remoção é exibida; o identificador persistido impede que
uma tarefa antiga force o início de um novo agendamento antes da hora.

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

O teste integrado local usou vídeos sintéticos, worker Python real e interface
Electron: pausou, reordenou pelos botões da tela, confirmou o mesmo processo
ativo, retomou por horário e concluiu na nova ordem, isolando um arquivo inválido.
Uma tarefa Windows isolada foi criada, consultada e removida. Esse teste não
simula suspensão física do computador, logout ou alterações de energia.
