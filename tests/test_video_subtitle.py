"""Testes unitários e geométricos/visuais para RUN-33 / GI-37 (vídeo legendado)."""

from __future__ import annotations

import shutil
import subprocess
import threading
from pathlib import Path

import pytest

from lauda import outputs as output_plan
from lauda import pipeline
from lauda.config import JobOptions, OutputPaths
from lauda.environment_check import check_environment
from lauda.ffmpeg_tools import resolve_tools
from lauda.fonts import _scan_ttf_catalog, discover_font_families, resolve_font_family
from lauda.probe import probe_media
from lauda.serialize import write_json
from lauda.types import (
    AudioDiagnostics,
    DiarizationInfo,
    JobResult,
    LanguageInfo,
    ProbeResult,
    ProcessingInfo,
    SegmentInfo,
    SourceInfo,
    SummaryInfo,
    VisualInfo,
    WordInfo,
)
from lauda.utils import sha256_file
from lauda.video_presets import delete_preset, import_style_template, load_presets, save_preset
from lauda.video_subtitle import (
    DEFAULT_VIDEO_STYLE,
    DisplayGeometry,
    VideoSubtitleError,
    compose_styled_subtitles,
    compose_video_subtitles,
    inspect_video_capabilities,
    normalize_cue_style,
    normalize_video_style,
    preview_video_subtitles,
    render_ass_script,
    render_subtitled_video,
)


def _make_sample_video(
    path: Path,
    *,
    width: int = 640,
    height: int = 360,
    duration: float = 1.5,
    with_audio: bool = True,
    rotation: int = 0,
    sar: str | None = None,
) -> Path:
    tools = resolve_tools()
    raw_path = path if rotation == 0 else path.with_name(f"raw_{path.name}")
    vf_parts = []
    if sar:
        vf_parts.append(f"setsar={sar.replace(':', '/')}")
    cmd = [
        tools.ffmpeg, "-hide_banner", "-nostdin", "-y", "-v", "error",
        "-f", "lavfi", "-i", f"color=c=0x101820:s={width}x{height}:d={duration}:r=24",
    ]
    if with_audio:
        cmd.extend(["-f", "lavfi", "-i", f"sine=frequency=440:duration={duration}"])
    if vf_parts:
        cmd.extend(["-vf", ",".join(vf_parts)])
    cmd.extend(["-c:v", "libx264", "-pix_fmt", "yuv420p"])
    if with_audio:
        cmd.extend(["-c:a", "aac", "-shortest"])
    cmd.append(str(raw_path))
    subprocess.run(cmd, check=True)
    if rotation:
        subprocess.run(
            [
                tools.ffmpeg, "-hide_banner", "-nostdin", "-y", "-v", "error",
                "-display_rotation:v:0", str(rotation),
                "-i", str(raw_path), "-c", "copy", str(path),
            ],
            check=True,
        )
        raw_path.unlink(missing_ok=True)
    return path


def _make_sample_audio(path: Path, duration: float = 1.2) -> Path:
    tools = resolve_tools()
    subprocess.run(
        [
            tools.ffmpeg, "-hide_banner", "-nostdin", "-y", "-v", "error",
            "-f", "lavfi", "-i", f"sine=frequency=440:duration={duration}",
            "-ar", "16000", "-ac", "1", str(path),
        ],
        check=True,
    )
    return path


def _sample_result(media_path: Path, probe: ProbeResult, segments: list[SegmentInfo], opts: JobOptions) -> JobResult:
    return JobResult(
        source=SourceInfo(
            name=media_path.name,
            path=str(media_path),
            size_bytes=media_path.stat().st_size,
            size_human="100 KB",
            sha256=sha256_file(media_path),
            modified_at="2026-12-18T12:00:00",
        ),
        probe=probe,
        processing=ProcessingInfo(
            app_name="Lauda Local",
            app_version="0.22.0-beta",
            engine="faster-whisper",
            model="tiny",
            device="cpu",
            compute_type="int8",
            effective_options=opts.to_dict(),
        ),
        language=LanguageInfo(code="pt", probability=0.99, source="auto"),
        diagnostics=AudioDiagnostics(),
        text=" ".join(s.text for s in segments),
        segments=segments,
        diarization=DiarizationInfo(available=True, backend="ecapa", speaker_count=2),
        summary=SummaryInfo(available=False, reason="desligado"),
        visual=VisualInfo(enabled=False, reason="desligada"),
    )


