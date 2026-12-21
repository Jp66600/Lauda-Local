import React, { useEffect, useId, useRef, useState } from 'react';
import { Download, HardDrive, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import type { DownloadLimitsConfig, ModelCatalogResponse, ModelKind } from '../types';
import { api, buttonClass, cardClass, fieldClass, primaryClass, useDesktop } from '../desktop';
import { Field } from '../desktop';
import { syncModalDialog } from '../accessibility';
import { asrBadgeClass } from '../hardwareCompatibility';
import { OllamaServiceStatus } from './OllamaServiceStatus';
import { AsrGpuHelp } from './AsrGpuHelp';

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

export const ModelsManagerPanel: React.FC<ModelsManagerPanelProps> = ({
  downloadLimits,
  onChangeDownloadLimits,
  disabled = false,
  onModelsChanged,
  onEditDestination,
}) => {
  const desktop = useDesktop();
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

  const installedOllamaMap = new Map(
    (catalog?.ollama.installed_models ?? []).map(m => [m.name, m]),
  );
  const recommendedOllamaNames = new Set(
    (catalog?.ollama.recommendations?.catalog ?? []).map(c => c.model.toLowerCase()),
  );
  const customInstalledOllama = (catalog?.ollama.installed_models ?? []).filter(
    m => !recommendedOllamaNames.has(m.name.toLowerCase()),
  );

  return (
    <div className="space-y-4">
      <section className={cardClass} aria-label="Limites e tratamento de downloads">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold">Limitação e tratamento de downloads</h2>
            <p className="text-xs text-lauda-inkSoft">
              Controla banda máxima, margem de espaço livre em disco e retomada automática com retentativas nos downloads diretos (Whisper, ONNX e Diarização). Downloads Ollama seguem o servidor Ollama.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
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
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs" role="group" aria-label="Atalhos de limite de velocidade">
          <span className="text-lauda-inkSoft">Atalhos de banda:</span>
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
      </section>

      <section className={cardClass} aria-label="Gerenciamento de modelos instalados">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold">
              <HardDrive aria-hidden="true" size={16} />
              Modelos locais e armazenamento
            </h2>
            {catalog && (
              <p className="mt-1 text-xs text-lauda-inkSoft break-all select-text">
                Pasta: {catalog.models_dir} · Ocupado pelos modelos: <strong>{formatDiskBytes(catalog.disk.used_bytes)}</strong> · Livre no disco: <strong>{formatDiskBytes(catalog.disk.free_bytes)}</strong>
              </p>
            )}
          </div>
          <button type="button" className={buttonClass} disabled={loading} onClick={() => void refresh()}>
            <RefreshCw aria-hidden="true" size={14} className={loading ? 'animate-spin' : ''} />
            Atualizar lista
          </button>
        </div>

        {catalog?.offline && (
          <div role="status" className="flex items-center gap-2 rounded-lg border border-amber-600/40 bg-amber-500/10 p-3 text-xs text-lauda-ink">
            <ShieldAlert aria-hidden="true" size={16} className="shrink-0 text-amber-600" />
            <span>Modo offline (<code>LAUDA_OFFLINE</code>) ativo: downloads estão bloqueados; apenas modelos já instalados podem ser usados ou desinstalados.</span>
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
          <div className="space-y-5">
            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-lauda-inkSoft">Transcrição (Whisper — CPU, CUDA, Vulkan e DirectML)</h3>
              <AsrGpuHelp modelsDir={catalog.models_dir} />
              <ul className="divide-y divide-lauda-line rounded-lg border border-lauda-line bg-lauda-surface/40">
                {catalog.asr.map(entry => (
                  <li key={entry.id} className="flex flex-col gap-2 p-3 text-xs lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <strong className="text-sm text-lauda-ink">{entry.id}</strong>
                        {entry.recommended && (
                          <span className="rounded-full border border-lauda-accent/40 bg-lauda-accent/10 px-2 py-0.5 text-[10px] font-semibold text-lauda-accent">
                            Recomendado
                          </span>
                        )}
                        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${asrBadgeClass(entry.expected_device, entry.gpu_state)}`}>
                          {entry.device_badge}
                        </span>
                        <span className="text-[11px] text-lauda-inkSoft">
                          RAM ~{entry.est_ram_gb.toFixed(1)} GB
                        </span>
                      </div>
                      <p className="text-[11px] text-lauda-inkSoft">{entry.description}</p>
                      <p className="text-[11px] text-lauda-inkSoft">{entry.reason}</p>
                    </div>

                    <div className="flex min-w-0 flex-wrap items-center gap-2 lg:max-w-[65%]">
                      {entry.gpu_action === 'select_vulkan' && <button type="button" className={buttonClass} disabled={busy} onClick={() => { void desktop.save({ options: { model: entry.id, device: 'vulkan' } }).then(() => { desktop.notify('GPU Vulkan selecionada para os próximos trabalhos.'); onModelsChanged?.(); return refresh(); }).catch(desktop.error); }}>Usar GPU Vulkan</button>}
                      <div className="flex items-center gap-1.5 rounded-lg border border-lauda-line bg-lauda-paper px-2.5 py-1.5">
                        <span className={`text-[11px] font-semibold ${entry.ctranslate2.installed ? 'text-emerald-700 dark:text-emerald-300' : 'text-lauda-inkSoft'}`}>
                          {entry.ctranslate2.installed
                            ? `CTranslate2 · ${formatDiskBytes(entry.ctranslate2.size_bytes)}`
                            : `CTranslate2 · ${formatGbApprox(entry.ctranslate2.est_size_gb)}`}
                        </span>
                        {entry.ctranslate2.installed ? (
                          <button
                            type="button"
                            aria-label={`Desinstalar ${entry.id} (CTranslate2)`}
                            className={buttonClass}
                            disabled={busy}
                            onClick={() => setConfirmTarget({
                              kind: 'asr-ctranslate2',
                              model: entry.id,
                              label: `Whisper ${entry.id} (CTranslate2)`,
                              sizeBytes: entry.ctranslate2.size_bytes,
                            })}
                          >
                            <Trash2 aria-hidden="true" size={13} />
                            Desinstalar
                          </button>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Baixar ${entry.id} (CTranslate2)`}
                            className={buttonClass}
                            disabled={busy || catalog.offline}
                            onClick={() => void handleInstall('asr-ctranslate2', entry.id)}
                          >
                            <Download aria-hidden="true" size={13} />
                            Baixar
                          </button>
                        )}
                      </div>

                      {entry.vulkan?.supported && <div className="flex items-center gap-1.5 rounded-lg border border-lauda-line bg-lauda-paper px-2.5 py-1.5">
                        <span className="text-[11px]">GGML Vulkan · {formatGbApprox(entry.vulkan.est_size_gb)}</span>
                        {entry.vulkan.installed
                          ? <button type="button" className={buttonClass} disabled={busy} aria-label={`Desinstalar ${entry.id} (GGML Vulkan)`} onClick={() => setConfirmTarget({ kind: 'asr-vulkan', model: entry.id, label: `Whisper ${entry.id} (GGML Vulkan)`, sizeBytes: entry.vulkan?.size_bytes || 0 })}>Desinstalar GGML</button>
                          : <button type="button" className={buttonClass} disabled={busy || catalog.offline} aria-label={`Baixar ${entry.id} (GGML Vulkan)`} onClick={() => void handleInstall('asr-vulkan', entry.id)}>Baixar GGML</button>}
                      </div>}
                      {entry.onnx.supported && (
                        <div className="flex items-center gap-1.5 rounded-lg border border-lauda-line bg-lauda-paper px-2.5 py-1.5">
                          <span className={`text-[11px] font-semibold ${entry.onnx.installed ? 'text-emerald-700 dark:text-emerald-300' : 'text-lauda-inkSoft'}`}>
                            {entry.onnx.installed
                              ? `ONNX · ${formatDiskBytes(entry.onnx.size_bytes)}`
                              : `ONNX · ${formatGbApprox(entry.onnx.est_size_gb)}`}
                          </span>
                          {entry.onnx.installed ? (
                            <button
                              type="button"
                              aria-label={`Desinstalar ${entry.id} (ONNX)`}
                              className={buttonClass}
                              disabled={busy}
                              onClick={() => setConfirmTarget({
                                kind: 'asr-onnx',
                                model: entry.id,
                                label: `Whisper ${entry.id} (ONNX DirectML)`,
                                sizeBytes: entry.onnx.size_bytes,
                              })}
                            >
                              <Trash2 aria-hidden="true" size={13} />
                              Desinstalar ONNX
                            </button>
                          ) : (
                            <button
                              type="button"
                              aria-label={`Baixar ${entry.id} (ONNX)`}
                              className={buttonClass}
                              disabled={busy || catalog.offline}
                              onClick={() => void handleInstall('asr-onnx', entry.id)}
                            >
                              <Download aria-hidden="true" size={13} />
                              Baixar ONNX
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-lauda-inkSoft">Diarização e Perfis de Voz</h3>
              <ul className="divide-y divide-lauda-line rounded-lg border border-lauda-line bg-lauda-surface/40">
                {catalog.diarization.map(entry => (
                  <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <strong className="text-lauda-ink">{entry.name}</strong>
                        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${entry.installed ? 'border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-lauda-line bg-lauda-paper text-lauda-inkSoft'}`}>
                          {entry.installed
                            ? `Instalado · ${formatDiskBytes(entry.size_bytes)}`
                            : `Não instalado · ${formatGbApprox(entry.est_size_gb)}`}
                        </span>
                        {entry.requires_token && (
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${entry.has_token ? 'border-lauda-accent/40 text-lauda-accent' : 'border-amber-600/40 text-amber-800 dark:text-amber-300'}`}>
                            {entry.has_token ? 'HF_TOKEN ativo' : 'HF_TOKEN ausente'}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-lauda-inkSoft">{entry.description}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {entry.installed ? (
                        <button
                          type="button"
                          aria-label={`Desinstalar ${entry.name}`}
                          className={buttonClass}
                          disabled={busy}
                          onClick={() => setConfirmTarget({
                            kind: entry.kind,
                            model: entry.id,
                            label: entry.name,
                            sizeBytes: entry.size_bytes,
                          })}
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

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-lauda-inkSoft">Resumo e IA (Ollama)</h3>
                <span className="text-[11px] text-lauda-inkSoft">
                  Destino: {catalog.ollama.host} · {catalog.ollama.available ? 'Disponível' : 'Indisponível'}
                </span>
              </div>
              <OllamaServiceStatus diagnosis={catalog.ollama} checking={loading} disabled={busy} onEditDestination={onEditDestination} onRefresh={async () => { await refresh(); onModelsChanged?.(); }} />
              {(catalog.ollama.recommendations?.catalog || []).length > 0 && (
                <ul className="divide-y divide-lauda-line rounded-lg border border-lauda-line bg-lauda-surface/40">
                  {(catalog.ollama.recommendations?.catalog ?? []).map(entry => {
                    const installedInfo = installedOllamaMap.get(entry.model) ?? installedOllamaMap.get(`${entry.model}:latest`);
                    const actualName = installedInfo?.name || entry.model;
                    const installed = entry.installed || Boolean(installedInfo);
                    return (
                      <li key={entry.model} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <strong className="text-lauda-ink">{entry.model}</strong>
                            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${installed ? 'border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-lauda-line bg-lauda-paper text-lauda-inkSoft'}`}>
                              {installed
                                ? `Instalado${installedInfo?.size_bytes ? ` · ${formatDiskBytes(installedInfo.size_bytes)}` : ''}`
                                : `Não instalado · ~${entry.size_gb.toFixed(1).replace('.', ',')} GB`}
                            </span>
                            <span className="text-[10px] text-lauda-inkSoft">{entry.fit}</span>
                          </div>
                          <p className="text-[11px] text-lauda-inkSoft">{entry.summary}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          {installed ? (
                            <button
                              type="button"
                              aria-label={`Desinstalar Ollama ${actualName}`}
                              className={buttonClass}
                              disabled={busy || !catalog.ollama.available}
                              onClick={() => setConfirmTarget({
                                kind: 'ollama',
                                model: actualName,
                                label: `Ollama ${actualName}`,
                                sizeBytes: installedInfo?.size_bytes ?? null,
                              })}
                            >
                              <Trash2 aria-hidden="true" size={13} />
                              Desinstalar
                            </button>
                          ) : (
                            <button
                              type="button"
                              aria-label={`Baixar Ollama ${entry.model}`}
                              className={buttonClass}
                              disabled={busy || !catalog.ollama.available}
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
                  {customInstalledOllama.map(entry => (
                    <li key={entry.name} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <strong className="text-lauda-ink">{entry.name}</strong>
                          <span className="rounded-full border border-emerald-600/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                            Instalado{entry.size_bytes ? ` · ${formatDiskBytes(entry.size_bytes)}` : ''}
                          </span>
                          {entry.parameter_size && <span className="text-[10px] text-lauda-inkSoft">{entry.parameter_size}</span>}
                          {entry.quantization_level && <span className="text-[10px] text-lauda-inkSoft">{entry.quantization_level}</span>}
                        </div>
                        <p className="text-[11px] text-lauda-inkSoft">Modelo adicional detectado no servidor Ollama.</p>
                      </div>
                      <button
                        type="button"
                        aria-label={`Desinstalar Ollama ${entry.name}`}
                        className={buttonClass}
                        disabled={busy || !catalog.ollama.available}
                        onClick={() => setConfirmTarget({
                          kind: 'ollama',
                          model: entry.name,
                          label: `Ollama ${entry.name}`,
                          sizeBytes: entry.size_bytes,
                        })}
                      >
                        <Trash2 aria-hidden="true" size={13} />
                        Desinstalar
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </section>

      <dialog
        ref={dialogRef}
        aria-labelledby={dialogTitleId}
        aria-describedby={dialogDescId}
        className="max-w-md rounded-xl border border-lauda-line bg-lauda-paper p-5 text-lauda-ink shadow-xl backdrop:bg-black/50"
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
