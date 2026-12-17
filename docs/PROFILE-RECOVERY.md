# Persistência e recuperação do perfil

Preferências (`ui.json`), fila (`electron-queue.json`) e histórico (`history.json`)
usam o mesmo protocolo nas interfaces Electron e Tkinter e na ponte Python.
Cada operação adquire um diretório `<arquivo>.lock`. Atualizações leem o estado
atual dentro desse lock; inclusão de histórico e alterações de preferências
preservam as entradas/chaves dos demais escritores. Limpar ou substituir o
histórico continua sendo uma operação explícita de substituição.

A gravação cria um temporário exclusivo no mesmo diretório, descarrega os bytes
com `fsync` e substitui o destino por rename. Antes disso, guarda o estado anterior
válido em `<arquivo>.bak`, também atomicamente. Um backup contém **a versão
anterior**, portanto a recuperação pode perder a última alteração confirmada
quando o próprio arquivo principal for corrompido externamente.

JSON truncado ou UTF-8 inválido gera uma cópia `<arquivo>.corrupt-<identificador>`.
Havendo backup legível, o principal é reparado sob o lock e a recuperação é
registrada. Sem backup válido, a operação falha e preserva os dados; não grava
padrões sobre o arquivo ilegível. Arquivo ausente usa os padrões iniciais.
Erros de permissão/escrita chegam ao chamador, sem confirmar a alteração.

No Electron, falhas internas do consumidor do protocolo interrompem o consumo,
cancelam o worker e pausam a fila. Os detalhes ficam em
`<perfil>/logs/electron-main.log` (rotação com uma cópia de até cerca de 1 MB),
também disponível na tela Registro, fonte Aplicativo / supervisor. A interface
recebe um aviso. O Tkinter usa seu tratamento de erros da interface e o log Python;
uma falha ao abrir o perfil mostra um diagnóstico e encerra a inicialização.

## Lock após encerramento forçado

Uma morte do processo pode deixar o lock e temporários. O aplicativo espera até
5 segundos e informa “Perfil ocupado”. Não remove locks automaticamente por
idade: um processo lento ou suspenso ainda pode ser o escritor legítimo.

Para recuperar:

1. Feche as interfaces e confirme que **todos os processos Python/Electron que
   usam esse perfil** terminaram. Evite disparos agendados durante a manutenção.
2. Copie a pasta do perfil para diagnóstico, incluindo principal, `.bak`,
   `.corrupt-*` e `.tmp`. Não promova um temporário apenas por ser mais recente.
3. Remova **somente o diretório vazio `<arquivo>.lock` indicado no erro**.
   Se houver conteúdo inesperado, investigue antes de removê-lo.
4. Reabra o aplicativo. Ele lê o principal válido ou recupera o backup com aviso.
   Se ambos estiverem ilegíveis, restaure uma cópia conhecida após preservar
   os arquivos problemáticos. Não substitua o perfil inteiro por um perfil vazio.

Os ensaios cobrem encerramento de escritores Python/Node antes da troca do
backup e do principal, concorrência entre as stacks e ACL real negando criação
de arquivos no Windows. Não equivalem a garantia contra falha física de disco,
queda de energia ou comportamento de volumes remotos.

## Reproduzir a RUN-02

Com Node e Python instalados, execute `npm test`. O teste de concorrência usa
`LAUDA_PYTHON` quando definido, ou `python` no Windows / `python3` nos demais
sistemas. O teste de ACL nativa executa somente no Windows e altera/restaura
permissões exclusivamente em uma pasta temporária criada pelo teste.

```powershell
$env:LAUDA_PYTHON = (Resolve-Path .venv/Scripts/python.exe).Path
npm test
npm run build
& $env:LAUDA_PYTHON -m pytest tests/test_json_store.py tests/test_history.py tests/test_theme.py tests/test_runner.py tests/test_amd_workflows.py
node scripts/desktop-smoke.mjs --run02
```

O último comando precisa do Electron e ffmpeg já instalados e usa perfis isolados,
vídeos sintéticos sem áudio e nenhum download de modelo. O inspector do processo
principal é habilitado **somente pelo harness** para injetar falha de escrita de
resultado e exceções/rejeições globais. Verifica alerta no renderer, log persistente,
resultado não confirmado, próximo job retido e recuperação de preferências.
Isso valida os contratos desta run; não é homologação de inferência CPU/AMD.