def _extract_frame_rgb(video_path: Path, width: int, height: int, at_sec: float = 0.5) -> bytes:
    tools = resolve_tools()
    proc = subprocess.run(
        [
            tools.ffmpeg, "-hide_banner", "-nostdin", "-v", "error",
            "-ss", f"{at_sec:.2f}", "-i", str(video_path),
            "-frames:v", "1", "-vf", f"scale={width}:{height}",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
        ],
        check=True,
        capture_output=True,
    )
    return proc.stdout


def _non_bg_bounds(rgb: bytes, width: int, height: int, bg_rgb: tuple[int, int, int] = (16, 24, 32)) -> tuple[int, int, int, int] | None:
    min_x, max_x = width, -1
    min_y, max_y = height, -1
    br, bg, bb = bg_rgb
    for y in range(height):
        row = rgb[y * width * 3 : (y + 1) * width * 3]
        for x in range(width):
            r, g, b = row[x * 3], row[x * 3 + 1], row[x * 3 + 2]
            if abs(r - br) > 18 or abs(g - bg) > 18 or abs(b - bb) > 18:
                if x < min_x:
                    min_x = x
                if x > max_x:
                    max_x = x
                if y < min_y:
                    min_y = y
                if y > max_y:
                    max_y = y
    if max_x < 0:
        return None
    return (min_x, min_y, max_x, max_y)


def test_normalizacao_estilo_e_recusas():
    norm = normalize_video_style({"text_color": "#aabbcc", "max_lines": 3})
    assert norm["text_color"] == "#AABBCC"
    assert norm["max_lines"] == 3
    for bad in (
        {"unknown_key": 1},
        {"text_color": "red"},
        {"position": "diagonal"},
        {"alignment": "justify"},
        {"font_size": 20, "min_font_size": 30},
        {"margin_x_pct": 80},
        {"max_lines": 10},
        {"bg_opacity": 120},
        {"bold": "sim"},
    ):
        with pytest.raises(ValueError):
            normalize_video_style(bad)


def test_fontes_ausentes_substituicao_e_erro_sem_fontes(tmp_path, monkeypatch):
    _scan_ttf_catalog.cache_clear()
    try:
        res = resolve_font_family("FonteInexistenteXYZ_999")
        assert res.substituted is True
        assert res.resolved_family != "FonteInexistenteXYZ_999"
        assert res.font_path.is_file()

        empty_dir = tmp_path / "sem_fontes"
        empty_dir.mkdir()
        monkeypatch.setenv("LAUDA_FONTS_DIR", str(empty_dir))
        _scan_ttf_catalog.cache_clear()
        assert discover_font_families() == []
        with pytest.raises(RuntimeError, match="Nenhuma fonte TrueType"):
            resolve_font_family("Arial")
    finally:
        monkeypatch.delenv("LAUDA_FONTS_DIR", raising=False)
        _scan_ttf_catalog.cache_clear()


@pytest.mark.parametrize(
    ("width", "height", "rotation", "sar", "label"),
    [
        (640, 360, 0, None, "16x9"),
        (360, 640, 0, None, "9x16"),
        (480, 480, 0, None, "1x1"),
        (320, 240, 0, None, "baixa_res"),
        (640, 360, 90, None, "rot90"),
        (480, 360, 0, "4:3", "sar_4_3"),
        (1920, 1080, 0, None, "fullhd"),
        (3840, 2160, 0, None, "4k"),
    ],
)
def test_render_geometrico_e_visual_dentro_da_area_segura(tmp_path, width, height, rotation, sar, label):
    dur = 0.4 if width >= 1920 else 1.5
    at_sec = 0.2 if width >= 1920 else 0.5
    video_in = _make_sample_video(tmp_path / f"in_{label}.mp4", width=width, height=height, duration=dur, rotation=rotation, sar=sar)
    probe = probe_media(video_in)
    style = normalize_video_style({
        "margin_x_pct": 6.0,
        "margin_y_pct": 8.0,
        "font_size": 52.0,
        "text_color": "#FFFFFF",
        "outline_color": "#FF0000",
        "outline_width": 3.0,
        "bg_color": "#204080",
        "bg_opacity": 80,
        "max_lines": 2,
        "show_speaker": True,
    })
    segments = [
        SegmentInfo(
            id=0, start=0.05, end=dur - 0.05,
            text="Atenção: conferência com https://exemplo.local/caminho/sem/espacos/muito/longo — ção é ótimo!",
            speaker="Coordenação_Geral_Reunião_2026",
        )
    ]
    opts = JobOptions(
        input_path=video_in,
        output_dir=tmp_path / "out",
        output_plan=[{"content": "video", "format": "mp4", "options": {"density": "equilibrada", "profile": "mp4_h264"}}],
        video_style=style,
    )
    result = _sample_result(video_in, probe, segments, opts)
    out_video = tmp_path / f"out_{label}.mp4"
    render_subtitled_video(video_in, out_video, result, style, density="equilibrada", profile_id="mp4_h264")
    assert out_video.is_file()

    out_probe = probe_media(out_video)
    assert out_probe.has_video and out_probe.has_audio
    exp_dw = 360 if rotation == 90 else (640 if sar == "4:3" else width)
    exp_dh = 640 if rotation == 90 else height
    raw_rgb = _extract_frame_rgb(out_video, exp_dw, exp_dh, at_sec=at_sec)
    bounds = _non_bg_bounds(raw_rgb, exp_dw, exp_dh)
    assert bounds is not None, f"Nenhuma legenda visível renderizada em {label}"
    min_x, min_y, max_x, max_y = bounds
    safe_l = int(exp_dw * 0.06) - 2
    safe_r = int(exp_dw * 0.94) + 2
    safe_t = int(exp_dh * 0.08) - 2
    safe_b = int(exp_dh * 0.92) + 2
    assert min_x >= safe_l and max_x <= safe_r, f"{label}: vazou X ({min_x}..{max_x} vs {safe_l}..{safe_r})"
    assert min_y >= safe_t and max_y <= safe_b, f"{label}: vazou Y ({min_y}..{max_y} vs {safe_t}..{safe_b})"


