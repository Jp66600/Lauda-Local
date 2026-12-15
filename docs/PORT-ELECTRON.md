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

Esta entrega é o aplicativo desktop executado a partir do clone preparado.
Não inclui um instalador Electron autossuficiente com Python e pesos embutidos.
O empacotamento PyInstaller/Inno existente ainda pertence à edição Tkinter.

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
| Registro | Aplicativo/worker, atualização ao vivo, busca, níveis, copiar e pasta dos logs |

DirectML, diarização e Ollama continuam dependendo dos componentes opcionais
do motor. A interface informa indisponibilidade; não inventa aceleração nem
baixa grandes modelos em segundo plano sem o comando do usuário.

## Arquitetura e persistência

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

Preferências e histórico continuam em `~/.lauda`. `LAUDA_PROFILE_DIR` isola o
perfil da ponte para testes. Tokens HF são herdados pelo ambiente; não entram
nos arquivos temporários de opções nem na fila persistida.

## Validação

`npm run build` verifica renderer/preload/main; `npm test` cobre serialização,
compatibilidade de histórico, fila serial, erros, confirmação de pausa e
restauração. A suíte Python verifica serviços de legendas/reorganização,
supervisor real e seleção do inicializador principal.

O teste de integração no Electron foi executado com perfil e mídia sintéticos:
pausa e retomada, dois vídeos válidos e um inválido na mesma fila, histórico,
backfill SRT/VTT, prévia/aplicação de reorganização e navegação das nove páginas.
Não representa avaliação de qualidade de reconhecimento nem benchmark de GPU.

O Tkinter permanece acessível por `Lauda Local Tkinter.bat`,
`lauda app --tkinter` e `python -m lauda.desktop`; não é chamado pelo desktop
Electron. Seus PDFs e scripts de empacotamento são mantidos para compatibilidade.
