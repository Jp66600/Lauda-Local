# Como contribuir com o Lauda Local

Obrigado por aparecer. Este é um projeto pequeno e opinativo: um aplicativo que
transforma áudio e vídeo em laudo de texto com processamento local da mídia.
Resumo e título opcionais usam o endpoint Ollama configurado, que recebe texto.

Contribuição não precisa ser código. Relatar um arquivo que transcreveu mal,
mandar o log de um erro ou dizer que uma tela ficou confusa vale tanto quanto um
*pull request*.

---

## Preparar o ambiente

Precisa de **Python 3.12** (3.11 a 3.13 funcionam; 3.14 não — ainda não há
*wheels* do CTranslate2) e do **ffmpeg** no PATH.

```bash
git clone https://github.com/Jp66600/Lauda-Local.git
cd Lauda-Local
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1        # no Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
pip install -c requirements.txt -c requirements-dev.txt --no-deps -e .
# Opcional para regenerar PDFs: pip install -c requirements.txt -c requirements-dev.txt -e ".[docs]"
```

A mídia de teste não vem no repositório (são megabytes de áudio gerado). Crie-a
uma vez:

```bash
python scripts/make_test_media.py
```

Rodar o aplicativo e a suíte:

```bash
npm ci
npm run build
npm start                       # desktop Electron principal
python -m lauda.desktop          # Tkinter de compatibilidade
python -m lauda run entrada.mp4 -o saida
python -m pytest tests -q
```

---

## Antes de abrir um pull request

```bash
python scripts/check_release_integrity.py --check-env --check-dev-env
ruff check src tests scripts
mypy src --platform linux
mypy src --platform win32
mypy src --platform darwin
python -m pytest tests -q
```

Veja também [docs/RELEASE-VERSIONS.md](docs/RELEASE-VERSIONS.md) para a fonte
única de versões, travas reproduzíveis por stack/hardware e o fluxo de
atualização a partir do `upstream`.

