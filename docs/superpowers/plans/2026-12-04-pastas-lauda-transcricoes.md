# Pastas por trabalho em Lauda-Transcrições — Plano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cada trabalho termina em `<saída>/Lauda-Transcrições/<assunto>_<DD-MM-AAAA>/` com o zip e o original movido; e o material antigo é reorganizado uma vez no mesmo formato.

**Architecture:** Módulo novo `organize.py` (nome, data, colisão, mover com segurança) usado pelo pipeline depois do resumo e antes do render; `summarize.py` ganha Ollama sob demanda e título curto; `OutputPaths` ganha `job_dir`/`job_name` para o zip nascer na pasta final. `reorganize.py` reusa as mesmas funções para a migração.

**Tech Stack:** Python 3.12, pytest, typer, Tkinter, ffmpeg, Ollama HTTP (urllib).

**Spec:** `docs/superpowers/specs/2026-12-04-pastas-lauda-transcricoes-design.md`

## Global Constraints

- Pasta raiz: `JOB_ROOT_DIRNAME = "Lauda-Transcrições"`; arquivos soltos em `Lauda-Transcrições/.arquivos/`.
- Nome: `<slug>_<DD-MM-AAAA>`; slug minúsculo, sem acento, hífens, ≤ 50 caracteres.
- Data: `creation_time` dos metadados → data no nome do arquivo → mtime.
- Colisão: `-2`, `-3`, …
- Original movido só depois do zip criado; nunca sobrescreve.
- Biblioteca (`JobOptions`) com `auto_title=False` e `move_original=False` por padrão (testes e uso programático não chamam Ollama nem movem fixtures); app e CLI ligam os dois.
- Limpeza da migração: lixeira (`gio trash`), nunca `rm`.
- Textos de interface em português do Brasil, como o resto do projeto.

## Review Focus

- Ollama ausente/lento/sem modelo → trabalho conclui com nome provisório, sem travar (teste na Task 2 e 4).
- Re-transcrever um arquivo que já está dentro de `Lauda-Transcrições/<nome>/` → reusa a própria pasta, não cria `-2` nem move para si mesmo (Task 1).
- Mesmo nome de arquivo já existe na pasta destino → não sobrescreve, registra falha parcial (Task 1).
- Transcrição vazia (vídeo mudo, 46 bytes de .srt) → nome provisório (Task 4).
- Nomes com acento/emoji/barra no título do modelo → slug seguro (Task 1).

---

### Task 1: `organize.py` — nome, data, pasta e mover

**Files:**
- Create: `src/lauda/organize.py`
- Test: `tests/test_organize.py`

**Interfaces:**
- Produces:
  - `JOB_ROOT_DIRNAME: str = "Lauda-Transcrições"`
  - `slugify_title(text: str, max_len: int = 50) -> str` (vazio se nada sobra)
  - `fallback_title(source: Path) -> str` → slug do stem (`"2026-12-03 09-30-21"` → `"2026-12-03-09-30-21"`)
  - `job_date(source: Path, tags: dict[str, str] | None = None) -> date`
  - `format_date(d: date) -> str` → `"03-12-2026"`
  - `job_folder_name(title: str | None, source: Path, tags: dict[str, str] | None) -> str`
  - `resolve_job_dir(root: Path, name: str, source: Path) -> Path` (se `source.parent.parent == root`, devolve `source.parent`; senão primeiro livre entre `name`, `name-2`, …)
  - `move_into(source: Path, job_dir: Path) -> Path` (levanta `FileExistsError` se o alvo existe; mesmo disco `rename`, senão copy2 + conferência de tamanho + unlink; no-op se já está lá)

- [ ] **Step 1: Testes**
  - `slugify_title("Reunião: Orçamento da Obra!") == "reuniao-orcamento-da-obra"`; `"🙂/ "` → `""`; texto de 80 chars ≤ 50 sem hífen no fim.
  - `job_date` com `tags={"creation_time": "2026-12-03T12:30:21.000000Z"}` → `date(2026,12,3)`; arquivo `2026-11-25 14-00-21.mp4` sem tags → `date(2026,11,25)`; `Gravação_de_tela_20261128_140237.webm` → `date(2026,11,28)`; `WhatsApp_Audio_2026-11-26_at_10.08.17.ogg` → `date(2026,11,26)`; `x.mp4` → data do mtime (usar `os.utime`).
  - `job_folder_name("Orçamento obra", Path("2026-12-03 09-30-21.mp4"), None) == "orcamento-obra_03-12-2026"`; título `None` ou `""` → `"2026-12-03-09-30-21_03-12-2026"`.
  - `resolve_job_dir`: livre → `root/name`; existente → `root/name-2`; source em `root/name/v.mp4` → `root/name`.
  - `move_into`: move e devolve o novo caminho; alvo existente → `FileExistsError` e origem intacta; já dentro → devolve o mesmo caminho.
