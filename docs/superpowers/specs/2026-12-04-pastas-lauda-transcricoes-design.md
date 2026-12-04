# Pastas por trabalho em `Lauda-Transcrições` — design

Data: 04-12-2026 · Branch: `saida-em-zip` (local, sem push)

## Intenção

Hoje a saída do Lauda é um monte de zips soltos com o nome técnico do arquivo
(`2026-12-03_09-30-21.zip`) e os vídeos originais ficam espalhados (`~/Vídeos`,
`faltando transcrever/`, `Trancrições/`). O Jan quer abrir uma pasta e achar
cada gravação pelo **assunto**, com tudo junto: o original e a transcrição.

## O que é pedido (decidido com o Jan)

1. Ao transcrever, a saída vai para `Lauda-Transcrições/`, uma pasta **por
   trabalho**, sempre — mesmo quando não há original.
2. Dentro dela: o **arquivo original** e a **transcrição em zip**.
3. Nome da pasta: `<assunto>_<DD-MM-AAAA>`.
   - Assunto: título curto gerado pelo Ollama a partir da transcrição.
   - Data: a de criação do original, no formato **DD-MM-AAAA**.
4. O original é **movido** (não copiado), e só **no final**, depois que tudo
   deu certo. Se a transcrição falhar, nada sai do lugar.
5. Ollama: o Lauda **liga sozinho** se não estiver no ar e desliga ao final se
   foi ele que ligou. Se mesmo assim falhar, a pasta recebe um **nome
   provisório** derivado do nome do arquivo original (o trabalho não se perde).
6. Reorganizar **uma vez** o material antigo no mesmo formato (ver Migração).

## Não-objetivos

- Análise visual do vídeo (URLs, pessoas na call, apps) — projeto seguinte, já
  combinado; fica fora daqui.
- O script `~/.local/bin/organizar-transcricoes` é desconsiderado (não é
  alterado nem chamado; fica obsoleto).
- `~/Vídeos/Capturas de vídeo/*.webm` (nunca transcritos) não são tocados.

## Anti-objetivos (falharia mesmo "funcionando")

- Perder ou sobrescrever um original ou um zip.
- Mover o original antes do zip estar gravado.
- Travar o trabalho porque o Ollama não respondeu.
- Duas gravações diferentes caírem na mesma pasta.

## Abordagens consideradas

- **A — Etapa nova dentro do pipeline (escolhida).** Depois da transcrição (e do
  resumo, se ligado) e antes de gravar os arquivos, o Lauda decide o nome; o zip
  já nasce em `Lauda-Transcrições/<nome>/<nome>.zip`, e o laudo/JSON citam o
  caminho certo. O original é movido como último passo. Um só lugar sabe
  nomear, e a migração reusa as mesmas funções.
- **B — Pós-processamento fora do pipeline** (no app, ao terminar o trabalho).
  Mais isolado, mas o zip e o laudo já teriam sido gravados citando o caminho
  antigo; teria que renomear depois e o laudo ficaria mentindo. Descartada.
- **C — Script externo** (como o `organizar-transcricoes`). Fica de fora do app
  e é exatamente o que o Jan quer aposentar. Descartada.

## Desenho

### Estrutura

```
<pasta de saída>/Lauda-Transcrições/
├── .arquivos/                                  ← arquivos soltos que as abas do app leem (oculto)
├── reuniao-orcamento-obra_03-12-2026/
│   ├── 2026-12-03 09-30-21.mp4                 ← original, movido no fim
│   └── reuniao-orcamento-obra_03-12-2026.zip   ← dentro: pasta reuniao-orcamento-obra_03-12-2026/
└── audio-whatsapp-entrega_26-11-2026/
    └── audio-whatsapp-entrega_26-11-2026.zip   ← sem original: só o zip, mas em pasta
```

- A pasta de saída do app passa a ser `~/Documentos` (preferência do Jan, ajuste
  de configuração, não de código), resultando em `~/Documentos/Lauda-Transcrições`.
- `.arquivos/` sai da raiz da pasta de saída e passa para dentro de
  `Lauda-Transcrições/`. Os nomes dentro dela continuam pelo nome técnico
  (`safe_stem` do original), como hoje.

### Nome da pasta