@pytest.mark.parametrize(("width", "height"), [(1920, 1080), (3840, 2160)])
def test_composicao_fullhd_4k_preserva_texto_e_falantes(width, height):
    geom = DisplayGeometry(width, height, width, height, 0, 1.0, round(width / height, 4))
    segments = [
        SegmentInfo(
            id=0, start=0.0, end=5.0, speaker="Ana Paula",
            text="Primeiro trecho com https://subdominio.dominio.exemplo/muito/longo/sem/espacos e acentuação completa.",
            words=[
                WordInfo(0.0, 0.8, "Primeiro"),
                WordInfo(0.8, 1.5, "trecho"),
                WordInfo(1.5, 2.0, "com"),
                WordInfo(2.0, 3.2, "https://subdominio.dominio.exemplo/muito/longo/sem/espacos"),
                WordInfo(3.2, 3.5, "e"),
                WordInfo(3.5, 4.2, "acentuação"),
                WordInfo(4.2, 5.0, "completa."),
            ],
        ),
        SegmentInfo(id=1, start=5.5, end=8.0, speaker="Carlos Eduardo", text="Segundo falante na mesma conversa."),
    ]
    comp = compose_video_subtitles(segments, geom, {**DEFAULT_VIDEO_STYLE, "font_size": 76.0, "max_lines": 2})
    assert comp.fits is True
    assert len(comp.cues) >= 2
    sl, st, sr, sb = comp.safe_rect
    for cue in comp.cues:
        bx, by, bw, bh = cue.box_rect
        assert bx >= sl - 0.5 and bx + bw <= sr + 0.5
        assert by >= st - 0.5 and by + bh <= sb + 0.5
        assert cue.min_glyph_left >= sl - 0.5 and cue.max_glyph_right <= sr + 0.5
        assert cue.min_glyph_top >= st - 0.5 and cue.max_glyph_bottom <= sb + 0.5
    # Nenhum texto perdido nem duplicado nos blocos da primeira fala (URL longa pode dividir entre sub-cues em fontes mais largas).
    ana_cues = [c for c in comp.cues if c.speaker == "Ana Paula"]
    rejoined = " ".join(c.text for c in ana_cues)
    assert rejoined.replace(" ", "") == segments[0].text.replace(" ", "")
    assert "acentuação completa." in rejoined
    assert comp.cues[-1].speaker == "Carlos Eduardo"


def test_configuracao_impossivel_recusada_com_previa():
    geom = DisplayGeometry(320, 240, 320, 240, 0, 1.0, round(320 / 240, 4))
    segs = [SegmentInfo(id=0, start=0.0, end=2.0, speaker="Nome_De_Falante_Extremamente_Longo_Sem_Espacos_Para_Teste", text="Palavra")]
    impossible = {
        **DEFAULT_VIDEO_STYLE,
        "margin_x_pct": 42.0,
        "margin_y_pct": 40.0,
        "font_size": 90.0,
        "min_font_size": 80.0,
        "max_lines": 1,
    }
    comp = compose_video_subtitles(segs, geom, impossible)
    assert comp.fits is False
    assert "Configuração impossível" in comp.reason
    prev = preview_video_subtitles(impossible, width=320, height=240, sample_text="Palavra", sample_speaker=segs[0].speaker)
    assert prev["fits"] is False and prev["ok"] is False