- [ ] **Step 2:** `pytest tests/test_organize.py -q` → FAIL (módulo ausente).
- [ ] **Step 3:** Implementar. Regex de data no nome: `(\d{4})[-_]?(\d{2})[-_]?(\d{2})` com validação via `date(...)`. `creation_time` com `datetime.fromisoformat` após trocar `Z` por `+00:00`, convertido para hora local.
- [ ] **Step 4:** `pytest tests/test_organize.py -q` → PASS.
- [ ] **Step 5:** Commit `organize: nome, data e pasta de cada trabalho`.

### Task 2: Ollama sob demanda e título curto

**Files:**
- Modify: `src/lauda/summarize.py`
- Test: `tests/test_summarize.py`

**Interfaces:**
- Produces:
  - `ensure_ollama(options: JobOptions, wait: float = 30.0) -> tuple[bool, subprocess.Popen | None]` — `(True, None)` se já no ar; `(True, proc)` se ligou `ollama serve`; `(False, None)` se não conseguiu (binário ausente ou não subiu no prazo).
  - `stop_ollama(proc: subprocess.Popen | None) -> None` — termina só o que foi ligado (terminate, wait 10 s, kill).
  - `suggest_title(text: str, options: JobOptions) -> tuple[str | None, str]` — `(título, "ok")` ou `(None, motivo)`; nunca levanta. Usa `ensure_ollama`, `list_models` + `pick_model`, `_chat(..., think=False)` com prompt que pede `{"titulo": "..."}` de 3 a 6 palavras sobre os primeiros 6000 caracteres; texto com < 20 palavras → `(None, "transcrição curta demais")`. Para o Ollama ao final se foi ele que ligou.
- `_chat` ganha `think: bool | None = None` (só entra no corpo quando não é None).

- [ ] **Step 1: Testes** (monkeypatch em `list_models`, `_chat`, `subprocess.Popen`, `shutil.which`):
  - modelo responde `{"titulo": "Orçamento da obra"}` → `("Orçamento da obra", "ok")`.
  - `ensure_ollama` sem binário (`which` → None) e servidor fora → `suggest_title` devolve `(None, motivo)` com "Ollama" no motivo.
  - `_chat` levanta `URLError` → `(None, …)`.
  - texto de 5 palavras → `(None, …)` sem chamar `_chat`.
  - `ensure_ollama` quando `list_models` já responde → `(True, None)` e Popen não é chamado.
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `pytest tests/test_summarize.py -q` → PASS.
- [ ] **Step 5:** Commit `resumo: liga o Ollama quando precisa e sugere o titulo da pasta`.

### Task 3: zip na pasta do trabalho

**Files:**
- Modify: `src/lauda/config.py` (`OutputPaths`), `src/lauda/archive.py`
- Test: `tests/test_archive.py`

**Interfaces:**
- `OutputPaths` ganha `job_dir: Path | None = None`, `job_name: str | None = None`. `archive` → `job_dir / f"{job_name}.zip"` quando `job_dir` existe, senão o comportamento atual.
- `write_archive` usa `paths.job_name or paths.stem` como pasta interna e cria `archive.parent` se faltar.
- `locate_job(work_dir: Path, stem: str) -> OutputPaths` em `archive.py`: lê `<stem>.data.json` → `outputs["zip"]`; se aponta para um zip, devolve `OutputPaths` com `job_dir`/`job_name` dele; senão o legado.

- [ ] **Step 1: Testes:** com `job_dir=tmp/"Lauda-Transcrições"/"x_03-12-2026"`, `job_name="x_03-12-2026"` o zip fica lá e os nomes internos começam com `x_03-12-2026/`; `locate_job` com data.json apontando o zip devolve esse `job_dir`; sem data.json devolve o legado. Testes existentes continuam.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** `pytest tests/test_archive.py -q` PASS.
- [ ] **Step 5:** Commit `zip nasce na pasta do trabalho`.

### Task 4: pipeline

**Files:**
- Modify: `src/lauda/config.py` (`JobOptions.auto_title: bool = False`, `JobOptions.move_original: bool = False`), `src/lauda/pipeline.py`
- Test: `tests/test_archive.py` (testes de pipeline com `ffmpeg_required`)

**Interfaces:**
- Consumes: Task 1, 2, 3.
- Pipeline: `paths.base_dir = output_dir / JOB_ROOT_DIRNAME / WORK_DIRNAME`. Depois do resumo: título (`suggest_title` se `auto_title`, senão None; motivo ≠ "ok" e auto_title → falha parcial "Nome da pasta: …"), `name = job_folder_name(...)`, `job_dir = resolve_job_dir(root, name, input_path)`, `paths = replace(paths, job_dir=..., job_name=job_dir.name)`. Depois do zip criado e se `move_original`: `move_into`; sucesso → `outputs["original"] = str(novo)`; erro → falha parcial "Original: não foi movido (…)".

