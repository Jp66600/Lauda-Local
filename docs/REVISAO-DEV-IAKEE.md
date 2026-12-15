# Revisão de dev_iakee — 15/12/2026

## Referências comparadas

- `origin/dev_iakee`: `8b5c84a5c27c8095fac39704e4c0a125a4100980`.
- Port antes desta mudança: `7bd5e572f734c34c940009b6fedacbe6f3431af2`,
  branch `port/electron-desktop`.
- Histórico: `git rev-list --left-right --count HEAD...origin/dev_iakee`
  retornou `67 0`. `dev_iakee` é ancestral do port; nenhum commit daquela
  branch ficou de fora. Isso comprova inclusão histórica, não ausência de
  qualquer regressão funcional.

## Comportamentos revisados

| Área | Resultado da revisão |
| --- | --- |
| Frontend de `bff8178` | React/TypeScript/Electron continua sendo o desktop principal. Motor Python permanece separado e local. Tkinter é alternativa explícita. |
| Paridade de texto de `8b5c84a` | `src/lauda/cues.py` é idêntico entre `dev_iakee` e o port. A divisão de cues continua preservada. |
| Teste de paridade | O teste compara SRT, VTT, texto corrido e bloco A do laudo. O port ajustou os fixtures/imports que apontavam para tipos inexistentes, mantendo as comparações. |
| Preferências e opções | Contrato do worker mantém parâmetros do motor e a opção de raciocínio Ollama (`ollama_think`), já corrigida em `4d1a096`. |
| Pausa e cancelamento | Continuam passando pelo supervisor Python e pela suspensão da árvore de processos no Windows. O pipe de controle não é herdado pelo worker. |
| Arquivos e resultados | Os formatos existentes e a retomada por checkpoints continuam sendo usados; reordenação modifica apenas a posição dos pendentes. |

## Limitação encontrada e corrigida

A pausa anterior controlava o arquivo ativo. Não existia um estado global
persistido que impedisse a fila de avançar ao terminar/cancelar/falhar esse
arquivo. Também faltavam reordenação e agendamento. A versão 0.22 introduz esse
controle sem substituir o motor ou mudar o formato dos resultados.

No teste integrado foi encontrada ainda uma corrida de encerramento: se a
suspensão falhava porque o worker já havia terminado, o supervisor deixava
de recolher seus eventos enquanto a pausa permanecesse solicitada. A correção
mantém a leitura desses eventos quando não há suspensão confirmada; o teste
de falha de pausa agora exige concluir sem limpar o evento manualmente.

## Evidência de validação

- 45 testes Python nas suítes `test_cues.py`, `test_worker_ipc.py` e
  `test_runner.py`, incluindo paridade de texto e controles do supervisor.
- 25 testes Node da fila, armazenamento, protocolo e tarefa Windows.
- Build completo TypeScript/React/Electron.
- Teste integrado com interface Electron e worker Python real: pausa,
  reordenação dos pendentes sem novo processo para o ativo, retomada agendada,
  nova ordem de execução e isolamento de erro.
- Registro, consulta e remoção de tarefa isolada no Agendador do Windows.

Os testes integrados usam vídeos sintéticos sem fala para dispensar download
de modelos. Não substituem validação de precisão ASR/diarização com mídia real,
nem testes de suspensão física, logout ou de todos os modelos/hardwares.
