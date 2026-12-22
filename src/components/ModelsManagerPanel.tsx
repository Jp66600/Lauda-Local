import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Cpu,
  Download,
  HardDrive,
  Mic,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  AsrCatalogEntry,
  AsrModelVariant,
  DownloadLimitsConfig,
  ModelCatalogResponse,
  ModelKind,
} from '../types';
import { api, buttonClass, cardClass, fieldClass, Field, primaryClass, useDesktop } from '../desktop';
import { syncModalDialog } from '../accessibility';
import { asrBadgeClass } from '../hardwareCompatibility';
import { MODEL_LABELS } from '../jobGoals';
import { OllamaServiceStatus } from './OllamaServiceStatus';
import { AsrGpuHelp } from './AsrGpuHelp';
import { describeTextModelReadiness, sameTextModel, TEXT_MODEL_ROLE, TRANSCRIPTION_ROLE } from '../modelReadiness';
import { ModelReadinessStatus } from './ModelReadinessStatus';
import { OpenFolderButton } from './ActionButtons';

interface ModelsManagerPanelProps {
  downloadLimits: DownloadLimitsConfig;
  onChangeDownloadLimits: (next: DownloadLimitsConfig) => void;
  disabled?: boolean;
  onModelsChanged?: () => void;
  onEditDestination?: () => void;
}

interface UninstallTarget {
  kind: ModelKind;
  model: string;
  label: string;
  sizeBytes: number | null;
}

type BadgeTone = 'active' | 'recommended' | 'installed' | 'warning' | 'muted';

const BADGE_CLASSES: Record<BadgeTone, string> = {
  active: 'border-lauda-accent/50 bg-lauda-accent/15 text-lauda-accent',
  recommended: 'border-lauda-accent/40 bg-lauda-accent/10 text-lauda-accent',
  installed: 'border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  warning: 'border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-300',
  muted: 'border-lauda-line bg-lauda-paper text-lauda-inkSoft',
};

const SPEED_PRESETS = [
  { label: 'Ilimitado', value: 0 },
  { label: '2 MB/s', value: 2 },
  { label: '5 MB/s', value: 5 },
  { label: '10 MB/s', value: 10 },
  { label: '25 MB/s', value: 25 },
] as const;

function formatDiskBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(1).replace('.', ',')} ${units[idx]}`;
}

function formatGbApprox(gb: number): string {
  if (!Number.isFinite(gb) || gb <= 0) return '—';
  if (gb < 1) return `~${Math.round(gb * 1024)} MB`;
  return `~${gb.toFixed(1).replace('.', ',')} GB`;
}

function formatDecimalPt(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return value.toFixed(1).replace('.', ',');
}

function formatSharePercent(usedBytes: number, poolBytes: number): string {
  if (usedBytes <= 0 || poolBytes <= 0) return '0%';
  const pct = (usedBytes / poolBytes) * 100;
  if (pct < 1) return '< 1%';
  return `${Math.round(pct)}%`;
}

function StatusPill({ tone, children }: { tone: BadgeTone; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${BADGE_CLASSES[tone]}`}>
      {children}
    </span>
  );
}

interface VariantDescriptor {
  key: string;
  kind: ModelKind;
  label: string;
  ariaSuffix: string;
  dialogLabel: string;
  variant: AsrModelVariant;
}

function collectAsrVariants(entry: AsrCatalogEntry): VariantDescriptor[] {
  const list: VariantDescriptor[] = [
    {
      key: 'ctranslate2',
      kind: 'asr-ctranslate2',
      label: 'CTranslate2',
      ariaSuffix: 'CTranslate2',
      dialogLabel: `Whisper ${entry.id} (CTranslate2)`,
      variant: entry.ctranslate2,
    },
  ];
  if (entry.vulkan?.supported) {
    list.push({
      key: 'vulkan',
      kind: 'asr-vulkan',
      label: 'GGML Vulkan',
      ariaSuffix: 'GGML Vulkan',
      dialogLabel: `Whisper ${entry.id} (GGML Vulkan)`,
      variant: entry.vulkan,
    });
  }
  if (entry.onnx.supported) {
    list.push({
      key: 'onnx',
      kind: 'asr-onnx',
      label: 'ONNX',
      ariaSuffix: 'ONNX',
      dialogLabel: `Whisper ${entry.id} (ONNX DirectML)`,
      variant: entry.onnx,
    });
  }
  return list;
}

function primaryVariantFor(entry: AsrCatalogEntry): { kind: ModelKind; variant: AsrModelVariant } {
  if (entry.expected_device === 'vulkan' && entry.vulkan) {
    return { kind: 'asr-vulkan', variant: entry.vulkan };
  }
  if (entry.expected_device === 'directml') {
    return { kind: 'asr-onnx', variant: entry.onnx };
  }
  return { kind: 'asr-ctranslate2', variant: entry.ctranslate2 };
}

