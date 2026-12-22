"""Configuração de um job: o que entra, o que sai, quais etapas rodam."""

from __future__ import annotations

import math
import os
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlparse

from .cues import DEFAULT_DENSITY
from .limits import ResourceLimits

#: Niveis de raciocinio aceitos para o resumo via Ollama (campo `think`).
THINK_CHOICES: tuple[str, ...] = ("off", "low", "medium", "high", "max")

#: Estilos/focos suportados para o resumo local via Ollama (GI-43).
SUMMARY_STYLE_CHOICES: tuple[str, ...] = ("executivo", "ata", "aula")

MODEL_CHOICES: tuple[str, ...] = (
    "tiny",
    "base",
    "small",
    "medium",
    "large-v3",
    "large-v3-turbo",
    "distil-large-v3",
)

DEVICE_CHOICES: tuple[str, ...] = ("auto", "cpu", "cuda", "vulkan")

DIARIZE_BACKEND_CHOICES: tuple[str, ...] = ("auto", "pyannote", "ecapa")

COMPUTE_TYPE_CHOICES: tuple[str, ...] = (
    "auto",
    "int8",
    "int8_float16",
    "int8_float32",
    "float16",
    "float32",
)

#: Idiomas com lista de stopwords embarcada (para o bloco de palavras frequentes).
SUPPORTED_STOPWORD_LANGS: tuple[str, ...] = ("pt", "en", "es")

#: Extensões conhecidas. Não é uma lista branca rígida: qualquer coisa que o
#: ffmpeg abrir é aceita; isto serve apenas para avisos e para a UI.
AUDIO_EXTENSIONS = {".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg", ".opus", ".wma", ".aiff"}
VIDEO_EXTENSIONS = {".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v", ".mpg", ".mpeg", ".wmv", ".ts"}

#: Áudio normalizado para STT (Whisper trabalha nativamente neste formato).
TARGET_SAMPLE_RATE = 16000
TARGET_CHANNELS = 1

ENV_PREFIX = "LAUDA_"

#: Prefixos dos nomes anteriores (Vellum e MediaIntel Local), do mais recente
#: para o mais antigo. Continuam sendo lidos para não invalidar o `.env` de
#: quem já tinha um.
LEGACY_ENV_PREFIXES = ("VELLUM_", "MEDIAINTEL_")


def _env(name: str, default: str) -> str:
    for prefixo in (ENV_PREFIX, *LEGACY_ENV_PREFIXES):
        valor = os.environ.get(prefixo + name)
        if valor is not None:
            return valor
    return default