- **Assunto:** slug do título: minúsculas, sem acento, palavras separadas por
  hífen, até ~50 caracteres (`reuniao-orcamento-obra`). Pedido ao Ollama com um
  prompt próprio e curto ("título de 3 a 6 palavras em português que diga o
  assunto principal", resposta em JSON `{"titulo": "..."}`), usando o começo da
  transcrição (~6000 caracteres) — ou o resumo, se o resumo estiver ligado.
  Modelo: o mesmo escolhido por `pick_model` (com o reserva). qwen3 deve ir com
  raciocínio desligado para ser rápido.
- **Nome provisório:** se o Ollama falhar, o texto for vazio/curto demais, ou o
  título vier vazio → slug do nome do original
  (`2026-12-03-09-30-21`). O laudo registra o motivo em "falhas parciais".
- **Data (DD-MM-AAAA), nesta ordem:**
  1. `creation_time` dos metadados do arquivo (o probe do ffprobe já lê tags);
  2. data no nome do arquivo (`AAAA-MM-DD`, `AAAAMMDD`, como em
     `Gravação_de_tela_20261128_140237`, `WhatsApp_Audio_2026-11-26_at_…`);
  3. data de modificação do arquivo.
- **Colisão:** se `<nome>` já existe e não é este mesmo trabalho, usa `<nome>-2`,
  `-3`, …

### Ollama sob demanda

- Se `/api/tags` não responder: roda `ollama serve` (o binário no PATH,
  `~/.local/bin/ollama`) em segundo plano e espera até ~30 s ficar no ar.
- Ao fim do nome (antes do render), se foi o Lauda que ligou, encerra o
  processo. Se já estava no ar, não mexe.
- Memória de vídeo: RTX 4060 de 8 GB. A etapa roda depois da transcrição; o
  Ollama divide entre GPU e CPU sozinho se faltar VRAM. Não é bloqueio, só
  pode ser mais lento.

### Ordem no fim do pipeline

1. transcrição … resumo (se ligado)
2. **nome** (Ollama ou provisório) e **data** → caminho final da pasta
3. grava os arquivos soltos em `.arquivos/` e o zip direto em
   `Lauda-Transcrições/<nome>/<nome>.zip` (escrita atômica, como já é)
4. **move o original** para `Lauda-Transcrições/<nome>/` — só se o zip foi
   criado. Mesmo disco: `rename`. Disco diferente: copia, confere tamanho,
   apaga o de origem. Se já existir um arquivo com o mesmo nome lá, não
   sobrescreve: não move e registra em "falhas parciais".
5. registra no histórico.

### Opção no app

- Caixa nova **"Mover o original para a pasta do trabalho"**, ligada por padrão,
  guardada nas preferências como as outras. Desligada: o zip vai para a pasta
  do trabalho do mesmo jeito, o original fica onde está.
- CLI: `--mover-original/--nao-mover-original`, mesmo padrão.

## Migração do material antigo (uma vez)

Comando `lauda reorganizar` com modo de teste (padrão: só lista o que faria) e
`--aplicar`. Reusa as funções de nome e data acima.

Entrada: os 16 trabalhos que existem hoje, identificados pelo nome técnico
(stem) a partir de `transcrições LAUDA/.arquivos/`, `Trancrições/*.zip` e
`Trancrições/<stem>/`. Para cada um:

- **Zip:** usa o zip existente, regravado com a pasta interna e o nome novos;
  se só houver a pasta solta (`2026-10-30_10-58-33`), monta o zip a partir dela.
- **Transcrição para o assunto:** `transcript.txt` do zip/pasta.
- **Original:** procura `<stem com espaço>.mp4` (ou outra extensão de mídia) em
  `faltando transcrever/`, `Trancrições/<stem>/` e `~/Vídeos/`. Sem original →
  pasta só com o zip.
- **Arquivos soltos** (`.arquivos/`) vão para `Lauda-Transcrições/.arquivos/`,
  para o app continuar mostrando os trabalhos antigos.
- **Duplicatas** (`.srt`/`.vtt` soltos em `~/Vídeos` e `faltando transcrever/`,
  pastas extraídas em `Trancrições/<stem>/`): vão para a **lixeira**
  (`gio trash`), só depois de conferir que são iguais ao conteúdo do zip.
  Diferente → fica e é listado.
- A pasta `~/Documentos/transcrições LAUDA` vai para a lixeira só se ficar vazia.
- O Jan vê a lista do modo de teste e aprova antes de `--aplicar`.

## Verificação (critérios de sucesso)

- Testes automáticos: nome (slug, provisório, colisão), data (as 3 fontes e
  formato DD-MM-AAAA), ordem segura (original não se move se o zip falhou;
  não sobrescreve), Ollama ausente → nome provisório sem travar, migração em
  pasta temporária com casos com e sem original.
- Suíte existente continua passando (`pytest`), incluindo os testes do zip.
- Teste real: transcrever um arquivo pequeno pelo app e conferir a pasta.
- Migração: modo de teste revisado pelo Jan → `--aplicar` → conferir que os 16
  trabalhos estão em pastas e nenhum original sumiu (soma de tamanhos antes e
  depois).

## Decisões minhas (para o Jan conferir)

- Slug em minúsculas sem acento com hífens; separador `_` antes da data.
- `.arquivos/` dentro de `Lauda-Transcrições/`.
- Título por prompt próprio curto, não pelos "tópicos" do resumo.
- Caixa "Mover o original" ligada por padrão (dá para desligar).
- O laudo continua citando o caminho de origem do arquivo como era no momento
  da transcrição.
- Lixeira em vez de apagar, em toda limpeza.

## Fica para quem implementar

- Onde exatamente encaixar a etapa no `pipeline.py` e nos checkpoints de
  retomada (o nome não precisa de checkpoint: é barato refazer).
- Detalhes do prompt e do limite de caracteres do título.
- Como o app mostra a pasta final (o botão "abrir pasta" deve abrir a pasta do
  trabalho).