def test_previa_real_ffmpeg_e_presets_e_importacao_ass(tmp_path):
    preset_file = tmp_path / "video_presets.json"
    loaded = load_presets(preset_file)
    assert len(loaded["presets"]) >= 3
    saved = save_preset("Meu Preset", {**DEFAULT_VIDEO_STYLE, "text_color": "#00FFCC"}, path=preset_file)
    assert any(p["name"] == "Meu Preset" for p in saved["presets"])
    deleted = delete_preset(saved["saved_id"], path=preset_file)
    assert not any(p["id"] == saved["saved_id"] for p in deleted["presets"])
    with pytest.raises(ValueError, match="padrão"):
        delete_preset("builtin_padrao", path=preset_file)

    ass_tpl = tmp_path / "modelo.ass"
    ass_tpl.write_text(
        "[Script Info]\nPlayResX: 1920\nPlayResY: 1080\n\n[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        "Style: Default,Arial,54,&H0000FFFF,&H000000FF,&H00112233,&H80000000,-1,0,0,0,100,100,1,0,3,3,1,8,192,192,108,1\n",
        encoding="utf-8",
    )
    imported = import_style_template(ass_tpl, DEFAULT_VIDEO_STYLE)
    assert imported["source_format"] == "ass"
    assert imported["merged_style"]["font_family"] == "Arial"
    assert imported["merged_style"]["text_color"] == "#FFFF00"
    assert imported["merged_style"]["position"] == "top"
    assert "font_family" in imported["imported_fields"]
    assert "precedência" in imported["precedence_note"]

    prev = preview_video_subtitles(DEFAULT_VIDEO_STYLE, width=640, height=360, render_frame=True)
    assert prev["ok"] is True and prev["fits"] is True
    assert prev["preview_png"] and prev["preview_png"].startswith("data:image/png;base64,")


def test_audio_only_pula_video_sem_criar_arquivo(tmp_path):
    wav = _make_sample_audio(tmp_path / "so_audio.wav")
    probe = probe_media(wav)
    opts = JobOptions(
        input_path=wav,
        output_dir=tmp_path / "out",
        output_plan=[
            {"content": "transcript", "format": "txt"},
            {"content": "video", "format": "mp4", "options": {"density": "equilibrada", "profile": "auto"}},
        ],
    )
    result = _sample_result(wav, probe, [SegmentInfo(id=0, start=0.0, end=1.0, text="Olá.")], opts)
    paths = OutputPaths(base_dir=tmp_path / "work", stem="so_audio", job_dir=tmp_path / "job", job_name="job")
    deliveries = output_plan.export(paths, result, opts.output_plan or [], options=opts)
    by_id = {d["id"]: d for d in deliveries}
    assert by_id["transcript.txt"]["status"] == "done"
    assert by_id["video.mp4"]["status"] == "skipped"
    assert "apenas de áudio" in by_id["video.mp4"]["error"]
    assert not (paths.job_dir / "so_audio.legendado.mp4").exists()


def test_espaco_insuficiente_e_cancelamento_preservam_original(tmp_path, monkeypatch):
    video_in = _make_sample_video(tmp_path / "clip.mp4", width=320, height=240, duration=2.0)
    sha_before = sha256_file(video_in)
    probe = probe_media(video_in)
    opts = JobOptions(
        input_path=video_in,
        output_dir=tmp_path / "out",
        output_plan=[{"content": "video", "format": "mp4", "options": {"density": "equilibrada", "profile": "mp4_h264"}}],
    )
    result = _sample_result(video_in, probe, [SegmentInfo(id=0, start=0.0, end=1.8, text="Teste")], opts)

    # 1) Espaço insuficiente
    monkeypatch.setattr(shutil, "disk_usage", lambda _p: shutil._ntuple_diskusage(10_000_000, 9_999_000, 1024))
    with pytest.raises(VideoSubtitleError, match="Espaço insuficiente"):
        render_subtitled_video(video_in, tmp_path / "out" / "a.mp4", result, DEFAULT_VIDEO_STYLE)
    monkeypatch.undo()

    # 2) Cancelamento limpa temporários próprios e preserva original
    cancel = threading.Event()
    cancel.set()
    target = tmp_path / "out" / "cancelado.mp4"
    with pytest.raises(VideoSubtitleError, match="cancelada"):
        render_subtitled_video(video_in, target, result, DEFAULT_VIDEO_STYLE, cancel=cancel)
    assert not target.exists()
    assert not list((tmp_path / "out").glob("*.tmp*"))
    assert sha256_file(video_in) == sha_before