function findSharedReason(entries: AsrCatalogEntry[]): string {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const reason = (entry.reason || '').trim();
    if (!reason) continue;
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  let topReason = '';
  let topCount = 0;
  for (const [reason, count] of counts) {
    if (count > topCount) {
      topReason = reason;
      topCount = count;
    }
  }
  return topCount >= 2 ? topReason : '';
}

export const ModelsManagerPanel: React.FC<ModelsManagerPanelProps> = ({
  downloadLimits,
  onChangeDownloadLimits,
  disabled = false,
  onModelsChanged,
  onEditDestination,
}) => {
  const desktop = useDesktop();
  const advanced = desktop.prefs.ui_mode === 'advanced';
  const [catalog, setCatalog] = useState<ModelCatalogResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [confirmTarget, setConfirmTarget] = useState<UninstallTarget | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const dialogTitleId = useId();
  const dialogDescId = useId();

  const busy = disabled || !!desktop.task || !!desktop.queue.activeId || desktop.queue.running;

  async function refresh() {
    if (typeof window === 'undefined' || !window.laudaAPI?.listModelCatalog) return;
    setLoading(true);
    setLoadError('');
    setCatalog(null);
    try {
      const data = await api().listModelCatalog(desktop.prefs.options);
      setCatalog(data);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  useEffect(() => {
    syncModalDialog(dialogRef.current, Boolean(confirmTarget));
  }, [confirmTarget]);

  async function handleInstall(kind: ModelKind, model: string) {
    const result = await desktop.runTask('install-model', {
      kind,
      model,
      options: desktop.prefs.options,
      download_limits: downloadLimits,
    });
    if (result.ok) {
      desktop.notify(String(result.message || `Modelo ${model} instalado.`));
    } else if (result.cancelled) {
      desktop.notify(String(result.message || 'Download cancelado.'));
    }
    await refresh();
    onModelsChanged?.();
  }

  async function handleConfirmUninstall() {
    if (!confirmTarget) return;
    const target = confirmTarget;
    setConfirmTarget(null);
    const result = await desktop.runTask('uninstall-model', {
      kind: target.kind,
      model: target.model,
      options: desktop.prefs.options,
    });
    if (result.ok) {
      desktop.notify(String(result.message || `Modelo ${target.model} desinstalado.`));
    }
    await refresh();
    onModelsChanged?.();
  }

  async function selectAsrModel(modelId: string, deviceOverride?: 'vulkan') {
    try {
      await desktop.save({
        options: deviceOverride ? { model: modelId, device: deviceOverride } : { model: modelId },
      });
      desktop.notify(
        deviceOverride === 'vulkan'
          ? 'GPU Vulkan selecionada para os próximos trabalhos.'
          : `Modelo de transcrição ${modelId} selecionado.`,
      );
      onModelsChanged?.();
      await refresh();
    } catch (error) {
      desktop.error(error);
    }
  }

  async function selectTextModel(modelName: string) {
    try {
      await desktop.save({ ollama_model: modelName });
      desktop.notify(`Modelo de texto ${modelName} selecionado para resumo e busca.`);
      onModelsChanged?.();
      await refresh();
    } catch (error) {
      desktop.error(error);
    }
  }

  const installedOllamaMap = new Map(
    (catalog?.ollama.installed_models ?? []).map(m => [m.name, m]),
  );
  const recommendedOllamaNames = new Set(
    (catalog?.ollama.recommendations?.catalog ?? []).map(c => c.model.toLowerCase()),
  );
  const customInstalledOllama = (catalog?.ollama.installed_models ?? []).filter(
    m => !recommendedOllamaNames.has(m.name.toLowerCase()),
  );
  const canOperateOllama = Boolean(catalog?.ollama.available || catalog?.ollama.status_code === 'service_stopped');

  const activeAsrModel = desktop.prefs.options.model || 'small';
  const activeAsr = catalog?.asr.find(entry => entry.id === activeAsrModel);
  const activeAsrVariant = activeAsr ? primaryVariantFor(activeAsr).variant : undefined;

  const activeTextModel = desktop.prefs.ollama_model || 'qwen3:14b';
  const textModelStatus = describeTextModelReadiness(
    activeTextModel,
    loading || loadError || !catalog
      ? null
      : {
          ...catalog.ollama,
          endpoint: { local: catalog.ollama.local },
          models: catalog.ollama.installed_models.map(item => item.name),
        },
    desktop.prefs.options,
  );
  const ollamaStatusBadge = catalog?.ollama.available
    ? 'Disponível'
    : catalog?.ollama.status_code === 'service_stopped'
      ? 'Pronto (abre sob demanda)'
      : catalog?.ollama.status_code === 'not_installed'
        ? 'Não instalado'
        : 'Indisponível';

  const sharedAsrReason = useMemo(
    () => (catalog ? findSharedReason(catalog.asr) : ''),
    [catalog],
  );

  const installedCounts = useMemo(() => {
    if (!catalog) return { asr: 0, ollama: 0, diarization: 0, total: 0 };
    const asr = catalog.asr.filter(
      entry => entry.ctranslate2.installed || entry.onnx.installed || Boolean(entry.vulkan?.installed),
    ).length;
    const ollama = catalog.ollama.installed_models.length;
    const diarization = catalog.diarization.filter(entry => entry.installed).length;
    return { asr, ollama, diarization, total: asr + ollama + diarization };
  }, [catalog]);

  const usedBytes = Math.max(0, catalog?.disk.used_bytes ?? 0);
  const freeBytes = catalog?.disk.free_bytes != null && catalog.disk.free_bytes >= 0 ? catalog.disk.free_bytes : null;
  const totalBytes = catalog?.disk.total_bytes != null && catalog.disk.total_bytes > 0 ? catalog.disk.total_bytes : null;
  const diskPoolBytes = freeBytes != null ? Math.max(1, usedBytes + freeBytes) : 0;

  const speedSummary = downloadLimits.max_mb_per_sec > 0 ? `${downloadLimits.max_mb_per_sec} MB/s` : 'Ilimitada';
  const limitsSummaryText = advanced
    ? `Banda: ${speedSummary} · Reserva mínima: ${downloadLimits.min_free_gb} GB · Retentativas: ${downloadLimits.max_retries}`
    : `Banda: ${speedSummary} · Reserva mínima: ${downloadLimits.min_free_gb} GB`;

  return (
    <div className="space-y-4">
      <section className={cardClass} aria-label="Gerenciamento de modelos instalados">
        {/* Cabeçalho de armazenamento polido */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="flex items-center gap-2 text-sm font-bold text-lauda-ink">
              <HardDrive aria-hidden="true" size={16} className="shrink-0 text-lauda-accent" />
              Modelos locais e armazenamento
            </h2>
            <p className="text-xs text-lauda-inkSoft">
              Gerencie os modelos de transcrição, resumo e vozes armazenados neste computador.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <OpenFolderButton path={catalog?.models_dir} label="Abrir pasta" context="dos modelos" />
            <button type="button" className={buttonClass} disabled={loading} onClick={() => void refresh()}>
              <RefreshCw aria-hidden="true" size={14} className={loading ? 'animate-spin' : ''} />
              Atualizar lista
            </button>
          </div>
        </div>

        {catalog && (
          <div className="rounded-xl border border-lauda-line bg-lauda-surface/50 p-3.5 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-lauda-line/80 bg-lauda-paper px-3 py-2">
                <p className="text-[11px] font-medium text-lauda-inkSoft">Ocupado pelos modelos</p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-lauda-ink">{formatDiskBytes(usedBytes)}</p>
              </div>
              <div className="rounded-lg border border-lauda-line/80 bg-lauda-paper px-3 py-2">
                <p className="text-[11px] font-medium text-lauda-inkSoft">Livre no disco</p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-lauda-ink">{formatDiskBytes(freeBytes)}</p>
              </div>
              <div className="rounded-lg border border-lauda-line/80 bg-lauda-paper px-3 py-2">
                <p className="text-[11px] font-medium text-lauda-inkSoft">Modelos instalados</p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-lauda-ink">
                  {installedCounts.total} {installedCounts.total === 1 ? 'modelo' : 'modelos'}
                </p>
                <p className="text-[10px] text-lauda-inkSoft">
                  Transcrição: {installedCounts.asr} · Texto: {installedCounts.ollama} · Vozes: {installedCounts.diarization}
                </p>
              </div>
            </div>

            {freeBytes !== null && (
              <div className="space-y-1.5">
                <progress
                  className="lauda-disk-progress"
                  value={usedBytes}
                  max={diskPoolBytes}
                  aria-label="Uso de disco pelos modelos em relação ao espaço disponível"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-lauda-inkSoft">
                  <span className="inline-flex items-center gap-1.5">
                    <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full bg-lauda-accent" />
                    Modelos ({formatSharePercent(usedBytes, diskPoolBytes)} do espaço considerado)
                  </span>
                  <span>
                    Livre: {formatDiskBytes(freeBytes)}
                    {totalBytes ? ` · Volume: ${formatDiskBytes(totalBytes)}` : ''}
                  </span>
                </div>
              </div>
            )}

            {catalog.models_dir && (
              <p className="truncate rounded-md border border-lauda-line/70 bg-lauda-paper px-2.5 py-1.5 font-mono text-[11px] text-lauda-inkSoft select-text" title={catalog.models_dir}>
                Pasta: {catalog.models_dir}
              </p>
            )}
          </div>
        )}

        {catalog?.offline && (
          <div role="status" className="flex items-center gap-2 rounded-lg border border-amber-600/40 bg-amber-500/10 p-3 text-xs text-lauda-ink">
            <ShieldAlert aria-hidden="true" size={16} className="shrink-0 text-amber-600" />
            <span>
              Modo offline {advanced && <>(<code>LAUDA_OFFLINE</code>)</>} ativo: downloads estão bloqueados; apenas modelos já instalados podem ser usados ou desinstalados.
            </span>
          </div>
        )}

        {loadError && (
          <div role="alert" className="rounded-lg border border-lauda-danger/40 bg-lauda-danger/10 p-3 text-xs text-lauda-ink">
            Não foi possível consultar o catálogo de modelos: {loadError}
          </div>
        )}

        {loading && !catalog && (
          <p role="status" className="text-xs text-lauda-inkSoft">Consultando modelos instalados...</p>
        )}

        {catalog && (
          <div className="space-y-6">
            {/* 1. Transcrição de Áudio/Vídeo (Whisper) */}
            <div className="space-y-3 rounded-xl border border-lauda-line bg-lauda-surface/30 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <h3 className="flex items-center gap-2 text-xs font-bold text-lauda-ink">
                    <Mic aria-hidden="true" size={14} className="text-lauda-accent" />
                    1. Modelo de Transcrição (obrigatório · Whisper)
                  </h3>
                  <p className="text-xs text-lauda-inkSoft">{TRANSCRIPTION_ROLE}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="font-semibold text-lauda-ink">
                    Selecionado para transcrição: {activeAsrModel}
                  </span>
                  <StatusPill tone={activeAsrVariant?.installed ? 'installed' : activeAsrVariant ? 'warning' : 'muted'}>
                    {activeAsrVariant ? (activeAsrVariant.installed ? 'Instalado' : 'Precisa baixar') : 'Não verificado'}
                  </StatusPill>
                </div>
              </div>

              {advanced && sharedAsrReason && (
                <div className="flex items-center gap-2 rounded-lg border border-lauda-line bg-lauda-paper px-3 py-2 text-[11px] text-lauda-inkSoft">
                  <Cpu aria-hidden="true" size={14} className="shrink-0 text-lauda-accent" />
                  <span>{sharedAsrReason}</span>
                </div>
              )}

              {advanced && <AsrGpuHelp modelsDir={catalog.models_dir} />}

              <ul className="divide-y divide-lauda-line overflow-hidden rounded-lg border border-lauda-line bg-lauda-paper">
                {catalog.asr.map(entry => {
                  const { kind, variant } = primaryVariantFor(entry);
                  const isActive = entry.id === activeAsrModel;
                  const humanLabel = MODEL_LABELS[entry.id];
                  const specificReason = entry.reason && entry.reason.trim() !== sharedAsrReason ? entry.reason : '';
                  const variants = advanced ? collectAsrVariants(entry) : [];
                  const hasAnyVariantInstalled =
                    entry.ctranslate2.installed || entry.onnx.installed || Boolean(entry.vulkan?.installed);

                  return (
                    <li key={entry.id} className="p-3.5 text-xs">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <strong className="text-sm font-bold text-lauda-ink">{entry.id}</strong>
                            {humanLabel && <span className="text-[11px] text-lauda-inkSoft">· {humanLabel}</span>}
                            {isActive && <StatusPill tone="active">Selecionado</StatusPill>}
                            {entry.recommended && <StatusPill tone="recommended">Recomendado</StatusPill>}
                            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${asrBadgeClass(entry.expected_device, entry.gpu_state)}`}>
                              {advanced ? entry.device_badge : entry.expected_device === 'cpu' ? 'Processador' : 'Placa de vídeo'}
                            </span>
                            <span className="text-[11px] text-lauda-inkSoft tabular-nums">
                              RAM ~{formatDecimalPt(entry.est_ram_gb)} GB
                            </span>
                          </div>
                          <p className="text-[11px] text-lauda-inkSoft">{entry.description}</p>
                          {advanced && specificReason && (
                            <p className="text-[11px] text-amber-800 dark:text-amber-300">{specificReason}</p>
                          )}
                        </div>

                        {!advanced ? (
                          <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                            <StatusPill tone={variant.installed ? 'installed' : 'muted'}>
                              {variant.installed
                                ? `Instalado${variant.size_bytes > 0 ? ` · ${formatDiskBytes(variant.size_bytes)}` : ''}`
                                : `Não instalado · ${formatGbApprox(variant.est_size_gb || 0)}`}
                            </StatusPill>
                            {variant.installed && !isActive && (
                              <button
                                type="button"
                                className={buttonClass}
                                disabled={busy}
                                aria-label={`Usar modelo de transcrição ${entry.id}`}
                                onClick={() => void selectAsrModel(entry.id)}
                              >
                                <Check aria-hidden="true" size={13} />
                                Usar
                              </button>
                            )}
                            {variant.installed ? (
                              <button
                                type="button"
                                className={buttonClass}
                                disabled={busy}
                                aria-label={`Desinstalar transcrição ${entry.id}`}
                                onClick={() =>
                                  setConfirmTarget({
                                    kind,
                                    model: entry.id,
                                    label: `Transcrição ${entry.id}`,
                                    sizeBytes: variant.size_bytes,
                                  })
                                }
                              >
                                <Trash2 aria-hidden="true" size={13} />
                                Desinstalar
                              </button>
                            ) : (
                              <button
                                type="button"
                                className={buttonClass}
                                disabled={busy || catalog.offline}
                                aria-label={`Baixar transcrição ${entry.id}`}
                                onClick={() => void handleInstall(kind, entry.id)}
                              >
                                <Download aria-hidden="true" size={13} />
                                Baixar
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                            {entry.gpu_action === 'select_vulkan' ? (
                              <button
                                type="button"
                                className={buttonClass}
                                disabled={busy}
                                onClick={() => void selectAsrModel(entry.id, 'vulkan')}
                              >
                                Usar GPU Vulkan
                              </button>
                            ) : (
                              hasAnyVariantInstalled && !isActive && (
                                <button
                                  type="button"
                                  className={buttonClass}
                                  disabled={busy}
                                  aria-label={`Usar modelo de transcrição ${entry.id}`}
                                  onClick={() => void selectAsrModel(entry.id)}
                                >
                                  <Check aria-hidden="true" size={13} />
                                  Usar
                                </button>
                              )
                            )}
                          </div>
                        )}
                      </div>

                      {advanced && variants.length > 0 && (
                        <div className="mt-3 divide-y divide-lauda-line overflow-hidden rounded-lg border border-lauda-line bg-lauda-surface/50">
                          {variants.map(v => {
                            const sizeText = v.variant.installed
                              ? `Instalado · ${v.variant.size_bytes > 0 ? formatDiskBytes(v.variant.size_bytes) : formatGbApprox(v.variant.est_size_gb)}`
                              : `Não instalado · ${formatGbApprox(v.variant.est_size_gb)}`;
                            return (
                              <div
                                key={v.key}
                                className="grid grid-cols-1 gap-2 px-3 py-2 sm:grid-cols-[120px_minmax(0,1fr)_auto] sm:items-center"
                              >
                                <span className="font-semibold text-lauda-ink">{v.label}</span>
                                <div>
                                  <StatusPill tone={v.variant.installed ? 'installed' : 'muted'}>
                                    {sizeText}
                                  </StatusPill>
                                </div>
                                <div className="flex justify-start sm:justify-end">
                                  {v.variant.installed ? (
                                    <button
                                      type="button"
                                      aria-label={`Desinstalar ${entry.id} (${v.ariaSuffix})`}
                                      className={`${buttonClass} min-w-[116px] justify-center`}
                                      disabled={busy}
                                      onClick={() =>
                                        setConfirmTarget({
                                          kind: v.kind,
                                          model: entry.id,
                                          label: v.dialogLabel,
                                          sizeBytes: v.variant.size_bytes,
                                        })
                                      }
                                    >
                                      <Trash2 aria-hidden="true" size={13} />
                                      Desinstalar
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      aria-label={`Baixar ${entry.id} (${v.ariaSuffix})`}
                                      className={`${buttonClass} min-w-[116px] justify-center`}
                                      disabled={busy || catalog.offline}
                                      onClick={() => void handleInstall(v.kind, entry.id)}
                                    >
                                      <Download aria-hidden="true" size={13} />
                                      Baixar
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* 2. Modelo de Resumo, Títulos e Busca Inteligente (Ollama) */}
            <div className="space-y-3 rounded-xl border border-lauda-line bg-lauda-surface/30 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <h3 className="flex items-center gap-2 text-xs font-bold text-lauda-ink">
                    <Sparkles aria-hidden="true" size={14} className="text-lauda-accent" />
                    2. Modelo de Resumo, Títulos e Busca Inteligente (opcional · Ollama)
                  </h3>
                  <p className="text-xs text-lauda-inkSoft">{TEXT_MODEL_ROLE}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="font-semibold text-lauda-ink">Selecionado para resumo e busca: {activeTextModel}</span>
                  <StatusPill tone={catalog.ollama.available ? 'installed' : catalog.ollama.status_code === 'service_stopped' ? 'recommended' : 'muted'}>
                    {advanced ? ollamaStatusBadge : 'IA de texto opcional'}
                  </StatusPill>
                </div>
              </div>

              <ModelReadinessStatus status={textModelStatus} testId="catalog-text-model-status" />
              <OllamaServiceStatus
                showAdvancedControls={advanced}
                diagnosis={catalog.ollama}
                checking={loading}
                disabled={busy}
                onEditDestination={onEditDestination}
                onRefresh={async () => {
                  await refresh();
                  onModelsChanged?.();
                }}
              />

              {((catalog.ollama.recommendations?.catalog || []).length > 0 || customInstalledOllama.length > 0) && (
                <ul className="divide-y divide-lauda-line overflow-hidden rounded-lg border border-lauda-line bg-lauda-paper">
                  {(catalog.ollama.recommendations?.catalog ?? []).map(entry => {
                    const installedInfo = installedOllamaMap.get(entry.model) ?? installedOllamaMap.get(`${entry.model}:latest`);
                    const actualName = installedInfo?.name || entry.model;
                    const installed = entry.installed || Boolean(installedInfo);
                    const isActive = sameTextModel(entry.model, activeTextModel);

                    return (
                      <li key={entry.model} className="flex flex-col gap-3 p-3.5 text-xs sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <strong className="text-sm font-bold text-lauda-ink">{entry.model}</strong>
                            {isActive && <StatusPill tone="active">Selecionado</StatusPill>}
                            {entry.recommended && (
                              <StatusPill tone="recommended">
                                {entry.primary_recommended ? 'Recomendado' : 'Compatível'}
                              </StatusPill>
                            )}
                            {advanced && (
                              <span className="text-[10px] text-lauda-inkSoft">
                                Estimativa de memória: {entry.fit}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-lauda-inkSoft">{entry.summary}</p>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                          <StatusPill tone={installed ? 'installed' : 'muted'}>
                            {installed
                              ? `Instalado${installedInfo?.size_bytes ? ` · ${formatDiskBytes(installedInfo.size_bytes)}` : ''}`
                              : `Não instalado · ~${formatDecimalPt(entry.size_gb)} GB`}
                          </StatusPill>
                          {installed && !isActive && (
                            <button
                              type="button"
                              aria-label={`Usar modelo de texto ${actualName}`}
                              className={buttonClass}
                              disabled={busy}
                              onClick={() => void selectTextModel(actualName)}
                            >
                              <Check aria-hidden="true" size={13} />
                              Usar
                            </button>
                          )}
                          {installed ? (
                            <button
                              type="button"
                              aria-label={`Desinstalar Ollama ${actualName}`}
                              className={buttonClass}
                              disabled={busy || !canOperateOllama}
                              onClick={() =>
                                setConfirmTarget({
                                  kind: 'ollama',
                                  model: actualName,
                                  label: `Ollama ${actualName}`,
                                  sizeBytes: installedInfo?.size_bytes ?? null,
                                })
                              }
                            >
                              <Trash2 aria-hidden="true" size={13} />
                              Desinstalar
                            </button>
                          ) : (
                            <button
                              type="button"
                              aria-label={`Baixar Ollama ${entry.model}`}
                              className={buttonClass}
                              disabled={busy || !canOperateOllama}
                              onClick={() => void handleInstall('ollama', entry.model)}
                            >
                              <Download aria-hidden="true" size={13} />
                              Baixar
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}

                  {customInstalledOllama.map(entry => {
                    const isActive = sameTextModel(entry.name, activeTextModel);
                    return (
                      <li key={entry.name} className="flex flex-col gap-3 p-3.5 text-xs sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <strong className="text-sm font-bold text-lauda-ink">{entry.name}</strong>
                            {isActive && <StatusPill tone="active">Selecionado</StatusPill>}
                            {entry.parameter_size && (
                              <span className="text-[10px] text-lauda-inkSoft">{entry.parameter_size}</span>
                            )}
                            {advanced && entry.quantization_level && (
                              <span className="text-[10px] text-lauda-inkSoft">{entry.quantization_level}</span>
                            )}
                          </div>
                          <p className="text-[11px] text-lauda-inkSoft">Modelo de texto adicional instalado localmente.</p>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                          <StatusPill tone="installed">
                            Instalado{entry.size_bytes ? ` · ${formatDiskBytes(entry.size_bytes)}` : ''}
                          </StatusPill>
                          {!isActive && (
                            <button
                              type="button"
                              aria-label={`Usar modelo de texto ${entry.name}`}
                              className={buttonClass}
                              disabled={busy}
                              onClick={() => void selectTextModel(entry.name)}
                            >
                              <Check aria-hidden="true" size={13} />
                              Usar
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`Desinstalar Ollama ${entry.name}`}
                            className={buttonClass}
                            disabled={busy || !canOperateOllama}
                            onClick={() =>
                              setConfirmTarget({
                                kind: 'ollama',
                                model: entry.name,
                                label: `Ollama ${entry.name}`,
                                sizeBytes: entry.size_bytes,
                              })
                            }
                          >
                            <Trash2 aria-hidden="true" size={13} />
                            Desinstalar
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* 3. Identificação de Vozes e Diarização */}
            <div className="space-y-3 rounded-xl border border-lauda-line bg-lauda-surface/30 p-4">
              <div className="space-y-1">
                <h3 className="flex items-center gap-2 text-xs font-bold text-lauda-ink">
                  <Users aria-hidden="true" size={14} className="text-lauda-accent" />
                  3. Identificação de Vozes e Diarização (opcional)
                </h3>
                <p className="text-xs text-lauda-inkSoft">
                  Identifica e separa quem fala em reuniões e entrevistas, além de reconhecer perfis de voz cadastrados.
                </p>
              </div>

              <ul className="divide-y divide-lauda-line overflow-hidden rounded-lg border border-lauda-line bg-lauda-paper">
                {catalog.diarization.map(entry => (
                  <li key={entry.id} className="flex flex-col gap-3 p-3.5 text-xs sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <strong className="text-sm font-bold text-lauda-ink">{entry.name}</strong>
                        {entry.requires_token && (
                          <StatusPill tone={entry.has_token ? 'recommended' : 'warning'}>
                            {advanced
                              ? entry.has_token
                                ? 'HF_TOKEN ativo'
                                : 'HF_TOKEN ausente'
                              : entry.has_token
                                ? 'Chave de acesso ativa'
                                : 'Requer chave de acesso'}
                          </StatusPill>
                        )}
                      </div>
                      <p className="text-[11px] text-lauda-inkSoft">{entry.description}</p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                      <StatusPill tone={entry.installed ? 'installed' : 'muted'}>
                        {entry.installed
                          ? `Instalado · ${formatDiskBytes(entry.size_bytes)}`
                          : `Não instalado · ${formatGbApprox(entry.est_size_gb)}`}
                      </StatusPill>
                      {entry.installed ? (
                        <button
                          type="button"
                          aria-label={`Desinstalar ${entry.name}`}
                          className={buttonClass}
                          disabled={busy}
                          onClick={() =>
                            setConfirmTarget({
                              kind: entry.kind,
                              model: entry.id,
                              label: entry.name,
                              sizeBytes: entry.size_bytes,
                            })
                          }
                        >
                          <Trash2 aria-hidden="true" size={13} />
                          Desinstalar
                        </button>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Baixar ${entry.name}`}
                          className={buttonClass}
                          disabled={busy || catalog.offline || (entry.requires_token && !entry.has_token)}
                          onClick={() => void handleInstall(entry.kind, entry.id)}
                        >
                          <Download aria-hidden="true" size={13} />
                          Baixar
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </section>

      {/* Preferências e limitação de downloads (seção secundária recolhível) */}
      <section className={cardClass} aria-label="Limitação e tratamento de downloads">
        <details className="group">
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 rounded-lg focus-visible:outline-none">
            <div className="flex min-w-0 flex-1 basis-60 items-start gap-2.5">
              <SlidersHorizontal aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-lauda-inkSoft" />
              <div className="min-w-0 space-y-0.5">
                <span className="block text-sm font-bold text-lauda-ink">
                  {advanced ? 'Limitação e tratamento de downloads' : 'Preferências de download'}
                </span>
                <span className="block text-xs text-lauda-inkSoft">
                  {advanced
                    ? 'Controla banda máxima, margem de espaço livre em disco e retomada automática nos downloads diretos.'
                    : 'Ajuste a velocidade máxima de download e a reserva mínima de espaço livre no disco.'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <StatusPill tone="muted">{limitsSummaryText}</StatusPill>
              <span className="inline-flex items-center gap-1 rounded-lg border border-lauda-line bg-lauda-surface px-2.5 py-1 text-xs font-semibold text-lauda-ink group-open:border-lauda-accent group-open:text-lauda-accent">
                Configurar
                <ChevronDown aria-hidden="true" size={14} className="transition-transform group-open:rotate-180" />
              </span>
            </div>
          </summary>

          <div className="mt-4 space-y-4 border-t border-lauda-line pt-4">
            <div className="flex flex-wrap items-center gap-2 text-xs" role="group" aria-label="Atalhos de limite de velocidade">
              <span className="font-medium text-lauda-inkSoft">Atalhos de banda:</span>
              {SPEED_PRESETS.map(preset => {
                const active = downloadLimits.max_mb_per_sec === preset.value;
                return (
                  <button
                    key={preset.value}
                    type="button"
                    disabled={disabled}
                    aria-pressed={active}
                    className={`${buttonClass} ${active ? '!border-lauda-accent !bg-lauda-accent/10' : ''}`}
                    onClick={() => onChangeDownloadLimits({ ...downloadLimits, max_mb_per_sec: preset.value })}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div className={`grid grid-cols-1 gap-4 ${advanced ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
              <Field
                label="Limite de velocidade (MB/s; 0 = ilimitado)"
                hint="Limita a banda para evitar saturar a conexão durante downloads grandes."
              >
                <input
                  aria-label="Limite de velocidade de download (MB/s)"
                  type="number"
                  min={0}
                  max={10000}
                  step={0.5}
                  disabled={disabled}
                  className={fieldClass}
                  value={downloadLimits.max_mb_per_sec}
                  onChange={e => {
                    const parsed = Number(e.target.value);
                    onChangeDownloadLimits({
                      ...downloadLimits,
                      max_mb_per_sec: Number.isFinite(parsed) && parsed >= 0 ? Math.min(10000, parsed) : 0,
                    });
                  }}
                />
              </Field>

              <Field
                label="Espaço livre mínimo reservado (GB)"
                hint="Bloqueia downloads se o volume ficar abaixo desta margem."
              >
                <input
                  aria-label="Espaço livre mínimo reservado (GB)"
                  type="number"
                  min={0}
                  max={1000}
                  step={0.5}
                  disabled={disabled}
                  className={fieldClass}
                  value={downloadLimits.min_free_gb}
                  onChange={e => {
                    const parsed = Number(e.target.value);
                    onChangeDownloadLimits({
                      ...downloadLimits,
                      min_free_gb: Number.isFinite(parsed) && parsed >= 0 ? Math.min(1000, parsed) : 1,
                    });
                  }}
                />
              </Field>

              {advanced && (
                <Field
                  label="Tentativas automáticas em falha (0 a 5)"
                  hint="Retoma downloads interrompidos via HTTP Range."
                >
                  <input
                    aria-label="Tentativas automáticas em falha de download"
                    type="number"
                    min={0}
                    max={5}
                    step={1}
                    disabled={disabled}
                    className={fieldClass}
                    value={downloadLimits.max_retries}
                    onChange={e => {
                      const parsed = Math.trunc(Number(e.target.value));
                      onChangeDownloadLimits({
                        ...downloadLimits,
                        max_retries: Number.isFinite(parsed) ? Math.max(0, Math.min(5, parsed)) : 2,
                      });
                    }}
                  />
                </Field>
              )}
            </div>
          </div>
        </details>
      </section>

      <dialog
        ref={dialogRef}
        aria-labelledby={dialogTitleId}
        aria-describedby={dialogDescId}
        className="lauda-modal-dialog max-w-md rounded-xl border border-lauda-line bg-lauda-paper p-5 text-lauda-ink shadow-xl backdrop:bg-black/50"
        onCancel={event => {
          event.preventDefault();
          setConfirmTarget(null);
        }}
      >
        {confirmTarget && (
          <div className="space-y-3 text-xs">
            <h3 id={dialogTitleId} className="text-sm font-bold">
              Desinstalar modelo {confirmTarget.label}?
            </h3>
            <p id={dialogDescId} className="text-lauda-inkSoft">
              {confirmTarget.sizeBytes != null && confirmTarget.sizeBytes > 0
                ? `Os pesos locais serão removidos e cerca de ${formatDiskBytes(confirmTarget.sizeBytes)} serão liberados. Você poderá baixar novamente quando precisar.`
                : 'O modelo será removido do armazenamento local. Você poderá baixar novamente quando precisar.'}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                data-dialog-initial-focus
                className={buttonClass}
                onClick={() => setConfirmTarget(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className={primaryClass}
                onClick={() => void handleConfirmUninstall()}
              >
                Confirmar desinstalação
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
};
