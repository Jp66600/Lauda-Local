# Transcrição com GPU AMD/Intel — RUN-53

Conferência local em 20/12/2026: Ryzen 7 5700X, 32 GB RAM, Radeon RX 580
8 GB, Windows 11. O driver anunciou Vulkan 1.3.260 (`26.5.2`, pacote Windows
`31.0.21925.1001`). Transcrição e Ollama são motores independentes.

O caminho recomendado para experimentar nesta RX 580 é **whisper.cpp Vulkan**,
selecionado explicitamente. Foram executados tiny FP16, small Q5_1, medium Q5_0,
large-v3-turbo Q5_0 e large-v3 Q5_0 com confirmação de `using Vulkan0 backend`
e `Radeon RX 580 Series` nos logs. O modo Automático conserva a decisão
CPU/DirectML existente; instalar GGML não altera o motor de trabalhos antigos.

## Ativar no clone Windows

1. Prepare MSVC C++ 2022, Windows SDK, CMake, Git e o SDK Vulkan da
   [LunarG](https://vulkan.lunarg.com/sdk/home). Não é preciso trocar o Python CPU.
2. Execute no PowerShell, na raiz do clone:

   ```powershell
   .\scripts\build-vulkan-asr.ps1 -VulkanSdk C:\VulkanSDK\1.4.370.0
   ```

   O script usa whisper.cpp `v1.9.6`, revisão
   `96ec4d9823e9d0211944172da35f9f29134af990`, e instala `whisper-cli.exe`
   e suas DLLs em `models/whisper.cpp`. Informe `-ModelsDir` se usa outro cache.
   Também é possível provisionar uma compilação Vulkan confiável nesse diretório.
   `LAUDA_WHISPER_CPP` aceita um caminho explícito para o executável; um caminho
   configurado incorreto não escolhe outro executável automaticamente.
3. Em **Configurações → Modelos e Downloads**, escolha **Baixar GGML**.
   Os pesos vêm de [ggerganov/whisper.cpp](https://huggingface.co/ggerganov/whisper.cpp).
   Consultar a compatibilidade não executa binários nem faz downloads.
4. Em **Novo trabalho**, selecione o modelo e **Usar GPU Vulkan**. O dispositivo
   também aparece nas opções avançadas. Os limites de GPU/VRAM continuam valendo;
   o perfil Somente CPU tem precedência. Um modelo Vulkan ausente ou fora do
   orçamento é recusado com orientação, sem baixar outro modelo.

**GPU pronta/disponível**, **GPU compatível · configurar/baixar** e **Somente CPU**
separam suporte, preparação e execução. A presença de um executável indica apenas
que foi provisionado: a inferência recusa uma compilação CPU ou um adaptador
diferente do anunciado. Não há download automático de binários. O instalador
Windows continua sujeito à homologação de empacotamento registrada na RUN-33;
este ensaio usa o clone de desenvolvimento.

## Comparação reproduzível

A fala é a amostra `dev/10021311324523185658.wav` do conjunto
[Google FLEURS, pt_br](https://huggingface.co/datasets/google/fleurs), com
11,82 s e transcrição de referência publicada no `dev.tsv`. A normalização para
PCM mono 16 kHz usa ffmpeg. Nenhuma mídia do usuário foi usada.

O coletor `scripts/benchmark_asr.py` roda cada repetição em processo separado e
força modo offline. Usa idioma pt, beam 1, seis threads, VAD ligado e palavras
desligadas. O cronômetro inclui carga do modelo, VAD e inferência; exclui partida
do Python. Portanto, os resultados não são os tempos de inferência quente do
botão de medição DirectML. CT2 usa int8; GGML usa as quantizações acima.

```powershell
.venv\Scripts\python.exe scripts/benchmark_asr.py --engine cpu --input fala.wav --models-dir models --models tiny small medium large-v3-turbo large-v3 --output build/asr-cpu.json
.venv\Scripts\python.exe scripts/benchmark_asr.py --engine vulkan --input fala.wav --models-dir models --models tiny small medium large-v3-turbo large-v3 --output build/asr-vulkan.json
```

<!-- RUN53-MEASUREMENTS-BEGIN -->
| Modelo / motor | Tempo mediano (s) | Velocidade (× real) | RAM árvore (GiB) | VRAM dedicada (GiB) | WER da amostra |
| --- | ---: | ---: | ---: | ---: | ---: |
| tiny / cpu | 1.15 | 10.27 | 0.23 | 0.00 | 56.5% |
| tiny / vulkan | 1.13 | 10.43 | 0.25 | 0.34 | 52.2% |
| small / cpu | 3.04 | 3.89 | 0.67 | 0.00 | 30.4% |
| small / vulkan | 2.06 | 5.74 | 0.25 | 0.59 | 30.4% |
| small / directml | 10.56 | 1.12 | 1.10 | 1.11 | 30.4% |
| medium / cpu | 7.71 | 1.53 | 1.62 | 0.00 | 17.4% |
| medium / vulkan | 4.04 | 2.92 | 0.28 | 1.09 | 17.4% |
| large-v3-turbo / cpu | 9.18 | 1.29 | 1.74 | 0.00 | 17.4% |
| large-v3-turbo / vulkan | 3.30 | 3.58 | 0.31 | 1.04 | 8.7% |
| large-v3 / cpu | 13.58 | 0.87 | 3.20 | 0.00 | 17.4% |
| large-v3 / vulkan | 5.72 | 2.07 | 0.31 | 1.78 | 17.4% |

Três repetições por par, com pesos já presentes. Evidências: [manifesto](evidence/run53/manifest.json), [CPU](evidence/run53/cpu.json), [Vulkan](evidence/run53/vulkan.json) e [DirectML](evidence/run53/directml.json). Os erros de palavras usam a referência FLEURS normalizada por caixa e pontuação; não medem a qualidade de outras gravações. O ensaio de palavras e o smoke são separados do benchmark.
<!-- RUN53-MEASUREMENTS-END -->

RAM é o maior somatório de working sets da árvore do processo; pode contar
páginas compartilhadas mais de uma vez. VRAM é o máximo observado no contador
Windows `GPU Process Memory / Dedicated Usage`, somado pelos PIDs do ensaio,
amostrado a cada 100 ms. São máximos amostrados, não garantias de consumo máximo
em gravações longas. `null` significa contador indisponível.

O texto PT-BR foi comparado à referência por erro de palavras. Uma amostra curta
confirma funcionamento e permite reproduzir a comparação; não homologa acurácia
em entrevistas longas, sotaques, sobreposição ou áudio ruim. Há erros de
reconhecimento inclusive nos modelos maiores. A recomendação exige revisão humana.

## DirectML: ambiente separado e alcance da conferência

small FP16 executou de fato com `DmlExecutionProvider` e `use_io_binding=True`
na RX 580. A combinação exercitada usa ORT DirectML 1.24.4, transformers 4.57.6,
optimum 2.1.0, optimum-onnx 0.1.0, hub 0.36.2, onnx 1.24.0 e torch 2.16.0.
Essas versões estão fixadas em `requirements-amd.txt`.

```powershell
py -3.12 -m venv .venv-amd
.venv-amd\Scripts\python.exe -m pip install -r requirements-amd.txt
.venv-amd\Scripts\python.exe -m pip install --force-reinstall --no-deps onnxruntime-directml==1.24.4
.venv-amd\Scripts\python.exe -m pip install --no-deps -e .
$env:LAUDA_PYTHON=(Resolve-Path .venv-amd\Scripts\python.exe).Path
npm start
```

O segundo comando de instalação é necessário porque faster-whisper/optimum podem
instalar a distribuição CPU `onnxruntime`, que compartilha o mesmo namespace de
arquivos. Não combine `requirements.txt` com `requirements-amd.txt`; hub 1.x da
stack CPU conflita com transformers 4.x. Isso não exige substituir o ambiente
CPU e não é necessário para Vulkan. Instale os extras de exportação/diarização
que efetivamente usar nesse ambiente separado.

Baixe os pesos CPU e ONNX em Modelos e Downloads **antes** de usar **Medir minha
placa**. O benchmark recusa pesos ausentes; não baixa ao medir. Uma medição
favorável continua necessária para o modo Automático escolher DirectML.

Auditoria dos endereços citados no backlog:

| Repositório | Resultado da consulta | Decisão de integração |
| --- | --- | --- |
| `onnx-community/whisper-small` | encoder + decoder merged FP16 acessíveis | Executado na RX 580 |
| `onnx-community/whisper-medium` | HTTP 401, indisponível sem autenticação | Não anunciado como inexistente; não homologado |
| `onnx-community/whisper-large-v3-turbo` | encoder + decoder merged FP16 acessíveis | Integração anterior preservada; não homologado nesta rodada |
| `onnx-community/whisper-large-v3-ONNX` | encoder + decoder merged FP16 acessíveis | Publicação confirmada; não habilitado sem ensaio DirectML |
| `distil-whisper/distil-large-v3-ONNX` | HTTP 401, indisponível sem autenticação | Não integrado; distil-large-v3 tem foco em inglês |

A existência de INT8/Q4/FP16 em um repositório não comprova que seu grafo funciona
no DirectML/Optimum. A lista `ONNX_MODELS` descreve integrações do aplicativo,
não todos os pesos publicados. Não se expandiu a lista com modelos não testados.

## Limites e diagnóstico

- Vulkan usa janelas de até 30 s e Silero VAD na CPU. Não promete equivalência
  textual ao Whisper contínuo nem conserva contexto entre janelas. `initial_prompt`,
  nomes/contexto de Projeto e idioma passam ao CLI. A execução é serial, sem batch.
- Tempos por palavra usam a opção experimental `--max-len 1 --split-on-word` do
  [CLI oficial](https://github.com/ggml-org/whisper.cpp/tree/v1.9.6/examples/cli).
  Isso pode produzir um segmento por palavra. Não é alinhamento DTW; legendas e
  edição usam esses tempos aproximados. DirectML permanece sem palavras.
- A RX 580 anunciou `fp16: 0` e ausência de matrix cores. O ensaio desliga flash
  attention (`-nfa`); pesos FP16 não significam aritmética FP16 nativa na placa.
- O processo nativo tem prazo de 600 s por janela, saídas limitadas a 8 MiB e
  JSON limitado a 16 MiB. Job Objects e a supervisão do worker encerram a árvore
  ao cancelar/fechar. Falhas são visíveis; a recuperação geral pode tentar CPU e
  registra essa mudança. Uma saída CPU não é aceita como resultado Vulkan.
- Não foram homologadas aqui todas as combinações FP16/Q8/Q4, outras placas
  AMD/Intel, instalador distribuído, nem cargas longas sob pouca VRAM. Os cinco
  pares modelo/quantização efetivamente exercitados estão separados dessas extensões.

O suporte Vulkan do upstream é documentado no
[whisper.cpp](https://github.com/ggml-org/whisper.cpp/tree/v1.9.6#vulkan-gpu-support).
Driver, compilação e modelo precisam ser conferidos juntos; êxito do Ollama
Vulkan não comprova êxito de um motor ASR.

## Verificação da integração

Nesta execução: build, 168 testes Node, suíte Python completa (1203 aprovados,
50 pulos opcionais), 74 regressões direcionadas com pipeline Vulkan real, Ruff,
Mypy Linux/Windows/macOS e integridade de versões/dependências aprovados.
Smokes `--run35`, `--run24` e `--run53` aprovados; este último cobre ativação
na UI, inferência real, três entregas, mídia intacta, pausa/retomada/cancelamento
e catálogo em viewport de 640 px com escala 2. A [evidência do desktop](evidence/run53/desktop-smoke.json)
e a [verificação do catálogo](evidence/run53/desktop-viewport-smoke.json) acompanham
os benchmarks. Isso não substitui homologação do instalador nem ensaio manual
no Narrador/escala física de monitor.
