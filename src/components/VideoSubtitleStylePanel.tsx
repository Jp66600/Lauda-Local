import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Eye, Film, FolderInput, Save, Trash2 } from 'lucide-react';
import type {
  Density,
  VideoCapabilities,
  VideoPreset,
  VideoPreviewResult,
  VideoSubtitleStyle,
} from '../types';
import { DEFAULT_VIDEO_STYLE } from '../../electron/video-style';
import { api, buttonClass, cardClass, fieldClass, primaryClass, useDesktop } from '../desktop';
import { syncModalDialog } from '../accessibility';
import { decimalPt } from '../format';

interface SampleScenario {
  id: string;
  label: string;
  width: number;
  height: number;
  rotation: number;
  sar?: string;
}

const PREVIEW_SCENARIOS: SampleScenario[] = [
  { id: '16_9', label: '16:9 Full HD (1920×1080)', width: 1920, height: 1080, rotation: 0 },
  { id: '9_16', label: '9:16 Vertical (1080×1920)', width: 1080, height: 1920, rotation: 0 },
  { id: '1_1', label: '1:1 Quadrado (1080×1080)', width: 1080, height: 1080, rotation: 0 },
  { id: 'low_res', label: 'Baixa resolução (320×240)', width: 320, height: 240, rotation: 0 },
  { id: '4k', label: '4K UHD (3840×2160)', width: 3840, height: 2160, rotation: 0 },
  { id: 'rot90', label: 'Rotacionado 90° (1920×1080 → 1080×1920)', width: 1920, height: 1080, rotation: 90 },
];

const SAMPLE_TEXTS: { label: string; text: string; speaker: string }[] = [
  {
    label: 'Fala padrão',
    text: 'Reunião confirmada para amanhã às 09h30 — verificar relatório final.',
    speaker: 'Ana Paula',
  },
  {
    label: 'Texto longo / URL',
    text: 'Acesse https://exemplo.interno.local/relatorios/2026/ata-reuniao-sem-quebra-de-espacos para revisar todos os anexos da pauta.',
    speaker: 'SPEAKER_01',
  },
  {
    label: 'Unicode / Nome longo',
    text: 'Ação imediata: índice 100% — “atenção” às definições e exceções!',
    speaker: 'Coordenação_Executiva_Regional_Sul',
  },
];

interface TemplateReport {
  sourcePath: string;
  sourceFormat: string;
  importedFields: string[];
  importedValues: Record<string, unknown>;
  ignoredFields: string[];
  precedenceNote: string;
}

interface Props {
  style: VideoSubtitleStyle;
  onChange(next: VideoSubtitleStyle): void;
  selectedFiles: string[];
  density: Density;
  profileId: string;
  outputFormat: 'mp4' | 'mkv';
  capabilities?: VideoCapabilities | null;
  presets?: VideoPreset[];
  onPresetsChange?(next: VideoPreset[]): void;
  onLayoutValidityChange?(valid: boolean, reason: string): void;
}

function humanBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes >= 1024 ** 3) return `${decimalPt(bytes / 1024 ** 3, 2)} GiB`;
  return `${decimalPt(bytes / 1024 ** 2)} MiB`;
}