- [ ] **Step 1: Testes** (com `tone_wav` copiado para `tmp_path`):
  - sem auto_title → zip em `out/Lauda-Transcrições/tone_<data>/tone_<data>.zip`, original no lugar.
  - `move_original=True` → original dentro da pasta, `outputs["original"]` aponta para ele.
  - monkeypatch `pipeline.suggest_title` → `("Teste de tom", "ok")` com `auto_title=True` → pasta `teste-de-tom_<data>`.
  - `auto_title=True` com `suggest_title` → `(None, "Ollama fora")` → nome provisório e falha parcial contendo "Nome da pasta".
  - arquivo com o mesmo nome já na pasta destino → original fica, falha parcial "Original".
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** `pytest -q` inteiro PASS.
- [ ] **Step 5:** Commit `pipeline: cada trabalho na sua pasta em Lauda-Transcricoes`.

### Task 5: app e CLI

**Files:**
- Modify: `src/lauda/desktop.py`, `src/lauda/pages.py`, `src/lauda/cli.py`
- Test: `tests/test_desktop.py`

- Desktop: `var_move_original = BooleanVar(True)`, interruptor "Mover o original para a pasta do trabalho" na lista de opções, salvo nas prefs (`"move_original"`, incluído em `interruptores`); `_options_snapshot` inclui `"auto_title": True`, `"move_original": var_move_original.get()`.
- Pós-trabalho: se `outputs` tem `"original"`, não copia legenda ao lado (a legenda está no zip); "abrir pasta" abre `Path(outputs["zip"]).parent` quando houver.
- `pages._folders`: `[pasta/JOB_ROOT_DIRNAME/WORK_DIRNAME, pasta/WORK_DIRNAME, pasta]`; `_visible_path` e a regravação do zip usam `locate_job` quando o pai é `WORK_DIRNAME`.
- CLI `run`: `--mover-original/--nao-mover-original` (padrão ligado) e `--titulo-auto/--sem-titulo-auto` (padrão ligado).

- [ ] **Step 1: Testes:** `_folders` inclui a pasta nova; `_visible_path` com data.json apontando zip novo devolve esse zip; snapshot tem `auto_title` e `move_original`.
- [ ] **Step 2–4:** FAIL → implementar → `pytest -q` PASS; `ruff`/`mypy` se o projeto rodar (ver `pyproject.toml`).
- [ ] **Step 5:** Commit `app e CLI: mover o original e nome por assunto`.

### Task 6: `lauda reorganizar`

**Files:**
- Create: `src/lauda/reorganize.py`
- Modify: `src/lauda/cli.py`
- Test: `tests/test_reorganize.py`

**Interfaces:**
- `@dataclass Move(kind: str, source: Path, target: Path)` — kind ∈ `"zip"`, `"original"`, `"solto"`, `"lixeira"`, `"mantido"`.
- `plan(old_root: Path, media_dirs: list[Path], new_root: Path, title_for: Callable[[str], str | None]) -> list[Move]` — descobre stems por `old_root/.arquivos/*.data.json|report.txt`, `old_root/**/<stem>.zip`, `old_root/**/<stem>/`; transcrição de `.arquivos/<stem>.transcript.txt`, ou do zip, ou da pasta; original por `<stem com _ entre data e hora trocado por espaço>` ou `<stem>` com extensão de mídia em `media_dirs`; data por `job_date` do original ou do stem.
- `apply(moves: list[Move]) -> list[str]` — executa (zip regravado com pasta interna nova via `zipfile`, originais com `move_into`, soltos para `new_root/.arquivos`, duplicatas idênticas para lixeira com `gio trash`, diferentes viram `"mantido"`); devolve relatório.
- CLI `reorganizar --de DIR --midia DIR... --para DIR [--aplicar]`; sem `--aplicar` só imprime o plano. Título via `suggest_title` (um Ollama ligado para o lote todo).

- [ ] **Step 1: Testes** em `tmp_path`: trabalho com zip + original em `faltando transcrever` → pasta nova com zip renomeado (pasta interna nova) e original; trabalho só com zip → pasta só com zip; `.srt` solto idêntico → `lixeira`; `.srt` diferente → `mantido`; `plan` não toca no disco.
- [ ] **Step 2–4:** FAIL → implementar (lixeira via função injetável para o teste) → PASS.
- [ ] **Step 5:** Commit `reorganizar: migra trabalhos antigos para Lauda-Transcricoes`.

### Task 7: verificação real e migração

- [ ] `pytest -q` inteiro PASS.
- [ ] Transcrever um áudio curto real pelo CLI com saída em pasta temporária e conferir pasta/nome/original movido.
- [ ] `lauda reorganizar` em modo de teste sobre `~/Documentos/transcrições LAUDA` + `~/Vídeos` → mostrar a lista ao Jan; **só aplicar com aprovação**.
- [ ] Ajustar a pasta de saída do app para `~/Documentos` (preferência em `~/.lauda`).