Todos precisam passar. É o mesmo que a integração contínua roda.
Para o desktop Electron, rode também `npm run build` e `npm test`.
Rode `npm run test:desktop` para validar a integração real Electron/Python com
perfis e mídia temporários, sem baixar modelos. O comando inclui o build;
preparo, dependências e limites estão em [PORT-ELECTRON.md](docs/PORT-ELECTRON.md#validação).

### Integração contínua

A [CI](.github/workflows/ci.yml) roda em pushes de `main` e `dev_giordano`,
em pull requests e por execução manual. Build/Node, pytest e o teste integrado
Electron/Python cobrem Linux e Windows; Ruff e mypy (Linux, Windows e macOS)
rodam no job de qualidade. O teste integrado tem job independente: uma falha
em pytest não impede seu diagnóstico. Não há publicação de pacotes ou releases.

O check **CI obrigatória** exige sucesso de todos esses jobs, inclusive das
duas plataformas. Falha, cancelamento ou job pulado recusam o check. Após a
primeira execução no GitHub, configure esse nome como check obrigatório nas
regras de proteção de `main` e `dev_giordano`; mantenha a branch atualizada com
a base antes de integrar. O arquivo YAML disponibiliza o check, mas não altera
as regras do repositório. Veja a [documentação de proteção de branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).

Novas execuções do mesmo evento e referência cancelam as anteriores por
`concurrency`, evitando rodadas obsoletas concorrentes. Push e PR são mantidos
separados: o push testa a ponta da branch e o PR testa o merge com a base,
inclusive em PR interno e em fork. Pular o PR só pelo nome da branch poderia
aprovar integração sem testar esse merge. Esse comportamento de checkout está
descrito nos [eventos do GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request).

Para validar uma alteração da CI no GitHub, faça um push solicitado para
`dev_giordano`, confira os sete jobs de validação e **CI obrigatória** e seus
logs. Uma falha proposital em branch temporária com PR deve recusar o check
final; reverta a falha e confirme sua recuperação. Testes locais e lint do YAML
não substituem essa execução remota. O fluxo usa permissões `contents: read`
e não precisa de secrets para validar PRs.

**Por que o mypy roda três vezes.** Ele analisa um sistema operacional de cada
vez: o que está dentro de `if sys.platform == "win32"` ele simplesmente não lê
quando está no Linux, e vice-versa. Como o projeto é escrito no Windows e a
integração contínua checa no Linux, cada metade passaria despercebida na vez da
outra — foi o que aconteceu com o `winreg` da detecção de placa de vídeo, que
passou aqui e quebrou lá.

Daí uma regra de código: **função que usa API de um sistema só começa com a
guarda dela**, não confia em quem a chama.

```python
def _windows_physical_cores() -> int | None:
    if sys.platform != "win32":
        return None
    ...
```

**`ruff format` não é usado**, de propósito: ele reformata as tabelas de dados do
laudo e dos manuais para uma linha por item e as torna ilegíveis. A formatação é
mantida à mão.

Se você mexeu na interface ou nas opções, regenere os manuais — três deles
descrevem a tela passo a passo e ficam errados sozinhos:

```bash
python scripts/make_quickstart.py
python scripts/make_manual.py
python scripts/make_decisions.py
python scripts/make_frontend.py
```

---

## As regras que não se quebram

Vieram do pedido original ou de defeitos já pagos. Quebrar qualquer uma é
regressão, não escolha de estilo. A versão longa está em
[ARCHITECTURE.md](ARCHITECTURE.md).

1. **Mídia processada na máquina.** Sem API paga, upload de mídia ou telemetria.
   O Ollama é opcional e usa loopback por padrão. Um endpoint externo recebe
   texto para resumo/título; seu destino efetivo deve ficar explícito na interface.
2. **O arquivo de mídia nunca é executado** — só lido pelo ffmpeg, sempre por
   lista de argumentos, nunca por shell.
3. **Bloco que falha vira `[INDISPONÍVEL] <bloco>: <motivo>`** no laudo. Nunca
   some em silêncio.
4. **O laudo tem nove seções, nessa ordem.** Conteúdo novo entra dentro de uma
   delas.
5. **Interface, logs, README e TXT em português do Brasil; código em inglês.**
   Nomes de variável, função e classe em inglês; texto que o usuário lê, em
   português.
6. **Nenhuma cor fora de `theme.py`.** É o que faz o modo escuro funcionar
   inteiro.
7. **Nenhum widget retangular do ttk na tela** — `Checkbutton`, `Scrollbar`,
   `Notebook`, `Scale` e `Progressbar` não arredondam. Um teste varre a árvore
   da janela e falha se algum voltar; use os equivalentes de `widgets.py`.
8. **Só a thread da interface toca em widget.** O que vem do trabalho chega pela
   fila e é desenhado em `_drain_queue`.
9. **Um processamento por vez.** A fila é serial de propósito: dois modelos
   carregados disputam a mesma memória e travam a máquina.

---

## Estilo de código e de commit

- Comentário explica **por que**, não o que a linha faz. Se o comentário só
  reescreve o código, ele some.
- Teste novo acompanha comportamento novo — e o nome do teste diz o que se
  espera, em português (`test_gpu_em_zero_manda_para_a_cpu`).
- Mensagem de commit no imperativo e em português: `corrige a cobertura quando
  o VAD descarta o fim do arquivo`.
- Pull request pequeno passa; pull request que mistura refatoração com recurso
  novo trava.

---

## Onde começar

- **`ARCHITECTURE.md`** — o mapa: onde fica cada coisa e como um trabalho corre
  do começo ao fim. Leia antes de propor mudança grande.
- **`docs/Lauda-Local-Front-End.pdf`** — a interface nativa Tkinter por dentro.
  A alternativa React/Electron deste fork está descrita no README; valide-a
  também com `npm ci`, `npm run build` e `npm test`.
- **`docs/Lauda-Local-Decisoes-Tecnicas.pdf`** — o porquê de cada escolha, incluindo
  as que foram recusadas e por quê.

Issues marcadas com `bom primeiro item` são as de escopo pequeno e contido.

---

## Relatar um problema de transcrição

O que mais ajuda, nesta ordem:

1. O **laudo** (`*.report.txt`) — ele traz modelo, device, cobertura e avisos.
2. Os **logs**, em `~/.lauda/logs/` (`lauda.log` e `lauda-worker.log`).
3. O **diagnóstico da máquina** (página Desempenho → aba Diagnóstico).
4. O arquivo de mídia, **se você puder compartilhá-lo**. Se não puder, diga
   apenas a duração, o idioma e se tem música ou ruído de fundo — já ajuda.

Não mande nada que você não queira público: uma issue é aberta ao mundo.