export const VideoSubtitleStylePanel: React.FC<Props> = ({
  style,
  onChange,
  selectedFiles,
  density,
  profileId,
  outputFormat,
  capabilities,
  presets = [],
  onPresetsChange,
  onLayoutValidityChange,
}) => {
  const desktop = useDesktop();
  const baseId = useId();
  const deleteDialogRef = useRef<HTMLDialogElement | null>(null);

  const [selectedPresetId, setSelectedPresetId] = useState('');
  const [newPresetName, setNewPresetName] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<VideoPreset | null>(null);
  const [templateReport, setTemplateReport] = useState<TemplateReport | null>(null);
  const [presetMessage, setPresetMessage] = useState('');

  const [scenarioId, setScenarioId] = useState('selected_or_16_9');
  const [sampleText, setSampleText] = useState(SAMPLE_TEXTS[0].text);
  const [sampleSpeaker, setSampleSpeaker] = useState(SAMPLE_TEXTS[0].speaker);
  const [renderRealFrame, setRenderRealFrame] = useState(true);
  const [preview, setPreview] = useState<VideoPreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');

  const firstVideoFile = useMemo(
    () => selectedFiles.find(file => /\.(mp4|mkv|webm|mov|avi|m4v|mpg|mpeg|wmv|ts)$/i.test(file)) || '',
    [selectedFiles],
  );
  const firstSelectedFile = firstVideoFile || selectedFiles[0] || '';

  useEffect(() => {
    if (firstSelectedFile) setScenarioId('selected_or_16_9');
  }, [firstSelectedFile]);

  useEffect(() => {
    syncModalDialog(deleteDialogRef.current, Boolean(deleteTarget));
  }, [deleteTarget]);

  const setField = <K extends keyof VideoSubtitleStyle,>(key: K, value: VideoSubtitleStyle[K]) => {
    const next = { ...style, [key]: value };
    if (key === 'font_size' && typeof value === 'number' && next.min_font_size > value) {
      next.min_font_size = Math.max(10, value);
    }
    if (key === 'min_font_size' && typeof value === 'number' && value > next.font_size) {
      next.font_size = value;
    }
    onChange(next);
  };

  useEffect(() => {
    if (typeof window === 'undefined' || !window.laudaAPI?.videoAction) return;
    let active = true;
    const scenario = PREVIEW_SCENARIOS.find(item => item.id === scenarioId);
    const useMedia = scenarioId === 'selected_or_16_9' && Boolean(firstSelectedFile);
    const width = scenario?.width ?? 1920;
    const height = scenario?.height ?? 1080;
    const rotation = scenario?.rotation ?? 0;

    setPreviewLoading(true);
    const timer = setTimeout(() => {
      void api()
        .videoAction({
          op: 'preview',
          style,
          width,
          height,
          rotation,
          sample_text: sampleText,
          sample_speaker: sampleSpeaker,
          ...(useMedia ? { media_path: firstSelectedFile } : {}),
          density,
          profile_id: profileId,
          output_format: outputFormat,
          render_frame: renderRealFrame,
        })
        .then(res => {
          if (!active) return;
          const typed = res as VideoPreviewResult;
          setPreview(typed);
          setPreviewError('');
          onLayoutValidityChange?.(typed.fits, typed.error || '');
        })
        .catch(err => {
          if (!active) return;
          const msg = err instanceof Error ? err.message : String(err);
          setPreviewError(msg);
          onLayoutValidityChange?.(false, msg);
        })
        .finally(() => {
          if (active) setPreviewLoading(false);
        });
    }, 180);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    style,
    scenarioId,
    sampleText,
    sampleSpeaker,
    firstSelectedFile,
    density,
    profileId,
    outputFormat,
    renderRealFrame,
  ]);

  const availableFonts = useMemo(() => {
    const base = capabilities?.fonts ?? ['Segoe UI', 'Arial', 'Calibri'];
    if (base.some(f => f.toLowerCase() === style.font_family.toLowerCase())) return base;
    return [style.font_family, ...base];
  }, [capabilities?.fonts, style.font_family]);

  const activePreset = presets.find(p => p.id === selectedPresetId);

  async function handleSavePreset() {
    const name = newPresetName.trim();
    if (!name) {
      setPresetMessage('Informe um nome para salvar o preset.');
      return;
    }
    try {
      const res = await api().videoAction({ op: 'save-preset', name, style });
      if (Array.isArray(res.presets)) onPresetsChange?.(res.presets as VideoPreset[]);
      if (typeof res.saved_id === 'string') setSelectedPresetId(res.saved_id);
      setNewPresetName('');
      setPresetMessage(`Preset “${name}” salvo no perfil.`);
    } catch (error) {
      desktop.error(error);
    }
  }

  async function handleDeletePreset() {
    if (!deleteTarget) return;
    try {
      const res = await api().videoAction({ op: 'delete-preset', id: deleteTarget.id });
      if (Array.isArray(res.presets)) onPresetsChange?.(res.presets as VideoPreset[]);
      setSelectedPresetId('');
      setPresetMessage(`Preset “${deleteTarget.name}” excluído.`);
      setDeleteTarget(null);
    } catch (error) {
      desktop.error(error);
    }
  }

  async function handleImportTemplate() {
    try {
      const filePath = await api().selectFile([
        { name: 'Modelos de legenda (.json, .ass)', extensions: ['json', 'ass', 'ssa'] },
      ]);
      if (!filePath) return;
      const res = await api().videoAction({
        op: 'import-template',
        file_path: filePath,
        current_style: style,
      });
      if (res.merged_style) onChange(res.merged_style as VideoSubtitleStyle);
      setTemplateReport({
        sourcePath: String(res.source_path || filePath),
        sourceFormat: String(res.source_format || ''),
        importedFields: Array.isArray(res.imported_fields) ? res.imported_fields : [],
        importedValues: (res.imported_values as Record<string, unknown>) || {},
        ignoredFields: Array.isArray(res.ignored_fields) ? res.ignored_fields : [],
        precedenceNote: String(res.precedence_note || ''),
      });
      setPresetMessage('Modelo importado. Confira os valores aplicados e a precedência abaixo.');
    } catch (error) {
      desktop.error(error);
    }
  }

  const geom = preview?.geometry ?? {
    display_width: 1920,
    display_height: 1080,
    coded_width: 1920,
    coded_height: 1080,
    rotation: 0,
    sar: 1,
  };
  const safeRect = preview?.safe_rect ?? [
    geom.display_width * (style.margin_x_pct / 100),
    geom.display_height * (style.margin_y_pct / 100),
    geom.display_width * (1 - style.margin_x_pct / 100),
    geom.display_height * (1 - style.margin_y_pct / 100),
  ];

  return (
    <section aria-label="Estilo e prévia do vídeo legendado" className={`${cardClass} lauda-vsp-root border-lauda-accent/40`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <h3 className="flex items-center gap-2 text-sm font-bold text-lauda-ink">
            <Film aria-hidden="true" size={16} className="shrink-0 text-lauda-accent" />
            <span>Estilo e prévia do vídeo legendado</span>
          </h3>
          <p className="text-xs text-lauda-inkSoft">
            A prévia e o render final usam as mesmas regras de composição e medição de glifos dentro da área segura.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} onClick={() => void handleImportTemplate()}>
            <FolderInput aria-hidden="true" size={14} />
            Importar modelo (.json / .ass)
          </button>
          <button
            type="button"
            className={buttonClass}
            onClick={() => {
              onChange({ ...DEFAULT_VIDEO_STYLE });
              setSelectedPresetId('');
              setTemplateReport(null);
            }}
          >
            Restaurar padrão
          </button>
        </div>
      </div>

      {/* Presets reutilizáveis */}
      <fieldset className="min-w-0 rounded-lg border border-lauda-line p-3 space-y-3">
        <legend className="px-1 text-xs font-semibold">Presets reutilizáveis</legend>
        <div className="lauda-vsp-presets">
          <div className="min-w-0 space-y-1.5 text-xs">
            <label htmlFor={`${baseId}-preset-select`} className="block font-semibold">
              Carregar preset
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <select
                id={`${baseId}-preset-select`}
                className={`${fieldClass} min-w-0 flex-1 !py-1.5 !text-xs`}
                value={selectedPresetId}
                onChange={event => {
                  const id = event.target.value;
                  setSelectedPresetId(id);
                  const found = presets.find(p => p.id === id);
                  if (found) {
                    onChange({ ...found.style });
                    setPresetMessage(`Preset “${found.name}” aplicado.`);
                  }
                }}
              >
                <option value="">Personalizado atual</option>
                {presets.map(preset => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}{preset.builtin ? ' (padrão)' : ''}
                  </option>
                ))}
              </select>
              {activePreset && !activePreset.builtin && (
                <button
                  type="button"
                  aria-label={`Excluir preset ${activePreset.name}`}
                  className={`${buttonClass} shrink-0`}
                  onClick={() => setDeleteTarget(activePreset)}
                >
                  <Trash2 aria-hidden="true" size={14} />
                  Excluir
                </button>
              )}
            </div>
          </div>
          <div className="min-w-0 space-y-1.5 text-xs">
            <label htmlFor={`${baseId}-preset-name`} className="block font-semibold">
              Salvar estilo atual como preset
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id={`${baseId}-preset-name`}
                type="text"
                maxLength={80}
                placeholder="Ex.: Reunião corporativa"
                className={`${fieldClass} min-w-0 flex-1 !py-1.5 !text-xs`}
                value={newPresetName}
                onChange={event => setNewPresetName(event.target.value)}
              />
              <button type="button" className={`${primaryClass} shrink-0 whitespace-nowrap`} onClick={() => void handleSavePreset()}>
                <Save aria-hidden="true" size={14} />
                Salvar preset
              </button>
            </div>
          </div>
        </div>
        {presetMessage && <p role="status" className="text-xs text-lauda-accent">{presetMessage}</p>}
      </fieldset>

      {templateReport && (
        <section
          aria-label="Resumo do modelo importado"
          className="rounded-lg border border-lauda-accent/40 bg-lauda-surface p-3 text-xs space-y-1.5"
        >
          <p className="font-semibold">
            Modelo importado ({templateReport.sourceFormat.toUpperCase()}): <span className="font-mono break-all">{templateReport.sourcePath}</span>
          </p>
          <p className="text-lauda-inkSoft">
            <strong>Valores importados ({templateReport.importedFields.length}):</strong>{' '}
            {templateReport.importedFields.length > 0
              ? templateReport.importedFields
                  .map(field => `${field}=${String(templateReport.importedValues[field])}`)
                  .join(', ')
              : 'nenhum campo reconhecido.'}
          </p>
          {templateReport.ignoredFields.length > 0 && (
            <p className="text-lauda-inkSoft">
              <strong>Campos ignorados do arquivo:</strong> {templateReport.ignoredFields.join(', ')}
            </p>
          )}
          <p className="text-lauda-accent font-medium">{templateReport.precedenceNote}</p>
        </section>
      )}

      <div className="lauda-vsp-split">
        {/* Controles de estilo */}
        <div className="lauda-vsp-controls space-y-4">
          <fieldset className="min-w-0 rounded-lg border border-lauda-line p-3 space-y-3">
            <legend className="px-1 text-xs font-semibold">Posição, área segura e linhas</legend>
            <div className="lauda-vsp-grid-3 text-xs">
              <div className="flex min-w-0 flex-col justify-between gap-1">
                <label htmlFor={`${baseId}-pos`} className="block font-semibold leading-snug">Posição vertical</label>
                <select
                  id={`${baseId}-pos`}
                  className={`${fieldClass} min-w-0 !py-1.5 !text-xs`}
                  value={style.position}
                  onChange={e => setField('position', e.target.value as VideoSubtitleStyle['position'])}
                >
                  <option value="bottom">Inferior</option>
                  <option value="middle">Centro</option>
                  <option value="top">Superior</option>
                </select>
              </div>
              <div className="flex min-w-0 flex-col justify-between gap-1">
                <label htmlFor={`${baseId}-align`} className="block font-semibold leading-snug">Alinhamento</label>
                <select
                  id={`${baseId}-align`}
                  className={`${fieldClass} min-w-0 !py-1.5 !text-xs`}
                  value={style.alignment}
                  onChange={e => setField('alignment', e.target.value as VideoSubtitleStyle['alignment'])}
                >
                  <option value="left">Esquerda</option>
                  <option value="center">Centro</option>
                  <option value="right">Direita</option>
                </select>
              </div>
              <div className="flex min-w-0 flex-col justify-between gap-1">
                <label htmlFor={`${baseId}-max-lines`} className="block font-semibold leading-snug">Máximo de linhas</label>
                <input
                  id={`${baseId}-max-lines`}
                  type="number"
                  min={1}
                  max={6}
                  className={`${fieldClass} min-w-0 !py-1.5 !text-xs`}
                  value={style.max_lines}
                  onChange={e => setField('max_lines', Math.max(1, Math.min(6, Math.round(Number(e.target.value) || 2))))}
                />
              </div>
            </div>
            <div className="lauda-vsp-grid-2 text-xs">
              <div className="min-w-0 space-y-1.5">
                <label htmlFor={`${baseId}-mx`} className="flex items-baseline justify-between gap-2 font-semibold leading-snug">
                  <span>Margem horizontal (%)</span>
                  <span className="shrink-0 font-mono">{style.margin_x_pct}%</span>
                </label>
                <input
                  id={`${baseId}-mx`}
                  type="range"
                  min={1}
                  max={45}
                  step={0.5}
                  className="block w-full accent-teal-600"
                  aria-valuetext={`${style.margin_x_pct} por cento`}
                  value={style.margin_x_pct}
                  onChange={e => setField('margin_x_pct', Number(e.target.value))}
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <label htmlFor={`${baseId}-my`} className="flex items-baseline justify-between gap-2 font-semibold leading-snug">
                  <span>Margem vertical (%)</span>
                  <span className="shrink-0 font-mono">{style.margin_y_pct}%</span>
                </label>
                <input
                  id={`${baseId}-my`}
                  type="range"
                  min={1}
                  max={45}
                  step={0.5}
                  className="block w-full accent-teal-600"
                  aria-valuetext={`${style.margin_y_pct} por cento`}
                  value={style.margin_y_pct}
                  onChange={e => setField('margin_y_pct', Number(e.target.value))}
                />
              </div>
            </div>
            <label className="flex min-h-6 items-center gap-2 text-xs">
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0 accent-teal-600"
                checked={style.show_speaker}
                onChange={e => setField('show_speaker', e.target.checked)}
              />
              <span>Exibir nome do falante antes da fala</span>
            </label>
          </fieldset>

          <fieldset className="min-w-0 rounded-lg border border-lauda-line p-3 space-y-3">
            <legend className="px-1 text-xs font-semibold">Fonte e espaçamento</legend>
            <div className="lauda-vsp-font-row text-xs">
              <div className="min-w-0 space-y-1">
                <label htmlFor={`${baseId}-font`} className="block font-semibold leading-snug">Família da fonte</label>
                <select
                  id={`${baseId}-font`}
                  className={`${fieldClass} min-w-0 !py-1.5 !text-xs`}
                  value={style.font_family}
                  onChange={e => setField('font_family', e.target.value)}
                >
                  {availableFonts.map(fontName => (
                    <option key={fontName} value={fontName}>{fontName}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-4 pb-1.5">
                <label className="flex min-h-6 shrink-0 items-center gap-1.5">
                  <input type="checkbox" className="h-4 w-4 shrink-0 accent-teal-600" checked={style.bold} onChange={e => setField('bold', e.target.checked)} />
                  <span>Negrito</span>
                </label>
                <label className="flex min-h-6 shrink-0 items-center gap-1.5">
                  <input type="checkbox" className="h-4 w-4 shrink-0 accent-teal-600" checked={style.italic} onChange={e => setField('italic', e.target.checked)} />
                  <span>Itálico</span>
                </label>
              </div>
            </div>
            <div className="lauda-vsp-grid-4 text-xs">
              <div className="flex min-w-0 flex-col justify-between gap-1">
                <label htmlFor={`${baseId}-fsize`} className="block font-semibold leading-snug">Tamanho (1080p)</label>
                <input
                  id={`${baseId}-fsize`}
                  type="number"
                  min={12}
                  max={140}
                  className={`${fieldClass} min-w-0 !py-1.5 !text-xs`}
                  value={style.font_size}
                  onChange={e => setField('font_size', Math.max(12, Math.min(140, Number(e.target.value) || 48)))}
                />
              </div>
              <div className="flex min-w-0 flex-col justify-between gap-1">
                <label htmlFor={`${baseId}-minsize`} className="block font-semibold leading-snug">Mínimo legível</label>
                <input
                  id={`${baseId}-minsize`}
                  type="number"
                  min={10}
                  max={120}
                  className={`${fieldClass} min-w-0 !py-1.5 !text-xs`}
                  value={style.min_font_size}
                  onChange={e => setField('min_font_size', Math.max(10, Math.min(120, Number(e.target.value) || 24)))}
                />
              </div>
              <div className="flex min-w-0 flex-col justify-between gap-1">
                <label htmlFor={`${baseId}-lspace`} className="block font-semibold leading-snug">Espaço linhas</label>
                <input
                  id={`${baseId}-lspace`}
                  type="number"
                  min={0}
                  max={32}
                  step={0.5}
                  className={`${fieldClass} min-w-0 !py-1.5 !text-xs`}
                  value={style.line_spacing}
                  onChange={e => setField('line_spacing', Math.max(0, Math.min(32, Number(e.target.value) || 0)))}
                />
              </div>
              <div className="flex min-w-0 flex-col justify-between gap-1">
                <label htmlFor={`${baseId}-cspace`} className="block font-semibold leading-snug">Espaço letras</label>
                <input
                  id={`${baseId}-cspace`}
                  type="number"
                  min={0}
                  max={12}
                  step={0.5}
                  className={`${fieldClass} min-w-0 !py-1.5 !text-xs`}
                  value={style.letter_spacing}
                  onChange={e => setField('letter_spacing', Math.max(0, Math.min(12, Number(e.target.value) || 0)))}
                />
              </div>
            </div>
          </fieldset>

          <fieldset className="min-w-0 rounded-lg border border-lauda-line p-3 space-y-3">
            <legend className="px-1 text-xs font-semibold">Cores, contorno, sombra e fundo</legend>
            <div className="lauda-vsp-color-grid text-xs">
              <div className="flex min-w-0 flex-col justify-between gap-1">
                <label htmlFor={`${baseId}-tcol`} className="block font-semibold leading-snug">Cor do texto</label>
                <div className="flex min-w-0 items-center gap-2">
                  <input id={`${baseId}-tcol`} type="color" className="h-8 w-10 shrink-0 cursor-pointer rounded border border-lauda-line" value={style.text_color} onChange={e => setField('text_color', e.target.value.toUpperCase())} />
                  <span className="truncate font-mono text-[11px]">{style.text_color}</span>
                </div>
              </div>
              <div className="flex min-w-0 flex-col justify-between gap-1">
                <label htmlFor={`${baseId}-ocol`} className="block font-semibold leading-snug">Cor do contorno</label>
                <div className="flex min-w-0 items-center gap-2">
                  <input id={`${baseId}-ocol`} type="color" className="h-8 w-10 shrink-0 cursor-pointer rounded border border-lauda-line" value={style.outline_color} onChange={e => setField('outline_color', e.target.value.toUpperCase())} />
                  <input aria-label="Largura do contorno" type="number" min={0} max={12} step={0.5} className={`${fieldClass} min-w-0 max-w-24 flex-1 !py-1.5 !text-xs`} value={style.outline_width} onChange={e => setField('outline_width', Math.max(0, Math.min(12, Number(e.target.value) || 0)))} />
                </div>
              </div>
              <div className="flex min-w-0 flex-col justify-between gap-1">
                <label htmlFor={`${baseId}-scol`} className="block font-semibold leading-snug">Cor da sombra</label>
                <div className="flex min-w-0 items-center gap-2">
                  <input id={`${baseId}-scol`} type="color" className="h-8 w-10 shrink-0 cursor-pointer rounded border border-lauda-line" value={style.shadow_color} onChange={e => setField('shadow_color', e.target.value.toUpperCase())} />
                  <input aria-label="Profundidade da sombra" type="number" min={0} max={12} step={0.5} className={`${fieldClass} min-w-0 max-w-24 flex-1 !py-1.5 !text-xs`} value={style.shadow_depth} onChange={e => setField('shadow_depth', Math.max(0, Math.min(12, Number(e.target.value) || 0)))} />
                </div>
              </div>
            </div>
            <div className="lauda-vsp-color-grid text-xs">
              <div className="flex min-w-0 flex-col justify-between gap-1">
                <label htmlFor={`${baseId}-bcol`} className="block font-semibold leading-snug">Cor do fundo</label>
                <div className="flex min-w-0 items-center gap-2">
                  <input id={`${baseId}-bcol`} type="color" className="h-8 w-10 shrink-0 cursor-pointer rounded border border-lauda-line" value={style.bg_color} onChange={e => setField('bg_color', e.target.value.toUpperCase())} />
                  <span className="truncate font-mono text-[11px]">{style.bg_color}</span>
                </div>
              </div>
              <div className="flex min-w-0 flex-col justify-between gap-1.5">
                <label htmlFor={`${baseId}-bop`} className="flex items-baseline justify-between gap-2 font-semibold leading-snug">
                  <span>Opacidade do fundo</span>
                  <span className="shrink-0 font-mono">{style.bg_opacity}%</span>
                </label>
                <input
                  id={`${baseId}-bop`}
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  className="block w-full accent-teal-600"
                  aria-valuetext={`${style.bg_opacity} por cento`}
                  value={style.bg_opacity}
                  onChange={e => setField('bg_opacity', Math.round(Number(e.target.value)))}
                />
              </div>
              <div className="flex min-w-0 flex-col justify-between gap-1">
                <label htmlFor={`${baseId}-bpad`} className="block font-semibold leading-snug">Preenchimento da caixa</label>
                <input
                  id={`${baseId}-bpad`}
                  type="number"
                  min={0}
                  max={32}
                  step={1}
                  className={`${fieldClass} min-w-0 !py-1.5 !text-xs`}
                  value={style.box_padding}
                  onChange={e => setField('box_padding', Math.max(0, Math.min(32, Number(e.target.value) || 0)))}
                />
              </div>
            </div>
          </fieldset>
        </div>

        {/* Prévia exata + diagnóstico */}
        <div className="lauda-vsp-preview space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <label htmlFor={`${baseId}-scenario`} className="flex shrink-0 items-center gap-1.5 font-semibold">
              <Eye aria-hidden="true" size={14} className="text-lauda-accent" />
              Quadro da prévia
            </label>
            <select
              id={`${baseId}-scenario`}
              className={`${fieldClass} min-w-[min(12rem,100%)] max-w-full flex-1 !py-1.5 !text-xs`}
              value={scenarioId}
              onChange={e => setScenarioId(e.target.value)}
            >
              <option value="selected_or_16_9">
                {firstSelectedFile ? `Arquivo selecionado (${firstSelectedFile.split(/[\\/]/).pop()})` : '16:9 Full HD (1920×1080)'}
              </option>
              {PREVIEW_SCENARIOS.map(sc => (
                <option key={sc.id} value={sc.id}>{sc.label}</option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {SAMPLE_TEXTS.map(sample => (
              <button
                key={sample.label}
                type="button"
                className={`${buttonClass} !py-1 !text-[11px]`}
                onClick={() => {
                  setSampleText(sample.text);
                  setSampleSpeaker(sample.speaker);
                }}
              >
                {sample.label}
              </button>
            ))}
            <label className="ml-auto flex min-h-6 items-center gap-1.5 text-[11px] text-lauda-inkSoft">
              <input
                type="checkbox"
                className="h-3.5 w-3.5 accent-teal-600"
                checked={renderRealFrame}
                onChange={e => setRenderRealFrame(e.target.checked)}
              />
              Quadro real ffmpeg
            </label>
          </div>

          <div className="lauda-vsp-sample-inputs text-xs">
            <div className="min-w-0">
              <label htmlFor={`${baseId}-sample-txt`} className="mb-1 block text-[11px] text-lauda-inkSoft">Texto de teste</label>
              <input
                id={`${baseId}-sample-txt`}
                type="text"
                className={`${fieldClass} min-w-0 !py-1 !text-xs`}
                value={sampleText}
                onChange={e => setSampleText(e.target.value)}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor={`${baseId}-sample-spk`} className="mb-1 block text-[11px] text-lauda-inkSoft">Falante de teste</label>
              <input
                id={`${baseId}-sample-spk`}
                type="text"
                className={`${fieldClass} min-w-0 !py-1 !text-xs`}
                value={sampleSpeaker}
                onChange={e => setSampleSpeaker(e.target.value)}
              />
            </div>
          </div>

          {/* Quadro visual com área segura e imagem real ou SVG */}
          <div
            className="relative mx-auto flex items-center justify-center overflow-hidden rounded-lg border border-lauda-line bg-[#18202C]"
            style={{
              aspectRatio: `${geom.display_width} / ${geom.display_height}`,
              maxHeight: '300px',
              width: '100%',
            }}
          >
            {preview?.preview_png ? (
              <img
                src={preview.preview_png}
                alt="Prévia real da legenda renderizada no quadro do vídeo"
                className="h-full w-full object-contain"
              />
            ) : (
              <svg
                role="img"
                aria-label="Prévia vetorial da legenda e área segura"
                viewBox={`0 0 ${geom.display_width} ${geom.display_height}`}
                className="h-full w-full"
              >
                <rect x={0} y={0} width={geom.display_width} height={geom.display_height} fill="#18202C" />
                {preview?.cues[0] && style.bg_opacity > 0 && (
                  <rect
                    x={preview.cues[0].box_rect[0]}
                    y={preview.cues[0].box_rect[1]}
                    width={preview.cues[0].box_rect[2]}
                    height={preview.cues[0].box_rect[3]}
                    fill={style.bg_color}
                    fillOpacity={style.bg_opacity / 100}
                  />
                )}
                {preview?.cues[0]?.lines.map((line, idx) => {
                  const pos = preview.cues[0].line_positions[idx] ?? [geom.display_width / 2, safeRect[3] - 40];
                  const anchor = style.alignment === 'left' ? 'start' : style.alignment === 'right' ? 'end' : 'middle';
                  return (
                    <text
                      key={idx}
                      x={pos[0]}
                      y={pos[1] + preview.cues[0].font_size_px * 0.85}
                      textAnchor={anchor}
                      fill={style.text_color}
                      stroke={style.outline_width > 0 ? style.outline_color : undefined}
                      strokeWidth={style.outline_width > 0 ? Math.max(1, style.outline_width) : 0}
                      paintOrder="stroke"
                      fontFamily={preview.resolved_font_family || style.font_family}
                      fontSize={preview.cues[0].font_size_px}
                      fontWeight={style.bold ? 'bold' : 'normal'}
                      fontStyle={style.italic ? 'italic' : 'normal'}
                    >
                      {line}
                    </text>
                  );
                })}
              </svg>
            )}
            {/* Guia visual da área segura */}
            <svg
              aria-hidden="true"
              viewBox={`0 0 ${geom.display_width} ${geom.display_height}`}
              className="pointer-events-none absolute inset-0 h-full w-full"
            >
              <rect
                x={safeRect[0]}
                y={safeRect[1]}
                width={Math.max(1, safeRect[2] - safeRect[0])}
                height={Math.max(1, safeRect[3] - safeRect[1])}
                fill="none"
                stroke="#38BDF8"
                strokeOpacity="0.65"
                strokeWidth={Math.max(2, geom.display_width / 400)}
                strokeDasharray={`${Math.max(6, geom.display_width / 90)} ${Math.max(4, geom.display_width / 130)}`}
              />
            </svg>
          </div>

          {previewLoading && <p role="status" className="text-[11px] text-lauda-inkSoft">Calculando prévia exata...</p>}

          {(previewError || (preview && !preview.fits) || preview?.error) && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-lauda-danger bg-lauda-danger/10 p-3 text-xs text-lauda-danger">
              <AlertTriangle aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
              <div className="space-y-1">
                <p className="font-semibold">Configuração recusada na prévia</p>
                <p>{preview?.error || previewError}</p>
              </div>
            </div>
          )}

          {preview?.audio_only && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-lauda-accentWarm bg-lauda-accentWarm/10 p-3 text-xs">
              <AlertTriangle aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-lauda-accentWarm" />
              <p>O arquivo selecionado é apenas de áudio (sem faixa de vídeo). O processamento explicará a incompatibilidade e não criará um vídeo.</p>
            </div>
          )}

          {preview && (
            <div role="status" className="min-w-0 break-words rounded-lg bg-lauda-surface p-3 text-[11px] text-lauda-inkSoft space-y-1">
              <p className="flex flex-wrap items-center gap-1.5 font-semibold text-lauda-ink">
                {preview.fits ? <CheckCircle2 aria-hidden="true" size={14} className="text-lauda-accent" /> : <AlertTriangle aria-hidden="true" size={14} className="text-lauda-danger" />}
                Quadro exibido: {geom.display_width}×{geom.display_height}
                {geom.rotation ? ` (rotação ${geom.rotation}°)` : ''}
                {geom.sar !== 1 ? ` · SAR ${geom.sar}` : ''}
                {' · '}Fonte efetiva: {preview.resolved_font_family}
                {preview.font_substituted ? ` (substituta de ${preview.requested_font_family})` : ''}
              </p>
              <p>
                Tamanho efetivo: {preview.effective_font_size_px.toFixed(1)} px (piso {preview.min_legible_font_size_px.toFixed(1)} px)
                {' · '}Blocos na prévia: {preview.cues.length}
                {preview.estimated_bytes ? ` · Espaço estimado: ~${humanBytes(preview.estimated_bytes)}` : ''}
              </p>
              <p>Recodificação: vídeo recodificado para gravar legendas na imagem; áudio copiado quando compatível e arquivo original preservado.</p>
              {preview.warnings.map(warn => (
                <p key={warn} className="text-lauda-ink">• {warn}</p>
              ))}
            </div>
          )}
        </div>
      </div>

      <dialog
        ref={deleteDialogRef}
        aria-labelledby={`${baseId}-del-title`}
        className="max-w-md rounded-xl border border-lauda-line bg-lauda-paper p-5 text-lauda-ink shadow-xl backdrop:bg-black/50"
        onCancel={event => {
          event.preventDefault();
          setDeleteTarget(null);
        }}
        onClose={() => setDeleteTarget(null)}
      >
        <div className="space-y-3 text-xs">
          <h4 id={`${baseId}-del-title`} className="text-sm font-semibold">Excluir preset de vídeo</h4>
          <p className="text-lauda-inkSoft">
            Deseja remover o preset <strong>{deleteTarget?.name}</strong>? Itens já enfileirados mantêm o estilo capturado.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" data-dialog-initial-focus className={buttonClass} onClick={() => setDeleteTarget(null)}>
              Cancelar
            </button>
            <button type="button" className={primaryClass} onClick={() => void handleDeletePreset()}>
              Excluir preset
            </button>
          </div>
        </div>
      </dialog>
    </section>
  );
};
