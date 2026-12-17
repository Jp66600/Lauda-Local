# Versões, dependências reproduzíveis e atualização do upstream

Este documento organiza a fonte única de verificação de versão, os arquivos de
travas por stack/hardware e o fluxo seguro para integrar atualizações do
repositório `upstream` (`Jp66600/Lauda-Local`) neste fork (`IaKee/Lauda-Local`).

## 1. Fonte de versão e verificação automática

A versão do aplicativo segue SemVer de pré-lançamento (`MAJOR.MINOR.PATCH[-alpha|beta|rc[.N]]`)
e deve permanecer sincronizada entre todos os pontos de código, interface,
empacotamento e instalador:

| Arquivo | Campo / Formato | Valor atual |
|---|---|---|
| `package.json` | `"version"` (canônica) | `0.22.0-beta` |
| `package-lock.json` | `"version"` e `packages[""].version` | `0.22.0-beta` |
| `src/lauda/__init__.py` | `APP_VERSION` | `0.22.0-beta` |
| `pyproject.toml` | `[project].version` (PEP 440: `-beta` → `b1`) | `0.22.0b1` |
| `packaging/installer.iss` | `#define AppVersion` | `0.22.0-beta` |
| `packaging/installer-electron.iss` | `#define AppVersion` | `0.22.0-beta` |
| `packaging/LEIA-ME.txt` | Cabeçalho `LAUDA LOCAL — versão de teste ...` | `0.22.0-beta` |

Para validar localmente e no CI:

```powershell
python scripts/check_release_integrity.py
python scripts/check_release_integrity.py --check-env --check-dev-env --check-installed
```

O verificador falha imediatamente se qualquer um dos arquivos acima divergir,
se o `pyproject.toml` perder a trava `av<19`, se algum arquivo travado voltar a
usar intervalo aberto (`>=`) ou se o ambiente Python tiver atualizado pacotes
fora da combinação testada.

## 2. Dependências reproduzíveis por stack e hardware

As combinações abaixo seguem a matriz de `docs/CPU-AMD-VALIDATION.md` e mantêm
separadas as camadas validadas das opcionais/pendentes:

| Stack / Hardware | Arquivos | Comando reproduzível | Estado na matriz |
|---|---|---|---|
| **Desktop Electron / React (Node 22)** | `package.json`, `package-lock.json` | `npm ci` | Validada (RUN-01 a RUN-19) |
| **Núcleo Python ASR CPU (Windows/Linux/macOS, Python 3.12)** | `requirements.txt`, `pyproject.toml` | `pip install -r requirements.txt` e `pip install --no-deps -e .` | Validada (RUN-10 a RUN-19, sem 8/16 GB RAM) |
| **Desenvolvimento, testes, lint, tipos e Tkinter** | `requirements-dev.txt` (`-c requirements.txt`) | `pip install -r requirements.txt -r requirements-dev.txt` e `pip install -c requirements.txt -c requirements-dev.txt --no-deps -e .` | Validada (suíte não-Tkinter; Tkinter tem aborto nativo Windows `0x80000003` registrado) |
| **Docs PDF (adicional em CI/local)** | `pyproject.toml` (`[project.optional-dependencies].docs`) | `pip install -c requirements.txt -c requirements-dev.txt -e ".[docs]"` | Validada para `make_*.py` em Python 3.13/ReportLab 5.1.0 |
| **Build portátil / instalador Windows Tkinter (`.venv-build`)** | `packaging/requirements-build.txt` (`-c ../requirements.txt`), `requirements-diarize.txt` | `pip install -r requirements.txt -r packaging\requirements-build.txt`, depois `pip install --index-url https://download.pytorch.org/whl/cpu -c requirements.txt -r requirements-diarize.txt`, depois `pip install --no-deps -e .` e `python scripts/build_release.py --target tkinter` | Gera `release/tkinter/Lauda Local` e `release/installers/` sem apagar `dist/` |
| **Build portátil / instalador Windows Electron (`.venv-build` + Node 22)** | `packaging/lauda-worker.spec`, `packaging/installer-electron.iss`, `scripts/package-electron.mjs` | `python scripts/build_release.py --target backend --skip-installer` e `npm run package:electron` | Separa frontend (`resources/app`), backend (`resources/backend/lauda-worker.exe`) e ffmpeg (`resources/ffmpeg`) em `release/electron/Lauda Local`; instalação em Windows limpo pendente de `.venv-build`/Inno Setup |
| **AMD / Intel DirectML ASR (Windows, stack separada)** | `requirements-amd.txt` | Em venv separado: `pip install -r requirements-amd.txt`, `pip install --force-reinstall --no-deps "onnxruntime-directml>=1.20,<2"`, `pip install --no-deps -e .` | **Não validada em hardware** nesta base (`onnxruntime-directml`/`optimum`/pesos ONNX ausentes em RUN-17) |
| **NVIDIA CUDA 12 (cuBLAS + cuDNN 9)** | `requirements-gpu.txt` (`-c requirements.txt`) | `pip install -c requirements.txt -r requirements-gpu.txt` | Opcional / não homologada neste hardware AMD |
| **Diarização opcional (SpeechBrain / Pyannote)** | `requirements-diarize.txt` (`-c requirements.txt`) | `pip install -c requirements.txt -r requirements-diarize.txt` | Opcional |

