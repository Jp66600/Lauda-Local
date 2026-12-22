# Segurança

## Como relatar uma falha

**Não abra uma issue pública.** Use o
[Security Advisory privado](https://github.com/Jp66600/Lauda-Local/security/advisories/new)
do GitHub — só o mantenedor enxerga.

Diga o que você conseguiu fazer, com que arquivo ou entrada, e em qual versão
(ela aparece no alto de qualquer laudo, na linha `Aplicação`). Resposta em até
uma semana; este é um projeto pequeno, feito nas horas vagas.

## Versões

Só a última versão recebe correção. O projeto está em beta.

| Versão | Suportada |
|---|---|
| 0.9.x-beta | sim |
| anteriores | não |

## O modelo de ameaça

O aplicativo roda com os privilégios do usuário, na máquina dele, sobre arquivos
que ele mesmo escolheu. O que o projeto **garante**:

- **A mídia é processada na máquina.** Não há upload de áudio/vídeo, telemetria
  ou API paga. Modelos podem ser baixados do Hugging Face ou pelo Ollama;
  processamento offline requer os pesos previamente instalados.
- **O arquivo de mídia nunca é executado.** Ele é lido pelo ffmpeg, sempre
  invocado por lista de argumentos, nunca por shell — não há interpolação de
  nome de arquivo em linha de comando.
- **O `.data.json` e o laudo não carregam segredo.** O `HF_TOKEN` é removido
  antes de o trabalho atravessar para o processo filho, porque esse dicionário
  vira arquivo temporário em disco.
- **Resumo e título enviam texto ao endpoint Ollama configurado.** O padrão é
  `http://127.0.0.1:11434`; `OLLAMA_HOST` ou a opção salva podem indicar outro
  computador. Novo trabalho e Configurações mostram o destino e distinguem
  loopback de servidor externo. A URL aceita HTTP/HTTPS sem credenciais, query
  ou fragmento. A consulta de diagnóstico não inicia downloads ou serviços.

O que o projeto **não** protege:

- Da sua própria máquina. Se ela estiver comprometida, o laudo em disco também
  está.
- Dos modelos que você baixa. Eles vêm do Hugging Face; o projeto não os audita.
- Do conteúdo do que você processa. O laudo tem a transcrição inteira em texto
  puro — trate a pasta de saída com o mesmo cuidado que trataria o vídeo.

Detalhamento completo na seção 7 de `docs/Lauda-Local-Decisoes-Tecnicas.pdf`.

## Fora de escopo

- O instalador não tem assinatura digital (custa centenas de dólares por ano).
  O SmartScreen do Windows vai avisar, e isso é esperado.
- Ataques que exigem acesso físico ou conta de administrador na máquina.