@dataclass
class JobOptions:
    """Tudo que a CLI/UI pode controlar em um processamento."""

    input_path: Path
    output_dir: Path

    # STT
    model: str = "small"
    language: str = "auto"           # "auto" ou código ISO (pt, en, es, ...)
    device: str = "auto"             # auto | cpu | cuda
    compute_type: str = "auto"
    beam_size: int = 5
    temperature: float = 0.0
    initial_prompt: str | None = None
    cpu_threads: int = 0             # 0 = derivado de `limits`
    batch_size: int = 0              # 0 = sequencial; >0 liga a inferência em lote
    limits: ResourceLimits = field(default_factory=ResourceLimits)
    condition_on_previous_text: bool = False  # False reduz alucinação em cadeia

    # Etapas opcionais
    vad: bool = True
    word_timestamps: bool = False
    diarize: bool = False
    visual: bool = False
    summarize: bool = False
    summary_style: str = "executivo"
    #: Cópia do template do usuário; quando presente, substitui o estilo embutido.
    summary_template: dict | None = None
    #: Traduz as legendas depois da transcrição: {"language", "mode"}.
    subtitle_translation: dict | None = None
    #: Tarefa `translate` do Whisper: a transcrição já sai em inglês.
    asr_translate: bool = False
    #: Nome da pasta do trabalho pelo assunto (Ollama). Desligado na biblioteca
    #: e nos testes; o app e a CLI ligam.
    auto_title: bool = False
    #: Nomeia os arquivos finais visíveis com título curto por IA (< 15 palavras).
    ai_file_naming: bool = False
    #: Empacota também um .zip ao lado dos arquivos visíveis (opcional).
    create_zip: bool = False
    #: Leva o original para a pasta do trabalho depois das saídas prontas.
    move_original: bool = False

    # Diarização
    diarize_backend: str = "auto"     # auto | pyannote | ecapa
    num_speakers: int | None = None   # dica esperada (ou forçada com force_num_speakers)
    min_speakers: int | None = None
    max_speakers: int | None = None
    force_num_speakers: bool = False  # opt-in para forçar contagem/faixa mesmo com divergência
    speaker_threshold: float = 0.30   # distância de cosseno (backend ecapa)

    # Saídas
    write_txt: bool = True
    write_transcript: bool = True
    write_json: bool = True
    #: A legenda sai por padrão. Ela é o [BLOCO B] do laudo — os mesmos tempos,
    #: o mesmo falante, o mesmo texto — só que num arquivo que o player entende.
    #: Tudo de que precisa já está na memória quando se chega aqui, então
    #: escrevê-la custa milissegundos e algumas dezenas de KB. Deixá-la
    #: desligada por padrão só produzia a pergunta "cadê a legenda?".
    write_srt: bool = True
    #: O .vtt é o mesmo conteúdo noutro invólucro, para vídeo em página web.
    #: Quem precisa dele sabe que precisa; por isso continua sendo escolha.
    write_vtt: bool = False
    #: Tamanho das legendas: "curta", "equilibrada" ou "longa" (ver cues.py).
    subtitle_density: str = DEFAULT_DENSITY
    #: Plano de 1 a N entregas (ver outputs.py). None = derivado dos `write_*`;
    #: com plano, os `write_*` passam a espelhá-lo.
    output_plan: list[dict] | None = None
    #: Estilo de legendas gravadas em vídeo (RUN-33 / GI-37).
    video_style: dict | None = None
    #: Com `postprocess_from`: regrava só as entregas do plano que faltaram.
    retry_outputs: bool = False
    #: Com `postprocess_from`: regrava somente o vídeo legendado sem refazer ASR/texto.
    retry_video: bool = False

    # Diversos
    top_words: int = 25
    keep_temp: bool = False
    models_dir: Path = field(default_factory=lambda: Path(_env("MODELS_DIR", "./models")))
    hf_token: str | None = None
    thumbnail_interval: float = 30.0
    scene_threshold: float = 0.35
    ollama_host: str = field(default_factory=lambda: os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434"))
    ollama_model: str = field(default_factory=lambda: os.environ.get("OLLAMA_MODEL", "qwen3:14b"))
    #: Usado quando o modelo pedido nao esta baixado. O 8B cabe em placas de
    #: 8 GB e resume bem; o 14B e melhor, mas sao ~9 GB de download.
    ollama_fallback_model: str = field(
        default_factory=lambda: os.environ.get("OLLAMA_FALLBACK_MODEL", "qwen3:8b")
    )
    #: Modelo leve/texto dedicado (opcional) para mapeamento temático (GI-48).
    ollama_topic_model: str = field(
        default_factory=lambda: os.environ.get("OLLAMA_TOPIC_MODEL", "")
    )
    #: Raciocinio do modelo no resumo: off (padrao, mais rapido), max
    #: (o maximo que o modelo aceita) ou low/medium/high (modelos com niveis,
    #: como o gpt-oss). Pensar deixa o resumo bem mais lento.
    ollama_think: str = field(default_factory=lambda: os.environ.get("OLLAMA_THINK", "off"))

    processing_profile: str = "auto"  # auto | cpu_only (ASR and Ollama)
    ollama_device: str = "auto"       # independent from ASR limits
    ollama_num_ctx: int = 0          # 0 preserves legacy server/model default
    ollama_timeout: int = 0          # 0 uses reasoning-dependent budget
    ollama_title_timeout: int = 120
    ollama_retries: int = 0          # bounded and explicitly selected
    ollama_allow_fallback: bool = True
    ollama_autostart: bool = True
    ollama_unload: bool = True
    postprocess_from: str = ""       # existing .data.json; never moves original
    asr_chunk_seconds: int = 0       # opt-in fixed windows for incremental resume
    asr_second_pass: bool = False
    asr_review_model: str = ""       # empty reuses the requested model
    asr_review_logprob: float = -1.0
    asr_review_no_speech: float = 0.6
    asr_review_compression: float = 2.4
    meeting_preset: dict | None = None
    speaker_hints: list[str] | None = None
    project_snapshot: dict | None = None

    @property
    def effective_initial_prompt(self) -> str | None:
        from .projects import build_initial_prompt

        return build_initial_prompt(
            self.initial_prompt,
            self.speaker_hints,
            self.meeting_preset,
            self.project_snapshot,
        )

    def __post_init__(self) -> None:
        if self.speaker_hints is not None:
            if not isinstance(self.speaker_hints, list) or len(self.speaker_hints) > 128:
                raise ValueError("speaker_hints precisa ser uma lista com até 128 nomes.")
            cleaned_hints: list[str] = []
            seen_hints: set[str] = set()
            for raw_hint in self.speaker_hints:
                if type(raw_hint) is not str or "\0" in raw_hint or "\r" in raw_hint or "\n" in raw_hint:
                    raise ValueError("Nome inválido em speaker_hints.")
                name = raw_hint.strip()
                if len(name) > 128:
                    raise ValueError("Nome em speaker_hints excede 128 caracteres.")
                if name and name.casefold() not in seen_hints:
                    seen_hints.add(name.casefold())
                    cleaned_hints.append(name)
            self.speaker_hints = cleaned_hints or None
        if self.meeting_preset is not None:
            from .voice_profiles import validate_snapshot

            self.meeting_preset = validate_snapshot(self.meeting_preset)
        if self.project_snapshot is not None:
            from .projects import validate_snapshot as validate_project_snapshot

            self.project_snapshot = validate_project_snapshot(self.project_snapshot)
        if self.summary_template is not None:
            from .summary_templates import validate_template

            self.summary_template = validate_template(self.summary_template)
        if self.subtitle_translation is not None:
            from .translate import validate_request

            self.subtitle_translation = validate_request(self.subtitle_translation)
        if self.video_style is not None:
            from .video_subtitle import normalize_video_style

            self.video_style = normalize_video_style(self.video_style)
        for attr in ("input_path", "output_dir", "models_dir"):
            raw = getattr(self, attr)
            if not isinstance(raw, (str, Path)) or "\0" in str(raw) or not str(raw).strip():
                raise ValueError(f"Caminho inválido: {attr}")
        if type(self.postprocess_from) is not str or "\0" in self.postprocess_from:
            raise ValueError("Caminho inválido: postprocess_from")
        self.input_path = Path(self.input_path).expanduser().resolve()
        self.output_dir = Path(self.output_dir).expanduser().resolve()
        self.models_dir = Path(self.models_dir).expanduser().resolve()
        for name in ("ollama_model", "ollama_fallback_model", "ollama_topic_model"):
            value = getattr(self, name)
            if type(value) is not str or len(value) > 256 or any(c.isspace() or ord(c) < 32 for c in value) or (name == "ollama_model" and not value):
                raise ValueError(f"Modelo Ollama inválido: {name}")
        if type(self.ollama_think) is not str:
            raise ValueError("Raciocínio Ollama precisa ser texto")
        self.ollama_think = (self.ollama_think or "off").strip().lower()
        if self.ollama_think not in THINK_CHOICES:
            raise ValueError(
                f"Raciocinio desconhecido: {self.ollama_think!r}. "
                f"Use um destes: {', '.join(THINK_CHOICES)}."
            )
        if type(self.summary_style) is not str or self.summary_style not in SUMMARY_STYLE_CHOICES:
            raise ValueError(
                f"Estilo de resumo inválido: {self.summary_style!r}. "
                f"Use um destes: {', '.join(SUMMARY_STYLE_CHOICES)}."
            )
        if self.processing_profile not in ("auto", "cpu_only") or self.ollama_device not in ("auto", "cpu"):
            raise ValueError("Perfil/dispositivo Ollama inválido")
        if self.subtitle_density not in ("curta", "equilibrada", "longa"):
            raise ValueError(f"Densidade de legenda inválida: {self.subtitle_density!r}")
        from .outputs import flags_from_plan, normalize_plan, plan_from_flags

        legacy = ("write_txt", "write_transcript", "write_json", "write_srt", "write_vtt")
        for name in legacy:
            if type(getattr(self, name)) is not bool:
                raise ValueError(f"Booleano inválido: {name}")
        if self.output_plan is None:
            # Migração: o plano nasce dos campos antigos. Vazio só é recusado
            # ao processar (`ensure_processable`), para não quebrar leitura.
            self.output_plan = plan_from_flags(
                {name: getattr(self, name) for name in legacy},
                default_density=self.subtitle_density,
            )
        else:
            self.output_plan = normalize_plan(self.output_plan, default_density=self.subtitle_density)
            for name, value in flags_from_plan(self.output_plan).items():
                setattr(self, name, value)
        for name, low, high in (
            ("beam_size", 1, 20),
            ("ollama_num_ctx", 0, 131072),
            ("ollama_timeout", 0, 14400),
            ("ollama_title_timeout", 1, 1800),
            ("ollama_retries", 0, 2),
            ("cpu_threads", 0, 1024),
            ("asr_chunk_seconds", 0, 300),
        ):
            value = getattr(self, name)
            if type(value) is not int or not low <= value <= high:
                raise ValueError(f"{name} precisa estar entre {low} e {high}")
        if type(self.batch_size) is not int or not 0 <= self.batch_size <= 32:
            raise ValueError("--batch-size precisa estar entre 0 (desligado) e 32.")
        for name, low_f, high_f in (
            ("temperature", 0.0, 2.0), ("speaker_threshold", 0.0, 1.0),
            ("asr_review_logprob", -10.0, 0.0), ("asr_review_no_speech", 0.0, 1.0),
            ("asr_review_compression", 1.0, 10.0),
        ):
            value = getattr(self, name)
            if type(value) not in (int, float) or not math.isfinite(value) or not low_f <= value <= high_f:
                raise ValueError(f"{name} precisa estar entre {low_f} e {high_f}")
        if 0 < self.ollama_num_ctx < 512:
            raise ValueError("Contexto mínimo: 512 tokens")
        if 0 < self.asr_chunk_seconds < 30:
            raise ValueError("Janela ASR mínima: 30 segundos")
        for name in (
            "diarize", "force_num_speakers", "visual", "summarize", "auto_title",
            "ai_file_naming", "create_zip", "move_original",
            "vad", "word_timestamps", "write_txt", "write_transcript",
            "write_json", "write_srt", "write_vtt", "condition_on_previous_text",
            "ollama_allow_fallback", "ollama_unload", "ollama_autostart",
            "asr_second_pass", "retry_outputs", "retry_video", "asr_translate",
        ):
            if type(getattr(self, name)) is not bool:
                raise ValueError(f"Booleano inválido: {name}")
        # Aceita caminho local para um modelo CTranslate2 já convertido.
        if self.model not in MODEL_CHOICES and not Path(self.model).exists():
            raise ValueError(
                    f"Modelo desconhecido: {self.model!r}. "
                    f"Use um de {', '.join(MODEL_CHOICES)} ou um caminho local."
                )
        if type(self.asr_review_model) is not str or (
            self.asr_review_model and self.asr_review_model not in MODEL_CHOICES
            and not Path(self.asr_review_model).is_dir()
        ):
            raise ValueError("Modelo da segunda passada inválido")
        if self.device not in DEVICE_CHOICES:
            raise ValueError(f"Device inválido: {self.device!r}. Use: {', '.join(DEVICE_CHOICES)}")
        if self.compute_type not in COMPUTE_TYPE_CHOICES:
            raise ValueError(
                f"compute_type inválido: {self.compute_type!r}. "
                f"Use: {', '.join(COMPUTE_TYPE_CHOICES)}"
            )
        if self.diarize_backend not in DIARIZE_BACKEND_CHOICES:
            raise ValueError(
                f"Backend de diarização inválido: {self.diarize_backend!r}. "
                f"Use: {', '.join(DIARIZE_BACKEND_CHOICES)}"
            )
        for speaker_field in ("num_speakers", "min_speakers", "max_speakers"):
            sp_val = getattr(self, speaker_field)
            if sp_val is not None and (type(sp_val) is not int or not 1 <= sp_val <= 128):
                raise ValueError(f"{speaker_field} precisa ser inteiro entre 1 e 128.")
        if (
            self.min_speakers is not None
            and self.max_speakers is not None
            and self.min_speakers > self.max_speakers
        ):
            raise ValueError("min_speakers não pode ser maior que max_speakers.")

    # ------------------------------------------------------------ serialização --
    def to_dict(self) -> dict:
        """Forma serializável, para atravessar até o processo filho.

        O `hf_token` é removido de propósito: este dicionário vira um arquivo
        temporário em disco, e segredo não se escreve em disco. O processo
        filho herda o token pelo ambiente, que não deixa rastro.
        """
        from dataclasses import asdict

        data = asdict(self)
        data["input_path"] = str(self.input_path)
        data["output_dir"] = str(self.output_dir)
        data["models_dir"] = str(self.models_dir)
        data.pop("hf_token", None)
        return data

    @classmethod
    def from_dict(cls, data: dict) -> JobOptions:
        """Reconstrói a partir de `to_dict`, ignorando campos desconhecidos."""
        from dataclasses import fields

        from .limits import from_dict as limits_from_dict

        if not isinstance(data, dict):
            raise ValueError("Opções inválidas: esperado objeto.")
        if "input_path" not in data or "output_dir" not in data:
            raise ValueError("Entrada e saída obrigatórias.")
        if "ollama_host" in data and data["ollama_host"] is not None:
            host = data["ollama_host"]
            if type(host) is not str:
                raise ValueError("Endpoint Ollama inválido.")
            parsed = urlparse(host)
            if (
                parsed.scheme not in ("http", "https")
                or not parsed.hostname
                or parsed.username
                or parsed.password
                or parsed.query
                or parsed.fragment
            ):
                raise ValueError("Endpoint Ollama inválido.")
        known = {f.name for f in fields(cls)}
        payload = {k: v for k, v in data.items() if k in known}
        payload["limits"] = limits_from_dict(payload.get("limits"))
        # O token vem do ambiente, nunca do arquivo (ver `to_dict`).
        payload.setdefault("hf_token", os.environ.get("HF_TOKEN") or None)
        return cls(**payload)

    @property
    def effective_cpu_threads(self) -> int:
        """Threads para o motor: o valor explícito vence o limite percentual."""
        return self.cpu_threads or self.limits.cpu_threads()

    @property
    def effective_device(self) -> str:
        """GPU em 0% significa CPU, mesmo que o device peça cuda."""
        return "cpu" if self.processing_profile == "cpu_only" or not self.limits.use_gpu else self.device

    @property
    def effective_ollama_device(self) -> str:
        return "cpu" if self.processing_profile == "cpu_only" else self.ollama_device

    @property
    def is_probably_video(self) -> bool:
        return self.input_path.suffix.lower() in VIDEO_EXTENSIONS

    @property
    def language_code(self) -> str | None:
        """None quando o idioma deve ser detectado automaticamente."""
        return None if self.language in ("auto", "", None) else self.language


#: Subpasta legada na raiz de saída com os arquivos soltos antigos.
WORK_DIRNAME = ".arquivos"

#: Subpasta discreta dentro de cada trabalho para metadados internos (.data.json/.assets).
LAUDA_META_DIRNAME = ".lauda"


@dataclass(frozen=True)
class OutputPaths:
    """Caminhos derivados do arquivo de entrada, dentro da pasta de trabalho."""

    base_dir: Path
    stem: str
    #: A pasta visível do trabalho em `Lauda-Transcrições/` e o nome dela. Sem
    #: elas, o zip fica no formato antigo: `<saída>/<stem>.zip`.
    job_dir: Path | None = None
    job_name: str | None = None
    #: Pasta onde ficam as entregas visíveis (no layout novo é `job_dir`; no legado é `base_dir`).
    visible_dir: Path | None = None
    #: Nome-base legível dos arquivos visíveis (ex.: título por IA + data).
    file_stem: str | None = None

    @property
    def effective_visible_dir(self) -> Path:
        if self.visible_dir is not None:
            return self.visible_dir
        if self.base_dir.name == LAUDA_META_DIRNAME:
            return self.job_dir or self.base_dir.parent
        return self.base_dir

    @property
    def effective_file_stem(self) -> str:
        return self.file_stem or self.stem

    @property
    def report_txt(self) -> Path:
        return self.effective_visible_dir / f"{self.effective_file_stem}.report.txt"

    @property
    def transcript_txt(self) -> Path:
        return self.effective_visible_dir / f"{self.effective_file_stem}.transcript.txt"

    @property
    def data_json(self) -> Path:
        return self.base_dir / f"{self.stem}.data.json"

    @property
    def srt(self) -> Path:
        return self.effective_visible_dir / f"{self.effective_file_stem}.srt"

    @property
    def vtt(self) -> Path:
        return self.effective_visible_dir / f"{self.effective_file_stem}.vtt"

    @property
    def sidecar_dir(self) -> Path:
        """Pasta para artefatos auxiliares (thumbnails da camada visual)."""
        return self.base_dir / f"{self.stem}.assets"

    @property
    def archive(self) -> Path:
        """O .zip do trabalho: na pasta dele, ou (formato antigo) na de saída."""
        if self.job_dir is not None:
            return self.job_dir / f"{self.job_name or self.job_dir.name}.zip"
        return self.base_dir.parent / f"{self.stem}.zip"


def defaults_from_env() -> dict[str, str]:
    """Defaults vindos do .env (a CLI/UI sempre tem prioridade sobre eles)."""
    return {
        "model": _env("MODEL", "small"),
        "device": _env("DEVICE", "auto"),
        "language": _env("LANGUAGE", "auto"),
    }