def test_re_render_video_apos_edicao_refaz_somente_video(tmp_path):
    video_in = _make_sample_video(tmp_path / "reuniao.mp4", width=480, height=360, duration=1.2)
    probe = probe_media(video_in)
    opts = JobOptions(
        input_path=video_in,
        output_dir=tmp_path / "out",
        output_plan=[
            {"content": "transcript", "format": "txt"},
            {"content": "video", "format": "mkv", "options": {"density": "equilibrada", "profile": "mkv_h264"}},
        ],
    )
    result = _sample_result(video_in, probe, [SegmentInfo(id=0, start=0.0, end=1.0, text="Texto inicial.")], opts)
    job_dir = tmp_path / "out" / "Lauda-Transcrições" / "reuniao_job"
    work_dir = job_dir / ".arquivos"
    paths = OutputPaths(base_dir=work_dir, stem="reuniao", job_dir=job_dir, job_name="reuniao_job")
    output_plan.export(paths, result, opts.output_plan or [], archive_path=str(paths.archive), options=opts)
    txt_mtime = paths.transcript_txt.stat().st_mtime_ns
    video_out = job_dir / "reuniao.legendado.mkv"
    assert video_out.is_file()

    # Edita o texto no .data.json e pede retry_video=True com estilo novo.
    result.segments[0].text = "Texto editado!"
    result.text = "Texto editado!"
    write_json(paths.data_json, result)
    retry_opts = JobOptions(
        input_path=paths.data_json,
        output_dir=tmp_path / "out",
        postprocess_from=str(paths.data_json),
        retry_video=True,
        video_style={**DEFAULT_VIDEO_STYLE, "text_color": "#00FF00"},
        output_plan=opts.output_plan,
    )
    res2 = pipeline.process_media(retry_opts)
    assert paths.transcript_txt.stat().st_mtime_ns == txt_mtime
    assert res2.outputs["video.mkv"] == str(video_out)
    assert video_out.is_file()


def test_environment_check_e_capabilities(tmp_path):
    caps = inspect_video_capabilities()
    assert caps["has_ass_filter"] is True
    assert caps["has_fonts"] is True
    assert any(p["id"] == "mp4_h264" and p["available"] for p in caps["profiles"])
    opts = JobOptions(
        input_path=tmp_path / "v.mp4",
        output_dir=tmp_path,
        output_plan=[{"content": "video", "format": "mp4", "options": {"density": "equilibrada", "profile": "auto"}}],
    )
    report = check_environment(opts)
    video_checks = [c for c in report["checks"] if "Vídeo legendado" in c["item"]]
    assert len(video_checks) == 1
    assert video_checks[0]["required"] is True
    assert video_checks[0]["ok"] is True
    ass_script = render_ass_script(
        compose_video_subtitles(
            [SegmentInfo(id=0, start=0.0, end=1.0, text="Teste {chaves} \\ barra")],
            DisplayGeometry(640, 360, 640, 360, 0, 1.0, 1.78),
            DEFAULT_VIDEO_STYLE,
        )
    )
    assert "Dialogue: 0," in ass_script and "Dialogue: 1," in ass_script
    assert "LayoutResX: 640" in ass_script and "LayoutResY: 360" in ass_script


def test_run62_margens_e_sombra_por_legenda_validam_e_chegam_ao_render():
    override = {"margin_x_pct": 13, "margin_y_pct": 11, "shadow_depth": 4, "shadow_color": "#aabbcc", "font_size": 12}
    clean = normalize_cue_style(override)
    assert clean == {**override, "shadow_color": "#AABBCC"}
    cue = SegmentInfo(id=1, start=0.3, end=1.6, text="Fala revisada", style_override=clean)
    compositions = compose_styled_subtitles([cue], DisplayGeometry(640, 360, 640, 360, 0, 1, 640 / 360), DEFAULT_VIDEO_STYLE)
    assert len(compositions) == 1
    assert compositions[0].style["margin_x_pct"] == 13
    assert compositions[0].style["shadow_depth"] == 4
    assert compositions[0].style["min_font_size"] == 12
    assert DEFAULT_VIDEO_STYLE["margin_x_pct"] == 5
    for bad in [{"margin_y_pct": 46}, {"shadow_depth": -1}, {"arbitrary": 1}]:
        with pytest.raises(ValueError):
            normalize_cue_style(bad)