### Regras para não atualizar dependências por acidente

1. **Nunca rode `pip install -e ".[...]"` sem `-c requirements.txt`** (e `-c requirements-dev.txt` quando em dev): sem arquivo de constraints, o `pip` consulta `pyproject.toml` e pode atualizar `faster-whisper`, `ctranslate2`, `av`, `huggingface-hub` ou `onnxruntime` para versões não testadas.
2. **Não misture `-r requirements.txt -r requirements-amd.txt` no mesmo comando**: `requirements.txt` fixa `huggingface-hub==1.33.0` e `onnxruntime==1.31.1` (CPU), enquanto `transformers<5` em `requirements-amd.txt` exige `huggingface-hub<1` e `onnxruntime-directml` substitui `onnxruntime` na mesma pasta.
3. **Preserve a trava `av<19` (`av==18.1.1`)**: o `faster-whisper 1.2.1` passa `metadata_errors` para `av.open`/`decode_audio`, argumento removido no PyAV 19 (e a `18.1.0` foi retirada do PyPI). Só remova ou atualize essa trava após validar o `faster-whisper` correspondente em áudio/vídeo real.

## 3. Como atualizar a partir do upstream

Ao trazer commits de `upstream` (`https://github.com/Jp66600/Lauda-Local.git`) para o fork:

1. **Sincronize e inspecione sem mesclar às cegas**:
   ```bash
   git fetch upstream
   git log --oneline HEAD..upstream/main
   git diff --stat HEAD...upstream/main
   ```
2. **Confira os pontos críticos antes de resolver conflitos**:
   - **Versão**: se o upstream avançar a versão (ex.: `0.23.0-beta`), atualize em conjunto `package.json`, `package-lock.json` (`npm install --package-lock-only` se necessário), `src/lauda/__init__.py`, `pyproject.toml` (`0.23.0b1`), `packaging/installer.iss`, `packaging/LEIA-ME.txt` e `CHANGELOG.md`.
   - **Trava PyAV / faster-whisper**: confirme se `faster-whisper` foi atualizado e testado com `av>=19` antes de relaxar `"av>=11,<19"` em `pyproject.toml` ou `av==18.1.1` nos `requirements*.txt`.
   - **Dependências travadas**: atualizações em `requirements.txt`, `requirements-dev.txt`, `packaging/requirements-build.txt` ou `package-lock.json` exigem regenerar os pins apenas após validar a combinação completa (nunca abrir intervalo para `>=` em arquivo de release).
   - **Arquitetura do fork**: preserve a interface principal React/Electron (`electron/`, `src/*.tsx`, `src/lauda/electron_bridge.py`, `desktop_services.py`), o `.github/workflows/ci.yml` com as duas matrizes e `docs/CPU-AMD-VALIDATION.md`.
3. **Valide após integrar**:
   - `python scripts/check_release_integrity.py --check-env --check-dev-env`
   - `npm ci` (quando `package-lock.json` mudar), `npm run build`, `npm test` e `npm run test:desktop`
   - `ruff check src tests scripts`, `mypy src --platform win32`, `--platform linux`, `--platform darwin`
   - `pytest tests --ignore=tests/test_desktop.py` (e a suíte completa no Linux / CI)
   - Se a interface/opções mudarem, regenere os PDFs com `scripts/make_*.py`.
